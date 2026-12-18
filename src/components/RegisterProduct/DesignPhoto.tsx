import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { CirclePlay, ImageOff, LoaderCircle } from 'lucide-react';
import { loadPhoto, listPhotos } from '@/services/designRegister';
import type { Design, Photo, Stroke } from '@/lib/designRegister';
import { paint } from './photos';

type Pen = { tool: Stroke['tool']; color: string; commit: (stroke: Stroke) => void };
export function DesignPhoto({
  photo,
  cover = false,
  pen,
  onImage,
}: {
  photo: Photo;
  cover?: boolean;
  pen?: Pen;
  onImage?: (id: string) => void;
}) {
  const [url, setUrl] = useState(photo.dataUrl);
  const [size, setSize] = useState<{ width: number; height: number }>();
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef<Stroke | null>(null);
  useEffect(() => {
    if (photo.dataUrl) return;
    let live = true;
    loadPhoto(photo.id)
      .then((data) => {
        if (live) setUrl(data);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [photo.id, photo.dataUrl]);
  useEffect(() => {
    if (size && canvas.current) paint(canvas.current, photo.drawing);
  }, [size, photo.drawing]);
  function draw(e: PointerEvent<HTMLCanvasElement>) {
    const node = e.currentTarget;
    if (!pen || !e.isPrimary) return;
    if (e.type === 'pointerdown') {
      node.setPointerCapture(e.pointerId);
      active.current = { tool: pen.tool, color: pen.color, points: [] };
    }
    const stroke = active.current;
    if (!stroke || !node.hasPointerCapture(e.pointerId)) return;
    const box = node.getBoundingClientRect();
    const norm = (x: number) => Math.max(0, Math.min(10000, Math.round(x * 10000)));
    stroke.points.push([norm((e.clientX - box.left) / box.width), norm((e.clientY - box.top) / box.height)]);
    paint(node, [...photo.drawing, stroke]);
    if (e.type === 'pointerup') {
      active.current = null;
      pen.commit(stroke);
    }
  }
  if (failed) return <span className="text-xs">Media gagal dimuat</span>;
  if (!url) return <LoaderCircle className="animate-spin" />;
  const fit = cover ? 'object-cover' : 'object-contain';
  if (url.startsWith('data:video/')) {
    return (
      <span className={cover ? 'absolute inset-0' : 'flex size-full items-center justify-center'}>
        <video
          aria-label={photo.name}
          controls={!cover}
          muted={cover}
          playsInline
          preload="metadata"
          className={`size-full ${fit} ${cover ? 'pointer-events-none' : ''}`}
          src={url}
          onError={() => setFailed(true)}
        />
        {cover && (
          <CirclePlay className="absolute left-1/2 top-1/2 !size-6 -translate-x-1/2 -translate-y-1/2 text-white drop-shadow" />
        )}
      </span>
    );
  }
  return (
    <span className={cover ? 'absolute inset-0' : 'relative block max-h-full max-w-full'}>
      <img
        className={
          cover ? 'size-full object-cover' : 'block max-h-[var(--photo-height)] max-w-full object-contain'
        }
        src={url}
        alt={photo.name}
        draggable={false}
        onError={() => setFailed(true)}
        onLoad={({ currentTarget: image }) => {
          setSize({ width: image.naturalWidth, height: image.naturalHeight });
          onImage?.(photo.id);
        }}
      />
      {size && (pen || photo.drawing.length > 0) && (
        <canvas
          ref={canvas}
          width={size.width}
          height={size.height}
          className={`absolute inset-0 size-full ${fit} ${pen ? 'touch-none cursor-crosshair' : 'pointer-events-none'}`}
          onPointerDown={draw}
          onPointerMove={draw}
          onPointerUp={draw}
          onPointerCancel={(e) => {
            active.current = null;
            paint(e.currentTarget, photo.drawing);
          }}
        />
      )}
    </span>
  );
}

export function DesignCover({ row }: { row: Design }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [photo, setPhoto] = useState<Photo>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!row.coverId || !ref.current) return;
    let live = true;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      listPhotos(row.id)
        .then((photos) => {
          if (live) setPhoto(photos.find((p) => p.id === row.coverId));
        })
        .catch(() => {
          if (live) setFailed(true);
        });
    });
    observer.observe(ref.current);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [row.coverId, row.id]);
  return (
    <span ref={ref} className="absolute inset-0 grid place-items-center bg-muted text-muted-foreground">
      {photo ? (
        <DesignPhoto photo={photo} cover />
      ) : (
        <ImageOff aria-label={failed ? 'Media gagal dimuat' : 'Tanpa media'} className="!size-6" />
      )}
    </span>
  );
}
