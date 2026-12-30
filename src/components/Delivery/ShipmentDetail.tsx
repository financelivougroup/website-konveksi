import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { deliveryEvidence, type Shipment, type DeliveryDetails } from '@/services/delivery';
import type { ShipmentView } from './model';

const shipmentDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

const DOCUMENT_STYLES = `
.sj-frame{width:100%;max-width:210mm;margin-inline:auto;container-type:inline-size}
.sj-paper{box-sizing:border-box;width:100%;min-height:calc(100cqw * 1.4142857);padding:9mm 13mm;
  background:#fff;color:#000;box-shadow:0 2px 5px #102b2410,0 9px 26px #102b2410;
  font:14px/1.4 Arial,"Liberation Sans",sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.sj-paper *{box-sizing:border-box}
.sj-title,.sj-sign{display:flex;justify-content:space-between;gap:8px}
.sj-title{align-items:center;padding-inline:.28em}
.sj-title h1{font:normal 3.6em/1 "Times New Roman","Liberation Serif",serif;letter-spacing:normal;margin:0}
.sj-title img{width:24.5%;height:auto;transform:translateY(-.15em)}
.sj-info{display:grid;grid-template-columns:3fr 2fr;gap:1em;min-height:5.75em;margin:4.1em 0 2.9em;padding-inline:.28em}
.sj-paper strong,.sj-info span{display:block}
.sj-paper strong{font-weight:700;margin-bottom:.15em}
.sj-address{white-space:pre-line}
.sj-info div:last-child,.sj-meta div:last-child{text-align:right}
.sj-items{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;font:inherit}
.sj-items + .sj-items{margin-top:2.5em}
.sj-meta{display:grid;grid-template-columns:24% 40% 36%;border-top:1px solid #d9d9d9;padding:1.9em .28em 2.4em;text-align:left}
.sj-meta div:not(:last-child){padding-right:.7em}
.sj-meta strong{margin-bottom:.4em}
.sj-meta em{font-weight:400;font-size:.93em}
.sj-items th,.sj-items td{padding:.25em .28em;text-align:center}
.sj-items thead td{padding:0}
.sj-items th{border-block:1px solid #000;padding-block:.45em;font-weight:700}
.sj-items th:first-child,.sj-items tbody td:first-child{text-align:left}
.sj-items th:last-child,.sj-items tbody td:last-child{text-align:right}
.sj-items tbody td{border-bottom:1px solid #ddd}
.sj-sign{align-items:center;margin:3em 3% .5em;text-align:center}
.sj-sign > div{width:37%}
.sj-sign-name{display:flex;align-items:baseline;gap:.4em;margin-top:5.5em}
.sj-dotted{flex:1;border-bottom:1px dotted #555}
@container (max-width:775px){
  .sj-paper{min-height:0;padding:4.3% 6.2%;font-size:clamp(12px,1.76cqw,14px)}
}
@container (max-width:580px){
  .sj-paper{padding:5% 3.5%;font-size:12px}
  .sj-title h1{font-size:7.3cqw}
  .sj-info{margin:2em 0;grid-template-columns:1.2fr 1fr}
  .sj-meta{grid-template-columns:1fr;gap:.75em;padding-block:1.25em}
  .sj-meta div:last-child{text-align:left}
  .sj-meta strong{margin-bottom:0}
  .sj-sign > div{width:45%}
}
@media print{
  @page{size:A4 portrait;margin:0}
  html:has([data-delivery-print]),body:has([data-delivery-print]){height:auto !important;min-height:0 !important;margin:0 !important;padding:0 !important;overflow:visible !important;background:#fff !important}
  body:has(> [data-delivery-print]) > :not([data-delivery-print]){display:none !important}
  [data-delivery-print]{display:block !important;position:static !important;margin:0 !important;padding:0 !important;background:#fff !important;color:#000 !important}
  [data-delivery-print] .sj-frame{width:auto !important;max-width:none !important;margin:0 !important;container-type:normal !important}
  [data-delivery-print] .sj-paper{width:auto !important;min-height:0 !important;margin:0 !important;padding:9mm 13mm !important;box-decoration-break:clone;-webkit-box-decoration-break:clone;border:0 !important;box-shadow:none !important;font-size:14px !important}
  [data-delivery-print] .sj-head{break-inside:avoid;break-after:avoid;page-break-inside:avoid;page-break-after:avoid}
  [data-delivery-print] .sj-items{break-inside:auto;page-break-inside:auto}
  [data-delivery-print] .sj-items thead{display:table-header-group}
  [data-delivery-print] .sj-items tr{break-inside:avoid;page-break-inside:avoid}
  [data-delivery-print] .sj-sign{break-inside:avoid;break-before:avoid;page-break-inside:avoid}
}
`;

