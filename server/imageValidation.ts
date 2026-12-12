export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const MAX_SERVER_IMAGE_BYTES = 450 * 1024; // 450 KB decoded ceiling (~600 KB base64)
export const MAX_FIRESTORE_SERIALIZED_BYTES = 920_000; // Safe margin below Firestore's 1 MiB (1,048,576 B) doc limit

export class ImageValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function detectImageMimeFromMagicBytes(buffer: Buffer): SupportedImageMime | null {
  if (buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateAndNormalizeImageDataUrl(dataUrl: string): {
  normalizedDataUrl: string;
  detectedMime: SupportedImageMime;
  decodedBytes: number;
} {
  const match = /^data:image\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new ImageValidationError(
      'Evidence image must be a valid base64-encoded JPEG, PNG, or WebP data URL.'
    );
  }

  const base64Payload = match[2].replace(/\s+/g, '');
  if (!base64Payload || base64Payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Payload)) {
    throw new ImageValidationError('Evidence image base64 payload is malformed.');
  }

  const decodedBuffer = Buffer.from(base64Payload, 'base64');
  if (decodedBuffer.length === 0) {
    throw new ImageValidationError('Evidence image payload is empty.');
  }

  if (decodedBuffer.length > MAX_SERVER_IMAGE_BYTES) {
    throw new ImageValidationError(
      `Decoded image size (${Math.round(
        decodedBuffer.length / 1024
      )} KB) exceeds the 450 KB server limit for Firestore MVP compatibility.`
    );
  }

  const detectedMime = detectImageMimeFromMagicBytes(decodedBuffer);
  if (!detectedMime) {
    throw new ImageValidationError(
      'Unsupported or corrupted image file signature. Only verified JPEG, PNG, and WebP images are accepted.'
    );
  }

  const canonicalBase64 = decodedBuffer.toString('base64');
  return {
    normalizedDataUrl: `data:${detectedMime};base64,${canonicalBase64}`,
    detectedMime,
    decodedBytes: decodedBuffer.length,
  };
}
