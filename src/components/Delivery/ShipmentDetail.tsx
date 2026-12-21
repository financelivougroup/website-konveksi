import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatDisplayDate } from '@/lib/typedDate';
import { deliveryEvidence, type Shipment } from '@/services/delivery';
import type { ShipmentView } from './model';

// Eight body rows reproduce the tall blank table of the printed form. Longer
// shipments simply grow the table and continue on the next A4 page.
const MIN_ROWS = 8;

const DOCUMENT_STYLES = `
.sj-frame{width:100%;max-width:210mm;margin-inline:auto;container-type:inline-size}
.sj-paper{box-sizing:border-box;width:100%;min-height:calc(100cqw * 1.4142857);padding:4.76cqw 2.86cqw 3.81cqw;
  background:#fff;color:#000;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.08),0 12px 32px rgba(0,0,0,.10);
  font-family:Arial,Helvetica,"Liberation Sans",sans-serif;font-size:clamp(9.5px,1.85cqw,11pt);line-height:1.5;
  overflow-wrap:break-word;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sj-paper *{box-sizing:border-box}
.sj-head{display:grid;grid-template-columns:minmax(0,1fr) 17.3em;column-gap:2em;align-items:start;padding-right:.45em}
.sj-identity{min-width:0;padding-top:6.3em}
.sj-title{margin:0;font-family:"Times New Roman",Times,"Liberation Serif",serif;font-size:1.55em;font-weight:700;line-height:1.05;letter-spacing:.005em}
.sj-row{display:flex;align-items:flex-end;gap:.45em;min-width:0}
.sj-title + .sj-row{margin-top:.15em}
.sj-row + .sj-row{margin-top:.55em}
.sj-label{flex:none;line-height:1.2;white-space:nowrap}
.sj-value{flex:1;min-width:0;line-height:1.2;padding-bottom:.12em;border-bottom:.2mm solid #000;overflow-wrap:anywhere}
.sj-row--no .sj-value{flex:0 0 7.3em;white-space:nowrap}
.sj-to{min-width:0}
.sj-date{min-width:12.2em;max-width:100%;padding-bottom:.15em;border-bottom:.2mm solid #000;line-height:1.15;white-space:nowrap}
.sj-to-label{margin-top:.85em;line-height:1.5}
.sj-client{line-height:1.5;overflow-wrap:anywhere}
.sj-address{min-height:4.6em;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere}
.sj-greeting{margin:3.8em 0 0}
.sj-greeting p{margin:0}
.sj-greeting p + p{margin-top:.85em}
.sj-items{width:100%;margin-top:2.3em;border-collapse:collapse;table-layout:fixed;border:.2mm solid #000}
.sj-items col:nth-child(1){width:6.3%}
.sj-items col:nth-child(2){width:49.4%}
.sj-items col:nth-child(3){width:20%}
.sj-items col:nth-child(4){width:24.3%}
.sj-items th,.sj-items td{border-left:.2mm solid #000;border-right:.2mm solid #000;border-top:0}
.sj-items th{height:2.95em;padding:.55em .6em;border-bottom:.7mm solid #000;font-size:1em;font-weight:700;line-height:1.2;text-align:center;vertical-align:middle}
.sj-items td{height:3.1em;padding:.7em .65em;border-bottom:.2mm solid #000;font-size:1em;line-height:1.5;vertical-align:middle}
.sj-items tr:last-child td{border-bottom:0}
.sj-items .sj-center{text-align:center}
.sj-items .sj-empty td{height:3.1em;padding:0;border-bottom:0}
.sj-sign{display:flex;justify-content:space-between;align-items:flex-start;margin-top:4.3em;padding:0 3.8em;break-inside:avoid;page-break-inside:avoid}
.sj-sign > div{width:14.5em;text-align:center}
.sj-sign-label{line-height:1.5}
.sj-sign-name{margin-top:7.7em;line-height:1.5;white-space:nowrap}
.sj-dotted{display:inline-block;width:13.7em;height:1.1em;border-bottom:.2mm dotted #000;vertical-align:baseline}
.sj-solid{display:inline-block;min-width:13.5em;padding:0 .25em;border-bottom:.2mm solid #000;line-height:1.35;white-space:nowrap}
@container (max-width:520px){
  .sj-head{grid-template-columns:minmax(0,1fr);row-gap:1.4em;padding-right:0}
  .sj-identity{padding-top:0}
  .sj-title{font-size:1.8em}
  .sj-row--no .sj-value{flex:1}
  .sj-items col:nth-child(1){width:11%}
  .sj-items col:nth-child(2){width:42%}
  .sj-items col:nth-child(3){width:15%}
  .sj-items col:nth-child(4){width:32%}
  .sj-items th,.sj-items td{padding-left:.3em;padding-right:.3em}
  .sj-sign{padding:0;gap:1em}
  .sj-sign > div{flex:1;width:auto}
  .sj-dotted{width:100%;max-width:12.2em}
  .sj-solid{min-width:0;width:100%;max-width:13.5em}
}
@media print{
  @page{size:A4 portrait;margin:10mm 6mm 8mm}
  html:has([data-delivery-print]),body:has([data-delivery-print]){height:auto !important;min-height:0 !important;margin:0 !important;padding:0 !important;overflow:visible !important;background:#fff !important}
  body:has(> [data-delivery-print]) > :not([data-delivery-print]){display:none !important}
  [data-delivery-print]{display:block !important;position:static !important;margin:0 !important;padding:0 !important;background:#fff !important;color:#000 !important}
  [data-delivery-print] .sj-frame{width:auto !important;max-width:none !important;margin:0 !important;container-type:normal !important}
  [data-delivery-print] .sj-paper{width:auto !important;min-height:0 !important;margin:0 !important;padding:0 !important;border:0 !important;box-shadow:none !important;font-size:11pt !important}
  [data-delivery-print] .sj-head{break-inside:avoid;break-after:avoid;page-break-inside:avoid;page-break-after:avoid}
  [data-delivery-print] .sj-items{break-inside:auto;page-break-inside:auto}
  [data-delivery-print] .sj-items thead{display:table-header-group}
  [data-delivery-print] .sj-items tr{break-inside:avoid;page-break-inside:avoid}
  [data-delivery-print] .sj-sign{break-inside:avoid;page-break-inside:avoid}
}
`;

