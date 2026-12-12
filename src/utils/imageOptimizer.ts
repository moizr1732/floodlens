export interface OptimizedImageResult {
  dataUrl: string;
  byteSize: number;
  originalByteSize: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
}

const ALLOWED_INPUT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RAW_INPUT_BYTES = 15 * 1024 * 1024; // 15 MB pre-compression safety cap
const MAX_DIMENSION_PX = 1024;
const TARGET_MAX_BYTES = 250 * 1024; // ~100-250 KB target
const HARD_MAX_BYTES = 400 * 1024; // 400 KB hard ceiling

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Could not decode the selected image. Try another JPEG, PNG, or WebP file.'));
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Image compression failed in browser canvas.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode compressed image as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read compressed image data.'));
    reader.readAsDataURL(blob);
  });
}

function renderResizedCanvas(
  img: HTMLImageElement,
  maxDimension: number
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;

  if (naturalW <= 0 || naturalH <= 0) {
    throw new Error('Selected image has invalid dimensions.');
  }

  const scale = Math.min(1, maxDimension / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable in this browser.');
  }

  // Flatten PNG/WebP transparency onto a white background before JPEG encoding
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  return { canvas, width, height };
}

export async function optimizeEvidenceImage(file: File): Promise<OptimizedImageResult> {
  if (!ALLOWED_INPUT_TYPES.has(file.type)) {
    throw new Error('Unsupported file type. Please select a JPEG, PNG, or WebP photograph.');
  }

  if (file.size === 0) {
    throw new Error('The selected image file is empty.');
  }

  if (file.size > MAX_RAW_INPUT_BYTES) {
    throw new Error('Raw image file exceeds 15 MB. Please choose a smaller photograph.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);

    const attempts: Array<{ maxDim: number; qualities: number[] }> = [
      { maxDim: MAX_DIMENSION_PX, qualities: [0.82, 0.72, 0.62, 0.52, 0.42] },
      { maxDim: 768, qualities: [0.58, 0.44] },
    ];

    let bestBlob: Blob | null = null;
    let bestWidth = 0;
    let bestHeight = 0;

    for (const attempt of attempts) {
      const { canvas, width, height } = renderResizedCanvas(img, attempt.maxDim);

      for (const quality of attempt.qualities) {
        const blob = await canvasToJpegBlob(canvas, quality);
        bestBlob = blob;
        bestWidth = width;
        bestHeight = height;

        if (blob.size <= TARGET_MAX_BYTES) {
          const dataUrl = await blobToDataUrl(blob);
          return {
            dataUrl,
            byteSize: blob.size,
            originalByteSize: file.size,
            width,
            height,
            mimeType: 'image/jpeg',
          };
        }
      }

      if (bestBlob && bestBlob.size <= HARD_MAX_BYTES) {
        const dataUrl = await blobToDataUrl(bestBlob);
        return {
          dataUrl,
          byteSize: bestBlob.size,
          originalByteSize: file.size,
          width: bestWidth,
          height: bestHeight,
          mimeType: 'image/jpeg',
        };
      }
    }

    throw new Error(
      `Image could not be compressed below 400 KB (smallest attempt was ${Math.round(
        (bestBlob?.size ?? 0) / 1024
      )} KB). Please try a less dense photograph.`
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
