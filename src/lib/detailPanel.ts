const TITLE_ICON = /^[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}]\s*/u;

export function cleanDetailTitle(title: string): string {
  return title.replace(TITLE_ICON, '').trim();
}

/**
 * Judul panel detail. Saat `row` null (panel tertutup / belum ada pilihan),
 * jangan pernah menampilkan `#undefined`; pakai label netral "Detail".
 */
export function detailPanelTitle(
  title: string,
  row: Record<string, unknown> | null,
  isAddingNew: boolean,
): string {
  const clean = cleanDetailTitle(title);
  if (isAddingNew) return `Add New ${clean}`;
  const candidate = row?.workCode || row?.bulanTahun || row?.nama || row?.tanggal;
  const id = row?.id;
  const label = candidate || (id != null && String(id).trim() !== '' ? `#${id}` : '') || 'Detail';
  return `${clean} \u2014 ${label}`;
}
