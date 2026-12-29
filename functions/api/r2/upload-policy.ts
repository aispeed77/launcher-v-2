// Cloudflare Pages Function: /api/r2/upload-policy
// Verifies the caller's Firebase ID token before issuing a scoped Cloudflare R2 object key.
// Large game builds upload directly to R2 via presigned S3 URLs rather than proxying through the API.

interface Env {
  FIREBASE_WEB_API_KEY: string;
  R2_PUBLIC_DOMAIN?: string;
}

const ALLOWED_EXTENSIONS = ['.zip', '.exe', '.msi', '.7z', '.tar.gz', '.png', '.jpg', '.jpeg', '.webp'];
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB
const MAX_UPLOAD_MB = 4096;

function hasAllowedExt(key: string): boolean {
  const lower = key.toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export const onRequestPost = async (context: { request: Request; env: Env }) => {
  const { request, env } = context;
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Missing Firebase ID token.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!env.FIREBASE_WEB_API_KEY) {
    return new Response(JSON.stringify({ error: 'FIREBASE_WEB_API_KEY is not configured.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Verify Firebase ID token via Firebase Auth lookup API
  const verifyResp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  if (!verifyResp.ok) {
    return new Response(JSON.stringify({ error: 'Invalid or expired Firebase session.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  const lookup = (await verifyResp.json()) as { users?: Array<{ localId: string; emailVerified?: boolean }> };
  const user = lookup.users?.[0];
  if (!user?.localId) {
    return new Response(JSON.stringify({ error: 'Unable to verify Firebase user.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (!user.emailVerified) {
    return new Response(JSON.stringify({ error: 'Please verify your email address before uploading builds.' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: { gameSlug?: string; fileName?: string; fileSizeBytes?: number } = {};
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const slug = String(body.gameSlug || '').toLowerCase().replace(/[^a-z0-9-_]/g, '');
  const fileName = String(body.fileName || '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!slug || !fileName || fileName.includes('..') || !hasAllowedExt(fileName)) {
    return new Response(JSON.stringify({ error: 'Invalid game slug or unsupported file extension.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (body.fileSizeBytes !== undefined) {
    const size = Number(body.fileSizeBytes);
    if (!Number.isFinite(size) || size <= 0) {
      return new Response(JSON.stringify({ error: 'Invalid fileSizeBytes value.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (size > MAX_UPLOAD_BYTES) {
      return new Response(
        JSON.stringify({ error: 'Maximum upload size is 4 GB (4,096 MB). Use an external download link for larger builds.' }),
        {
          status: 413,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }
  }

  const objectKey = `builds/${user.localId}/${slug}/${Date.now()}-${fileName}`;
  const publicBase = (env.R2_PUBLIC_DOMAIN || '').replace(/\/+$/, '');

  return new Response(
    JSON.stringify({
      objectKey,
      publicUrl: publicBase ? `${publicBase}/${objectKey}` : null,
      maxBytes: MAX_UPLOAD_BYTES,
      maxMb: MAX_UPLOAD_MB,
      instructions:
        'Use S3-compatible presigned PUT (AWS Signature V4 with R2 credentials kept strictly server-side) to upload directly to Cloudflare R2 (max 4 GB per build).',
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
};
