import { AwsClient } from 'aws4fetch';

export interface R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
}

interface PresignR2Request {
  credentials: R2Credentials;
  bucket: string;
  key: string;
  method: 'GET' | 'HEAD' | 'PUT';
  expiresSeconds: number;
  contentType?: string;
  query?: Record<string, string>;
}

export async function presignR2Request({
  credentials,
  bucket,
  key,
  method,
  expiresSeconds,
  contentType,
  query,
}: PresignR2Request): Promise<string> {
  const client = new AwsClient({
    accessKeyId: credentials.accessKeyId,
    secretAccessKey: credentials.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const url = new URL(
    `https://${credentials.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(bucket)}/${encodedKey}`,
  );
  url.searchParams.set('X-Amz-Expires', String(expiresSeconds));
  for (const [name, value] of Object.entries(query || {})) {
    url.searchParams.set(name, value);
  }

  const request = new Request(url, {
    method,
    headers: contentType ? { 'Content-Type': contentType } : undefined,
  });
  const signed = await client.sign(request, {
    aws: { signQuery: true, allHeaders: Boolean(contentType) },
  });
  return signed.url.toString();
}
