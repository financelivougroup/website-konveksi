import { warehouseSerial } from '@/lib/warehouseNumber';
import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const qty = z.int().nonnegative();
const identity = { woId:z.string(), orderId:z.string(), code:z.string(), product:z.string(), color:z.string(), size:z.string() };
const line = z.object({ ...identity, address:z.string(), client:z.string(), ordered:qty.nullable().optional(), plan:qty, cutting:qty, sewing:qty, finished:qty,
  delivered:qty, received:qty, available:qty, invoiceQty:qty.nullable(), invoiceStatus:z.string(), paymentStatus:z.string(),
  status:z.enum(['PROGRESS','READY','PARTIAL','DELIVERED','RECEIVED','CLOSED']),reason:z.string().nullable() });
const receipt = z.object({ id:z.string(), date:z.string(), receiver:z.string(),
  lines:z.array(z.object({ woId:z.string(), qty:z.int().positive() })), hasPhoto:z.boolean(), hasSignature:z.boolean() });
const logistics = z.object({number:z.string(),reference:z.string(),amount:z.int().positive(),date:z.iso.date()});
const shipment = z.object({
  bookedBy:z.enum(['KONVEKSI','CLIENT']).nullable(), dispatchedDate:z.iso.date().nullable(),
  hasHandover:z.boolean().optional(), carrier:z.string().nullable(), tracking:z.string().nullable(), logistics:logistics.nullable(),
  id:z.uuid(),number:z.string(),client:z.string(),date:z.iso.date(),sender:z.string(),address:z.string(),
  receiver:z.string().nullable(),receivedDate:z.iso.date().nullable(),
  lines:z.array(z.object({...identity,qty:z.int().positive(),note:z.string(),received:qty.optional()})).min(1),
  receipts:z.array(receipt).optional()});
