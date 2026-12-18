import { Fragment, Children, cloneElement, isValidElement, useMemo, useState, useCallback, useRef, useEffect } from 'react';
import {
  Eye, Pencil, Trash2,
  Cloud, CloudOff, Calculator, Lock, Star, Heart, Zap, AlertCircle,
  Database, RefreshCw, StickyNote, SortAsc, SortDesc,
  FolderTree, ChevronDown, X, GripVertical as GripVerticalIcon,
} from 'lucide-react';
import { flexRender, useTable } from '@tanstack/react-table';
import type {
  Cell,
  ColumnDef,
  ColumnSizingState,
  Header,
  PaginationState,
  Row,
  RowSelectionState,
} from '@tanstack/react-table';
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, Modifier } from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { CSSProperties } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { clampColumnSize, resolvePlainColumnSizing, type DataTableColumnSize } from './dataTableSizing';
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from '@/components/reui/data-grid/data-grid';
import type { DataGridFeatures } from '@/components/reui/data-grid/data-grid';
import { PageFooter, PAGE_SIZES } from './PageFooter';
import { DataGridScrollArea } from '@/components/reui/data-grid/data-grid-scroll-area';
import {
  DataGridTableBase,
  DataGridTableBody,
  DataGridTableBodyRowCell,
  DataGridTableEmpty,
  DataGridTableFillBodyCell,
  DataGridTableFillHeadCell,
  DataGridTableFoot,
  DataGridTableHead,
  DataGridTableHeadRow,
  DataGridTableHeadRowCell,
  DataGridTableHeadRowCellResize,
  DataGridTableRowSelect,
  DataGridTableRowSelectAll,
  DataGridTableViewport,
} from '@/components/reui/data-grid/data-grid-table';

import { cn, formatCurrency, getBadgeClass, getBadgeStyles, getRowCondColor } from '@/lib/utils';
import type { ColumnDef as ProjectColumnDef, CondColorRule, SortRule, ColumnSource } from '@/types';

/** Row shape the grid is driven with: the raw service records. */
type GridRow = Record<string, unknown>;

/** The header object TanStack hands a column's `header` template. */
type GridHeader = Header<DataGridFeatures, GridRow, unknown>;
type GridCell = Cell<DataGridFeatures, GridRow, unknown>;

interface DisplayColumn extends ProjectColumnDef {
  _note?: string;
  /** Position in the caller's full column list; drives drag-to-reorder. */
  _originalIndex?: number;
  _source?: ColumnSource;
  /** Pixel bounds for the resize handle; compact controls can opt out. */
  minSize?: number;
  maxSize?: number;
  enableResizing?: boolean;
  /**
   * Plain variant only: full control over the cell. Overrides the built-in
   * `badge` / `format` rendering, so a page can put a link, a menu, or an
   * inline editor in a cell without the grid needing to know about it.
   */
  render?: (row: GridRow) => React.ReactNode;
}

/**
 * `app` (the default) keeps the full App-view chrome: source indicator, note
 * tooltip, double-click rename, header menu, drag-to-reorder, and the built-in
 * View/Edit/Delete actions on selection. `plain` renders bare headers and only the
 * columns the caller describes — that is what the per-page tables use.
 */
type DataTableVariant = 'app' | 'plain';

type RowHeight = 'short' | 'medium' | 'relaxed' | 'tall' | 'extra';

interface DataTableProps<TId extends string | number = number> {
  columns: DisplayColumn[];
  data: GridRow[];
  /**
   * Selected rows. Omit it entirely to render no selection column at all — a
   * page with no bulk actions does not want a checkbox that does nothing.
   *
   * Ids are generic because the pages disagree: App keys rows by numeric id,
   * while Invoicing selects invoices by UUID string. Coercing one to the other
   * would either break UUIDs or lose type safety, so the caller's id type is
   * carried through instead.
   */
  selectedRows?: Set<TId>;
  rowHeight?: RowHeight;
  /** Ukuran font sel body; default 13px seperti varian app. */
  bodyTextClass?: string;
  /**
   * Surface override for the plain variant's card (e.g. an explicit white
   * `bg-white dark:bg-card` block). Merged LAST through `cn`, so its
   * background/border/radius classes replace the plain defaults instead of
   * sitting beside them. Undefined keeps every existing grid unchanged —
   * this is an opt-in per page, never a new global default.
   */
  surfaceClassName?: string;
  /**
   * Header-row class override, merged last through `cn` like
   * `surfaceClassName`. Lets one grid take ReUI's `font-medium` header
   * without changing the shared semibold header everywhere else.
   */
  headerRowClassName?: string;
  /**
   * Versi tegas (`c-data-grid-7`) untuk kolom checkbox select: lebar 36px
   * dan checkbox diratakan tengah di sel header/body. Tanpa prop ini semua
   * grid lama tetap 28px rata-kiri.
   */
  selectColumnCentered?: boolean;
  /**
   * Pengaman clipping per-sel, opt-in (default `false` = perilaku lama semua
   * grid). Bila `true`, sel teks polos — jalur tanpa `render` kustom maupun
   * `badge` — dibungkus span `block max-w-full truncate` dengan `title`
   * berisi teks penuh, sehingga teks yang lebih panjang dari kolomnya
   * terpotong rapi (ellipsis) di batas kolomnya sendiri dan TIDAK mengecat
   * di atas kolom tetangga. Teks penuh tetap terbaca lewat tooltip.
   *
   * Ini pengaman untuk outlier (teks lebih panjang dari data sampel yang
   * dipakai mengukur lebar kolom), BUKAN pengganti lebar kolom yang benar:
   * sel dengan `render` kustom (badge, foto, editor inline) dan sel `badge`
   * bawaan TIDAK dibungkus — mereka mengendalikan tampilannya sendiri dan
   * harus menciutkan/menyembunyikan kontennya sendiri bila perlu. List ALL
   * mengandalkan lebar kolom terukur (lihat `PO_LIST_COLUMN_WIDTHS`) agar
   * teks umum tampil penuh; prop ini hanya menahan outlier.
   *
   * Sengaja dipisah dari `columnsResizable`: ReUI menggating truncate `td`
   * pada `columnsResizable && getCanResize()`, jadi grid yang resize-nya
   * dimatikan kehilangan clipping sama sekali dan teks `nowrap` meluber ke
   * kolom kanan. Prop ini memberi clipping tanpa menyalakan handle resize.
   */
  truncateCells?: boolean;
  /**
   * Checkbox kolom select ala `c-data-grid-7` yang outline-nya LEMBUT:
   * kotak 18px radius 2px, outline unchecked abu netral (`neutral-300`,
   * BUKAN `border-primary` pekat), isi unchecked putih; state
   * checked/indeterminate tetap bg+border primary. Komponen ReUI
   * (`DataGridTableRowSelect`/`RowSelectAll`) tidak menerima `className`,
   * jadi gaya diteruskan lewat varian Tailwind
   * `[&_button[role=checkbox]]:` pada wrapper span select grid ini —
   * spesifikasinya mengalahkan kelas dasar `ui/checkbox`.
   *
   * Sengaja boolean, BUKAN string kelas: Tailwind hanya menghasilkan CSS
   * untuk kelas yang tertulis LITERAL di sumber. Kelas yang dirangkai
   * runtime (`prefix + prop`) tidak terlihat scanner dan tidak pernah
   * ter-generate — checkbox pun tidak berubah sama sekali. Daftar kelas
   * literalnya hidup sekali di `SELECT_CHECKBOX_SQUARE_CLASS` bawah.
   * Hanya grid yang mengeset prop ini yang berubah —
   * `src/components/ui/checkbox.tsx` TIDAK diubah.
   */
  selectCheckboxSquare?: boolean;
  /**
   * Palet hex eksplisit ala referensi user (hanya light; dark tetap token):
   * header #F2F4F7 / teks #101828, baris ganjil #FFFFFF, baris genap
   * #F9FAFA, pemisah #F0F0F0. Default `false` = semua grid lain tetap
   * tokennya persis seperti sebelumnya. Diimplementasikan sebagai kelas
   * literal sekali di `HEX_PALETTE_*` bawah (Tailwind tidak menghasilkan
   * CSS untuk kelas yang dirangkai runtime).
   */
  hexPalette?: boolean;
  /**
   * Template FINAL Production Order List ALL sebagai satu opt-in.
   * Bila `true`: palet hex aktif, resize kolom user MATI, kolom select
   * terpusat (40px), checkbox select 16px radius 4px, truncate per-sel aktif,
   * tinggi baris `relaxed` (37px), body `12px font-normal text-neutral-950`,
   * header plain `12px font-medium` sentence-case (bukan uppercase app),
   * dan surface plain digambar `rounded-lg border-0` tanpa outline luar.
   *
   * Prop eksplisit caller SELALU menang atas default template ini: caller
   * yang menulis `columnsResizable={false}`, `selectColumnCentered={false}`,
   * `bodyTextClass`, `rowHeight`, dsb. tetap dihormati. Diimplementasikan
   * dengan membedakan "tidak ditulis" (`undefined`) dari `false` eksplisit
   * untuk flag boolean — pola default destrukturisasi lama (`= false`)
   * tidak bisa membedakan keduanya.
   *
   * TIDAK menambah kolom select: kolom itu tetap hanya bila caller sudah
   * punya selection terkontrol atau rowActions (`hasSelection`).
   */
  fillTemplate?: boolean;
  /**
   * Master switch resize kolom oleh user (handle geser di tepi header).
   * Default `true` = perilaku lama semua grid. `false` khusus grid yang
   * tidak boleh di-adjust user: `tableLayout.columnsResizable` mati,
   * `enableResizing` kolom data false sehingga `getCanResize()` false dan
   * handle ReUI tidak ter-render, handler sizing no-op. Scroll horizontal,
   * kolom beku, header sticky, sizing responsif stretchPlain TIDAK mati.
   */
  columnsResizable?: boolean;
  condColors?: CondColorRule[];
  editable?: boolean;
  canDelete?: boolean;
  sorts?: SortRule[];
  onToggleRow?: (id: TId) => void;
  /** Retained for API compatibility; selection flows through `onToggleRow`. */
  onToggleAll?: () => void;
  onViewDetail?: (id: TId) => void;
  onEditDetail?: (id: TId) => void;
  onDeleteRow?: (id: TId) => void;
  onResizeColumn?: (key: string, width: number) => void;
  onReorderColumn?: (fromIndex: number, toIndex: number) => void;
  onRenameColumn?: (key: string, newName: string) => void;
  onUpdateNote?: (key: string, note: string) => void;
  onSortColumn?: (field: string, dir: 'asc' | 'desc') => void;
  onGroupColumn?: (field: string) => void;
  onSetSource?: (key: string, icon: string, label: string) => void;
  /** Rows across every page — drives the pagination footer. Defaults to `data.length`. */
  totalCount?: number;
  /** 1-based current page, owned by the caller. */
  page?: number;
  pageSize?: number;
  /** Omit to render every supplied row and hide the pagination footer. */
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /** Ukuran halaman yang ditawarkan footer. Default baku aplikasi [50,100,200]. */
  pageSizes?: readonly number[];
  /** Satuan baris untuk teks footer ("Menampilkan 1–50 dari N <unit>"). */
  pageUnit?: string;
  variant?: DataTableVariant;
  /** Fill a bounded workspace parent, never opt nested/dialog tables in implicitly. */
  fillHeight?: boolean;
  /** Actions shown above the table when exactly one row is selected. */
  rowActions?: (row: GridRow) => React.ReactNode;
  /** Legacy compatibility; actions are no longer rendered as a column. */
  actionsLabel?: string;
  /** Plain variant: whole-row click. */
  onRowClick?: (row: GridRow) => void;
  /** Column keys to hide — the page tables' own show/hide-columns setting. */
  hiddenColumns?: Set<string>;
  /**
   * Column keys frozen to the left edge (sticky while scrolling horizontally).
   *
   * The caller's set is treated as a SET, not as an order: the list handed to
   * TanStack is rebuilt from `columns` order, because `column.getStart('start')`
   * is a running sum over `state.columnPinning.start` — an array whose order
   * decides both the sticky offsets AND where the pinned columns render. A set
   * has no stable order to give, so deriving it from `columns` is the only way
   * the offsets and the visible order can agree.
   *
   * Gaps are ignored rather than fatal: `normalizeFrozen` in
   * `src/lib/columnFreeze.ts` (which the caller applies before handing the set
   * over) already keeps the list a dense prefix, and this component re-derives
   * the same prefix so a stale localStorage entry cannot shift the columns.
   *
   * While a column is frozen, spare width stays outside the data columns so
   * browser widths still match the declared sizes used by sticky offsets.
   */
  frozenColumns?: Set<string>;
  /**
   * Whether the header row sticks while scrolling vertically. Defaults to
   * `true`, which is what the grid has always done — pass `false` to let it
   * scroll away.
   */
  headerFrozen?: boolean;
  /** Replaces the default "No Data Available" illustration. */
  emptyMessage?: React.ReactNode;
  /**
   * Plain variant: a full-width detail panel rendered directly under a row.
   *
   * Deliberately NOT wired to TanStack's own expansion state. The pages that
   * need this (Target Jahit's "Belum Jahit" tab) already own an
   * `expandedKeys` set keyed by their own grouping key, which is not the row
   * id — routing the gesture through the grid would mean keeping two sources
   * of truth in sync for no benefit. The page keeps its state and tells the
   * grid which rows are open via `isRowExpanded`.
   */
  expandedRow?: (row: GridRow) => React.ReactNode;
  /** Plain variant: which rows currently show `expandedRow`. */
  isRowExpanded?: (row: GridRow) => boolean;
  /**
   * Plain variant: a `<tfoot>` row pinned under the body.
   *
   * The caller supplies the whole `<tr>` — the totals differ per table (the log
   * panel sums one column and leaves the rest empty, spanning them by
   * `colSpan`), and this grid has no way to guess which columns carry a total.
   */
  footer?: React.ReactNode;
}

