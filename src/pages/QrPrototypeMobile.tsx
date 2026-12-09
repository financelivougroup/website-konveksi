import { useEffect, useState, useSyncExternalStore } from 'react';
import { Barcode, Check, ChevronDown, Play, ScanLine, Shirt, Square } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  expectedQrTailor, getQrPrototypeSnapshot, publishQrPrototype, qrProductScanIssue, qrPrototypeOrder,
  qrPrototypeProducts, qrPrototypeStageLabels as stages, qrPrototypeTailors, qrTailorScanIssue, saveQrPrototype, subscribeQrPrototype,
  type QrPrototypeClip, type QrStage, type QrTailorId,
} from './qrPrototypeMobileState';

const stepNames = ['Pilih form', 'Scan barcode produk', 'Scan barcode penjahit', 'Siap rekam', 'Sedang merekam', 'Tersimpan di cloud'] as const;
const tailorIds = Object.keys(qrPrototypeTailors) as QrTailorId[];
const exampleSerial = 'G0005-007';
const retentionDays = 90;
const stationAccent = {
  sewing: 'border-orange-600 text-orange-800 hover:border-orange-800 hover:text-orange-800 focus-visible:ring-orange-700',
  kancing: 'border-violet-600 text-violet-800 hover:border-violet-800 hover:text-violet-800 focus-visible:ring-violet-700',
  finishing: 'border-emerald-600 text-emerald-800 hover:border-emerald-800 hover:text-emerald-800 focus-visible:ring-emerald-700',
};
const whiteControl = 'border border-slate-300 bg-white text-slate-950 hover:border-slate-500 hover:bg-white hover:text-slate-950 focus-visible:ring-slate-600 disabled:border-slate-200 disabled:text-slate-600 disabled:opacity-100';
const primary = 'min-h-12 w-full whitespace-normal rounded-xl text-base font-bold';
const productOptions = qrPrototypeProducts.map((code) => ({ code, text: code }));
const tailorOptions = tailorIds.map((code) => ({ code, text: `${code} · ${qrPrototypeTailors[code].name}` }));
const clipTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function Choice({ id, label, value, options, onChange }: { id: string; label: string; value: string; options: { code: string; text: string }[]; onChange: (value: string) => void }) {
  return <div className="min-w-0 space-y-1.5">
    <Label htmlFor={id}>{label}</Label>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full border-slate-300 bg-white text-slate-950 focus:ring-slate-600"><SelectValue /></SelectTrigger>
      <SelectContent className="border-slate-300 bg-white text-slate-950">{options.map(({ code, text }) => <SelectItem key={code} value={code} className="focus:bg-white focus:text-slate-950 focus:ring-1 focus:ring-inset focus:ring-slate-500">{text}</SelectItem>)}</SelectContent>
    </Select>
  </div>;
}

