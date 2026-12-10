import { QR_MAX_VIDEO_BYTES } from '@/services/qrOperator';

export function openOperatorCamera() {
  if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) throw new Error('QR_CAMERA_UNAVAILABLE');
  return navigator.mediaDevices.getUserMedia({ audio: false, video: {
    facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 },
  } });
}

export function releaseOperatorCamera(stream: MediaStream | undefined) {
  stream?.getTracks().forEach(track => track.stop());
}

type NativeDetector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorConstructor = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

export async function qrFrameReader() {
  const Detector = (window as Window & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
  const wanted = ['qr_code', 'code_128'];
  let native: NativeDetector | undefined;
  try {
    if (Detector) {
      const supported = Detector.getSupportedFormats ? await Detector.getSupportedFormats() : undefined;
      const formats = supported ? wanted.filter(format => supported.includes(format)) : wanted;
      if (formats.length) {
        try { native = new Detector({ formats }); }
        catch { /* The format constructor may reject even if listed as supported. */ }
      }
    }
  } catch { /* Native detection is optional. */ }
  let fallback: ((video: HTMLVideoElement) => string[]) | undefined;
  return async (video: HTMLVideoElement): Promise<string[]> => {
    if (native) {
      try { return (await native.detect(video)).map(value => value.rawValue); }
      catch { native = undefined; }
    }
    if (!fallback) {
      const { default: decode } = await import('jsqr');
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('QR_CAMERA_UNAVAILABLE');
      fallback = (source) => {
        const scale = Math.min(1, 960 / Math.max(source.videoWidth, source.videoHeight));
        const width = Math.max(1, Math.round(source.videoWidth * scale));
        const height = Math.max(1, Math.round(source.videoHeight * scale));
        if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
        context.drawImage(source, 0, 0, width, height);
        const image = context.getImageData(0, 0, width, height);
        const code = decode(image.data, width, height, { inversionAttempts: 'attemptBoth' });
        return code ? [code.data] : [];
      };
    }
    return fallback(video);
  };
}

const videoTypes = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
export const QR_MAX_RECORD_MS = 60_000;

export function operatorRecorder(stream: MediaStream, onLimit: () => void) {
  if (typeof MediaRecorder === 'undefined') throw new Error('QR_RECORDER_UNAVAILABLE');
  const mimeType = videoTypes.find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('QR_RECORDER_UNAVAILABLE');
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_500_000 });
  const parts: Blob[] = [];
  let total = 0;
  let invalid = false;
  let cancelled = false;
  let requestedStop = false;
  const stop = () => {
    requestedStop = true;
    if (recorder.state !== 'inactive') recorder.stop();
  };
  const result = new Promise<Blob | null>((resolve) => {
    recorder.ondataavailable = ({ data }) => {
      if (cancelled || invalid || !data.size) return;
      total += data.size;
      if (total > QR_MAX_VIDEO_BYTES) { invalid = true; onLimit(); }
      else parts.push(data);
    };
    recorder.onerror = () => { invalid = true; onLimit(); };
    recorder.onstop = () => {
      releaseOperatorCamera(stream);
      resolve(!requestedStop || cancelled || invalid || !total ? null : new Blob(parts, { type: recorder.mimeType || parts[0]?.type || mimeType }));
    };
  });
  recorder.start(500);
  return { stop, result, cancel() { cancelled = true; stop(); releaseOperatorCamera(stream); } };
}