/**
 * Four legacy row heights, mapped onto the grid's body cells.
 *
 * Each one also pins the cell's `height`, not just its padding. Without it the
 * row height is decided by whichever cell happens to be tallest, and that
 * varies by the FONT inside the cell: a `font-mono` span (the PO code, Product
 * ID, and Client Code columns) reports a 15px box on a 19.5px line, so its
 * line box grows 1px past a plain text cell's. Measured on the real grid, that
 * made Register Harga's rows 33.5px while a plain-text table's were 32.5px —
 * the same table looking "beda sendiri" from page to page.
 *
 * `height` on a `td` is a MINIMUM, so a taller cell (a 19px icon button, a
 * 17px badge) still wins and nothing gets clipped; it only absorbs that 1px of
 * font-dependent slack, making every row identical.
 *
 * The pin values are measured on the real grid, not derived: a single-line row
 * settles at 33.5px for `medium` because that is where the pin holds it once
 * the content (19.5px line + 12px `py-1.5`) and the separator are accounted for.
 * The separator is an inset shadow rather than a border (see ROW_SEPARATOR), so
 * it never adds to that figure — a bordered cell that outgrows its pin would
 * otherwise measure 1px taller than one that fits.
 */
const ROW_HEIGHT_CLASSES: Record<RowHeight, string> = {
  short: '[&_td]:py-1 [&_td]:h-[29.5px]',
  medium: '[&_td]:py-1.5 [&_td]:h-[33.5px]',
  relaxed: '[&_td]:py-2 [&_td]:h-[37px]',
  tall: '[&_td]:py-3.5 [&_td]:h-[49.5px]',
  extra: '[&_td]:py-5 [&_td]:h-[61.5px]',
};

/**
 * The separator between body rows, painted as an inset shadow instead of a
 * `border-b`.
 *
 * The table is `border-separate` and every cell is `border-box`, so a cell's own
 * bottom border comes OUT of its pinned height only while the content still fits
 * inside the pin. The moment a cell's content is taller than the pin, the border
 * is added on top of the content box instead: the cutting tables stack a product
 * name over its work code (36px against the 33.5px medium pin), so every row
 * that carried a separator measured 49px while the last row, which has none,
 * measured 48px — the "row heights aren't all the same" complaint, in a single
 * table.
 *
 * A shadow paints inside the cell's own box and costs no layout height, so the
 * line stays visible without ever moving a row's edge.
 *
 * Applied to the `<tr>`, `:not(:last-child)` also covers a row followed by an
 * expanded detail row — that row is no longer last, so it keeps its separator
 * and the panel below it needs none of its own. (A border declared on `<tr>` is
 * not painted at all under `border-separate`, so the detail row could not have
 * drawn one.)
 */
const ROW_SEPARATOR = '[&:not(:last-child)>td]:shadow-[inset_0_-1px_0_0_hsl(var(--border))]';

const SELECT_COLUMN_ID = '__select';
const SELECT_COLUMN_WIDTH = 28;
// Geometri kolom select terpusat+scoped: kolom 40px, kotak 16px,
// inset 12px (= padding sel px-3 ReUI): 12 + 16 + 12 = 40. Box sejajar
// persis header↔baris (inset sama, bukan text-center yang bergantung
// pada struktur wrapper).
const SELECT_COLUMN_WIDTH_CENTERED = 40;

