import fs from 'node:fs/promises';
import path from 'node:path';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface SaveImageResult {
  url: string;
  byteLength: number;
}

/**
 * Decodes a base64 or data-URI image payload and writes it under `pbackend/public/<folder>/`.
 * Returns the public `/static/<folder>/<filename>` path, or throws an error with `statusCode`.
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

  const targetDir = path.join(process.cwd(), 'public', folder);
  await fs.mkdir(targetDir, { recursive: true });

  const prefix = folder === 'avatars' ? 'avatar' : folder === 'support' ? 'support' : 'post';
  const filename = `${prefix}_${ownerId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  await fs.writeFile(path.join(targetDir, filename), buffer);

  return {
    url: `/static/${folder}/${filename}`,
    byteLength: buffer.length,
  };
};

/**
 * Safely deletes a previously uploaded local `/static/<folder>/...` asset from disk.
 */
export const removeLocalStaticFile = async (
  staticUrl: string | undefined,
  folder: 'avatars' | 'support' | 'community'
): Promise<void> => {
  const prefix = `/static/${folder}/`;
  if (!staticUrl || !staticUrl.startsWith(prefix)) return;
  try {
    const filename = path.basename(staticUrl);
    await fs.unlink(path.join(process.cwd(), 'public', folder, filename));
  } catch {
    // Ignore missing file errors
  }
};
