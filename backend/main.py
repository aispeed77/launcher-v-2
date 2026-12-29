"""
EXALT Standalone Lightweight FastAPI Reference Backend
Designed for a 1 vCPU / 2 GB RAM Ubuntu VPS:
- Never buffers or proxies large game builds through the API process.
- Uses SSRF-safe HEAD verification for external developer links.
- Generates presigned S3/R2 multipart upload URLs when configured.
"""
from __future__ import annotations

import asyncio
import hashlib
import html
import ipaddress
import logging
import re
import os
import socket
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="EXALT API", version="1.0.0")
logger = logging.getLogger(__name__)

DIRECT_EXTS = (".zip", ".exe", ".msi", ".7z", ".tar.gz", ".tgz", ".appimage", ".deb", ".dmg")
PKG_MIMES = (
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
    "application/x-msdownload",
    "application/x-msi",
)

NEWS_FEEDS = (
    {
        "url": "https://news.google.com/rss/search?q=Africa+video+games+OR+esports+OR+game+studios&hl=en-KE&gl=KE&ceid=KE:en",
        "source": "Africa Gaming Wire",
        "region": "Pan-Africa",
        "category": "Industry",
    },
    {
        "url": "https://news.google.com/rss/search?q=Kenya+OR+Nigeria+OR+South+Africa+gaming+studio+indie+game&hl=en&gl=US&ceid=US:en",
        "source": "Indie Africa",
        "region": "KE / NG / ZA",
        "category": "Studios",
    },
    {
        "url": "https://techcabal.com/feed/",
        "source": "TechCabal",
        "region": "Africa",
        "category": "Tech & Games",
    },
    {
        "url": "https://disruptafrica.com/feed/",
        "source": "Disrupt Africa",
        "region": "Africa",
        "category": "Ecosystem",
    },
)
NEWS_CACHE_TTL_SECONDS = 30 * 60
news_cache: dict[str, object] = {}
NEWS_EDITORIAL = [
    {
        "id": "editorial-africa-indie",
        "title": "Independent studios building games across Africa",
        "summary": "Discover African game creators and independent releases featured on the EXALT storefront.",
        "url": "https://techcabal.com",
        "source": "EXALT Spotlight",
        "region": "East & West Africa",
        "category": "Indie Studios",
        "imageUrl": "/news/indie_dev.jpg",
        "isEditorial": True,
    },
    {
        "id": "editorial-africa-esports",
        "title": "Esports communities connecting players across the continent",
        "summary": "Regional tournaments and community events bring competitive players together across Africa.",
        "url": "https://disruptafrica.com",
        "source": "EXALT Spotlight",
        "region": "Pan-Africa",
        "category": "Esports",
        "imageUrl": "/news/esports.jpg",
        "isEditorial": True,
    },
    {
        "id": "editorial-africa-events",
        "title": "Showcases and playtests supporting African game developers",
        "summary": "Local showcases and playtests help emerging studios connect with players and gather feedback.",
        "url": "https://techcabal.com",
        "source": "EXALT Spotlight",
        "region": "Africa",
        "category": "Events & Expos",
        "imageUrl": "/news/expo.jpg",
        "isEditorial": True,
    },
]


def assert_public_ip(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Only valid HTTP/HTTPS URLs are permitted.")
    host = parsed.hostname.lower()
    if host in ("localhost", "metadata.google.internal") or host.endswith(".local"):
        raise HTTPException(status_code=400, detail="Blocked internal host.")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise HTTPException(status_code=400, detail="Host resolution failed.") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            raise HTTPException(status_code=400, detail="Target IP address is restricted.")
    return host


class VerifyLinkRequest(BaseModel):
    url: str = Field(min_length=8, max_length=600)


def _local_xml_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].split(":")[-1].lower()


def _xml_child_text(element: ET.Element, names: set[str]) -> str:
    for child in element:
        if _local_xml_name(child.tag) in names:
            return "".join(child.itertext()).strip()
    return ""


def _safe_http_url(value: str) -> bool:
    parsed = urlparse(value)
    return parsed.scheme in ("http", "https") and bool(parsed.hostname)


def _news_date(value: str) -> str:
    try:
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            parsed = parsedate_to_datetime(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, OverflowError):
        return datetime.now(timezone.utc).isoformat()


def _news_fallback_image(text: str, index: int) -> str:
    if re.search(r"esport|tournament|arena|championship|league|cup", text, re.IGNORECASE):
        return "/news/esports.jpg"
    if re.search(r"expo|event|summit|conference|festival|showcase", text, re.IGNORECASE):
        return "/news/expo.jpg"
    if re.search(r"studio|indie|developer|unity|unreal|godot|funding", text, re.IGNORECASE):
        return "/news/indie_dev.jpg"
    return ("/news/esports.jpg", "/news/indie_dev.jpg", "/news/console_mobile.jpg", "/news/expo.jpg")[index % 4]


