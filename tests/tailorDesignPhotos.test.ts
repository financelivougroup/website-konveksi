import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as model from '../src/components/TailorDesign/model.ts';

function jpegOf(decodedBytes: number): string {
  const padding = (3 - (decodedBytes % 3)) % 3;
  const length = Math.ceil(decodedBytes / 3) * 4;
  return `data:image/jpeg;base64,${'A'.repeat(length - padding)}${'='.repeat(padding)}`;
}

interface Options {
  outputs?: string[];
  fallback?: string;
  unreadable?: boolean;
  width?: number;
  height?: number;
}

function harness(options: Options = {}) {
  const outputs = [...(options.outputs ?? [])];
  const calls = { draw: 0, close: 0, sizes: [] as [number, number][] };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: '',
      fillRect() {},
      drawImage() {
        calls.draw += 1;
        calls.sizes.push([canvas.width, canvas.height]);
      },
    }),
    toDataURL: (type: string) => {
      assert.equal(type, 'image/jpeg');
      return outputs.shift() ?? options.fallback ?? jpegOf(100000);
    },
  };
  const document = {
    createElement: (tag: string) => {
      assert.equal(tag, 'canvas');
      return canvas;
    },
  };
  const createImageBitmap = async () => {
    if (options.unreadable) throw new Error('decode failed');
    return {
      width: options.width ?? 3000,
      height: options.height ?? 2000,
      close() {
        calls.close += 1;
      },
    };
  };
  const exports: Record<string, (...args: never[]) => Promise<unknown>> = {};
  const source = readFileSync(new URL('../src/components/TailorDesign/photos.ts', import.meta.url), 'utf8');
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      Error,
      Date,
      document,
      createImageBitmap,
      require: (name: string) => {
        if (name === './model') return model;
        throw new Error(`Unexpected import ${name}`);
      },
    },
  );
  return { service: exports, calls };
}

const file = (name: string, type = 'image/jpeg', size = 5000): File =>
  ({ name, type, size, lastModified: 1 }) as File;

test('compressPhoto re-encodes to JPEG within 350 KiB and closes the bitmap', async () => {
  const tooBig = jpegOf(model.MAX_PHOTO_BYTES + 1);
  const fits = jpegOf(120000);
  const h = harness({ outputs: [tooBig, fits] });
  const result = await h.service.compressPhoto(file('phone.jpg') as never);
  assert.equal(result, fits);
  assert.equal(h.calls.draw, 1);
  assert.equal(h.calls.close, 1);
  assert.deepEqual(h.calls.sizes[0], [1600, 1067]);
});

test('compressPhoto steps down dimensions when every quality is too large', async () => {
  const h = harness({ outputs: [jpegOf(model.MAX_PHOTO_BYTES + 1)], fallback: jpegOf(90000) });
  const result = await h.service.compressPhoto(file('huge.jpg') as never);
  assert.equal(result, jpegOf(90000));
  assert.ok(h.calls.draw >= 1);
  assert.equal(h.calls.close, 1);
});

test('compressPhoto rejects non-images, oversized files, unreadable images and unresizable photos', async () => {
  const nonImage = harness();
  await assert.rejects(nonImage.service.compressPhoto(file('a.txt', 'text/plain') as never), /tidak valid/);

  const hugeFile = harness();
  await assert.rejects(
    hugeFile.service.compressPhoto(file('a.jpg', 'image/jpeg', 21 * 1024 * 1024) as never),
    /20 MB/,
  );

  const unreadable = harness({ unreadable: true });
  await assert.rejects(unreadable.service.compressPhoto(file('a.jpg') as never), /tidak terbaca/);

  const neverFits = harness({ fallback: jpegOf(model.MAX_PHOTO_BYTES + 1) });
  await assert.rejects(neverFits.service.compressPhoto(file('a.jpg') as never), /terlalu besar/);
  assert.equal(neverFits.calls.draw, 5);
});

test('appendPhotos keeps order, dedupes file identity and duplicate output', async () => {
  const first = file('one.jpg');
  const second = file('two.jpg');
  const h = harness({ outputs: [jpegOf(1000), jpegOf(2000)] });
  const result = (await h.service.appendPhotos([], [first, first, second] as never)) as string[];
  assert.deepEqual([...result], [jpegOf(1000), jpegOf(2000)]);
  assert.equal(h.calls.draw, 2);

  const duplicateOutput = harness({ outputs: [jpegOf(1000), jpegOf(1000)] });
  const deduped = (await duplicateOutput.service.appendPhotos([], [first, second] as never)) as string[];
  assert.deepEqual([...deduped], [jpegOf(1000)]);
});

test('appendPhotos accepts at most six photos and rejects non-images', async () => {
  const current = [jpegOf(1000), jpegOf(2000), jpegOf(3000), jpegOf(4000)];
  const h = harness({ outputs: [jpegOf(5000), jpegOf(6000)] });
  const result = (await h.service.appendPhotos(current, [file('a.jpg'), file('b.jpg')] as never)) as string[];
  assert.equal(result.length, 6);
  assert.equal(result[5], jpegOf(6000));

  const full = harness({ outputs: [jpegOf(7000)] });
  await assert.rejects(
    full.service.appendPhotos(result, [file('c.jpg')] as never),
    /Maksimal 6/,
  );

  const bad = harness();
  await assert.rejects(bad.service.appendPhotos([], [file('a.png', 'image/png'), file('b.txt', 'text/plain')] as never), /tidak valid/);
});
