// ===== Kategori Biaya: tata letak trail (Division → Main → Sub → Item) =====
// Geometri murni untuk tampilan Categories ala Finance app: satu Division
// ditampilkan sebagai empat kolom rata kiri, tiap kategori satu pill pada slot
// vertikal tetap. Posisi dihitung dengan aritmetika murni supaya bisa diuji
// tanpa browser; komponen hanya mengukur lebar pill untuk menggambar kabel.

import { childrenOf, type ExpenseCategory } from './expenseCategories.ts';

export const TRAIL_MIN_WIDTH = 1100;
export const TRAIL_TOP = 58;
export const TRAIL_BOTTOM = 24;
export const TRAIL_ROW_GAP = 46;
export const TRAIL_GAP_MAIN = 24;
export const TRAIL_GAP_SUB = 12;

/** Tepi kiri kolom sebagai fraksi lebar kanvas. Pill rata kiri. */
export const TRAIL_COLUMNS = [0.04, 0.285, 0.555, 0.8] as const;

export type TrailLevel = 'division' | 'main' | 'sub' | 'item';
export type TrailColumn = 0 | 1 | 2 | 3;

export interface TrailNode {
  /** `root` untuk Division, selebihnya `c-<id>`. */
  id: string;
  categoryId: number;
  label: string;
  level: TrailLevel;
  col: TrailColumn;
  parent: string | null;
  y: number;
  isActive: boolean;
}

export interface TrailEdge {
  id: string;
  from: string;
  to: string;
}

export interface TrailLayout {
  nodes: TrailNode[];
  edges: TrailEdge[];
  height: number;
  mainCount: number;
  subCount: number;
  itemCount: number;
}

const LEVEL_COLUMN: Record<TrailLevel, TrailColumn> = {
  division: 0,
  main: 1,
  sub: 2,
  item: 3,
};

const nodeId = (category: ExpenseCategory) => `c-${category.id}`;

/** Posisi satu Division (type) beserta seluruh turunannya. */
export function buildTrailLayout(
  rows: readonly ExpenseCategory[],
  typeId: number,
): TrailLayout | null {
  const rootCategory = rows.find((row) => row.id === typeId && row.level === 'type');
  if (!rootCategory) return null;

  const nodes: TrailNode[] = [];
  const edges: TrailEdge[] = [];
  let edgeSeq = 0;
  const connect = (from: string, to: string) => {
    edges.push({ id: `e${edgeSeq}`, from, to });
    edgeSeq += 1;
  };
  const mean = (values: number[], fallback: number) =>
    values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : fallback;

  const root: TrailNode = {
    id: 'root',
    categoryId: rootCategory.id,
    label: rootCategory.name,
    level: 'division',
    col: LEVEL_COLUMN.division,
    parent: null,
    y: TRAIL_TOP,
    isActive: rootCategory.isActive,
  };
  nodes.push(root);

  let y = TRAIL_TOP;
  const mainYs: number[] = [];
  const mains = childrenOf(rows, rootCategory.id, { includeInactive: true });

  mains.forEach((main, mainIdx) => {
    if (mainIdx > 0) y += TRAIL_GAP_MAIN;
    const mainNode: TrailNode = {
      id: nodeId(main),
      categoryId: main.id,
      label: main.name,
      level: 'main',
      col: LEVEL_COLUMN.main,
      parent: root.id,
      y,
      isActive: main.isActive,
    };
    nodes.push(mainNode);
    connect(root.id, mainNode.id);

    const subYs: number[] = [];
    const subs = childrenOf(rows, main.id, { includeInactive: true });
    subs.forEach((sub, subIdx) => {
      if (subIdx > 0) y += TRAIL_GAP_SUB;
      const subNode: TrailNode = {
        id: nodeId(sub),
        categoryId: sub.id,
        label: sub.name,
        level: 'sub',
        col: LEVEL_COLUMN.sub,
        parent: mainNode.id,
        y,
        isActive: sub.isActive,
      };
      nodes.push(subNode);
      connect(mainNode.id, subNode.id);

      const itemYs: number[] = [];
      const items = childrenOf(rows, sub.id, { includeInactive: true });
      items.forEach((item) => {
        const leaf: TrailNode = {
          id: nodeId(item),
          categoryId: item.id,
          label: item.name,
          level: 'item',
          col: LEVEL_COLUMN.item,
          parent: subNode.id,
          y,
          isActive: item.isActive,
        };
        nodes.push(leaf);
        itemYs.push(leaf.y);
        connect(subNode.id, leaf.id);
        y += TRAIL_ROW_GAP;
      });

      subNode.y = mean(itemYs, y);
      subYs.push(subNode.y);
    });

    mainNode.y = mean(subYs, y);
    mainYs.push(mainNode.y);
  });

  if (mainYs.length) root.y = mean(mainYs, TRAIL_TOP);

  return {
    nodes,
    edges,
    height: y + TRAIL_BOTTOM + 2,
    mainCount: mains.length,
    subCount: mains.reduce((sum, main) => sum + childrenOf(rows, main.id, { includeInactive: true }).length, 0),
    itemCount: nodes.filter((node) => node.level === 'item').length,
  };
}

/** Rantai dari Division sampai node terpilih. */
export function trailPath(layout: TrailLayout | null, id: string): TrailNode[] {
  if (!layout) return [];
  const byId = new Map(layout.nodes.map((node) => [node.id, node]));
  const chain: TrailNode[] = [];
  let current = byId.get(id);
  while (current) {
    chain.unshift(current);
    current = current.parent ? byId.get(current.parent) : undefined;
  }
  return chain;
}

/** Label tingkat untuk tombol hapus/ganti nama. */
export function trailLevelLabel(level: TrailLevel): string {
  switch (level) {
    case 'division': return 'Type';
    case 'main': return 'Main Category';
    case 'sub': return 'Sub Category';
    case 'item': return 'Item';
  }
}
