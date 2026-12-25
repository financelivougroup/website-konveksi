import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const request = readFileSync(new URL('../src/components/Expense/ExpenseRequestDialog.tsx', import.meta.url), 'utf8');
const approval = readFileSync(new URL('../src/components/Expense/ApprovalDetail.tsx', import.meta.url), 'utf8');

test('dialog Create/Revisi Expense memakai kolom flex: isi scroll, footer aksi selalu terlihat', () => {
  assert.match(request, /DialogContent aria-describedby=\{undefined\} className="flex max-h-\[92dvh\] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-\[640px\]"/);
  assert.match(request, /<form onSubmit=\{submit\} className="flex min-h-0 min-w-0 flex-1 flex-col"/);
  assert.match(request, /<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">/);
  assert.match(request, /<fieldset disabled=\{saving\} className="m-0 min-w-0 space-y-7 border-0 p-0">/);
  const fieldset = request.match(/<fieldset[^>]*>/)?.[0] ?? '';
  assert.doesNotMatch(fieldset, /overflow-y-auto/, 'fieldset bukan kontainer scroll');
  assert.match(request, /<DialogFooter className="shrink-0 flex-row flex-wrap items-center [^"]*border-t bg-background/, 'aksi sebaris juga di HP');
});

test('dialog approval Expense memakai footer sticky di luar area scroll', () => {
  assert.match(approval, /DialogContent aria-describedby=\{undefined\} className="flex max-h-\[92dvh\] min-h-0 flex-col gap-0 overflow-hidden/);
  assert.match(approval, /className="min-h-0 flex-1 [^"]*overflow-y-auto/);
  assert.match(approval, /<DialogFooter className="[^"]*shrink-0/);
});
