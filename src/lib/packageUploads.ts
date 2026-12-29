import { sha256 } from '@noble/hashes/sha2.js';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from './firebase.ts';
import { exaltR2ApiUrl } from './api.ts';

const MAX_PACKAGE_BYTES = 4 * 1024 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.exe', '.zip', '.msi', '.7z', '.tgz', '.gz'];

interface UploadPolicyResponse {
  uploadId?: string;
  objectKey?: string;
  uploadUrl?: string;
  fileName?: string;
  error?: string;
  detail?: string;
}

interface PackageUploadResult {
  uploadId: string;
  fileName: string;
  fileFormat: string;
  fileSizeMb: number;
  sha256: string;
  downloadPath: string;
}

function getPackageExtension(fileName: string): string | undefined {
  const lower = fileName.toLowerCase();
  return ALLOWED_EXTENSIONS.find((extension) => lower.endsWith(extension));
}

async function calculateSha256(file: File, onProgress?: (percent: number) => void): Promise<string> {
  const reader = file.stream().getReader();
  const hash = sha256.create();
  let bytesRead = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      bytesRead += value.byteLength;
      onProgress?.(Math.round((bytesRead / file.size) * 5));
    }
  } finally {
    reader.releaseLock();
  }
  return Array.from(hash.digest(), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function putFileToR2(uploadUrl: string, file: File, onProgress?: (percent: number) => void): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress?.(5 + Math.round((event.loaded / event.total) * 95));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Cloudflare R2 upload failed (HTTP ${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error('Network error while uploading the package to Cloudflare R2.'));
    xhr.onabort = () => reject(new Error('Cloudflare R2 upload was cancelled.'));
    xhr.send(file);
  });
}

export async function uploadGamePackage(
  user: User,
  file: File,
  gameSlug: string,
  onProgress?: (percent: number) => void,
): Promise<PackageUploadResult> {
  if (!user.emailVerified) {
    throw new Error('Verify your email address before uploading build files.');
  }
  const extension = getPackageExtension(file.name);
  if (!extension) {
    throw new Error('Only .exe, .zip, .msi, .7z, .tgz, or .gz build files are accepted.');
  }
  if (file.size <= 0 || file.size > MAX_PACKAGE_BYTES) {
    throw new Error('Build files must be between 1 byte and 4 GB.');
  }

  const cleanSlug = gameSlug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'exalt-game';
  const cleanFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || `build${extension}`;
  const sha256Hex = await calculateSha256(file, onProgress);
  const idToken = await user.getIdToken();
  const policyResponse = await fetch(exaltR2ApiUrl('/api/r2/upload-policy'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      gameSlug: cleanSlug,
      fileName: cleanFileName,
      fileSizeBytes: file.size,
    }),
  });

  let policy: UploadPolicyResponse;
  try {
    policy = await policyResponse.json() as UploadPolicyResponse;
  } catch {
    throw new Error(`Cloudflare R2 upload authorization returned an invalid response (HTTP ${policyResponse.status}).`);
  }
  if (!policyResponse.ok || !policy.uploadId || !policy.objectKey || !policy.uploadUrl || !policy.fileName) {
    throw new Error(policy.error || policy.detail || `Cloudflare R2 upload authorization failed (HTTP ${policyResponse.status}).`);
  }

  await putFileToR2(policy.uploadUrl, file, onProgress);

  try {
    await setDoc(doc(db, 'uploadedPackages', policy.uploadId), {
      ownerUid: user.uid,
      objectKey: policy.objectKey,
      originalName: policy.fileName,
      fileFormat: extension,
      fileSizeBytes: file.size,
      sha256: sha256Hex,
      createdAt: serverTimestamp(),
    });
  } catch {
    throw new Error('The build reached Cloudflare R2, but EXALT could not save its download record. Contact support before retrying.');
  }

  onProgress?.(100);
  return {
    uploadId: policy.uploadId,
    fileName: policy.fileName,
    fileFormat: extension,
    fileSizeMb: Math.max(0.1, Number((file.size / (1024 * 1024)).toFixed(2))),
    sha256: sha256Hex,
    downloadPath: `/api/games/${encodeURIComponent(policy.uploadId)}/download`,
  };
}
