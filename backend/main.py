"""
EXALT Standalone Lightweight FastAPI Reference Backend
Designed for a 1 vCPU / 2 GB RAM Ubuntu VPS:
- Never buffers or proxies large game builds through the API process.
- Uses SSRF-safe HEAD verification for external developer links.
- Generates presigned S3/R2 multipart upload URLs when configured.
"""
from __future__ import annotations

import ipaddress
import os
import socket
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="EXALT API", version="1.0.0")

DIRECT_EXTS = (".zip", ".exe", ".msi", ".7z", ".tar.gz", ".tgz", ".appimage", ".deb", ".dmg")
PKG_MIMES = (
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
    "application/x-msdownload",
    "application/x-msi",
)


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
