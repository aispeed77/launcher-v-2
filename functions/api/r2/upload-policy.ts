// Cloudflare Pages Function: /api/r2/upload-policy
// Verifies the caller's Firebase ID token before issuing a scoped Cloudflare R2 PUT URL.
import { presignR2Request } from '../../../shared/r2.ts';

interface Env {
  FIREBASE_WEB_API_KEY: string;
  R2_ACCOUNT_ID: string;
  R2_BUCKET_NAME: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
}

const ALLOWED_EXTENSIONS = ['.exe', '.zip', '.msi', '.7z', '.tgz', '.gz'];
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB
const MAX_UPLOAD_MB = 4096;
const PACKAGE_CONTENT_TYPE = 'application/octet-stream';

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

  const slug = String(body.gameSlug || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
  const fileName = String(body.fileName || '').replace(/[^a-zA-Z0-9._-]/g, '');
  if (!slug || !fileName || fileName.includes('..') || !hasAllowedExt(fileName)) {
    return new Response(JSON.stringify({ error: 'Invalid game slug or unsupported file extension.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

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
      { status: 413, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (!env.R2_ACCOUNT_ID || !env.R2_BUCKET_NAME || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
    return new Response(JSON.stringify({ error: 'Cloudflare R2 upload credentials are not configured.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const uploadId = `pkg_${crypto.randomUUID().replace(/-/g, '')}`;
  const objectKey = `builds/${user.localId}/${slug}/${uploadId}-${fileName}`;
  const uploadUrl = await presignR2Request({
    credentials: {
      accountId: env.R2_ACCOUNT_ID,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
    bucket: env.R2_BUCKET_NAME,
    key: objectKey,
    method: 'PUT',
    expiresSeconds: 900,
    contentType: PACKAGE_CONTENT_TYPE,
  });

  return Response.json({
    uploadId,
    objectKey,
    uploadUrl,
    fileName,
    maxBytes: MAX_UPLOAD_BYTES,
    maxMb: MAX_UPLOAD_MB,
  });
};