interface DocumentProps {
  shipment: ShipmentView;
  details?: DeliveryDetails;
}

export function DeliveryDocument({ shipment: s, details }: DocumentProps) {
  const orders = new Map<string, ShipmentView['lines']>();
  for (const line of s.lines) {
    const rows = orders.get(line.orderId);
    if (rows) rows.push(line);
    else orders.set(line.orderId, [line]);
  }
  return <div className="sj-frame">
    <style>{DOCUMENT_STYLES}</style>
    <article className="sj-paper" aria-label={`Surat Jalan ${s.number}`}>
      <header className="sj-head">
        <div className="sj-title">
          <h1>DELIVERY NOTE</h1>
          <img src="/livou-group.png" alt="LIVOU group" width="177" height="30" />
        </div>
        <div className="sj-info">
          <div>
            <strong>SHIP TO</strong>
            <span>{s.client}</span>
            {details?.phone && <span>{details.phone}</span>}
            <span className="sj-address">{s.address}</span>
          </div>
          <div>
            <strong>DELIVERY NO</strong>
            <span>{s.number}</span>
            <time className="sj-date" dateTime={s.date}>{shipmentDate.format(new Date(s.date))}</time>
          </div>
        </div>
      </header>

      {[...orders].map(([orderId, lines]) => <table className="sj-items" key={orderId} aria-label={lines[0].code}>
        <thead>
          <tr><td colSpan={3}>
            <div className="sj-meta">
              <div><strong>PRODUCT NAME</strong>{lines[0].product}</div>
              <div><strong>CLIENT REF. NO <em>(if any)</em></strong>{details?.references.get(orderId) || '—'}</div>
              <div><strong>PRODUCTION NO</strong>{lines[0].code}</div>
            </div>
          </td></tr>
          <tr><th>Colour</th><th>Size</th><th>Quantity</th></tr>
        </thead>
        <tbody>
          {lines.map(line => <tr key={line.woId}>
            <td>{line.color}</td><td>{line.size}</td><td>{line.qty} Pcs</td>
          </tr>)}
        </tbody>
      </table>)}

      <footer className="sj-sign">
        <div>
          <div>Yang Menerima,</div>
          <div className="sj-sign-name">( <span className="sj-dotted" /> )</div>
        </div>
        <div>
          <div>Yang Menyerahkan,</div>
          <div className="sj-sign-name">( <span className="sj-dotted" /> )</div>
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

export function ShipmentDetail({ shipment, details }: DocumentProps) {
  return <div className="grid min-w-0 gap-4">
    <DeliveryDocument shipment={shipment} details={details} />
    {shipment.partialView
      ? <p className="text-xs">Surat jalan gabungan. Buka menu Delivery untuk dokumen lengkap dan penerimaan.</p>
      : <>
        {shipment.receivedDate && <div className="grid gap-4 sm:grid-cols-2"><Evidence id={shipment.id} kind="photo" /><Evidence id={shipment.id} kind="signature" /></div>}
        {createPortal(<div data-delivery-print="" className="hidden">
          <DeliveryDocument shipment={shipment} details={details} />
        </div>, document.body)}
      </>}
  </div>;
}