import assert from 'node:assert/strict';
import test from 'node:test';
import { sidebarModules } from '../src/data/navigation.ts';
import { activityScope, isInternalId, readableRef } from '../src/lib/pageActivity.ts';

test('normal sidebar destinations have named scoped logs for Owner and Finance only',()=>{
 for(const {id,label} of sidebarModules.flatMap(m=>m.items).filter(i=>i.id!=='settings')){
   for(const role of ['owner','finance']){
     const s=activityScope(id,role);
     assert.equal(s?.title,label); assert.ok(s?.entities.length);
   }
   for(const role of ['supervisor','staff','inventory','']) assert.equal(activityScope(id,role),null);
 }
});
test('no global fallback and no delivery leakage into expenses',()=>{
 for(const id of ['activity-log','unknown','__proto__']) assert.equal(activityScope(id,'owner'),null);
 assert.ok(activityScope('delivery','owner')?.entities.includes('delivery_notes'));
 assert.deepEqual(activityScope('expense','finance')?.entities,['expense_entries','expense_approvals']);
});
test('internal ids never stand in for a readable reference',()=>{
 for(const id of ['CR-b6809e5c-3f0b-4cd0-8b35-64a9e5e567dc','WO-9f18d95b','PO-7180a4ed','PO-7180a4ed/1','5b8343c4-5801-44d5-8046-eac9b3ff38c9','261']){
   assert.equal(isInternalId(id),true,id); assert.equal(readableRef({ref:id}),'',id);
 }
 for(const ref of ['PO/03-JCR/2612/P001/B01/G0004','PO-2026-0001','SJ/202612/00002','SMPL_CSC-29_AT-1','PDFF_CSC-TOP-17_B-03_PRDN','MAT-F90EC6F0D6']) assert.equal(readableRef({ref}),ref);
 assert.equal(readableRef({ref:'WO-9f18d95b',label:'PO/03-JCR/2612/P001/B01/G0004 | Lily Dress | Black | M'}),'PO/03-JCR/2612/P001/B01/G0004 | Lily Dress | Black | M');
});
