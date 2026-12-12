import test from 'node:test';
import assert from 'node:assert/strict';
import { renderSamplingMediaField } from './samplingMediaHarness.ts';

type Element = { type: unknown; props: Record<string, unknown> };
function nodes(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as Element;
  return [element, ...nodes(element.props.children)];
}

test('Sampling upload offers camera and file picker inside the Tambah menu, no false save promise', () => {
  const tree = renderSamplingMediaField({ id: 'proof', cameraId: 'camera', label: 'Proof Pola' }) as Element;
  const all = nodes(tree);
  const panel = all.find(node => String(node.props.className).includes('border-dashed'))!;
  for (const token of ['min-h-[68px]', 'flex-wrap', 'gap-[10px]', 'rounded-lg', 'py-2', 'px-3']) assert.ok(String(panel.props.className).includes(token));
  for (const stale of ['min-h-[95px]', 'rounded-xl', 'p-[19px]']) assert.ok(!String(panel.props.className).includes(stale), stale);
  assert.ok(all.some(node => String(node.props.className).includes('size-10')));
  assert.ok(all.some(node => String(node.props.className).includes('size-5')));
  assert.ok(all.some(node => node.props.children === 'Tambah foto atau video' && String(node.props.className).includes('text-[13px]')));
  assert.ok(all.some(node => String(node.props.id) === 'proof-hint' && String(node.props.className).includes('text-[11px]')));
  assert.ok(all.some(node => String(node.props.className).includes('min-w-0 space-y-2')));
  // Hanya satu tombol pemicu di dalam panel; pilihan kamera/upload ada di menunya.
  const buttons = all.filter(node => node.type === 'Button');
  assert.equal(buttons.length, 1);
  assert.ok(nodes(panel).includes(buttons[0]));
  for (const token of ['h-8', 'px-3', 'text-xs', 'rounded-full']) assert.ok(String(buttons[0].props.className).includes(token));
  const items = all.filter(node => node.type === 'DropdownMenuItem');
  assert.equal(items.length, 2);
  assert.ok(JSON.stringify(items[0].props.children).includes('Upload foto'));
  assert.ok(JSON.stringify(items[1].props.children).includes('Ambil foto'));
  assert.ok(!JSON.stringify(tree).includes('Diunggah saat Simpan'));
});

test('photo-only disabled fields retain accurate accept, titles and capture; work selection resets native picker only', () => {
  const disabled = nodes(renderSamplingMediaField({ id: 'photo', cameraId: 'camera', label: 'Photo Design Sample', photosOnly: true, disabled: true, title: 'Upload ditunda sampai integrasi Cloudflare' }));
  for (const control of disabled.filter(node => node.type === 'Button' || node.type === 'Input')) {
    assert.equal(control.props.disabled, true);
    assert.match(String(control.props.title), /Cloudflare/);
  }
  assert.ok(disabled.some(node => node.props.children === 'Tambah foto'));
  assert.ok(disabled.filter(node => node.type === 'Input').every(node => !String(node.props.accept).includes('video')));
  const selected: unknown[] = [];
  const work = nodes(renderSamplingMediaField({ id: 'work', cameraId: 'camera', label: 'Work', onChange: (event: { target: { files: unknown[] } }) => selected.push(event.target.files[0]) }));
  const inputs = work.filter(node => node.type === 'Input');
  assert.equal(inputs[0].props.onChange, inputs[1].props.onChange);
  assert.match(String(inputs[0].props.accept), /video\/mp4,video\/webm/);
  assert.equal(inputs[1].props.capture, 'environment');
  const file = { name: 'same.jpg' };
  for (let i = 0; i < 2; i++) {
    const event = { target: { files: [file], value: 'same.jpg' } };
    (inputs[0].props.onChange as (event: unknown) => void)(event);
    assert.equal(event.target.value, '');
  }
  assert.deepEqual(selected, [file, file]);
});

test('work, Proof Pola and Request design share one reference-sized upload composition', () => {
  const all = nodes(renderSamplingMediaField({ id: 'work', cameraId: 'camera', label: 'Work' }));
  const panel = all.find(node => String(node.props.className).includes('border-dashed'))!;
  for (const token of ['min-h-[68px]', 'py-2', 'px-3', 'gap-[10px]']) assert.ok(String(panel.props.className).includes(token));
  for (const token of ['size-10', 'size-5', 'text-[13px]', 'text-[11px]', 'h-8']) assert.ok(all.some(node => String(node.props.className).includes(token)), token);
  assert.equal(all.filter(node => node.type === 'DropdownMenuItem').length, 2);
  assert.ok(!JSON.stringify(all.map(node => node.props.className)).match(/min-h-\[95px\]|p-\[19px\]|size-\[55px\]|w-\[88px\]|h-\[42px\]|w-\[146px\]/));
});

test('uploaded media collapses into the file card plus a dashed replace row', () => {
  const removed: number[] = [];
  const all = nodes(renderSamplingMediaField({
    id: 'proof', cameraId: 'camera', label: 'Proof Pola', photosOnly: true,
    preview: { src: 'https://example.test/a.jpg', alt: 'Proof Pola.jpg', onRemove: () => removed.push(1) },
  }));
  const card = all.find(node => (node.props as Record<string, unknown>).kind === 'photo' && (node.props as Record<string, unknown>).name !== undefined);
  assert.ok(card, 'file card dirender saat sudah ada media');
  assert.equal(card!.props.name, 'Proof Pola.jpg');
  assert.equal(card!.props.kind, 'photo');
  (card!.props.onRemove as () => void)();
  assert.equal(removed.length, 1);
  const replace = all.find(node => node.props.children === 'Ganti lampiran');
  assert.ok(replace, 'baris ganti lampiran tampil');
  assert.ok(all.some(node => JSON.stringify(node.props.children ?? '').includes('Ganti')));
  assert.ok(!JSON.stringify(all.map(node => String(node.props.children))).includes('Tambah foto atau video'));
});