/**
 * Gaya checkbox select ala c7 untuk grid yang mengeset
 * `selectCheckboxSquare` (saat ini hanya Production Order List ALL
 * — c7 referensi memakai kotak 16px yang semula dipertahankan 18px
 * di sesi ini; kini dikecilkan lagi ke ukuran referensi final 16px
 * dengan radius agak melengkung 4px atas permintaan user).
 *
 * HARUS tetap berupa string literal utuh di sumber: Tailwind v3 memindai
 * teks berkas, jadi kelas yang dirangkai runtime (mis. prefix varian +
 * prop string) tidak akan pernah menghasilkan CSS. Selector memakai
 * `role=checkbox` karena tombol Radix tidak menaruh `data-slot` —
 * hanya `role="checkbox"`; selector data-slot tidak akan pernah match.
 *
 * State checked/indeterminate WAJIB ditulis dengan kedua selektor
 * sekaligus: `[&_button[role=checkbox]]:data-[state=checked]:…` DAN
 * `button[data-state=checked]…` pada tombol itu sendiri. Alasannya
 * terukur di render nyata: aturan state turunan turun hanya menjadi
 * `.wrapper [data-state=checked] button[role=checkbox]` (0,1,0) —
 * kandas di tombol sebagai SETELAH ke wrapper, sehingga TIDAK pernah
 * match tombol yang justru MEMBAWA data-state. Aturan yang tersisa
 * adalah bg putih unchecked turunan (0,2,0) yang selalu menang di
 * cascade, sehingga kotak checked tetap putih dan glyph putih (dari
 * `data-[state=checked]:text-primary-foreground` global) tak terlihat
 * di atas putih. Selektor langsung di tombol (`data-[state=checked]…`
 * tanpa prefix turunan) adalah satu-satunya yang benar-benar match;
 * dipadukan dengan specificity turunan agar menang atas bg-white.
 */
const SELECT_CHECKBOX_SQUARE_CLASS =
  'block h-full w-full [&_button[role=checkbox]]:rounded-[4px] [&_button[role=checkbox]]:border-neutral-300 [&_button[role=checkbox]]:bg-white [&_button[role=checkbox]]:dark:border-neutral-600 [&_button[role=checkbox]]:dark:bg-transparent [&_button[role=checkbox]]:h-[16px] [&_button[role=checkbox]]:w-[16px] [&_button[role=checkbox]]:data-[state=checked]:bg-primary [&_button[role=checkbox]]:data-[state=checked]:border-primary [&_button[role=checkbox]]:data-[state=indeterminate]:bg-primary [&_button[role=checkbox]]:data-[state=indeterminate]:border-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:text-primary-foreground [&_button[role=checkbox][data-state=checked]]:bg-primary [&_button[role=checkbox][data-state=checked]]:border-primary [&_button[role=checkbox][data-state=indeterminate]]:bg-primary [&_button[role=checkbox][data-state=indeterminate]]:border-primary [&_button[role=checkbox][data-state=checked]]:text-primary-foreground [&_button[role=checkbox][data-state=indeterminate]]:text-primary-foreground';
/**
 * Wrapper checkbox HEADER khusus jalur `selectCheckboxSquare`: sama
 * bungkusnya dengan body dalam hal lebar horizontal (block w-full —
 * box tetap inset padding sel 12px, delta horizontal header↔baris 0px),
 * TETAPI dengan centering vertikal (`flex items-center`) agar pusat
 * vertikal kotak sejajar pusat baris header/teks Status. Wrapper
 * scoped lama (`block h-full w-full` tanpa flex) menaruh kotak di tepi
 * atas sel header (terukur −11px dari pusat baris) karena tidak ada
 * peregangan vertikal ke kotak 16px. `justify-center` SENGAJA tidak
 * dipakai: wrapper header selebar ruang dalam sel (28px) vs body yang
 * sudah terpusat flex oleh cellDef — justify-center pernah menggeser
 * box header +6px secara horizontal. Jadi hanya sumbu vertikal yang
 * diubah; sumbu horizontal tidak disentuh sama sekali.
 *
 * Karena span ini MEMBAWA kelas varian turunan checkbox, stringnya
 * harus literal utuh di sini (Tailwind tidak menghasilkan CSS untuk
 * kelas yang dirangkai runtime) — memuat ulang seluruh daftar scoped
 * yang sama persis dengan `SELECT_CHECKBOX_SQUARE_CLASS` ditambah
 * `flex items-center`. Duplikasi literal disengaja.
 */
const SELECT_CHECKBOX_SQUARE_HEADER_CLASS =
  'flex h-full w-full items-center [&_button[role=checkbox]]:rounded-[4px] [&_button[role=checkbox]]:border-neutral-300 [&_button[role=checkbox]]:bg-white [&_button[role=checkbox]]:dark:border-neutral-600 [&_button[role=checkbox]]:dark:bg-transparent [&_button[role=checkbox]]:h-[16px] [&_button[role=checkbox]]:w-[16px] [&_button[role=checkbox]]:data-[state=checked]:bg-primary [&_button[role=checkbox]]:data-[state=checked]:border-primary [&_button[role=checkbox]]:data-[state=indeterminate]:bg-primary [&_button[role=checkbox]]:data-[state=indeterminate]:border-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:text-primary-foreground [&_button[role=checkbox][data-state=checked]]:bg-primary [&_button[role=checkbox][data-state=checked]]:border-primary [&_button[role=checkbox][data-state=indeterminate]]:bg-primary [&_button[role=checkbox][data-state=indeterminate]]:border-primary [&_button[role=checkbox][data-state=checked]]:text-primary-foreground [&_button[role=checkbox][data-state=indeterminate]]:text-primary-foreground';
/**
 * Palet hex List ALL (opt-in `hexPalette`, hanya light). Satu-satunya
 * tempat kelasnya ditulis literal supaya Tailwind menghasilkannya.
 * Dark sengaja TIDAK dipaksa hex terang: token lama tetap berlaku.
 */
const HEX_PALETTE_HEADER_STICKY = 'sticky top-0 z-40 bg-[#F2F4F7] dark:bg-card';
const HEX_PALETTE_HEADER_TEXT = '[&>th]:text-[#101828] dark:[&>th]:text-foreground';
const HEX_PALETTE_SEPARATOR = '[&:not(:last-child)>td]:shadow-[inset_0_-1px_0_0_#F0F0F0]';
const HEX_PALETTE_ROW_ODD = 'bg-[#FFFFFF] dark:bg-card';
const HEX_PALETTE_ROW_EVEN = 'bg-[#F9FAFA] dark:bg-muted/40';
const HEX_PALETTE_ROW_HOVER = 'hover:bg-[#F2F4F7] dark:hover:bg-muted';
const HEX_PALETTE_ROW_SELECTED = 'bg-[#EAF0FE] dark:bg-accent/70';

/** Map source icon string to Lucide component */
const sourceIconMap: Record<string, React.FC<{ className?: string }>> = {
  cloud: Cloud,
  pencil: Pencil,
  calculator: Calculator,
  lock: Lock,
  star: Star,
  heart: Heart,
  zap: Zap,
  'alert-circle': AlertCircle,
  database: Database,
  sync: RefreshCw,
};

const sourceIconOptions = [
  { value: '', label: 'None', color: 'text-slate-300' },
  { value: 'cloud', label: 'Cloud Sync', color: 'text-sky-400' },
  { value: 'pencil', label: 'Manual Input', color: 'text-amber-400' },
  { value: 'calculator', label: 'Formula', color: 'text-emerald-400' },
  { value: 'lock', label: 'Locked', color: 'text-rose-400' },
  { value: 'star', label: 'Important', color: 'text-yellow-400' },
  { value: 'heart', label: 'Favorite', color: 'text-pink-400' },
  { value: 'zap', label: 'Auto', color: 'text-violet-400' },
  { value: 'alert-circle', label: 'Alert', color: 'text-orange-400' },
  { value: 'database', label: 'Database', color: 'text-cyan-400' },
  { value: 'sync', label: 'Sync', color: 'text-teal-400' },
];

/**
 * The header callbacks, passed down as plain props: the header is rendered by
 * this component's own `<thead>`, so it re-renders with the parent and never
 * needs a ref to see fresh values.
 */
interface HeaderHandlers {
  sorts: SortRule[];
  onRenameColumn: (key: string, newName: string) => void;
  onSortColumn: (field: string, dir: 'asc' | 'desc') => void;
  onGroupColumn: (field: string) => void;
  onOpenNoteEdit: (col: DisplayColumn) => void;
  onOpenSourceEdit: (col: DisplayColumn) => void;
}