const snapshot = z.object({lines:z.array(line),shipments:z.array(shipment)});
export type DeliveryLine=z.infer<typeof line>;
export type DeliveryReceipt=z.infer<typeof receipt>;
export type Shipment=z.infer<typeof shipment>;
export type DeliverySnapshot=z.infer<typeof snapshot>;
const errors:Record<string,string>={
  DELIVERY_PROOF:'Unggah bukti penyerahan barang.',
  DELIVERY_TRANSPORT:'Periksa pemesan, tanggal dan nama kurir atau pengambil.',
  DELIVERY_INVOICE:'Periksa nomor, nominal, dan lampiran invoice logistik.',
  DELIVERY_BALANCE:'Jumlah melebihi sisa Finishing. Muat ulang data.', DELIVERY_CLIENT:'Semua barang harus untuk client yang sama.',
  DELIVERY_CLOSED:'Order sudah ditutup.', DELIVERY_RECEIPT:'Penerimaan belum lengkap atau tanggal tidak sesuai.',
  DELIVERY_PENDING:'Masih ada barang yang belum dikirim atau diterima.', DELIVERY_REASON:'Isi alasan selisih sebelum menutup order.',
  DELIVERY_CONFLICT:'Transaksi sudah berubah. Muat ulang sebelum mengulangi.', INVALID_FILE:'Bukti harus berupa JPG, PNG, atau WebP.',
  DELIVERY_INVALID:'Periksa tanggal, jumlah, dan data pengiriman.',FORBIDDEN:'Akses tidak diizinkan.',
};
async function rpc(name:string,args:Record<string,unknown>={}) {
  const {data,error}=await supabase.rpc(name,args);
  if(error)throw new Error(errors[error.message]??(error.code==='42501'?'Akses tidak diizinkan.':'Transaksi Delivery belum terkonfirmasi. Muat ulang data.'));
  return data;
}
function changed(){window.dispatchEvent(new Event('konveksi:delivery-changed'));}
export async function readDelivery():Promise<DeliverySnapshot>{
  const result=snapshot.safeParse(await rpc('delivery_read'));
  if(!result.success)throw new Error('Data Delivery tidak lengkap.');
  return result.data;
}
export async function createDelivery(input:{id:string; date:string;bookedBy:'KONVEKSI'|'CLIENT';address:string;lines:{woId:string;qty:number;note:string}[]}):Promise<string>{
  const data=await rpc('delivery_create',{p_input:input});
  if(typeof data!=='string'||(warehouseSerial('SJ', data) === null && !/^SJ\/\d{6}\/\d{5,}$/.test(data))) throw new Error('Nomor surat jalan tidak terkonfirmasi.');
  changed();return data;
}
async function proof(file:File){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>3*1024*1024) throw new Error('Gunakan JPG, PNG atau WebP maksimal 3 MB per bukti.');
  return new Promise<string>((resolve,reject)=>{ const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=r.onabort=()=>reject(new Error('Bukti tidak dapat dibaca.'));r.readAsDataURL(file); });
}
export async function receiveDelivery(input:{id:string;receiver:string;date:string;photo:File;signature:File}):Promise<void>{
  const [photo,signature]=await Promise.all([proof(input.photo),proof(input.signature)]);
  if(await rpc('delivery_receive',{p_id:input.id,p_receiver:input.receiver,p_date:input.date,p_photo:photo,p_signature:signature})!==true)throw new Error('Penerimaan belum terkonfirmasi.');
  changed();
}
export async function receiveDeliveryPartial(input:{id:string;noteId:string;receiver:string;date:string;lines:{woId:string;qty:number}[];photo:File|null;signature:File|null}):Promise<{id:string;shipment:Shipment}>{
  const lines=input.lines.map(({woId,qty})=>({woId,qty}));
  if(!lines.length||lines.some(l=>!Number.isSafeInteger(l.qty)||l.qty<1)||new Set(lines.map(l=>l.woId)).size!==lines.length)
    throw new Error('Isi jumlah diterima untuk minimal satu variasi.');
  const receiver=input.receiver.trim();
  if(!receiver)throw new Error(errors.DELIVERY_RECEIPT);
  const [photo,signature]=await Promise.all([input.photo?proof(input.photo):null,input.signature?proof(input.signature):null]);
  const data=await rpc('delivery_receive_partial',{p_input:{id:input.id,noteId:input.noteId,date:input.date,receiver,lines,photo,signature}});
  if(typeof data!=='string'||!z.uuid().safeParse(data).success)throw new Error('Penerimaan sebagian belum terkonfirmasi.');
  const snapshot=await readDelivery();
  const shipment=snapshot.shipments.find(s=>s.id===input.id);
  const receipt=shipment?.receipts?.find(r=>r.id===data);
  if(!shipment||!receipt||receipt.lines.length!==lines.length||!lines.every(l=>receipt.lines.some(r=>r.woId===l.woId&&r.qty===l.qty)))
    throw new Error('Penerimaan sebagian belum tercatat.');
  changed();return {id:data,shipment};
}
export async function closeDelivery(input:{orderId:string;reason:string|null}):Promise<void>{
  if(await rpc('delivery_close',{p_order:input.orderId,p_reason:input.reason})!==true)throw new Error('Penutupan belum terkonfirmasi.');
  changed();
}
export async function deliveryEvidence(id:string,kind:'photo'|'signature'|'handover'):Promise<string>{
  const data=await rpc('delivery_evidence',{p_id:id,p_kind:kind});
  if(typeof data!=='string'||!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/u.test(data))throw new Error('Bukti tidak tersedia.');
  return data;
}
export async function receiptEvidence(id:string,kind:'photo'|'signature'):Promise<string>{
  const data=await rpc('delivery_receipt_evidence',{p_id:id,p_kind:kind});
  if(typeof data!=='string'||!/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/u.test(data))throw new Error('Bukti tidak tersedia.');
  return data;
}
export interface CourierInvoice {reference:string; amount:number; file:File}
async function courierInput({reference,amount,file}:CourierInvoice){
  if(!reference.trim() || !Number.isSafeInteger(amount) || amount<=0 || !file.size || file.size>3145728) throw new Error(errors.DELIVERY_INVOICE);
  const data=file.type==='application/pdf' ? await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reader.onabort=()=>reject(new Error(errors.INVALID_FILE));reader.readAsDataURL(file);
  }) : await proof(file);
  return {reference:reference.trim(),amount,data};
}
export async function handoverDelivery(input:{id:string;date:string;carrier:string;photo:string}):Promise<void>{
  const ok=await rpc('delivery_handover',{p_id:input.id,p_date:input.date,p_carrier:input.carrier.trim(),p_photo:input.photo});
  if(ok!==true)throw new Error('Penyerahan belum terkonfirmasi.');
  changed();
}
export async function dispatchDelivery(input:{id:string;bookedBy:'KONVEKSI';date:string;carrier:string;tracking:string;invoice?:CourierInvoice}){
  if(input.bookedBy!=='KONVEKSI') throw new Error(errors.DELIVERY_PROOF);
  const ok=await rpc('delivery_dispatch',{p_id:input.id,p_booking:input.bookedBy,p_date:input.date,p_carrier:input.carrier.trim(),
    p_tracking:input.tracking.trim()||null,p_invoice:input.invoice?await courierInput(input.invoice):null});
  if(ok!==true)throw new Error('Serah terima belum terkonfirmasi.');
  changed();
}
export async function attachLogistics(id:string,invoice:CourierInvoice){
  const ok=await rpc('delivery_logistics_attach',{p_id:id,p_invoice:await courierInput(invoice)});
  if(ok!==true)throw new Error('Tagihan logistik belum terkonfirmasi.');
  changed();
}
export async function logisticsEvidence(id:string):Promise<string>{
  const data=await rpc('delivery_logistics_file',{p_id:id});
  if(typeof data!=='string'||!/^data:(?:application\/pdf|image\/(?:png|jpeg|webp));base64,[a-zA-Z0-9+/]+=*$/u.test(data))throw new Error('Invoice logistik tidak tersedia.');
  return data;
}
// Optional, current master data (not stored on delivery_notes). RLS may hide either source.
export interface DeliveryDetails {
  phone?: string;
  references: Map<string, string>;
}

export async function readDeliveryDetails(client: string, orderIds: string[]): Promise<DeliveryDetails> {
  const name = client.trim().toLowerCase();
  const pattern = name.replace(/[\\%_]/g, '\\$&');
  const [contacts, orders] = await Promise.allSettled([
    supabase.from('register_client').select('nama_client,no_hp').ilike('nama_client', `%${pattern}%`),
    supabase.from('production_orders').select('id,client_production_code').in('id', orderIds),
  ]);
  const matches = contacts.status === 'fulfilled' && !contacts.value.error
    ? contacts.value.data?.filter(row => row.nama_client?.trim().toLowerCase() === name) : [];
  const references = new Map<string, string>();
  if (orders.status === 'fulfilled' && !orders.value.error) {
    for (const row of orders.value.data ?? []) {
      const reference = row.client_production_code?.trim();
      if (reference) references.set(row.id, reference);
    }
  }
  return { phone: name && matches?.length === 1 ? matches[0].no_hp?.trim() : undefined, references };
}
