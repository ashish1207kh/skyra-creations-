import { PresignedUploadResponse } from '../types/index';

const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Normalizes mobile browser MIME types (e.g. 'image/jpg' or empty string from Android/WebView pickers)
 * into a canonical MIME accepted by both the client preview and server upload endpoint.
 */
export function resolveImageMimeType(file: File): string {
  const rawType = (file.type || '').toLowerCase().trim();
  if (rawType === 'image/jpg' || rawType === 'image/pjpeg') return 'image/jpeg';
  if ((ALLOWED_IMAGE_MIMES as readonly string[]).includes(rawType)) return rawType;

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  return rawType;
}

export async function uploadFileToR2(
  file: File,
  folder: 'proofs' | 'portfolios' | 'photos' = 'proofs',
  onProgress?: (percent: number) => void
): Promise<string> {
  // 1. Client-side preliminary validation & mobile MIME normalization
  const cleanMime = resolveImageMimeType(file);
  if (!(ALLOWED_IMAGE_MIMES as readonly string[]).includes(cleanMime)) {
    throw new Error('Invalid file type. Only JPG, PNG, and WebP images are accepted.');
  }

  if (file.size > 10 * 1024 * 1024) {
    throw new Error('File size exceeds the 10 MB maximum limit.');
  }

  // 2. Request short-lived presigned upload URL from Vercel Serverless API
  const presignRes = await fetch('/api/storage/presigned-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileName: file.name || `upload.${cleanMime.split('/')[1] || 'jpg'}`,
      mimeType: cleanMime,
      fileSizeBytes: file.size,
      folder,
    }),
  });

  if (!presignRes.ok) {
    const errData = await presignRes.json().catch(() => ({}));
    throw new Error(errData.detail || 'Failed to authorize file upload.');
  }

  const resData = await presignRes.json().catch(() => null);
  const upload_url = resData?.upload_url || resData?.uploadUrl;
  const object_key = resData?.object_key || resData?.objectKey;

  if (!upload_url || typeof upload_url !== 'string' || !object_key) {
    throw new Error('Server returned an invalid storage upload response.');
  }

  // 3. Upload binary directly to secure storage (Cloudflare R2 or direct MongoDB Atlas storage)
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', upload_url, true);
    xhr.setRequestHeader('Content-Type', cleanMime);

    if (xhr.upload && onProgress) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percent = Math.round((event.loaded / event.total) * 100);
          onProgress(percent);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        if (onProgress) onProgress(100);
        resolve(object_key);
      } else {
        reject(new Error(`File upload failed with status ${xhr.status}.`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error occurred during file upload. Please check your connection and retry.'));
    };

    xhr.send(file);
  });
}
