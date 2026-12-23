import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { Pencil, Plus, Power, Search, Trash2, X } from 'lucide-react';
import { PermanentDeleteDialog } from '@/components/Modals/PermanentDeleteDialog';
import { canPermanentlyDelete } from '@/lib/permissions';
import type { PermanentDeleteResult } from '@/types/permanentDeletion';
import { AddCategoryDialog } from '@/components/Modals/AddCategoryDialog';
import { useAuth } from '@/contexts/AuthContext';
import type { AccessLevel } from '@/lib/dashboardAccess';
import { fetchAll, setActive } from '@/services/expenseCategories';
import {
  childrenOf,
  levelLabel,
  type CategoryLevel,
  type ExpenseCategory,
} from '@/lib/expenseCategories';
import { EMPTY_SELECTION, type CategorySelection } from '@/lib/expenseCategorySelection';
import {
  buildTrailLayout,
  trailLevelLabel,
  trailPath,
  TRAIL_COLUMNS,
  TRAIL_MIN_WIDTH,
  type TrailLayout,
} from '@/lib/expenseCategoryTrail';
import '@/kategori-trail.css';

// Kategori Biaya — tampilan Categories "Trail" seperti Finance app (Livou
// Suite): satu Division (Type) per tab, empat kolom rata kiri (Division → Main
// Category → Sub Category → Item). Tiap kategori adalah pill; hover menelusuri
// jalur leluhurnya, klik mengunci pilihan untuk aksi (ganti nama, aktif/
// nonaktif, hapus). Aturan hierarki tetap memakai lib/expenseCategories dan
// service yang sudah ada.

interface WirePath {
  id: string;
  d: string;
  dur: string;
  delay: string;
}

const EMPTY_LAYOUT: TrailLayout = {
  nodes: [],
  edges: [],
  height: 0,
  mainCount: 0,
  subCount: 0,
  itemCount: 0,
};

/** Pilihan cascade yang mengikuti satu kategori (untuk dialog tambah/ganti nama). */
function selectionFor(rows: readonly ExpenseCategory[], category: ExpenseCategory): CategorySelection {
  const parent = (id: number | null) => (id === null ? undefined : rows.find((row) => row.id === id));
  if (category.level === 'type') {
    return { ...EMPTY_SELECTION, typeId: category.id };
  }
  if (category.level === 'main') {
    return { ...EMPTY_SELECTION, typeId: category.parentId, mainId: category.id };
  }
  if (category.level === 'sub') {
    const main = parent(category.parentId);
    return { ...EMPTY_SELECTION, typeId: main?.parentId ?? null, mainId: main?.id ?? null, subId: category.id };
  }
  const sub = parent(category.parentId);
  const main = parent(sub?.parentId ?? null);
  return {
    typeId: main?.parentId ?? null,
    mainId: main?.id ?? null,
    subId: sub?.id ?? null,
    itemId: category.id,
  };
}

