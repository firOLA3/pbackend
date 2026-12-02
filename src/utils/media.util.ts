import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ENV } from '../config/env.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export interface SaveImageResult {
  url: string;
  byteLength: number;
}

export const hasSignedCloudinaryConfig = (): boolean =>
  Boolean(ENV.CLOUDINARY_CLOUD_NAME && ENV.CLOUDINARY_API_KEY && ENV.CLOUDINARY_API_SECRET);

export const hasUnsignedCloudinaryConfig = (): boolean =>
  Boolean(ENV.CLOUDINARY_CLOUD_NAME && ENV.CLOUDINARY_UPLOAD_PRESET);

export const isCloudinaryConfigured = (): boolean =>
  ENV.NODE_ENV !== 'test' && (hasSignedCloudinaryConfig() || hasUnsignedCloudinaryConfig());

const signCloudinaryParams = (params: Record<string, string | number>): string => {
  const sortedQuery = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto
    .createHash('sha1')
    .update(`${sortedQuery}${ENV.CLOUDINARY_API_SECRET}`)
    .digest('hex');
};

const postCloudinaryUpload = async (form: FormData): Promise<string> => {
  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(ENV.CLOUDINARY_CLOUD_NAME)}/image/upload`,
    {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15000),
    }
  );

  const body = (await response.json().catch(() => null)) as {
    secure_url?: string;
    error?: { message?: string };
  } | null;

  if (!response.ok || !body?.secure_url) {
    const err = new Error(
      body?.error?.message || `Cloudinary upload failed with HTTP ${response.status}`
    );
    (err as any).statusCode = response.status === 403 ? 502 : response.status;
    (err as any).cloudinaryStatus = response.status;
    throw err;
  }

  return body.secure_url;
};

const uploadToCloudinary = async (params: {
  dataUri: string;
  folder: 'avatars' | 'support' | 'community';
  publicId: string;
}): Promise<string> => {
  const cloudFolder = `pulsefit/${params.folder}`;

  if (hasSignedCloudinaryConfig()) {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCloudinaryParams({
      folder: cloudFolder,
      public_id: params.publicId,
      timestamp,
    });

    const signedForm = new FormData();
    signedForm.append('file', params.dataUri);
    signedForm.append('api_key', ENV.CLOUDINARY_API_KEY);
    signedForm.append('folder', cloudFolder);
    signedForm.append('public_id', params.publicId);
    signedForm.append('timestamp', String(timestamp));
    signedForm.append('signature', signature);

    try {
      return await postCloudinaryUpload(signedForm);
    } catch (err: any) {
      if (!hasUnsignedCloudinaryConfig()) {
        throw err;
      }
      console.warn(
        `⚠️ Signed Cloudinary upload failed (${err?.message || 'error'}); retrying with upload preset...`
      );
    }
  }

  if (hasUnsignedCloudinaryConfig()) {
    const unsignedForm = new FormData();
    unsignedForm.append('file', params.dataUri);
    unsignedForm.append('upload_preset', ENV.CLOUDINARY_UPLOAD_PRESET);
    unsignedForm.append('folder', cloudFolder);
    unsignedForm.append('public_id', params.publicId);
    return await postCloudinaryUpload(unsignedForm);
  }

  throw new Error('Cloudinary is not configured.');
};

const destroyFromCloudinary = async (
  imageUrl: string,
  folder: 'avatars' | 'support' | 'community'
): Promise<void> => {
  if (!ENV.CLOUDINARY_CLOUD_NAME || !ENV.CLOUDINARY_API_KEY || !ENV.CLOUDINARY_API_SECRET) {
    return;
  }

  const pattern = new RegExp(
    `/image/upload/(?:[^/]+/)*?(?:v\\d+/)?(pulsefit/${folder}/[^.?#]+)`,
    'i'
  );
  const match = imageUrl.match(pattern);
  if (!match?.[1]) return;

  const publicId = match[1];
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signCloudinaryParams({
    invalidate: 'true',
    public_id: publicId,
    timestamp,
  });

  const form = new FormData();
  form.append('public_id', publicId);
  form.append('invalidate', 'true');
  form.append('api_key', ENV.CLOUDINARY_API_KEY);
  form.append('timestamp', String(timestamp));
  form.append('signature', signature);

  await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(ENV.CLOUDINARY_CLOUD_NAME)}/image/destroy`,
    {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(8000),
    }
  ).catch(() => {});
};

/**
 * Decodes and validates a base64/data-URI image payload, then uploads to Cloudinary when configured
 * or falls back to local `pbackend/public/<folder>/` static storage.
 */
export const saveBase64ImageFile = async (
  rawImage: string,
  mimeTypeInput: string | undefined,
  folder: 'avatars' | 'support' | 'community',
  ownerId = 'anon'
): Promise<SaveImageResult> => {
  let mimeType = (mimeTypeInput || '').toLowerCase().trim();
  let base64Payload = rawImage.trim();

  const dataUriMatch = base64Payload.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (dataUriMatch) {
    mimeType = dataUriMatch[1].toLowerCase();
    base64Payload = dataUriMatch[2];
  }

  const ext = MIME_TO_EXT[mimeType || 'image/jpeg'];
  if (!ext) {
    const err = new Error('Unsupported image format. Please choose a JPEG, PNG, or WebP image.');
    (err as any).statusCode = 400;
    throw err;
  }

  const normalizedBase64 = base64Payload.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(normalizedBase64)) {
    const err = new Error('Invalid image encoding.');
    (err as any).statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(normalizedBase64, 'base64');
  if (buffer.length === 0) {
    const err = new Error('Image payload is empty.');
    (err as any).statusCode = 400;
    throw err;
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('Image exceeds the 5 MB size limit. Please select a smaller photo.');
    (err as any).statusCode = 400;
    throw err;
  }

  const prefix = folder === 'avatars' ? 'avatar' : folder === 'support' ? 'support' : 'post';
  const baseFilename = `${prefix}_${ownerId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (isCloudinaryConfigured()) {
    const canonicalMime = EXT_TO_MIME[ext] || 'image/jpeg';
    try {
      const secureUrl = await uploadToCloudinary({
        dataUri: `data:${canonicalMime};base64,${normalizedBase64}`,
        folder,
        publicId: baseFilename,
      });
      return {
        url: secureUrl,
        byteLength: buffer.length,
      };
    } catch (err: any) {
      if (ENV.NODE_ENV === 'production') {
        throw err;
      }
      console.warn(
        `⚠️ Cloudinary upload failed (${err?.message || 'unknown error'}); falling back to local static storage for development.`
      );
    }
  }

  const targetDir = path.join(process.cwd(), 'public', folder);
  await fs.mkdir(targetDir, { recursive: true });

  const filename = `${baseFilename}.${ext}`;
  await fs.writeFile(path.join(targetDir, filename), buffer);

  return {
    url: `/static/${folder}/${filename}`,
    byteLength: buffer.length,
  };
};

/**
 * Safely deletes a previously uploaded image from local disk or Cloudinary.
 */
export const removeLocalStaticFile = async (
  staticUrl: string | undefined,
  folder: 'avatars' | 'support' | 'community'
): Promise<void> => {
  if (!staticUrl) return;

  const prefix = `/static/${folder}/`;
  if (staticUrl.startsWith(prefix)) {
    try {
      const filename = path.basename(staticUrl);
      await fs.unlink(path.join(process.cwd(), 'public', folder, filename));
    } catch {
      // Ignore missing files
    }
    return;
  }

  if (staticUrl.startsWith('https://res.cloudinary.com/')) {
    await destroyFromCloudinary(staticUrl, folder);
  }
};
