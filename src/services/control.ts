import { z } from 'zod';
import { supabase } from '@/lib/supabase';

const text = z.string();
const audit = z.object({ id:text, at:text, actor:text, role:text, action:text, entity:text, ref:text, label:text.nullish(),
  before:z.record(text,z.unknown()), after:z.record(text,z.unknown()) });
const monthRow = z.object({ month:text,closed:z.boolean(),reason:text,actor:text,at:text });
const approval = z.object({id:text,kind:text,ref:text,stage:text,at:text,actor:text,reason:text,proposal:text,canDecide:z.boolean()});
export type ApprovalRow = z.infer<typeof approval>;
export type AuditRow = z.infer<typeof audit>;
export type PeriodRow = z.infer<typeof monthRow>;
export type AuditQuery = {entities?:string[];from:string;to:string;query:string;action:string;page:number;size:number};

async function rpc(name:string,args:Record<string,unknown>={}) {
  const {data,error} = await supabase.rpc(name,args);
  if (error) {
    if(error.code==='42501') throw new Error('Akses ditolak untuk tindakan ini.');
    if(error.code==='23505') throw new Error('Pengajuan dengan referensi ini masih menunggu keputusan.');
    throw new Error(error.message);
  }
  return data;
}
export async function readAudit(input:AuditQuery) {
  return z.object({total:z.int().nonnegative(),rows:z.array(audit)}).parse(await rpc('control_audit',{p_input:input}));
}
export async function readPeriods() { return z.array(monthRow).parse(await rpc('control_periods')); }
export async function changePeriod(month:string,closed:boolean,reason:string) {
  await rpc('kpi_set_month',{p_bulan:`${month}-01`,p_final:closed,p_reason:reason.trim()});
  if (!(await readPeriods()).some(row=>row.month===month && row.closed===closed)) throw new Error('Status periode belum terkonfirmasi. Muat ulang.');
}
export async function readApprovals() {return z.array(approval).parse(await rpc('control_approvals'));}
export async function requestControl(kind:string,ref:string,reason:string,proposal:string) {
  z.uuid().parse(await rpc('control_request',{p_kind:kind,p_ref:ref.trim(),p_reason:reason.trim(),p_proposal:proposal.trim()}));
}
export async function decideControl(id:string,approve:boolean,reason:string) {
  z.literal(true).parse(await rpc('control_decide',{p_id:id,p_approve:approve,p_reason:reason.trim()}));
}