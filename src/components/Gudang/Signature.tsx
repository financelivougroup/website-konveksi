import { useRef, type PointerEvent } from 'react';
import { Button } from '@/components/ui/button';

export function Signature({ change, disabled }: { change: (file: File | null) => void; disabled: boolean }) {
  const pad = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<number | null>(null);
  function draw(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || !event.isPrimary) return;
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const x = (event.clientX - rect.left) * canvas.width / rect.width;
    const y = (event.clientY - rect.top) * canvas.height / rect.height;
    if (event.type === 'pointerdown') {
      canvas.setPointerCapture(event.pointerId);
      drawing.current = event.pointerId;
      ctx.beginPath();
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#173953';
      ctx.moveTo(x, y);
    } else if (drawing.current === event.pointerId) {
      ctx.lineTo(x, y);
      ctx.stroke();
      if (event.type !== 'pointermove') {
        drawing.current = null;
        const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0));
        change(new File([bytes], 'tanda-tangan.png', { type: 'image/png' }));
      }
    }
  }
  return <div>
    <div className="flex items-center justify-between text-sm">Tanda tangan penerima (opsional)
      <Button variant="ghost" disabled={disabled} onClick={() => {
        pad.current?.getContext('2d')?.clearRect(0, 0, 800, 250);
        change(null);
      }}>Hapus</Button>
    </div>
    <canvas ref={pad} width={800} height={250} aria-label="Tanda tangan penerima" className="w-full touch-none rounded-lg border bg-white"
      onPointerDown={draw} onPointerMove={draw} onPointerUp={draw} onPointerCancel={draw} />
  </div>;
}