export function KategoriBiayaPage({ access = 'full' }: { access?: AccessLevel } = {}) {
  const { profile } = useAuth();
  const canManage = (profile.role === 'owner' || profile.role === 'finance') && access !== 'view' && access !== 'none';
  const canDelete = canPermanentlyDelete(profile.role) && access === 'full';

  const [rows, setRows] = useState<ExpenseCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [motion, setMotion] = useState(true);
  const [selectedTypeId, setSelectedTypeId] = useState<number | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [lockedId, setLockedId] = useState<string | null>(null);

  const [dialogLevel, setDialogLevel] = useState<CategoryLevel | null>(null);
  const [dialogSelection, setDialogSelection] = useState<CategorySelection>(EMPTY_SELECTION);
  const [editTarget, setEditTarget] = useState<ExpenseCategory | null>(null);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteIds, setDeleteIds] = useState<readonly string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchAll().then(({ data, error }) => {
      if (cancelled) return;
      if (error) setErrorMessage(`Gagal memuat kategori: ${error.message}`);
      else setRows(data ?? []);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const { data, error } = await fetchAll();
    if (error) setErrorMessage(`Gagal memuat kategori: ${error.message}`);
    else setRows(data ?? []);
    setLoading(false);
  }, []);

  // ===== Hierarki untuk trail =====
  const types = useMemo(
    () => childrenOf(rows, null, { includeInactive: true }),
    [rows],
  );
  const activeType = useMemo(
    () => types.find((type) => type.id === selectedTypeId) ?? types[0] ?? null,
    [types, selectedTypeId],
  );
  const layout = useMemo(
    () => (activeType ? buildTrailLayout(rows, activeType.id) : null),
    [rows, activeType],
  );
  const activeLayout = layout ?? EMPTY_LAYOUT;
  const needle = query.trim().toLowerCase();
  const queried = query.trim();

  // ===== Sorotan jalur (hover → klik terkunci → hasil pencarian) =====
  const activeIds = useMemo(() => {
    const active = new Set<string>();
    const parents = new Map(activeLayout.nodes.map((node) => [node.id, node.parent]));
    const addPath = (id: string | null) => {
      let cursor = id;
      while (cursor && !active.has(cursor)) {
        active.add(cursor);
        cursor = parents.get(cursor) ?? null;
      }
    };
    if (hoverId && parents.has(hoverId)) addPath(hoverId);
    else if (lockedId && parents.has(lockedId)) addPath(lockedId);
    else if (needle) {
      for (const node of activeLayout.nodes) {
        if (node.label.toLowerCase().includes(needle)) addPath(node.id);
      }
    }
    return active;
  }, [activeLayout, hoverId, lockedId, needle]);

  const activeEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const edge of activeLayout.edges) {
      if (activeIds.has(edge.from) && activeIds.has(edge.to)) ids.add(edge.id);
    }
    return ids;
  }, [activeLayout, activeIds]);

  const selectedId =
    hoverId && activeIds.has(hoverId)
      ? hoverId
      : lockedId && activeIds.has(lockedId)
        ? lockedId
        : null;
  const lockedNode = lockedId ? activeLayout.nodes.find((node) => node.id === lockedId) ?? null : null;
  const lockedCategory = lockedNode ? rows.find((row) => row.id === lockedNode.categoryId) ?? null : null;
  const hasFocus = activeIds.size > 0;

  // ===== Kabel Bézier: diukur dari pill yang benar-benar dirender =====
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [wires, setWires] = useState<{ w: number; h: number; paths: WirePath[] }>({
    w: TRAIL_MIN_WIDTH,
    h: 0,
    paths: [],
  });

  const measureWires = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !layout) return;
    const width = canvas.clientWidth || TRAIL_MIN_WIDTH;
    const height = canvas.offsetHeight || layout.height;
    const canvasRect = canvas.getBoundingClientRect();
    const rects = new Map<string, { left: number; right: number; y: number }>();

    canvas.querySelectorAll<HTMLElement>('[data-node-id]').forEach((element) => {
      const id = element.dataset.nodeId;
      if (!id) return;
      const box = element.getBoundingClientRect();
      rects.set(id, { left: box.left - canvasRect.left, right: box.right - canvasRect.left, y: box.top - canvasRect.top + box.height / 2 });
    });

    const paths: WirePath[] = [];
    layout.edges.forEach((edge, index) => {
      const from = rects.get(edge.from);
      const to = rects.get(edge.to);
      if (!from || !to) return;
      const x1 = from.right - 1;
      const y1 = from.y;
      const x2 = to.left + 1;
      const y2 = to.y;
      const dx = Math.max(26, (x2 - x1) * 0.5);
      const d = `M${x1.toFixed(1)} ${y1.toFixed(1)} C${(x1 + dx).toFixed(1)} ${y1.toFixed(1)} ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      paths.push({
        id: edge.id,
        d,
        dur: `${(2.4 + ((index * 37) % 18) / 10).toFixed(2)}s`,
        delay: `${(-((index * 53) % 29) / 10).toFixed(2)}s`,
      });
    });

    setWires((previous) => {
      const same =
        previous.w === width &&
        previous.h === height &&
        previous.paths.length === paths.length &&
        previous.paths.every((path, index) => path.d === paths[index]?.d);
      return same ? previous : { w: width, h: height, paths };
    });
  }, [layout]);

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => measureWires());
    return () => cancelAnimationFrame(frame);
  }, [measureWires, activeType?.id]);

  // Pusatkan viewport ke Division saat tab berganti.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !layout) return;
    const root = layout.nodes.find((node) => node.id === 'root');
    if (root) viewport.scrollTop = Math.max(0, root.y - viewport.clientHeight / 2);
  }, [layout]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measureWires());
      observer.observe(canvas);
    }
    window.addEventListener('resize', measureWires);
    const timer = window.setTimeout(measureWires, 80);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measureWires);
      window.clearTimeout(timer);
    };
  }, [measureWires, activeType?.id]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHoverId(null);
        setLockedId(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  function switchDivision(id: number) {
    if (id === activeType?.id) return;
    setSelectedTypeId(id);
    setHoverId(null);
    setLockedId(null);
    setWires((previous) => ({ ...previous, paths: [] }));
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }

  // ===== Aksi =====
  const openAdd = () => {
    if (!canManage) return;
    if (!lockedCategory) {
      setEditTarget(null);
      setDialogSelection(EMPTY_SELECTION);
      setDialogLevel('type');
      return;
    }
    const nextLevel: CategoryLevel = lockedCategory.level === 'type'
      ? 'main'
      : lockedCategory.level === 'main'
        ? 'sub'
        : 'item';
    setEditTarget(null);
    setDialogSelection(selectionFor(rows, lockedCategory));
    setDialogLevel(nextLevel);
  };

  const openRename = () => {
    if (!canManage || !lockedCategory) return;
    setEditTarget(lockedCategory);
    setDialogSelection(selectionFor(rows, lockedCategory));
    setDialogLevel(lockedCategory.level);
  };

  const handleToggleActive = useCallback(async (category: ExpenseCategory) => {
    if (!canManage) return;
    setBusyId(category.id);
    setMessage(null);
    setErrorMessage(null);
    const { error } = await setActive(category.id, !category.isActive);
    setBusyId(null);
    if (error) {
      setErrorMessage(`Gagal mengubah status: ${error.message}`);
      return;
    }
    setMessage(category.isActive
      ? `"${category.name}" dinonaktifkan. Kategori ini tidak lagi muncul di pilihan baru, tetapi riwayat lama tetap utuh.`
      : `"${category.name}" diaktifkan kembali.`);
    await refresh();
  }, [canManage, refresh]);

  const prepareDelete = () => {
    if (!canDelete || !lockedCategory || lockedCategory.level === 'type') return;
    setDeleteIds([String(lockedCategory.id)]);
    setDeleteDialogOpen(true);
  };

  const handleDeleted = async (result: PermanentDeleteResult) => {
    setDeleteDialogOpen(false);
    setLockedId(null);
    setHoverId(null);
    setErrorMessage(null);
    await refresh();
    setMessage(`${result.deletedIds.length} kategori dihapus permanen.${result.cleanupPending > 0 || result.cleanupError ? ' Pembersihan media masih tertunda; periksa status pembersihan.' : ''}`);
  };

  if (loading && rows.length === 0) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <p className="text-slate-400 text-sm">Loading Kategori Biaya...</p>
      </main>
    );
  }

  // ===== Ringkasan footer =====
  let summary: ReactNode;
  if (lockedNode) {
    const chain = trailPath(layout, lockedNode.id);
    summary = chain.map((node, index) => (
      <span key={node.id}>
        {index > 0 ? <i>/</i> : null}
        {index === chain.length - 1 ? <b>{node.label}</b> : node.label}
      </span>
    ));
  } else if (!selectedId && needle) {
    const matches = activeLayout.nodes.filter((node) => node.label.toLowerCase().includes(needle));
    summary = matches.length
      ? <><b>{matches.length}</b> kategori cocok dengan “{queried}”</>
      : <>Tidak ada kategori untuk “{queried}”</>;
  } else if (activeType) {
    summary = (
      <>
        <b>{activeType.name}</b>
        <i>·</i>{activeLayout.mainCount} main
        <i>·</i>{activeLayout.subCount} sub
        <i>·</i>{activeLayout.itemCount} item
      </>
    );
  } else {
    summary = 'Belum ada kategori.';
  }

  const wireHeight = wires.h || activeLayout.height;
  const deleteLevelLabel = lockedNode ? trailLevelLabel(lockedNode.level) : '';
  const canDeleteNode = Boolean(canDelete && lockedNode && lockedNode.level !== 'division');

  return (
    <main className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
      <div className="px-6 pt-3 pb-0">
        <div className="flex items-center justify-between mb-1">
          <h1 className="text-[17px] font-semibold tracking-tight text-slate-900"><MobilePageTitle>Kategori Biaya</MobilePageTitle></h1>
          <ActivityLogButton />
        </div>
      </div>

      <div className="flex flex-col flex-1 min-h-0 px-3 pt-4 pb-5 overflow-hidden">
        <div className="kt-wrap">
          <div className="kt-toolbar">
            <label className="kt-searchBox">
              <Search aria-hidden="true" />
              <input
                type="search"
                className="kt-searchInput"
                aria-label="Cari kategori"
                placeholder="Cari kategori…"
                autoComplete="off"
                value={query}
                onChange={(event) => { setQuery(event.target.value); setHoverId(null); setLockedId(null); }}
              />
              {query ? (
                <button
                  type="button"
                  className="kt-clearButton"
                  aria-label="Hapus pencarian"
                  title="Hapus pencarian"
                  onClick={() => { setQuery(''); setHoverId(null); setLockedId(null); }}
                >
                  <X aria-hidden="true" />
                </button>
              ) : null}
            </label>
            <button
              type="button"
              className="kt-motion"
              aria-pressed={motion}
              title="Hidupkan atau matikan animasi garis"
              onClick={() => setMotion((value) => !value)}
            >
              <span className="kt-switch" aria-hidden="true" />
              Animasi
            </button>
            {canManage && (
              <button
                type="button"
                className="kt-addButton"
                title={lockedNode
                  ? `Tambah ${levelLabel(lockedNode.level === 'division' ? 'main' : lockedNode.level === 'main' ? 'sub' : 'item')}`
                  : 'Tambah Type'}
                onClick={openAdd}
              >
                <Plus aria-hidden="true" />
                <span>Tambah</span>
              </button>
            )}
          </div>

          <div className="kt-divisions" role="tablist" aria-label="Division">
            {types.map((type) => (
              <button
                key={type.id}
                type="button"
                role="tab"
                className="kt-tab"
                aria-selected={type.id === activeType?.id}
                onClick={() => switchDivision(type.id)}
              >
                {type.name}
              </button>
            ))}
          </div>

          {message && <div role="status" className="kt-notice kt-notice-ok">{message}</div>}
          {errorMessage && <div role="alert" className="kt-notice kt-notice-error">{errorMessage}</div>}

          <div ref={viewportRef} className="kt-viewport">
            {!activeType || !layout ? (
              <p className="kt-empty">Belum ada kategori.</p>
            ) : (
              <div
                ref={canvasRef}
                data-category-trail="canvas"
                className={['kt-canvas', hasFocus ? 'kt-hasFocus' : '', !motion ? 'kt-noMotion' : ''].filter(Boolean).join(' ')}
                style={{ height: layout.height }}
                onClick={() => { setLockedId(null); setHoverId(null); }}
              >
                <div className="kt-columns" aria-hidden="true">
                  <span style={{ left: `${TRAIL_COLUMNS[0] * 100}%` }}>Division</span>
                  <span style={{ left: `${TRAIL_COLUMNS[1] * 100}%` }}>Main Category</span>
                  <span style={{ left: `${TRAIL_COLUMNS[2] * 100}%` }}>Sub Category</span>
                  <span style={{ left: `${TRAIL_COLUMNS[3] * 100}%` }}>Item</span>
                </div>

                <svg className="kt-wires" width={wires.w} height={wireHeight} viewBox={`0 0 ${wires.w} ${wireHeight}`} aria-hidden="true">
                  <g>
                    {wires.paths.map((path) => (
                      <path key={`base-${path.id}`} className={['kt-wire', 'kt-base', activeEdgeIds.has(path.id) ? 'kt-active' : ''].filter(Boolean).join(' ')} d={path.d} />
                    ))}
                  </g>
                  <g>
                    {wires.paths.map((path) => (
                      <path
                        key={`flow-${path.id}`}
                        className={['kt-wire', 'kt-flow', activeEdgeIds.has(path.id) ? 'kt-active' : ''].filter(Boolean).join(' ')}
                        d={path.d}
                        style={{ '--dur': path.dur, '--delay': path.delay } as CSSProperties}
                      />
                    ))}
                  </g>
                </svg>

                <div className="kt-nodes">
                  {layout.nodes.map((node) => {
                    const classes = [
                      'kt-node',
                      `kt-${node.level}`,
                      activeIds.has(node.id) ? 'kt-isActive' : '',
                      node.id === selectedId ? 'kt-isSelected' : '',
                      !node.isActive ? 'kt-inactive' : '',
                    ].filter(Boolean).join(' ');
                    return (
                      <button
                        key={node.id}
                        type="button"
                        data-node-id={node.id}
                        data-level={node.level}
                        data-category-id={node.categoryId}
                        title={node.isActive ? node.label : `${node.label} (non-aktif)`}
                        aria-pressed={node.id === lockedId}
                        className={classes}
                        style={{ left: `${TRAIL_COLUMNS[node.col] * 100}%`, top: `${node.y.toFixed(1)}px` }}
                        onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHoverId(node.id); }}
                        onPointerLeave={(event) => { if (event.pointerType !== 'touch') setHoverId((current) => (current === node.id ? null : current)); }}
                        onFocus={() => setHoverId(node.id)}
                        onBlur={() => setHoverId((current) => (current === node.id ? null : current))}
                        onClick={(event) => {
                          event.stopPropagation();
                          setLockedId((current) => (current === node.id ? null : node.id));
                        }}
                      >
                        {node.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <footer className="kt-footer">
            <div className="kt-path">{summary}</div>
            {lockedNode && lockedCategory ? (
              <div className="kt-footerActions">
                {canManage && (
                  <button type="button" className="kt-action" onClick={openRename} title="Ganti nama kategori">
                    <Pencil aria-hidden="true" /> Ganti Nama
                  </button>
                )}
                {canManage && (
                  <button
                    type="button"
                    className="kt-action"
                    disabled={busyId === lockedCategory.id}
                    onClick={() => { void handleToggleActive(lockedCategory); }}
                    title={lockedCategory.isActive ? 'Nonaktifkan kategori' : 'Aktifkan kembali kategori'}
                  >
                    <Power aria-hidden="true" /> {lockedCategory.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                )}
                {canDeleteNode && (
                  <button type="button" className="kt-action kt-danger" onClick={prepareDelete} title={`Hapus ${deleteLevelLabel}`}>
                    <Trash2 aria-hidden="true" /> Hapus {deleteLevelLabel}
                  </button>
                )}
              </div>
            ) : (
              <div className="kt-hint">Hover menjelajah · Klik kategori untuk aksi · Esc melepas</div>
            )}
          </footer>
        </div>
      </div>

      {canDelete && (
        <PermanentDeleteDialog
          open={deleteDialogOpen}
          onOpenChange={setDeleteDialogOpen}
          module="expense_categories"
          ids={deleteIds}
          onDeleted={handleDeleted}
        />
      )}

      <AddCategoryDialog
        key={`${dialogLevel ?? 'none'}-${editTarget?.id ?? 'new'}-${dialogSelection.typeId ?? 'x'}-${dialogSelection.mainId ?? 'x'}-${dialogSelection.subId ?? 'x'}`}
        open={canManage && dialogLevel !== null}
        rows={rows}
        level={dialogLevel ?? 'type'}
        initial={editTarget}
        initialSelection={dialogSelection}
        onOpenChange={(open) => { if (!open) { setDialogLevel(null); setEditTarget(null); } }}
        onSaved={(category) => {
          setDialogLevel(null);
          setEditTarget(null);
          setMessage(`"${category.name}" tersimpan.`);
          void refresh();
        }}
      />
    </main>
  );
}