/** Small dropdown menu that appears on header click */
function HeaderMenu({
  x, y, col, onClose, onEditNote, onSortAsc, onSortDesc, onGroupBy, onSetSource,
}: {
  x: number; y: number; col: DisplayColumn;
  onClose: () => void;
  onEditNote: () => void; onSortAsc: () => void; onSortDesc: () => void; onGroupBy: () => void;
  onSetSource: () => void;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="fixed z-[70] min-w-[200px] bg-white dark:bg-popover dark:text-popover-foreground rounded-xl shadow-xl border border-gray-100 dark:border-border py-1.5 animate-scaleIn"
      style={{ left: x, top: y }}
    >
      <div className="px-3 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider border-b border-gray-50 dark:border-border mb-1">
        {col.label}
      </div>
      <button onClick={() => { onEditNote(); onClose(); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[12px] text-slate-600 dark:text-foreground hover:bg-slate-50 dark:hover:bg-accent transition-colors text-left">
        <StickyNote className="w-3.5 h-3.5 text-amber-400" /> Edit Field Description
      </button>
      <button onClick={() => { onSetSource(); onClose(); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[12px] text-slate-600 dark:text-foreground hover:bg-slate-50 dark:hover:bg-accent transition-colors text-left">
        <Database className="w-3.5 h-3.5 text-cyan-400" /> Set Source Indicator
      </button>
      <div className="mx-3 my-1 border-t border-gray-50 dark:border-border" />
      <button onClick={() => { onSortAsc(); onClose(); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[12px] text-slate-600 dark:text-foreground hover:bg-slate-50 dark:hover:bg-accent transition-colors text-left">
        <SortAsc className="w-3.5 h-3.5 text-sky-500" /> Sort Ascending
      </button>
      <button onClick={() => { onSortDesc(); onClose(); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[12px] text-slate-600 dark:text-foreground hover:bg-slate-50 dark:hover:bg-accent transition-colors text-left">
        <SortDesc className="w-3.5 h-3.5 text-sky-500" /> Sort Descending
      </button>
      <div className="mx-3 my-1 border-t border-gray-50 dark:border-border" />
      <button onClick={() => { onGroupBy(); onClose(); }} className="w-full flex items-center gap-2.5 px-3 py-2 text-[12px] text-slate-600 dark:text-foreground hover:bg-slate-50 dark:hover:bg-accent transition-colors text-left">
        <FolderTree className="w-3.5 h-3.5 text-emerald-500" /> Add Field to Group
      </button>
    </div>
  );
}

/** Render source icon for a column */
function SourceIcon({ col }: { col: DisplayColumn }) {
  if (!col._source || !col._source.sourceIcon) {
    return <span title="No source set"><CloudOff className="w-3 h-3 text-slate-300 flex-shrink-0" /></span>;
  }
  const IconComp = sourceIconMap[col._source.sourceIcon];
  if (!IconComp) {
    return <span title={col._source.sourceLabel || ''}><CloudOff className="w-3 h-3 text-slate-300 flex-shrink-0" /></span>;
  }
  const option = sourceIconOptions.find((o) => o.value === col._source!.sourceIcon);
  return (
    <span title={col._source.sourceLabel || option?.label || ''}>
      <IconComp className={`w-3 h-3 ${option?.color || 'text-slate-400'} flex-shrink-0`} />
    </span>
  );
}

/**
 * A column header's content: source indicator, label (double-click to rename),
 * sort direction, note tooltip, and the click-through menu. Reordering is NOT
 * bound here — a dedicated grip handle owns the drag, so double-click and
 * click still reach this content.
 */
function HeaderCellContent({
  col, handlers,
}: {
  col: DisplayColumn;
  handlers: HeaderHandlers;
}) {
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [hoverNote, setHoverNote] = useState<{ text: string; x: number; y: number } | null>(null);

  const h = handlers;
  const sortDir = h.sorts.find((s) => s.field === col.key)?.dir;

  const finishRename = () => {
    const next = renameValue.trim();
    if (next && next !== col.label) h.onRenameColumn(col.key, next);
    setRenaming(false);
  };

  const openMenu = (e: React.MouseEvent) => {
    if (renaming) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: rect.left, y: rect.bottom + 4 });
  };

  return (
    <>
      <div
        className="flex items-center gap-1.5 min-w-0 cursor-pointer select-none"
        onClick={openMenu}
      >
        {renaming ? (
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={finishRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finishRename();
              if (e.key === 'Escape') setRenaming(false);
            }}
            onClick={(e) => e.stopPropagation()}
            className="h-5 px-1 text-[11px] font-normal normal-case tracking-normal bg-white dark:bg-card dark:text-foreground border border-slate-400 dark:border-input rounded outline-none w-[100px]"
          />
        ) : (
          <span
            className={cn('truncate', menu ? 'text-sky-600' : undefined)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setRenaming(true);
              setRenameValue(col.label);
            }}
          >
            {col.label}
          </span>
        )}

        {/* The source indicator trails the label rather than leading it. It is
            the same 12px glyph with the same tooltip and the same menu entry,
            but while it sat in front the label was pushed 36px off the cell's
            left edge — the app variant's header was the one grid in the app
            whose first column did not start 12px from the checkbox. */}
        <SourceIcon col={col} />

        {sortDir && (
          <span className="text-sky-500 flex-shrink-0">
            {sortDir === 'asc' ? <SortAsc className="w-3 h-3" /> : <SortDesc className="w-3 h-3" />}
          </span>
        )}

        {col._note && (
          <StickyNote
            className="w-3 h-3 text-amber-400 cursor-help flex-shrink-0"
            onMouseEnter={(e) => setHoverNote({ text: col._note!, x: e.clientX, y: e.clientY })}
            onMouseMove={(e) => setHoverNote({ text: col._note!, x: e.clientX, y: e.clientY })}
            onMouseLeave={() => setHoverNote(null)}
          />
        )}

        {!renaming && <ChevronDown className="w-3 h-3 text-slate-300 opacity-0 group-hover/head:opacity-100 transition-opacity flex-shrink-0" />}
      </div>

      {hoverNote && (
        <div
          className="fixed z-[60] max-w-[240px] p-2.5 bg-slate-800 text-white text-[11px] rounded-lg shadow-lg pointer-events-none"
          style={{ left: hoverNote.x + 10, top: hoverNote.y - 10 }}
        >
          {hoverNote.text}
        </div>
      )}

      {menu && (
        <HeaderMenu
          x={menu.x}
          y={menu.y}
          col={col}
          onClose={() => setMenu(null)}
          onEditNote={() => h.onOpenNoteEdit(col)}
          onSortAsc={() => h.onSortColumn(col.key, 'asc')}
          onSortDesc={() => h.onSortColumn(col.key, 'desc')}
          onGroupBy={() => h.onGroupColumn(col.key)}
          onSetSource={() => h.onOpenSourceEdit(col)}
        />
      )}
    </>
  );
}

/**
 * A data-column header. The grip handle carries the dnd-kit listeners — binding
 * them to the whole cell (as the old HTML5 drag did) would swallow the
 * double-click-rename and the header menu's click.
 */
function SortableHeaderCell({
  header, col, handlers,
}: {
  header: GridHeader;
  col: DisplayColumn;
  handlers: HeaderHandlers;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: header.column.id });

  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.8 : 1,
    ...dndPositionStyle(header.column.getIsPinned() !== false, isDragging),
  };

  return (
    <DataGridTableHeadRowCell header={header} dndRef={setNodeRef} dndStyle={style}>
      <div className="flex items-center gap-0.5">
        {/* The label leads the cell. The grip used to sit in front of it, and
            with the source indicator that pushed every app-variant header label
            36px right of its column's left edge — measured 48px from the
            checkbox to the label, against 12px in every page table and in this
            grid's own body cells, whose text starts at 12px. Trailing the grip
            puts the label back on the same 12px inset as the rest of the app,
            and lines the header up with the data underneath it. */}
        <div className="grow min-w-0">
          <HeaderCellContent col={col} handlers={handlers} />
        </div>
        <Button
          size="icon"
          variant="ghost"
          className={cn(
            'size-6 shrink-0',
            isDragging ? 'cursor-grabbing' : 'cursor-grab active:cursor-grabbing',
            // The resize handle is an absolutely positioned 20px strip at the
            // cell's end edge, so it reaches ~8px into the content box. Without
            // this the grip would sit under that strip and lose the right of
            // its 24px to a hit area belonging to something else.
            header.column.getCanResize() && 'me-4',
          )}
          {...attributes}
          {...listeners}
          aria-label={`Drag to reorder ${col.label}`}
        >
          <GripVerticalIcon className="size-3.5 opacity-40 hover:opacity-80" aria-hidden="true" />
        </Button>
        {header.column.getCanResize() && <DataGridTableHeadRowCellResize header={header} />}
      </div>
    </DataGridTableHeadRowCell>
  );
}

/**
 * Position/stacking for a dnd-sortable cell, which must not fight the freeze.
 *
 * `dndStyle` is spread onto the `<th>`/`<td>` AFTER ReUI's `getPinningStyles`,
 * so a bare `position: 'relative'` here silently cancels a frozen cell's
 * `position: sticky` — the header stays pinned while its body cells scroll
 * away underneath, which looks like a header/body misalignment rather than a
 * missing sticky. The same `zIndex: 0` would also drop the cell out of the
 * grid's pinned layer (z 30) and let neighbouring columns paint over it.
 *
 * So a pinned cell claims NOTHING but the drag lift. Returning an empty object
 * matters: a key present with an `undefined` value still overwrites what
 * `getPinningStyles` set, which is how `zIndex: undefined` was silently wiping
 * the pinned layer's `z-index: 30` and `transform: undefined` its
 * `translateZ(0)`.
 */
function dndPositionStyle(isPinned: boolean, isDragging: boolean): CSSProperties {
  if (isPinned) return isDragging ? { zIndex: 31 } : {};
  return { position: 'relative', zIndex: isDragging ? 1 : 0 };
}

/** A body cell that moves with its column during a reorder drag. */
function SortableBodyCell({ cell }: { cell: GridCell }) {
  const { isDragging, setNodeRef, transform, transition } = useSortable({ id: cell.column.id });

  const style: CSSProperties = {
    opacity: isDragging ? 0.8 : 1,
    transform: CSS.Translate.toString(transform),
    transition,
    ...dndPositionStyle(cell.column.getIsPinned() !== false, isDragging),
  };

  return (
    <DataGridTableBodyRowCell cell={cell} dndRef={setNodeRef} dndStyle={style}>
      {flexRender(cell.column.columnDef.cell, cell.getContext())}
    </DataGridTableBodyRowCell>
  );
}

export function DataTable<TId extends string | number = number>({
  columns, data,
  selectedRows, rowHeight, condColors = [], editable = false, canDelete = false, sorts = [],
  onToggleRow, onViewDetail, onEditDetail, onDeleteRow,
  onResizeColumn, onReorderColumn, onRenameColumn, onUpdateNote,
  onSortColumn, onGroupColumn, onSetSource,
  totalCount, page = 1, pageSize = 50, onPageChange, onPageSizeChange, pageSizes = PAGE_SIZES, pageUnit,
  variant = 'app', fillHeight = false, rowActions, onRowClick, hiddenColumns, emptyMessage,
  bodyTextClass, surfaceClassName, headerRowClassName, selectColumnCentered, truncateCells, selectCheckboxSquare, hexPalette, columnsResizable, fillTemplate,
  expandedRow, isRowExpanded, footer, frozenColumns, headerFrozen = true,
}: DataTableProps<TId>) {
  // Template FINAL opt-in: prop eksplisit caller selalu menang. Flag boolean
  // destrukturisasi TANPA default di atas supaya `undefined` (tidak ditulis)
  // bisa dibedakan dari `false` eksplisit; nilai efektif dihitung sekali di
  // sini dan HANYA nama lokal efektif yang dipakai body fungsi di bawah.
  const effectiveHexPalette = hexPalette ?? fillTemplate ?? false;
  const effectiveSelectColumnCentered = selectColumnCentered ?? fillTemplate ?? false;
  const effectiveTruncateCells = truncateCells ?? fillTemplate ?? false;
  const effectiveSelectCheckboxSquare = selectCheckboxSquare ?? fillTemplate ?? false;
  const effectiveColumnsResizable = columnsResizable ?? (fillTemplate ? false : true);
  const effectiveBodyTextClass = bodyTextClass ?? (fillTemplate ? 'text-[12px] font-normal text-neutral-950 dark:text-foreground' : 'text-[13px]');
  const effectiveRowHeight: RowHeight = rowHeight ?? (fillTemplate ? 'relaxed' : 'medium');
  // Per-row actions live in a selection toolbar, never in a table column.
  // Callers with no controlled selection receive local selection for their actions.
  const isPlain = variant === 'plain';
  const [actionSelection, setActionSelection] = useState<Set<TId>>(new Set());
  const hasControlledSelection = selectedRows !== undefined && onToggleRow !== undefined;
  const hasRowActions = Boolean(rowActions || onViewDetail || onEditDetail || onDeleteRow);
  const effectiveSelection = hasControlledSelection ? selectedRows : actionSelection;
  const toggleSelection = useCallback((id: TId) => {
    if (hasControlledSelection) {
      onToggleRow?.(id);
      return;
    }
    setActionSelection((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, [hasControlledSelection, onToggleRow]);
  const hasSelection = hasControlledSelection || hasRowActions;
  const footerRow = isValidElement<{ children?: React.ReactNode }>(footer) && footer.type === 'tr'
    ? cloneElement(footer, {},
      hasSelection && !hasControlledSelection ? <td aria-hidden="true" /> : null,
      ...Children.toArray(footer.props.children),
      <td aria-hidden="true" className="p-0" />,
    )
    : footer;
  const selectedActionRow = effectiveSelection?.size === 1
    ? data.find((row) => effectiveSelection.has(row.id as TId))
    : undefined;
  const isPaginated = onPageChange !== undefined;
  // `?? []` produces a NEW array on every render, which would invalidate every
  // useMemo that lists it as a dependency. The props already default to `[]`,
  // so this only guards a caller that explicitly passes null/undefined.
  const effectiveCondColors = useMemo(() => condColors ?? [], [condColors]);
  const effectiveSorts = useMemo(() => sorts ?? [], [sorts]);
  const recordCount = totalCount ?? data.length;
  const currentPage = page ?? 1;
  const currentPageSize = pageSize ?? 50;

  // Note edit popup
  const [noteEditingCol, setNoteEditingCol] = useState<string | null>(null);
  const [noteEditValue, setNoteEditValue] = useState('');

  // Source edit popup
  const [sourceEditingCol, setSourceEditingCol] = useState<string | null>(null);
  const [sourceIconValue, setSourceIconValue] = useState('');
  const [sourceLabelValue, setSourceLabelValue] = useState('');

  const handleOpenNoteEdit = useCallback((col: DisplayColumn) => {
    setNoteEditingCol(col.key);
    setNoteEditValue(col._note || '');
  }, []);

  const handleOpenSourceEdit = useCallback((col: DisplayColumn) => {
    setSourceEditingCol(col.key);
    setSourceIconValue(col._source?.sourceIcon || '');
    setSourceLabelValue(col._source?.sourceLabel || '');
  }, []);

  // Lookup from a column id back to its display config, for the headers and
  // cells this component renders itself.
  const colById = useMemo(() => {
    const map = new Map<string, DisplayColumn>();
    for (const col of columns) map.set(col.key, col);
    return map;
  }, [columns]);

  const headerHandlers = useMemo<HeaderHandlers>(() => ({
    sorts: effectiveSorts,
    onRenameColumn: onRenameColumn ?? (() => {}),
    onSortColumn: onSortColumn ?? (() => {}),
    onGroupColumn: onGroupColumn ?? (() => {}),
    onOpenNoteEdit: handleOpenNoteEdit, onOpenSourceEdit: handleOpenSourceEdit,
  }), [effectiveSorts, onRenameColumn, onSortColumn, onGroupColumn, handleOpenNoteEdit, handleOpenSourceEdit]);

  const saveNoteEdit = (key: string) => {
    onUpdateNote?.(key, noteEditValue.trim());
    setNoteEditingCol(null);
  };

  const saveSourceEdit = (key: string) => {
    onSetSource?.(key, sourceIconValue, sourceLabelValue.trim());
    setSourceEditingCol(null);
  };

  // ---- column definitions -------------------------------------------------

  const sizingColumns = useMemo<DataTableColumnSize[]>(() => columns.map((col) => {
    const minSize = col.minSize ?? 40;
    return {
      id: col.key,
      size: parseFloat(col.width) || 100,
      minSize,
      maxSize: Math.max(col.maxSize ?? Number.MAX_SAFE_INTEGER, minSize),
      enabled: col.enableResizing !== false,
    };
  }), [columns]);

  const columnDefs = useMemo<ColumnDef<DataGridFeatures, GridRow>[]>(() => {
    const selectColumn: ColumnDef<DataGridFeatures, GridRow> = {
      id: SELECT_COLUMN_ID,
      header: () => <DataGridTableRowSelectAll />,
      cell: ({ row }) => (
        <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center">
          <DataGridTableRowSelect row={row} />
        </div>
      ),
      enableSorting: false,
      enableResizing: false,
      enableHiding: false,
      // Default: 12px inset + 16px checkbox rata-kiri. Centered (c7):
      // 36px dengan checkbox ditengahkan — kotak tegas `h-4 w-4 rounded-sm
      // border-primary` dari ui/checkbox tetap utuh, hanya posisi/lebar
      // sel yang berubah agar terbaca jelas.
      size: effectiveSelectColumnCentered ? SELECT_COLUMN_WIDTH_CENTERED : SELECT_COLUMN_WIDTH,
      meta: effectiveSelectColumnCentered
        // pe-0 di header: ReUI memberi `[&:has([role=checkbox])]:pe-0`
        // pada th sel select, yang menggeser box +6px dari baris body
        // (inset 18px vs 12px). pe-0 di sini menetralkannya (meta
        // diteruskan terakhir oleh ReUI) sehingga inset header = body.
        ? { headerClassName: 'text-center align-middle pe-0', cellClassName: 'text-center align-middle' }
        : { headerClassName: 'pe-0', cellClassName: 'pe-0' },
    };

    const dataColumns: ColumnDef<DataGridFeatures, GridRow>[] = columns.map((col, index) => ({
      id: col.key,
      // An accessor function keeps the column keyed by the raw field name while
      // avoiding deep-key typing against an open `Record<string, unknown>`.
      accessorFn: (row: GridRow) => row[col.key],
      // In the app variant the visible header chrome is rendered by this
      // component's own `<thead>` (see `SortableHeaderCell`), so this template
      // only has to exist for TanStack to build the column around. The plain
      // variant renders the label here, because it has no custom `<thead>`.
      header: isPlain ? () => col.label : () => null,
      cell: (ctx) => {
        // A caller-supplied renderer wins over everything: it is the escape
        // hatch for cells this grid has no business knowing about.
        if (col.render) return col.render(ctx.row.original);
        const value = ctx.getValue();
        if (col.badge) {
          const badgeVariant = getBadgeClass(value);
          return (
            <span className={cn('inline-flex items-center px-2 py-[3px] rounded-full text-[11px] font-semibold leading-none', getBadgeStyles(badgeVariant))}>
              {String(value)}
            </span>
          );
        }
        const text = col.format === 'currency' ? formatCurrency(value)
          : col.format === 'percent' ? `${value}%` : String(value ?? '-');
        // Pengaman clipping opt-in (`truncateCells`): teks outlier terpotong
        // di batas kolomnya sendiri (ellipsis, teks penuh di `title`) —
        // tidak mengecat di atas kolom tetangga. Default false = span lama.
        return effectiveTruncateCells
          ? <span title={text} className="block max-w-full truncate">{text}</span>
          : <span title={text}>{text}</span>;
      },
      enableSorting: false,
      enableHiding: false,
      enableResizing: effectiveColumnsResizable && sizingColumns[index].enabled,
      minSize: sizingColumns[index].minSize,
      maxSize: sizingColumns[index].maxSize,
      size: sizingColumns[index].size,
      meta: {
        headerTitle: col.label,
        headerClassName: col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : undefined,
        cellClassName: cn(
          'whitespace-nowrap text-slate-700 dark:text-foreground',
          col.align === 'right' && 'text-right',
          col.align === 'center' && 'text-center',
        ),
      },
    }));

    return [
      ...(hasSelection ? [selectColumn] : []),
      ...dataColumns,
    ];
  }, [columns, sizingColumns, isPlain, hasSelection, effectiveSelectColumnCentered, effectiveTruncateCells, effectiveColumnsResizable]);

  // ---- controlled table state --------------------------------------------

  const rowSelection = useMemo<RowSelectionState>(() => {
    const out: RowSelectionState = {};
    for (const id of effectiveSelection ?? []) out[String(id)] = true;
    return out;
  }, [effectiveSelection]);

  // The page tables keep their hide/show-columns choice in a `Set<string>`;
  // the grid wants a map of the hidden keys.
  const columnVisibility = useMemo(() => {
    const out: Record<string, boolean> = {};
    for (const key of hiddenColumns ?? []) out[key] = false;
    return out;
  }, [hiddenColumns]);

  // Frozen columns, as TanStack's pinning state.
  //
  // Rebuilt from `columns` order on purpose (see the `frozenColumns` prop
  // comment): the array order decides both the sticky offsets and where the
  // pinned columns render, and a `Set` has no order to give. Gaps are dropped
  // here as well, so a stale entry left in localStorage cannot hoist a column
  // out of place — the result is always the dense prefix of the caller's set.
  //
  // The select column joins the frozen group whenever anything else is frozen.
  // It is not a data column, so the caller never lists it, but pinning hoists
  // columns: leaving it unpinned would push the checkbox to the right of the
  // first frozen data column and break the "checkbox is the first cell" layout
  // every page table depends on. The action column is deliberately NOT pinned —
  // it keeps scrolling with the data, exactly as before.
  const frozenKeys = useMemo(() => {
    if (!frozenColumns || frozenColumns.size === 0) return [];
    const hidden = hiddenColumns ?? new Set<string>();
    const keys: string[] = [];
    for (const col of columns) {
      if (hidden.has(col.key)) continue;
      if (!frozenColumns.has(col.key)) break;
      keys.push(col.key);
    }
    return keys;
  }, [columns, frozenColumns, hiddenColumns]);

  const hasFrozen = frozenKeys.length > 0;

  const columnPinning = useMemo(
    () => ({
      start: hasFrozen && hasSelection ? [SELECT_COLUMN_ID, ...frozenKeys] : frozenKeys,
      end: [] as string[],
    }),
    [frozenKeys, hasFrozen, hasSelection],
  );

  // Without a page handler the caller is showing every row it passed, so ask
  // the row model for all of them rather than a 10-row first page.
  const pagination = useMemo<PaginationState>(
    () => (isPaginated
      ? { pageIndex: Math.max(0, currentPage - 1), pageSize: currentPageSize }
      : { pageIndex: 0, pageSize: Math.max(1, data.length) }),
    [isPaginated, currentPage, currentPageSize, data.length],
  );

  const pageCount = Math.max(1, Math.ceil(recordCount / Math.max(1, currentPageSize)));

  const [localWidths, setLocalWidths] = useState<ColumnSizingState>({});
  const [viewportWidth, setViewportWidth] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const stretchPlain = isPlain && !hasFrozen && !onResizeColumn;

  useEffect(() => {
    const viewport = cardRef.current?.querySelector('[data-slot="scroll-area-viewport"]');
    if (!stretchPlain || !viewport) return;
    const measure = () => setViewportWidth(viewport.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [stretchPlain]);

  // Keep caller-owned widths authoritative; local grids store only deliberate
  // resizes, not the viewport's transient share of free space.
  const columnSizing = useMemo<ColumnSizingState>(() => {
    if (onResizeColumn) return Object.fromEntries(sizingColumns.map((col) => [col.id, clampColumnSize(col.size, col)]));
    return resolvePlainColumnSizing(
      sizingColumns.filter((col) => !hiddenColumns?.has(col.id)),
      // Resize user mati: lebar drag lama tidak dipakai lagi; lebar declared
      // + stretch responsif (bukan handle user) yang menentukan ukuran.
      effectiveColumnsResizable ? localWidths : {},
      viewportWidth,
      hasSelection ? (effectiveSelectColumnCentered ? SELECT_COLUMN_WIDTH_CENTERED : SELECT_COLUMN_WIDTH) : 0,
      stretchPlain,
    );
  }, [effectiveColumnsResizable, hasSelection, hiddenColumns, localWidths, onResizeColumn, effectiveSelectColumnCentered, sizingColumns, stretchPlain, viewportWidth]);

  const handleColumnSizingChange = useCallback((updater: unknown) => {
    // Grid tanpa resize user: sizing dikendalikan memo di atas, TanStack
    // tidak boleh menulis override lebar dari gesture apa pun.
    if (!effectiveColumnsResizable) return;
    const next = typeof updater === 'function'
      ? (updater as (old: ColumnSizingState) => ColumnSizingState)(columnSizing)
      : (updater as ColumnSizingState);
    if (onResizeColumn) {
      for (const col of sizingColumns) {
        if (next[col.id] !== undefined && next[col.id] !== columnSizing[col.id]) {
          onResizeColumn(col.id, clampColumnSize(next[col.id], col));
        }
      }
      return;
    }
    setLocalWidths((old) => {
      const widths = { ...old };
      for (const col of sizingColumns) {
        if (!col.enabled || columnSizing[col.id] === undefined) continue;
        if (next[col.id] === undefined) delete widths[col.id];
        else if (next[col.id] !== columnSizing[col.id]) widths[col.id] = clampColumnSize(next[col.id], col);
      }
      return widths;
    });
  }, [columnSizing, effectiveColumnsResizable, onResizeColumn, sizingColumns]);

  // ReUI's checkbox writes a whole RowSelectionState; the caller keeps a
  // `Set` of its own ids and toggles one at a time, so replay the difference
  // through its existing per-row handler. Ids are matched as strings (that is
  // what the grid keys rows by) but handed back in the caller's own type, so
  // numeric ids stay numbers and UUIDs stay strings.
  const handleRowSelectionChange = useCallback((updater: unknown) => {
    if (!toggleSelection) return;
    const current = effectiveSelection ?? new Set<TId>();
    const next = typeof updater === 'function'
      ? (updater as (old: RowSelectionState) => RowSelectionState)(rowSelection)
      : (updater as RowSelectionState);
    const nextIds = new Set(Object.keys(next).filter((k) => next[k]));
    // Recover the caller's original value for each selected key, preferring
    // the rows on screen; fall back to the key itself for a page that has
    // since changed.
    const byKey = new Map<string, TId>();
    for (const id of current) byKey.set(String(id), id);
    for (const row of data) {
      const id = row.id as TId | undefined;
      if (id !== undefined && id !== null) byKey.set(String(id), id);
    }
    const asId = (key: string): TId => byKey.get(key) ?? (key as TId);
    for (const key of nextIds) {
      if (!current.has(asId(key))) toggleSelection(asId(key));
    }
    for (const id of current) {
      if (!nextIds.has(String(id))) toggleSelection(id);
    }
  }, [rowSelection, effectiveSelection, toggleSelection, data]);

  // Pinning is fully controlled by the page's frozen-column set, so there is
  // nothing to write back. The handler exists only to keep TanStack from
  // keeping an uncontrolled copy; the state it would publish is discarded.
  const handleColumnPinningChange = useCallback(() => {}, []);

  const handlePaginationChange = useCallback((updater: unknown) => {    const next = typeof updater === 'function'
      ? (updater as (old: PaginationState) => PaginationState)(pagination)
      : (updater as PaginationState);
    if (next.pageSize !== pagination.pageSize) {
      onPageSizeChange?.(next.pageSize);
      return;
    }
    if (next.pageIndex !== pagination.pageIndex) onPageChange?.(next.pageIndex + 1);
  }, [pagination, onPageChange, onPageSizeChange]);

  const table = useTable({
    features: dataGridFeatures,
    columns: columnDefs,
    data,
    getRowId: (row: GridRow) => String(row.id),
    manualPagination: true,
    pageCount,
    state: {
      columnSizing,
      rowSelection,
      pagination,
      columnVisibility,
      columnPinning,
    },
    // The frozen set is owned by the page (it is persisted in its column
    // settings), so pinning is controlled: this component renders whatever it
    // is given and there is no in-grid pin affordance to write back. Without a
    // handler TanStack would keep a second, uncontrolled copy that immediately
    // diverges from the caller's.
    onColumnPinningChange: handleColumnPinningChange,
    onColumnSizingChange: handleColumnSizingChange,
    onRowSelectionChange: handleRowSelectionChange,
    onPaginationChange: handlePaginationChange,
  });

  // ---- column reordering --------------------------------------------------

  const sensors = useSensors(
    useSensor(MouseSensor, {}),
    useSensor(TouchSensor, {}),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Column reordering is a pure gesture: the resulting order is written back
  // through `onReorderColumn` and returns as the `columns` prop order.
  const orderableIds = useMemo(() => columns.map((c) => c.key), [columns]);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = columns.find((c) => c.key === active.id);
    const to = columns.find((c) => c.key === over.id);
    if (!from || !to) return;
    // Reordering needs both the caller's commit handler and each column's
    // position in its full list; the plain variant supplies neither.
    if (onReorderColumn === undefined) return;
    if (from._originalIndex === undefined || to._originalIndex === undefined) return;
    onReorderColumn(from._originalIndex, to._originalIndex);
  }, [columns, onReorderColumn]);

  // A column drag reads as horizontal; locking y keeps the ghost on its row.
  const restrictToHorizontal = useCallback<Modifier>(({ transform }) => ({ ...transform, y: 0 }), []);
  const modifiers = useMemo(() => [restrictToHorizontal], [restrictToHorizontal]);

  // ---- render -------------------------------------------------------------

  const headerGroup = table.getHeaderGroups()[0];
  const headers = headerGroup?.headers ?? [];
  // Resolve the three header groups BY ID, not by position.
  //
  // Position slicing (`headers[0]` is the checkbox, last is the action column)
  // only holds while no column is pinned: `table.getHeaderGroups()` hoists
  // pinned columns to the front (`[...left, ...center, ...right]`), so the
  // moment a data column is frozen, `headers[0]` stops being the checkbox and
  // every header shifts one cell left of its body column. Looking each one up
  // by its id keeps the mapping correct under pinning, and costs nothing when
  // nothing is pinned.
  //
  // The data headers then follow `columns` order rather than the hoisted header
  // order, which is what the body already does (`row.getVisibleCells()` returns
  // start-pinned cells first too, but the cells are rendered from the column
  // list). Both sides therefore agree on order without either having to know
  // about pinning.
  const headerById = new Map(headers.map((h) => [h.column.id, h]));
  const selectHeader = hasSelection ? headerById.get(SELECT_COLUMN_ID) : undefined;
  const dataHeaders = columns
    .map((col) => headerById.get(col.key))
    .filter((h): h is GridHeader => h !== undefined);
  const rows = table.getRowModel().rows;

  // The two variants replaced two different headers. The app variant is the
  // legacy grid's own header — small, uppercase, widely tracked. The plain
  // variant replaced page tables whose header was `T_TH`: 12px, sentence case.
  // Forcing the app treatment onto the plain header shrank every label and
  // spread its letters wider than the data underneath, which is what read as
  // "fontnya nggak fit".
  //
  // Match T_TH's softer semibold/slate treatment without changing either
  // variant's size, uppercase transform, tracking or dark-mode readability.
  // (A page may override weight/colour via `headerRowClassName`, merged last
  // through `cn` below, without changing the shared header elsewhere.)
  const headerRowClass = cn(
    isPlain
      ? fillTemplate
        ? '[&>th]:h-10 [&>th]:text-[12px] [&>th]:font-medium [&>th]:text-slate-700 dark:[&>th]:text-foreground'
        : '[&>th]:h-10 [&>th]:text-[12px] [&>th]:font-semibold [&>th]:text-slate-700 dark:[&>th]:text-foreground'
      : '[&>th]:h-10 [&>th]:text-[11px] [&>th]:font-semibold [&>th]:uppercase [&>th]:tracking-wider [&>th]:text-slate-700 dark:[&>th]:text-foreground',
    headerRowClassName,
  );

  // The app variant fills the viewport and carries its own page padding; the
  // plain variant is embedded in a page that already provides both.
  const containerClass = isPlain
    ? cn('relative min-h-0 min-w-0 flex flex-col', fillHeight && 'flex-1 overflow-hidden')
    : 'flex-1 min-h-0 min-w-0 flex flex-col px-6 pb-4 relative';

  const resolvedEmpty = emptyMessage ?? (
    <div className="py-10 text-center">
      <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-slate-100 dark:bg-muted flex items-center justify-center">
        <svg className="w-7 h-7 text-slate-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 7.5l-.625 10.632a2.25 2.25 0 01-2.247 2.118H6.622a2.25 2.25 0 01-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
        </svg>
      </div>
      <h3 className="text-sm font-semibold text-slate-700 dark:text-foreground mb-1">No Data Available</h3>
      <p className="text-xs text-slate-400">Try adjusting your filters or add new data</p>
    </div>
  );

  return (
    <div className={containerClass} data-fill-table={(isPlain && fillHeight) || undefined}>
      {hasRowActions && effectiveSelection && effectiveSelection.size > 0 && (
        <div role="toolbar" aria-label="Tindakan baris terpilih" className="mb-2 flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 px-3 py-2">
          <span className="text-xs text-muted-foreground">{effectiveSelection.size} baris dipilih</span>
          {selectedActionRow ? rowActions ? rowActions(selectedActionRow) : (
            <>
              {onViewDetail && <Button type="button" variant="outline" size="sm" onClick={() => onViewDetail(selectedActionRow.id as TId)}><Eye /> Lihat</Button>}
              {editable && onEditDetail && <Button type="button" variant="outline" size="sm" onClick={() => onEditDetail(selectedActionRow.id as TId)}><Pencil /> Edit</Button>}
              {editable && canDelete && onDeleteRow && <Button type="button" variant="destructive" size="sm" onClick={() => onDeleteRow(selectedActionRow.id as TId)}><Trash2 /> Hapus permanen</Button>}
            </>
          ) : <span className="text-xs text-muted-foreground">Pilih satu baris untuk tindakan per catatan.</span>}
          <Button type="button" variant="ghost" size="sm" onClick={() => {
            for (const id of effectiveSelection) toggleSelection(id);
          }}>Bersihkan pilihan</Button>
        </div>
      )}
      {/* Inline note edit modal */}
      {noteEditingCol && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center" onClick={() => setNoteEditingCol(null)}>
          <div className="absolute inset-0 bg-slate-900/20" />
          <div className="relative bg-white dark:bg-popover dark:text-popover-foreground rounded-xl shadow-xl border border-gray-100 dark:border-border p-5 w-[360px] animate-scaleIn" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[13px] font-semibold text-slate-700 dark:text-foreground mb-3">
              Edit Field Description — {colById.get(noteEditingCol)?.label}
            </h3>
            <textarea
              autoFocus
              value={noteEditValue}
              onChange={(e) => setNoteEditValue(e.target.value)}
              placeholder="Enter field description..."
              className="w-full h-20 px-3 py-2 text-[12px] border border-gray-200 dark:border-input dark:bg-card dark:text-foreground rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200 dark:focus:ring-ring/30 resize-none"
            />
            <div className="flex justify-end gap-2 mt-3">
              <button onClick={() => setNoteEditingCol(null)} className="px-3 py-1.5 text-[12px] text-slate-500 dark:text-muted-foreground hover:bg-slate-50 dark:hover:bg-accent rounded-lg">Cancel</button>
              <button onClick={() => saveNoteEdit(noteEditingCol)} className="px-3 py-1.5 text-[12px] text-primary-foreground bg-primary hover:bg-primary/90 rounded-lg">Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Source indicator edit modal */}
      {sourceEditingCol && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center" onClick={() => setSourceEditingCol(null)}>
          <div className="absolute inset-0 bg-slate-900/20" />
          <div className="relative bg-white dark:bg-popover dark:text-popover-foreground rounded-xl shadow-xl border border-gray-100 dark:border-border p-5 w-[380px] animate-scaleIn" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[13px] font-semibold text-slate-700 dark:text-foreground">
                Set Source Indicator — {colById.get(sourceEditingCol)?.label}
              </h3>
              <button onClick={() => setSourceEditingCol(null)} className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:bg-slate-100 transition-colors">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="mb-3">
              <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-2">Icon</label>
              <div className="grid grid-cols-6 gap-2">
                {sourceIconOptions.map((opt) => {
                  const IconComp = opt.value ? sourceIconMap[opt.value] : CloudOff;
                  return (
                    <button
                      key={opt.value}
                      onClick={() => setSourceIconValue(opt.value)}
                      className={cn(
                        'flex flex-col items-center gap-1 p-2 rounded-lg border transition-all',
                        sourceIconValue === opt.value
                          ? 'border-slate-400 bg-slate-50 dark:border-ring dark:bg-accent shadow-sm'
                          : 'border-gray-100 dark:border-border hover:border-gray-200 dark:hover:border-input hover:bg-slate-50 dark:hover:bg-accent',
                      )}
                      title={opt.label}
                    >
                      {IconComp && <IconComp className={cn('w-4 h-4', opt.color)} />}
                      <span className="text-[9px] text-slate-500">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mb-4">
              <label className="block text-[11px] font-semibold text-slate-500 uppercase tracking-wider mb-1.5">Tooltip Label</label>
              <input
                autoFocus
                value={sourceLabelValue}
                onChange={(e) => setSourceLabelValue(e.target.value)}
                placeholder="e.g. Sync from Supabase, Manual input..."
                className="w-full px-3 py-2 text-[12px] border border-gray-200 dark:border-input dark:bg-card dark:text-foreground rounded-lg outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200 dark:focus:ring-ring/30"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button onClick={() => setSourceEditingCol(null)} className="px-3 py-1.5 text-[12px] text-slate-500 dark:text-muted-foreground hover:bg-slate-50 dark:hover:bg-accent rounded-lg">Cancel</button>
              <button onClick={() => saveSourceEdit(sourceEditingCol)} className="px-3 py-1.5 text-[12px] text-primary-foreground bg-primary hover:bg-primary/90 rounded-lg">Save</button>
            </div>
          </div>
        </div>
      )}

      <DataGrid
        table={table}
        recordCount={recordCount}
        emptyMessage={resolvedEmpty}
        tableLayout={{
          columnsResizable: effectiveColumnsResizable,
          columnsResizeMode: effectiveColumnsResizable ? 'onEnd' : undefined,
          headerSticky: headerFrozen,
          rowBorder: true,
          headerBorder: true,
          columnsPinnable: hasFrozen,
          width: 'fixed',
        }}
        tableClassNames={{
          headerSticky: effectiveHexPalette ? HEX_PALETTE_HEADER_STICKY : 'sticky top-0 z-40 bg-white dark:bg-card',
          headerRow: cn('group/head', headerRowClass, effectiveHexPalette && HEX_PALETTE_HEADER_TEXT),
          bodyRow: ROW_HEIGHT_CLASSES[effectiveRowHeight],
          // ReUI's own base class sets `text-sm` (14px). The app variant always
          // wanted 13px, and the plain variant replaced page tables whose
          // `T_TABLE` was 13px too — so both variants override it here rather
          // than letting the grid's default win.
          base: effectiveBodyTextClass,
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2.5">
          <Card ref={cardRef} className={cn('min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden p-0', isPlain && 'rounded-none border-0 shadow-none', fillTemplate && isPlain && 'rounded-lg border-0 bg-white dark:bg-card shadow-none', surfaceClassName)}>
          <DataGridContainer className="flex-1 min-h-0 flex flex-col">
            <DataGridScrollArea className="h-full">
              <DndContext
                collisionDetection={closestCenter}
                modifiers={modifiers}
                onDragEnd={handleDragEnd}
                sensors={sensors}
              >
                <DataGridTableViewport>
                  <DataGridTableBase>
                    <DataGridTableHead>
                      <DataGridTableHeadRow rowId={headerGroup?.id ?? 'header'}>
                        {selectHeader && (
                          <DataGridTableHeadRowCell header={selectHeader}>
                            {effectiveSelectCheckboxSquare ? (
                              <span className={SELECT_CHECKBOX_SQUARE_HEADER_CLASS}>
                                {flexRender(selectHeader.column.columnDef.header, selectHeader.getContext())}
                              </span>
                            ) : flexRender(selectHeader.column.columnDef.header, selectHeader.getContext())}
                          </DataGridTableHeadRowCell>
                        )}

                        <SortableContext items={orderableIds} strategy={horizontalListSortingStrategy}>
                          {dataHeaders.map((header) => {
                            const col = colById.get(header.column.id);
                            if (!col) return null;
                            // The plain variant has no rename/note/menu chrome, so
                            // its header is just the label, aligned like the cells.
                            if (isPlain) {
                              return (
                                <DataGridTableHeadRowCell key={header.id} header={header}>
                                  <span
                                    className={cn(
                                      'block truncate',
                                      effectiveColumnsResizable && header.column.getCanResize() && 'pe-2',
                                      col.align === 'right' && 'block text-right',
                                      col.align === 'center' && 'block text-center',
                                    )}
                                  >
                                    {col.label}
                                  </span>
                                  {effectiveColumnsResizable && header.column.getCanResize() && <DataGridTableHeadRowCellResize header={header} />}
                                </DataGridTableHeadRowCell>
                              );
                            }
                            return (
                              <Fragment key={header.id}>
                                <SortableHeaderCell header={header} col={col} handlers={headerHandlers} />
                              </Fragment>
                            );
                          })}
                        </SortableContext>

                        <DataGridTableFillHeadCell />
                      </DataGridTableHeadRow>
                    </DataGridTableHead>

                    <DataGridTableBody>
                      {rows.length === 0 && <DataGridTableEmpty />}
                      {rows.map((row: Row<DataGridFeatures, GridRow>) => {
                        const isSelected = row.getIsSelected();
                        const condClass = getRowCondColor(row.original, effectiveCondColors);
                        const id = row.original.id as TId;
                        const isExpanded = isRowExpanded?.(row.original) ?? false;
                        return (
                          <Fragment key={row.id}>
                          <tr
                            data-state={isSelected ? 'selected' : undefined}
                            onClick={onRowClick
                              ? () => onRowClick(row.original)
                              : (isPlain ? undefined : () => onViewDetail?.(id))}
                            className={cn(
                              'group transition-colors duration-100',
                              !isPlain && 'cursor-pointer',
                              onRowClick && 'cursor-pointer',
                              effectiveHexPalette ? HEX_PALETTE_SEPARATOR : ROW_SEPARATOR,
                              ROW_HEIGHT_CLASSES[effectiveRowHeight],
                              effectiveHexPalette && !isSelected && !condClass
                                ? (rows.indexOf(row) % 2 === 1 ? HEX_PALETTE_ROW_EVEN : HEX_PALETTE_ROW_ODD) + ' ' + HEX_PALETTE_ROW_HOVER
                                : isSelected
                                  ? (effectiveHexPalette ? HEX_PALETTE_ROW_SELECTED : 'bg-slate-50/60 dark:bg-accent/70')
                                  : condClass || 'hover:bg-slate-50 dark:hover:bg-muted',
                            )}
                          >
                            <SortableContext items={orderableIds} strategy={horizontalListSortingStrategy}>
                              {row.getVisibleCells().map((cell) => {
                                const isDataColumn = colById.has(cell.column.id);
                                if (isDataColumn) return <SortableBodyCell key={cell.id} cell={cell} />;
                                return (
                                  <DataGridTableBodyRowCell key={cell.id} cell={cell}>
                                    {effectiveSelectCheckboxSquare ? (
                                      <span className={SELECT_CHECKBOX_SQUARE_CLASS}>
                                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                      </span>
                                    ) : flexRender(cell.column.columnDef.cell, cell.getContext())}
                                  </DataGridTableBodyRowCell>
                                );
                              })}
                            </SortableContext>
                            <DataGridTableFillBodyCell />
                          </tr>
                          {isExpanded && expandedRow && (
                            <tr>
                              <td
                                colSpan={row.getVisibleCells().length + 1}
                                className="px-4 py-3"
                              >
                                {expandedRow(row.original)}
                              </td>
                            </tr>
                          )}
                          </Fragment>
                        );
                      })}
                    </DataGridTableBody>
                    {footerRow && <DataGridTableFoot>{footerRow}</DataGridTableFoot>}
                  </DataGridTableBase>
                </DataGridTableViewport>
              </DndContext>
            </DataGridScrollArea>
          </DataGridContainer>
          </Card>

          {isPaginated && (
            <PageFooter
              className="grow-0 shrink-0 rounded-t-none"
              page={currentPage}
              pageSize={currentPageSize}
              total={recordCount}
              loaded={data.length}
              unit={pageUnit}
              pageSizes={pageSizes}
              onPageChange={onPageChange}
              onPageSizeChange={onPageSizeChange}
            />
          )}
        </div>
      </DataGrid>
    </div>
  );
}
