import { z } from 'zod';

import type { SamplingRequest } from '../types/sampling';
import { requiresPdff } from './clientProductionCodes.ts';
import type { Design } from './designRegister';
import { designCode, groupDesigns, type SamplingDesignGroup } from './samplingDesign.ts';

/** Satu produk produksi (Gena Pants, LVU-PNT-02) dan desain sample asalnya (Pleats Pants, SMPL_LVU-01). */
const designLinkSchema = z.object({
  clientId: z.string().min(1),
  client: z.string(),
  productId: z.string().min(1),
  product: z.string().nullable(),
  orders: z.number().int().nonnegative(),
  sampleCode: z.string().nullable(),
  sampleProduct: z.string().nullable(),
});
export type DesignLink = z.infer<typeof designLinkSchema>;
export const parseDesignLinks = (data: unknown): DesignLink[] => z.array(designLinkSchema).parse(data);

const clean = (value?: string | null) => (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** `client` menerima id atau nama, karena order menyimpan nama client. */
export function findDesignLink(links: readonly DesignLink[], client?: string | null, productId?: string | null): DesignLink | undefined {
  const id = clean(productId);
  if (!client?.trim() || !id) return undefined;
  return links.find(link => clean(link.productId) === id && (link.clientId === client || clean(link.client) === clean(client)));
}

/** Nama sample untuk satu order, hanya bila beda dengan nama produksinya. */
export function sampleNameOf(links: readonly DesignLink[], order: { brand?: string | null; productId?: string | null; product?: string | null }): string | null {
  const name = findDesignLink(links, order.brand, order.productId)?.sampleProduct;
  return name && clean(name) !== clean(order.product) ? name : null;
}

/** Nama produksi untuk satu desain sample, hanya yang beda dengan nama sample-nya. */
export function productionNamesOf(links: readonly DesignLink[], design: { clientId: string | number; sampleCode: string; product?: string | null }): string[] {
  const code = designCode(design.sampleCode);
  return Array.from(new Set(links.flatMap(link =>
    link.clientId === String(design.clientId) && link.sampleCode === code && link.product && clean(link.product) !== clean(design.product) ? [link.product] : [])));
}

/** Kode desain yang nama produksi atau Product ID-nya cocok dengan kata kunci. */
export function linkedDesignCodes(links: readonly DesignLink[], search: string): string[] {
  const key = clean(search);
  if (!key) return [];
  return Array.from(new Set(links.flatMap(link =>
    link.sampleCode && (clean(link.product).includes(key) || clean(link.productId).includes(key)) ? [link.sampleCode] : [])));
}

/**
 * Kode desain yang sudah tersambung ke produk Livou atau Cassca. Kedua brand itu boleh
 * memakai sample yang sama, jadi desainnya bisa milik brand pasangan. Client lain: null.
 */
export function sharedDesignCode(links: readonly DesignLink[], client?: string | null, productId?: string | null): string | null {
  const link = findDesignLink(links, client, productId);
  return link && requiresPdff(link.client) ? link.sampleCode : null;
}

/** Pilihan desain per client: milik sendiri dulu. Untuk Livou dan Cassca disusul desain brand pasangannya. */
export function designChoices(links: readonly DesignLink[], requests: SamplingRequest[], register: Design[]): Map<string, SamplingDesignGroup[]> {
  const sharing = new Set([
    ...links.flatMap(link => requiresPdff(link.client) ? [link.clientId] : []),
    ...register.flatMap(row => requiresPdff(row.brand) ? [String(row.clientId)] : []),
  ]);
  return new Map(Array.from(new Set(links.map(link => link.clientId)), clientId => {
    const owners = sharing.has(clientId) ? new Set([clientId, ...sharing]) : [clientId];
    const byCode = new Map<string, SamplingDesignGroup>();
    for (const owner of owners) for (const design of groupDesigns(requests, register, owner)) {
      if (!byCode.has(design.code)) byCode.set(design.code, design);
    }
    return [clientId, [...byCode.values()]];
  }));
}

/**
 * Alasan sample tidak boleh dipakai untuk produk ini; null berarti boleh.
 * Aturannya sama dengan server: sample brand pasangan hanya boleh bila Product ID-nya
 * sudah tersambung ke desain itu, karena order tidak pernah membuat sambungan lintas brand.
 */
export function sampleMismatch(
  links: readonly DesignLink[],
  order: { clientId: string | null; productId?: string | null; product: string },
  sample: Pick<SamplingRequest, 'clientId' | 'sampleCode' | 'product'>,
): string | null {
  if (sample.clientId !== order.clientId) {
    return sharedDesignCode(links, order.clientId, order.productId) === designCode(sample.sampleCode) ? null : 'Sample ini milik client lain.';
  }
  const link = findDesignLink(links, order.clientId, order.productId);
  if (link?.sampleCode) {
    return designCode(sample.sampleCode) === link.sampleCode ? null
      : `${order.product} sudah tersambung ke ${link.sampleProduct ?? 'desain'} (${link.sampleCode}).`;
  }
  // Belum tersambung: order pertama yang menyambungkannya saat disimpan.
  if (order.productId?.trim()) return null;
  return !order.product.trim() || order.product.trim() === sample.product.trim() ? null
    : `Nama produk order (${order.product.trim()}) beda dengan sample (${sample.product.trim()}).`;
}

/** Benar bila sample ini pasti desain yang sama: sudah tersambung, atau belum tersambung tetapi namanya sama. */
export function isSameDesign(
  links: readonly DesignLink[],
  order: { clientId: string | null; productId?: string | null; product: string },
  sample: Pick<SamplingRequest, 'clientId' | 'sampleCode' | 'product'>,
): boolean {
  if (sampleMismatch(links, order, sample)) return false;
  return Boolean(findDesignLink(links, order.clientId, order.productId)?.sampleCode) || clean(order.product) === clean(sample.product);
}

/**
 * Sample yang dipilihkan saat PDFF dipilih. Desain yang sudah tersambung memakai
 * attempt terbarunya; yang belum hanya dipilihkan bila namanya cocok satu-satunya di client itu sendiri.
 */
export function sampleForPdff<T extends { clientId: string; sampleClientId: string; sampleName: string; sampleCode: string; attempt: number | null }>(
  links: readonly DesignLink[], order: { clientId: string; productId?: string | null; product: string }, products: readonly T[],
): T | null {
  const own = products.filter(item => item.clientId === order.clientId);
  const code = findDesignLink(links, order.clientId, order.productId)?.sampleCode;
  if (code) return own.filter(item => item.sampleCode === code).sort((a, b) => (b.attempt ?? 0) - (a.attempt ?? 0))[0] ?? null;
  const named = own.filter(item => item.sampleClientId === order.clientId && clean(item.sampleName) === clean(order.product));
  return named.length === 1 ? named[0] : null;
}