function itemName(line: ShipmentView['lines'][number]) {
  const variant = [line.color, line.size].filter(Boolean).join(' / ');
  return variant ? `${line.product} (${variant})` : line.product;
}

export function DeliveryDocument({ shipment: s }: { shipment: ShipmentView }) {
  const codes = [...new Set(s.lines.map(line => line.code).filter(Boolean))];
  const emptyRows = Math.max(0, MIN_ROWS - s.lines.length);
  const date = formatDisplayDate(s.date);
  return <div className="sj-frame">
    <style>{DOCUMENT_STYLES}</style>
    <article className="sj-paper" aria-label={`Surat Jalan ${s.number}`}>
      <header className="sj-head">
        <div className="sj-identity">
          <h1 className="sj-title">SURAT JALAN</h1>
          <div className="sj-row sj-row--no">
            <span className="sj-label">No.</span>
            <span className="sj-value">{s.number}</span>
          </div>
          <div className="sj-row sj-row--codes">
            <span className="sj-label">Kode Produksi Konveksi :</span>
            <span className="sj-value">{codes.join(', ')}</span>
          </div>
        </div>
        <div className="sj-to">
          <div className="sj-date">{date}</div>
          <div className="sj-to-label">Kepada Yth :</div>
          <div className="sj-client">{s.client}</div>
          <div className="sj-address">{s.address}</div>
        </div>
      </header>

      <div className="sj-greeting">
        <p>Dengan hormat,</p>
        <p>Mohon diterima barang tersebut di bawah ini.</p>
      </div>

      <table className="sj-items">
        <colgroup>
          <col /><col /><col /><col />
        </colgroup>
        <thead>
          <tr><th>No.</th><th>Nama Barang</th><th>Qty</th><th>Keterangan</th></tr>
        </thead>
        <tbody>
          {s.lines.map((line, index) => <tr key={line.woId}>
            <td className="sj-center">{index + 1}</td>
            <td>{itemName(line)}</td>
            <td className="sj-center">{line.qty}</td>
            <td>{line.note}</td>
          </tr>)}
          {Array.from({ length: emptyRows }, (_, index) => <tr key={`empty-${index}`} className="sj-empty" aria-hidden="true">
            <td /><td /><td /><td />
          </tr>)}
        </tbody>
      </table>

      <footer className="sj-sign">
        <div>
          <div className="sj-sign-label">Yang Menerima,</div>
          <div className="sj-sign-name">( <span className="sj-dotted" /> )</div>
        </div>
        <div>
          <div className="sj-sign-label">Yang Menyerahkan,</div>
          <div className="sj-sign-name">( <span className="sj-solid">{s.sender}</span> )</div>
        </div>
      </footer>
    </article>
  </div>;
}

function Evidence({ id, kind }: { id: Shipment['id']; kind: 'photo' | 'signature' }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const title = kind === 'photo' ? 'Foto penerimaan' : 'Tanda tangan penerima';
  useEffect(() => {
    let active = true;
    void deliveryEvidence(id, kind).then(url => { if (active) setSource(url); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [id, kind]);
  return <figure><figcaption className="mb-1 text-xs font-medium">{title}</figcaption>
    {error ? <p role="alert">{error}</p> : source ? <img className="h-auto max-h-[70vh] max-w-full object-contain" src={source} alt={title} onError={() => setError('Bukti tidak dapat ditampilkan.')} /> : 'Memuat…'}
  </figure>;
}

export function ShipmentDetail({ shipment }: { shipment: ShipmentView }) {
  return <div className="grid min-w-0 gap-4">
    <DeliveryDocument shipment={shipment} />
    {shipment.partialView
      ? <p className="text-xs">Surat jalan gabungan. Buka menu Delivery untuk dokumen lengkap dan penerimaan.</p>
      : <>
        {shipment.receivedDate && <div className="grid gap-4 sm:grid-cols-2"><Evidence id={shipment.id} kind="photo" /><Evidence id={shipment.id} kind="signature" /></div>}
        {createPortal(<div data-delivery-print="" className="hidden">
          <DeliveryDocument shipment={shipment} />
        </div>, document.body)}
      </>}
  </div>;
}
