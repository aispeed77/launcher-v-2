import type { User } from 'firebase/auth';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import type { StorageReference } from 'firebase/storage';
import { storage } from './firebase.ts';

export type MediaUploadKind = 'image' | 'avatar' | 'trailer';

const IMAGE_MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const VIDEO_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.ogg': 'video/ogg',
};

export async function uploadUserMedia(
  user: User,
  file: File,
  kind: MediaUploadKind,
  onProgress?: (percent: number) => void,
): Promise<string> {
  if (!user.emailVerified) {
    throw new Error('Verify your email address before uploading media.');
  }

  const extension = file.name.match(/\.[^.]+$/)?.[0].toLowerCase() || '';
  const isVideo = kind === 'trailer';
  const contentType = (isVideo ? VIDEO_MIME_TYPES : IMAGE_MIME_TYPES)[extension];
  if (!contentType) {
    throw new Error(isVideo
      ? 'Only MP4, WebM, M4V, or OGG trailers are supported.'
      : 'Only PNG, JPG, WEBP, or GIF images are supported.');
  }

  const maxBytes = isVideo ? 45 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size <= 0 || file.size > maxBytes) {
    throw new Error(isVideo
      ? 'Short trailers must be between 1 byte and 45 MB.'
      : 'Images must be between 1 byte and 10 MB.');
  }

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(user.uid)) {
    throw new Error('The signed-in account has an invalid identifier.');
  }

  const folder = isVideo ? 'trailers' : kind === 'avatar' ? 'avatars' : 'images';
  const objectPath = `uploads/${user.uid}/${folder}/${crypto.randomUUID()}${extension}`;
  const uploadTask = uploadBytesResumable(ref(storage, objectPath), file, {
    contentType,
    cacheControl: 'public,max-age=31536000,immutable',
    customMetadata: { uploadedBy: user.uid },
  });

  const uploadedRef = await new Promise<StorageReference>((resolve, reject) => {
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          onProgress?.(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      reject,
      () => resolve(uploadTask.snapshot.ref),
    );
  });
  return getDownloadURL(uploadedRef);
}
