import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';

function Webcam({ close, take }: { close: () => void; take: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let closed = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach(track => track.stop());
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1600 } } });
        if (closed || !video.current) return stop();
        video.current.srcObject = stream;
        await video.current.play();
        if (!closed) setReady(true);
      } catch (e) {
        stop();
        if (!closed) setError(e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Akses kamera ditolak. Izinkan kamera atau pilih Upload foto.'
          : 'Kamera tidak tersedia. Pilih Upload foto.');
      }
    }
    void start();
    return () => { closed = true; stop(); };
  }, []);

  function capture() {
    const frame = video.current;
    if (!frame || !ready) return;
    const canvas = document.createElement('canvas');
    canvas.width = frame.videoWidth;
    canvas.height = frame.videoHeight;
    const context = canvas.getContext('2d');
    if (!context || !canvas.width || !canvas.height) return setError('Foto tidak dapat diambil.');
    context.drawImage(frame, 0, 0);
    setReady(false);
    canvas.toBlob(blob => {
      if (!video.current) return;
      if (!blob) return setError('Foto tidak dapat diproses.');
      take(new File([blob], 'penyerahan.jpg', { type: blob.type }));
    }, 'image/jpeg', 0.95);
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle>Ambil foto</DialogTitle>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p>
        : <video ref={video} muted playsInline className="max-h-[60vh] w-full rounded-md bg-black" />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>Batal</Button>
        <Button type="button" disabled={!ready || !!error} onClick={capture}><Camera />Potret</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function HandoverPhotoField({ id, selected, disabled, required, onChange }: {
  id: string; selected: boolean; disabled: boolean; required: boolean; onChange: (file: File | null) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const [webcam, setWebcam] = useState(false);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) onChange(file);
  }

  function openCamera() {
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
      camera.current?.click();
    } else {
      setWebcam(true);
    }
  }

  return <div className="flex items-center gap-2">
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" id={id} size="sm" variant="outline" disabled={disabled}>
          <Upload aria-hidden="true" />{selected ? 'Ganti foto' : 'Pilih foto'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={openCamera}><Camera aria-hidden="true" />Ambil foto</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => upload.current?.click()}><Upload aria-hidden="true" />Upload foto</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    {selected && <Button type="button" variant="ghost" size="icon" aria-label="Hapus foto" disabled={disabled}
      onClick={() => onChange(null)}><Trash2 aria-hidden="true" /></Button>}
    <Input ref={camera} type="file" className="hidden" accept="image/*" capture="environment" disabled={disabled} onChange={choose} />
    <Input ref={upload} type="file" className="hidden" accept="image/*" disabled={disabled} aria-required={required} onChange={choose} />
    {webcam && !disabled && <Webcam close={() => setWebcam(false)} take={file => { setWebcam(false); onChange(file); }} />}
  </div>;
}
