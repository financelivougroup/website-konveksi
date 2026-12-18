import { randomUuid } from '@/lib/utils';
import { checkFiles, type Photo, type Stroke } from '@/lib/designRegister';

export async function appendMedia(current: Photo[], files: File[]) {
  checkFiles(files, current.length);
  const next = [...current];
  for (const file of files) {
    try {
      if (file.type.startsWith('image/')) {
        const image = await createImageBitmap(file);
        image.close();
      } else {
        const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
        const signature = file.type === 'video/webm' ? [26, 69, 223, 163] : [102, 116, 121, 112];
        const offset = file.type === 'video/webm' ? 0 : 4;
        if (bytes.length < 12 || signature.some((value, i) => bytes[offset + i] !== value)) throw new Error();
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reader.onabort = () => reject();
        reader.readAsDataURL(file);
      });
      next.push({ id: randomUuid(), name: file.name.slice(0, 255), drawing: [], dataUrl });
    } catch {
      throw new Error(`Media tidak valid: ${file.name}`);
    }
  }
  return next;
}

// Only erase on the transparent annotation layer, never the underlying photo.
export function paint(canvas: HTMLCanvasElement, drawing: Stroke[]) {
  const ctx = canvas.getContext('2d')!;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const { tool, color, points } of drawing) {
    ctx.globalCompositeOperation = tool === 'eraser' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(width, height) * (tool === 'eraser' ? 0.038 : 0.006);
    ctx.beginPath();
    ctx.moveTo((points[0][0] * width) / 10000, (points[0][1] * height) / 10000);
    for (const [x, y] of points) ctx.lineTo((x * width) / 10000, (y * height) / 10000);
    ctx.stroke();
  }
}