def _parse_news_feed(xml: str, feed: dict[str, str]) -> list[dict[str, object]]:
    root = ET.fromstring(xml)
    entries = [node for node in root.iter() if _local_xml_name(node.tag) in {"item", "entry"}]
    stories: list[dict[str, object]] = []
    for entry in entries[:18]:
        title = html.unescape(_xml_child_text(entry, {"title"}))[:180]
        if not title:
            continue
        link = ""
        for child in entry:
            if _local_xml_name(child.tag) == "link":
                link = child.attrib.get("href", "") or "".join(child.itertext()).strip()
                if link:
                    break
        if not _safe_http_url(link):
            continue

        description = _xml_child_text(entry, {"description", "summary", "content"})
        summary = html.unescape(re.sub(r"<[^>]*>", " ", description))
        summary = re.sub(r"\s+", " ", summary).strip()[:260]
        searchable = f"{title} {summary}"
        if feed["source"] in {"TechCabal", "Disrupt Africa"}:
            relevant = re.search(r"game|gaming|esport|studio|console|steam|indie|play|app", searchable, re.IGNORECASE)
        else:
            relevant = re.search(
                r"game|gaming|esport|studio|indie|playstation|xbox|nintendo|steam|unity|unreal|console|developer|kenya|nigeria|africa|ghana|egypt",
                searchable,
                re.IGNORECASE,
            )
        if not relevant:
            continue

        image_url = ""
        for child in entry.iter():
            tag = _local_xml_name(child.tag)
            candidate = child.attrib.get("url", "")
            if tag == "enclosure" and not child.attrib.get("type", "").startswith("image/"):
                continue
            if tag in {"content", "thumbnail", "enclosure"} and _safe_http_url(candidate):
                image_url = candidate
                break
        if not image_url:
            image_match = re.search(r'<img[^>]+src=["\']([^"\']+)["\']', html.unescape(description), re.IGNORECASE)
            candidate = image_match.group(1) if image_match else ""
            if _safe_http_url(candidate):
                image_url = candidate

        published = _news_date(_xml_child_text(entry, {"pubdate", "published", "updated"}))
        identifier = hashlib.sha1(f'{feed["source"]}:{link}'.encode("utf-8")).hexdigest()[:16]
        stories.append({
            "id": identifier,
            "title": title,
            "summary": summary or f'Latest gaming update from {feed["source"]}.',
            "url": link,
            "source": feed["source"],
            "publishedAt": published,
            "region": feed["region"],
            "category": feed["category"],
            "imageUrl": image_url or _news_fallback_image(f"{searchable} {feed['category']}", len(stories)),
        })
    return stories


async def _fetch_news_feed(client: httpx.AsyncClient, feed: dict[str, str]) -> list[dict[str, object]]:
    host = urlparse(feed["url"]).hostname
    if host not in {"news.google.com", "techcabal.com", "disruptafrica.com"}:
        raise ValueError("News feed host is not allowed.")
    response = await client.get(feed["url"])
    response.raise_for_status()
    return _parse_news_feed(response.text[:500_000], feed)


@app.get("/api/news/africa")
async def africa_gaming_news(refresh: bool = False):
    now = time.monotonic()
    cached_at = news_cache.get("cached_at")
    if not refresh and isinstance(cached_at, float) and now - cached_at < NEWS_CACHE_TTL_SECONDS:
        return news_cache["payload"]

    async with httpx.AsyncClient(
        timeout=5.0,
        follow_redirects=False,
        headers={
            "User-Agent": "EXALT-NewsWire/1.0 (+https://exalt.gg)",
            "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9",
        },
    ) as client:
        results = await asyncio.gather(
            *(_fetch_news_feed(client, feed) for feed in NEWS_FEEDS),
            return_exceptions=True,
        )

    items: list[dict[str, object]] = []
    seen_urls: set[str] = set()
    for feed, result in zip(NEWS_FEEDS, results):
        if isinstance(result, Exception):
            logger.warning("Africa news feed %s failed: %s", feed["source"], result)
            continue
        for story in result:
            url = str(story["url"])
            if url not in seen_urls:
                seen_urls.add(url)
                items.append(story)
    items.sort(key=lambda story: str(story["publishedAt"]), reverse=True)

    live = bool(items)
    payload: dict[str, object] = {
        "items": items[:18] if live else NEWS_EDITORIAL,
        "live": live,
        "fetchedAt": datetime.now(timezone.utc).isoformat(),
    }
    if not live:
        payload["warning"] = "Showing curated African gaming highlights while live feeds are temporarily unavailable."
    news_cache.clear()
    news_cache.update({"cached_at": now, "payload": payload})
    return payload


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "storage_configured": bool(os.getenv("S3_ENDPOINT_URL") and os.getenv("S3_BUCKET_NAME")),
        "mode": "free-games-production",
    }


@app.post("/api/verify-link")
async def verify_link(body: VerifyLinkRequest):
    host = assert_public_ip(body.url)
    async with httpx.AsyncClient(timeout=5.0, follow_redirects=False) as client:
        resp = await client.head(body.url, headers={"User-Agent": "EXALT-LinkVerifier/1.0"})
    ctype = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
    disp = (resp.headers.get("content-disposition") or "").lower()
    is_html = ctype in ("text/html", "application/xhtml+xml")
    is_ext = any(body.url.lower().split("?")[0].endswith(ext) for ext in DIRECT_EXTS)
    is_direct = not is_html and (ctype in PKG_MIMES or "attachment" in disp or is_ext)
    return {
        "valid": resp.status_code < 400 and is_direct,
        "host": host,
        "status_code": resp.status_code,
        "content_type": ctype,
        "classification": "webpage" if is_html else "direct_package" if is_direct else "unreachable",
        "is_direct_package": is_direct,
    }