function TailorAvatar({ tailor, className }: { tailor: QrTailorId; className?: string }) {
  const second = tailor === 'PNJ-02';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="${second ? '#fce0ed' : '#fce6cb'}"/><path d="M16 80c1-18 11-25 24-25s24 7 24 25" fill="${second ? '#dc4b85' : '#ec8238'}"/><path d="M19 47V30a21 21 0 0 1 42 0v17q-4 17-21 17T19 47" fill="#3e2834"/><ellipse cx="40" cy="41" rx="16" ry="20" fill="${second ? '#c68868' : '#e5ad8c'}"/><path d="M22 37q1-24 20-19 13 1 17 20-10-1-20-12-6 9-17 11" fill="#3e2834"/><path d="M36 50q4 4 8 0" stroke="#753929" fill="none" stroke-linecap="round" stroke-width="1.8"/>${second ? '<g fill="none" stroke="#392738" stroke-width="2"><circle cx="32" cy="41" r="6"/><circle cx="48" cy="41" r="6"/><path d="M38 40h4"/></g>' : '<circle cx="33" cy="41" r="1.5"/><circle cx="47" cy="41" r="1.5"/>'}</svg>`;
  return <Avatar className={className}><AvatarImage src={`data:image/svg+xml,${encodeURIComponent(svg)}`} alt="Avatar ilustrasi penjahit demo" /><AvatarFallback className="bg-white">{second ? 'B' : 'A'}</AvatarFallback></Avatar>;
}

function ScanCard({ label, code, active }: { label: string; code: string; active: boolean }) {
  return <div className={cn('relative w-40 rounded-lg border border-slate-200 bg-white px-3 py-1 text-center text-slate-950', active && 'ring-2 ring-amber-500 ring-offset-2 ring-offset-white')}>
    {active && <span aria-hidden="true" className="absolute inset-x-1 top-1/2 h-px bg-red-500 shadow-[0_0_6px_red]" />}
    <p className="text-[11px] font-semibold">{label}</p><Barcode className="mx-auto h-8 w-24" strokeWidth={1.2} aria-hidden="true" /><p className="font-mono text-xs">{code}</p>
  </div>;
}

export function QrPrototypeOperator() {
  const [stage, setStage] = useState<QrStage>('sewing');
  const [step, setStep] = useState(0);
  const [serial, setSerial] = useState(exampleSerial);
  const [tailor, setTailor] = useState<QrTailorId>('PNJ-01');
  const [issue, setIssue] = useState<string>();
  const [startTime, setStartTime] = useState<number>();
  const [seconds, setSeconds] = useState(0);
  // Desktop step links and autoplay are a visual walkthrough, not save paths.
  const [previewStep, setPreviewStep] = useState<number>();
  const [auto, setAuto] = useState(false);
  const snapshot = useSyncExternalStore(subscribeQrPrototype, getQrPrototypeSnapshot);
  const displayStep = previewStep ?? step;
  const preview = previewStep !== undefined;
  const displaySerial = preview ? exampleSerial : serial;
  const displayTailor = preview ? expectedQrTailor(exampleSerial) : tailor;
  const tailorInfo = qrPrototypeTailors[displayTailor];
  const recording = step === 4;
  const byStage = stationAccent[stage];
  const lastRecord = snapshot[serial];

  useEffect(() => {
    if (!recording || startTime === undefined) return;
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - startTime) / 1000)), 250);
    return () => window.clearInterval(timer);
  }, [recording, startTime]);

  useEffect(() => {
    if (!auto || previewStep === undefined) return;
    const timer = window.setTimeout(() => {
      if (previewStep < 5) setPreviewStep(previewStep + 1);
      else setAuto(false);
    }, 1450);
    return () => window.clearTimeout(timer);
  }, [auto, previewStep]);

  function begin(next: QrStage) {
    setStage(next);
    setStep(1);
    setPreviewStep(undefined);
    setAuto(false);
    setSerial(next === 'sewing' || !qrProductScanIssue(exampleSerial, next)
      ? exampleSerial
      : qrPrototypeProducts.find((code) => !qrProductScanIssue(code, next)) ?? 'G0005-001');
    setTailor('PNJ-01');
    setIssue(undefined);
  }

  function move() {
    if (previewStep !== undefined) {
      setAuto(false);
      setPreviewStep(previewStep < 5 ? previewStep + 1 : undefined);
      return;
    }
    setIssue(undefined);
    if (step === 1) {
      const error = qrProductScanIssue(serial, stage);
      if (error) return setIssue(error);
    }
    if (step === 2) {
      const error = qrTailorScanIssue(serial, tailor);
      if (error) return setIssue(error);
    }
    if (step === 3) {
      setStartTime(Date.now());
      setSeconds(0);
    }
    if (step === 4) {
      const error = saveQrPrototype(serial, tailor, stage, Math.max(1, Math.floor((Date.now() - (startTime ?? Date.now())) / 1000)));
      if (error) return setIssue(error);
    }
    if (step === 5) {
      // Labels can be skipped; choose an eligible example, but never mark one scanned.
      const next = qrPrototypeProducts.find((code) => code > serial && !qrProductScanIssue(code, stage)) ?? qrPrototypeProducts.find((code) => !qrProductScanIssue(code, stage));
      if (next) setSerial(next);
      setTailor('PNJ-01');
      setStep(1);
      return;
    }
    setStep(step + 1);
  }

  function backToForms() {
    setPreviewStep(undefined);
    setAuto(false);
    setStep(0);
    setIssue(undefined);
  }

  const scanBadges = <div className="grid grid-cols-2 gap-2 text-center text-xs font-semibold">
    <div className={cn('rounded-lg border bg-white px-2 py-2.5', displayStep > 1 ? 'border-emerald-600 text-emerald-800' : 'border-slate-200 text-slate-600')}>{displayStep > 1 ? `✓ ${displaySerial}` : 'Produk belum discan'}</div>
    <div className={cn('rounded-lg border bg-white px-2 py-2.5', displayStep > 2 ? 'border-emerald-600 text-emerald-800' : 'border-slate-200 text-slate-600')}>{displayStep > 2 ? `✓ ${tailorInfo.name}` : 'Penjahit belum discan'}</div>
  </div>;

  return <div data-qr-operator-layout className="mx-auto grid w-full max-w-[880px] items-start gap-8 bg-white text-slate-950 lg:grid-cols-[minmax(0,1fr)_375px]">
    <aside aria-label="Langkah demo operator" className="hidden space-y-4 rounded-2xl border border-slate-200 bg-white p-5 lg:block">
      <div><h2 className="text-lg font-bold">Mockup HP penjahit / operator</h2><p className="mt-1 text-sm text-slate-600">Tampilan saat operator QC, Kancing, atau Finishing memakai barcode. Coba tombol di layar HP atau pilih langkah untuk melihat contoh.</p></div>
      <div className="grid grid-cols-3 gap-2">
        {(Object.keys(stages) as QrStage[]).map((key) => <Button key={key} disabled={recording} aria-pressed={stage === key} variant="ghost" className={cn(whiteControl, 'h-auto min-h-9 whitespace-normal px-2', stationAccent[key], stage === key && 'border-2')} onClick={() => begin(key)}>{stages[key]}</Button>)}
      </div>
      <ol className="space-y-2">{stepNames.map((name, index) => <li key={name}><Button variant="ghost" disabled={recording} aria-current={displayStep === index ? 'step' : undefined} className={cn(whiteControl, 'h-10 w-full justify-start rounded-lg px-3', displayStep === index && 'border-slate-600 font-semibold')} onClick={() => { setAuto(false); setPreviewStep(index); }}>{index + 1}. {name}</Button></li>)}</ol>
      <Button variant="ghost" disabled={recording} aria-pressed={auto} className={cn(whiteControl, "h-10 w-full justify-start")} onClick={() => { if (auto) setAuto(false); else { setPreviewStep(0); setAuto(true); } }}><Play />{auto ? 'Jeda demo otomatis' : 'Putar demo otomatis'}</Button>
      <p className="text-xs leading-relaxed text-slate-600">Di lapangan HP dipasang di holder atau tripod. Scan lewat kamera HP atau scanner Bluetooth. Demo ini tidak mengakses kamera.</p>
    </aside>
    <section aria-label="Layar operator" data-qr-phone className="mx-auto w-full max-w-[375px] overflow-hidden rounded-2xl border border-slate-200 bg-white lg:rounded-[2.25rem] lg:border-[10px]">
      <div className="lg:min-h-[620px]">
        <header className={cn('border-b bg-white px-5 py-5', displayStep > 0 ? byStage : 'border-slate-200')}>
          <p className="text-sm font-medium text-slate-600">{displayStep === 0 ? 'Stasiun QR' : 'Anda sedang mengisi form'}</p>
          <h2 className="mt-1 text-[clamp(1.7rem,7vw,2.35rem)] font-black leading-none tracking-tight">{displayStep === 0 ? 'Pilih form' : stages[stage].toUpperCase()}</h2>
        </header>
        <div className="space-y-3 p-4">
          {preview && <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs"><span>Pratinjau langkah · tanpa hitungan</span><Button size="sm" variant="ghost" className={whiteControl} onClick={() => { setAuto(false); setPreviewStep(undefined); }}>Kembali ke alur</Button></div>}
          {displayStep === 0 && <><p className="text-sm text-slate-600">Pilih sesuai pekerjaan Anda. Layar scan simulasi langsung terbuka.</p>
            {(Object.keys(stages) as QrStage[]).map((key) => <Button key={key} variant="ghost" className={cn(whiteControl, primary, 'min-h-[76px] border-2 text-xl font-black', stationAccent[key])} onClick={() => begin(key)}>{stages[key].toUpperCase()}</Button>)}
          </>}
          {(displayStep === 1 || displayStep === 2) && <>
            <p className="text-sm text-slate-700">{displayStep === 1 ? 'Arahkan kamera ke barcode produk di hangtag' : 'Sekarang arahkan ke stiker barcode penjahit'}</p>
            <div className="grid justify-items-center gap-3 rounded-xl border border-slate-200 bg-white p-4"><ScanCard label="Produk" code={displaySerial} active={displayStep === 1} /><ScanCard label="Penjahit" code={displayTailor} active={displayStep === 2} /></div>
            {scanBadges}
            {!preview && <details className="rounded-lg border border-slate-200 bg-white p-2 text-xs"><summary className="flex cursor-pointer list-none items-center justify-between">Pilih kode demo lain<ChevronDown className="size-4" /></summary><div className="pt-2">{displayStep === 1 ? <Choice id="qr-operator-product" label="QR produk" value={serial} options={productOptions} onChange={(code) => { setSerial(code); setIssue(undefined); }} /> : <Choice id="qr-operator-tailor" label="QR penjahit" value={tailor} options={tailorOptions} onChange={(code) => { setTailor(code as QrTailorId); setIssue(undefined); }} />}</div></details>}
            <Button variant="ghost" className={cn(whiteControl, primary)} onClick={move}><ScanLine />Simulasikan scan terbaca</Button>
          </>}
          {displayStep === 3 && <>
            <p className="text-sm text-slate-700">Kedua barcode terbaca. Siap merekam.</p>
            <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-center"><TailorAvatar tailor={displayTailor} className="mx-auto mb-2 size-16" /><p className="text-lg font-bold">{tailorInfo.name}</p><p className="text-sm font-semibold">{displaySerial} · {qrPrototypeOrder.product}</p><p className="text-sm text-slate-700">{qrPrototypeOrder.color} / {qrPrototypeOrder.size}</p><p className="pt-1 text-xs text-slate-600">Label produk dibuat {qrPrototypeOrder.labelDate}<br />Label penjahit dibuat {tailorInfo.labelDate}</p></div>
            {scanBadges}
            <Button variant="ghost" className={cn(whiteControl, primary, byStage)} onClick={move}>Mulai rekam</Button>
          </>}
          {displayStep === 4 && <>
            <div className="relative grid min-h-[225px] place-items-center rounded-xl border border-slate-200 bg-white"><span className="absolute left-3 top-3 rounded-md border border-red-500 bg-white px-2 py-1 text-xs font-bold tabular-nums text-red-700">● REC <span aria-label="Durasi rekaman">{clipTime(preview ? 12 : seconds)}</span></span><Shirt className="size-[76px] text-emerald-700" strokeWidth={1.35} aria-hidden="true" /></div>
            <p className="text-sm text-slate-700">Tunjukkan semua sisi: depan, belakang, jahitan, label</p>{scanBadges}
            <Button variant="ghost" className={cn(whiteControl, primary, 'border-red-600 text-red-800 hover:border-red-800 hover:text-red-800 focus-visible:ring-red-700')} onClick={move}><Square className="fill-current" />Stop &amp; simpan</Button>
          </>}
          {displayStep === 5 && <>
            <div className="space-y-2 px-2 pb-4 pt-12 text-center"><span className="mx-auto mb-3 grid size-14 place-items-center rounded-xl border border-emerald-600 bg-white text-emerald-800"><Check className="size-8" aria-hidden="true" /></span><h3 className="text-xl font-bold">Pcs #{Number(displaySerial.split('-').at(-1))} tersimpan</h3><p className="text-sm text-slate-600">Simulasi penyimpanan cloud. Video tidak tersedia setelah lebih dari {retentionDays} hari.</p></div>
            <p role="status" className="rounded-lg border border-emerald-600 bg-white p-2.5 text-center text-sm font-semibold text-emerald-800">{displaySerial} · {preview ? 'Contoh berhasil' : 'Berhasil disimpan · +1 pcs'}</p>
            <Button variant="ghost" className={cn(whiteControl, primary, byStage)} onClick={move}>Scan produk berikutnya</Button>
            {!preview && stage === 'finishing' && lastRecord?.finishing && !lastRecord.published && <Button variant="ghost" className={cn(whiteControl, 'w-full')} onClick={() => publishQrPrototype(serial)}>Terbitkan halaman produk</Button>}
            {!preview && stage === 'finishing' && lastRecord?.published && <p className="text-center text-xs text-emerald-800">Halaman produk terbit</p>}
          </>}
          {!preview && issue && <p role="alert" className="rounded-lg border border-red-600 bg-white p-2.5 text-sm text-red-800">{issue}</p>}
          {!preview && displayStep > 0 && <Button variant="ghost" className={cn(whiteControl, 'w-full')} onClick={backToForms}>{recording ? 'Batalkan rekaman' : 'Kembali ke pilih form'}</Button>}
        </div>
      </div>
    </section>
  </div>;
}

export type QrCustomerScan = { type: 'product'; serial: string } | { type: 'tailor'; tailorId: QrTailorId };

function CustomerClip({ stage, clip, age }: { stage: 'sewing' | 'finishing'; clip: QrPrototypeClip; age: number }) {
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(0);
  const frames = stage === 'sewing' ? ['Tampak depan', 'Detail jahitan', 'Tampak belakang'] : ['Cek tampak depan', 'Periksa kelim', 'Periksa label'];
  const [openedAt] = useState(() => Date.now());
  const elapsed = (openedAt - new Date(clip.savedAt).getTime()) / 86_400_000;
  const expired = (age < 0 ? elapsed : age) > retentionDays;
  const date = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(clip.savedAt)).replaceAll('.', '/');
  useEffect(() => {
    if (!playing || frame >= 2) return;
    const timer = window.setTimeout(() => { setFrame(frame + 1); if (frame === 1) setPlaying(false); }, 1250);
    return () => window.clearTimeout(timer);
  }, [playing, frame]);
  return <section className="space-y-2.5">
    <h3 className="text-sm font-bold">{stage === 'sewing' ? 'Video selesai jahit' : 'Video finishing'}</h3>
    {expired ? <div className="grid aspect-video justify-items-center content-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-center text-sm text-slate-700"><Shirt className="size-9 text-teal-800" aria-hidden="true" /><p className="font-semibold">Ilustrasi foto produk</p><p className="text-xs">Video tidak tersedia setelah lebih dari {retentionDays} hari.</p></div> :
      <Button aria-pressed={playing} aria-label={`${playing ? 'Jeda' : 'Putar'} simulasi ${stages[stage]}`} variant="ghost" className={cn(whiteControl, 'flex aspect-video h-auto w-full flex-col justify-center gap-2 whitespace-normal rounded-xl px-3 text-center text-sm [&_svg]:text-emerald-800')} onClick={() => { if (!playing && frame === 2) setFrame(0); setPlaying(!playing); }}>
        {playing ? <Shirt className="size-9" aria-hidden="true" /> : <Play className="size-5 fill-current" aria-hidden="true" />}
        <span>{playing ? `${frames[frame]} · ${frame + 1}/3` : `Video ${stage === 'sewing' ? 'QC' : 'Finishing'} ${clipTime(clip.durationSeconds)} · ${date}`}</span>
      </Button>}
  </section>;
}

export function QrPrototypeCustomer({ initialScan = { type: 'product', serial: 'G0005-005' } }: { initialScan?: QrCustomerScan }) {
  const records = useSyncExternalStore(subscribeQrPrototype, getQrPrototypeSnapshot);
  const [scan, setScan] = useState(initialScan);
  const [selected, setSelected] = useState('');
  const [productQr, setProductQr] = useState(initialScan.type === 'product' ? initialScan.serial : 'G0005-005');
  const [tailorQr, setTailorQr] = useState<QrTailorId>(initialScan.type === 'tailor' ? initialScan.tailorId : 'PNJ-02');
  const [age, setAge] = useState(-1);
  const matches = scan.type === 'tailor' ? qrPrototypeProducts.filter((code) => records[code]?.published && records[code]?.tailorId === scan.tailorId) : [];
  const serial = scan.type === 'product' ? scan.serial : matches.includes(selected) ? selected : undefined;
  const record = serial ? records[serial] : undefined;
  const tailor = scan.type === 'tailor' ? scan.tailorId : record?.published ? record.tailorId : undefined;
  const tailorInfo = tailor ? qrPrototypeTailors[tailor] : undefined;
  return <div className="mx-auto w-full max-w-[410px] space-y-3 bg-white text-slate-950">
    <section aria-label="Layar pelanggan" data-qr-customer-phone className="overflow-hidden rounded-2xl border border-slate-200 bg-white sm:rounded-[2.25rem] sm:border-[10px]">
      <header className="border-b border-slate-200 bg-white px-[18px] py-4"><p className="text-xs text-slate-600">Konveksi</p><h2 className="mt-1 text-lg font-extrabold tracking-tight">Dicek dan dijahit dengan teliti</h2></header>
      <div className="space-y-5 px-[17px] pb-6 pt-[17px]">
        {tailor && tailorInfo && <div className="flex min-h-[135px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-3"><TailorAvatar tailor={tailor} className="size-16 shrink-0 min-[380px]:size-[76px]" /><div><p className="text-xs text-slate-600">{scan.type === 'tailor' && !serial ? 'Identitas penjahit' : 'Dijahit oleh'}</p><p className="font-bold">{tailorInfo.name}</p><p className="mt-1 text-xs leading-relaxed text-slate-600">Ilustrasi profil penjahit.<br />Label dibuat {tailorInfo.labelDate}</p></div></div>}
        {scan.type === 'tailor' && <div className="space-y-2 text-sm" aria-live="polite">
          {matches.length > 0 ? <Choice id="qr-customer-tailor-item" label="Pilih produk atau scan QR produk" value={selected} options={matches.map((code) => ({ code, text: `${qrPrototypeOrder.product} · ${code}` }))} onChange={setSelected} /> : <p>Scan QR produk untuk melihat detail barang.</p>}
          {!serial && matches.length > 0 && <p className="text-xs text-slate-600">QR penjahit mengenali penjahit, bukan satu produk tertentu.</p>}
        </div>}
        {serial && <div className="space-y-1"><h3 className="text-xl font-black">{qrPrototypeOrder.product}</h3><p className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700"><span className="size-2.5 rounded-full bg-[#73784b]" aria-hidden="true" />{qrPrototypeOrder.color} · Size {qrPrototypeOrder.size} · pcs ke-{Number(serial.split('-').at(-1))}</p><p className="text-xs text-slate-600">{serial} · Label dibuat {qrPrototypeOrder.labelDate}</p></div>}
        {serial && (record?.published && record.finishing ? <><CustomerClip key={`${serial}-sewing-${age}`} stage="sewing" clip={record.sewing} age={age} /><CustomerClip key={`${serial}-finishing-${age}`} stage="finishing" clip={record.finishing} age={age} /></> : <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">Belum terbit. Video tersedia setelah hasil finishing disimpan dan produk diterbitkan.</p>)}
      </div>
    </section>
    <details open className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
      <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">Simulasi scan QR pelanggan<ChevronDown className="size-4" /></summary>
      <div className="grid gap-2"><Choice id="qr-customer-product" label="QR produk" value={productQr} options={productOptions} onChange={setProductQr} /><Button variant="ghost" className={whiteControl} onClick={() => { setScan({ type: 'product', serial: productQr }); setSelected(''); }}>Scan QR produk</Button></div>
      <div className="grid gap-2"><Choice id="qr-customer-tailor" label="QR penjahit" value={tailorQr} options={tailorOptions} onChange={(code) => setTailorQr(code as QrTailorId)} /><Button variant="ghost" className={whiteControl} onClick={() => { setScan({ type: 'tailor', tailorId: tailorQr }); setSelected(''); }}>Scan QR penjahit</Button></div>
      <Choice id="qr-customer-age" label="Umur video (simulasi)" value={String(age)} options={[{ code: '-1', text: 'Tanggal simpan' }, { code: '90', text: '90 hari' }, { code: '91', text: '91 hari' }]} onChange={(code) => setAge(Number(code))} />
    </details>
  </div>;
}
