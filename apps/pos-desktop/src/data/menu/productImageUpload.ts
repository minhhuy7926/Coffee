import { isSafeCustomImageDataUrl } from './imageResolver';

export const MAX_UPLOAD_SOURCE_BYTES = 5 * 1024 * 1024;
export const TARGET_IMAGE_SIZE_PX = 360;

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const ALLOWED_EXTENSION_PATTERN = /\.(jpe?g|png|webp)$/i;

export interface ProcessedProductImage {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Không đọc được nội dung tệp hình ảnh.'));
      }
    };
    reader.onerror = () => reject(new Error('Không thể đọc tệp hình ảnh đã chọn.'));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã định dạng hình ảnh.'));
    img.src = src;
  });
}

function tryCreateSquareCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = TARGET_IMAGE_SIZE_PX;
  canvas.height = TARGET_IMAGE_SIZE_PX;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    return { canvas, ctx };
  } catch {
    return null;
  }
}

export async function readAndCompressProductImage(file: File): Promise<ProcessedProductImage> {
  const mime = file.type.toLowerCase();
  const hasAllowedMime = mime ? ALLOWED_MIME_TYPES.has(mime) : ALLOWED_EXTENSION_PATTERN.test(file.name);
  if (!hasAllowedMime) {
    throw new Error('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.');
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_SOURCE_BYTES) {
    throw new Error('Kích thước ảnh gốc phải nhỏ hơn 5 MB.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const canvasHandle = tryCreateSquareCanvas();

  if (!canvasHandle) {
    if (!isSafeCustomImageDataUrl(rawDataUrl)) {
      throw new Error('Ảnh quá lớn hoặc sai định dạng dữ liệu an toàn.');
    }
    return {
      dataUrl: rawDataUrl,
      width: TARGET_IMAGE_SIZE_PX,
      height: TARGET_IMAGE_SIZE_PX,
    };
  }

  const img = await loadHtmlImage(rawDataUrl);
  const { canvas, ctx } = canvasHandle;
  const srcW = img.naturalWidth || img.width || TARGET_IMAGE_SIZE_PX;
  const srcH = img.naturalHeight || img.height || TARGET_IMAGE_SIZE_PX;
  const side = Math.min(srcW, srcH);
  const offsetX = Math.max(0, (srcW - side) / 2);
  const offsetY = Math.max(0, (srcH - side) / 2);

  ctx.fillStyle = '#FDF8F4';
  ctx.fillRect(0, 0, TARGET_IMAGE_SIZE_PX, TARGET_IMAGE_SIZE_PX);
  ctx.drawImage(
    img,
    offsetX,
    offsetY,
    side,
    side,
    0,
    0,
    TARGET_IMAGE_SIZE_PX,
    TARGET_IMAGE_SIZE_PX,
  );

  let compressed = canvas.toDataURL('image/jpeg', 0.84);
  if (!isSafeCustomImageDataUrl(compressed)) {
    compressed = canvas.toDataURL('image/jpeg', 0.65);
  }
  if (!isSafeCustomImageDataUrl(compressed)) {
    throw new Error('Ảnh sau khi nén vẫn vượt giới hạn lưu trữ an toàn.');
  }

  return {
    dataUrl: compressed,
    width: TARGET_IMAGE_SIZE_PX,
    height: TARGET_IMAGE_SIZE_PX,
  };
}
