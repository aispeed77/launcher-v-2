import { exaltApiUrl } from './api.ts';

export function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  // Allow safe same-origin relative media paths (e.g. /api/uploads/media/..., /news/...)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return /^\/[a-zA-Z0-9._\-/?=&%#]+$/.test(trimmed);
  }
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeMediaUrl(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (!isSafeHttpUrl(trimmed)) return '';
    return trimmed.startsWith('/api/uploads/media/') ? exaltApiUrl(trimmed) : trimmed;
  }
  if (!isSafeHttpUrl(trimmed)) return '';
  try {
    const u = new URL(trimmed);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();

    // Convert Google Drive file share links into direct media view URLs
    if (host === 'drive.google.com') {
      const fileMatch = u.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (fileMatch) {
        return `https://drive.google.com/uc?export=view&id=${fileMatch[1]}`;
      }
      const id = u.searchParams.get('id');
      if (id && /^[a-zA-Z0-9_-]+$/.test(id)) {
        return `https://drive.google.com/uc?export=view&id=${id}`;
      }
    }

    // Convert Dropbox share links into raw direct links
    if (host === 'dropbox.com' && (u.searchParams.get('dl') === '0' || !u.searchParams.has('raw'))) {
      u.searchParams.delete('dl');
      u.searchParams.set('raw', '1');
      return u.toString();
    }

    return u.toString();
  } catch {
    return '';
  }
}

export function getVideoEmbedUrl(raw?: string): { kind: 'iframe' | 'video'; src: string } | null {
  const normalized = normalizeMediaUrl(raw);
  if (!normalized) return null;

  // Same-origin uploaded video files (/api/uploads/media/...)
  if (normalized.startsWith('/')) {
    if (/\.(mp4|webm|ogg|m4v)(\?.*)?$/i.test(normalized)) {
      return { kind: 'video', src: normalized };
    }
    return null;
  }

  try {
    const u = new URL(normalized);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();

    // YouTube watch, shorts, live, or embed links
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{6,20}$/.test(v)) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${v}?rel=0&modestbranding=1` };
      }
      const shortMatch = u.pathname.match(/^\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,20})/);
      if (shortMatch) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${shortMatch[1]}?rel=0&modestbranding=1` };
      }
    }
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^[a-zA-Z0-9_-]{6,20}$/.test(id)) {
        return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1` };
      }
    }

    // Vimeo
    if (host === 'vimeo.com') {
      const id = u.pathname.replace(/^\//, '').split('/')[0];
      if (id && /^\d+$/.test(id)) {
        return { kind: 'iframe', src: `https://player.vimeo.com/video/${id}` };
      }
    }

    // Direct video files (including /api/uploads/media/... hosted on our origin)
    if (/\.(mp4|webm|ogg|m4v)(\?.*)?$/i.test(u.pathname)) {
      return { kind: 'video', src: normalized };
    }
  } catch {
    return null;
  }
  return null;
}

export function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
