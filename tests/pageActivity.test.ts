import assert from 'node:assert/strict';
import test from 'node:test';
import { sidebarModules } from '../src/data/navigation.ts';
import { activityScope } from '../src/lib/pageActivity.ts';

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
