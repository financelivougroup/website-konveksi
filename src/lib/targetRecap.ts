import { isPenjahitPosisi } from './staffSettlement.ts';
import type { EnrichedTargetRow, PersonAccumTotal } from './targetCompute';
import type { StaffDebtRow } from '../components/TargetJahit/StaffDebtCard';
import type { StaffSettlement } from '../services/staffSettlement';

export interface RecapContact {
  id: number;
  picPenjahit: string;
  tanggalMulaiBekerja: string;
}

/**
 * Indeks kartu rekap bulanan untuk dashboard Target Jahit (khusus Owner/Finance).
 *
 * Sumbernya sama dengan Utang Staff: baris target yang sudah di-overlay
 * settlement + daftar settlement penjahit + kontak register (nama kanonik dan
 * tanggal mulai bekerja). Semua bulan diambil dari `debtHistory` saat render
 * supaya angka Gaji/Pendapatan/Selisih/Akumulasi identik dengan kartu Utang Staff.
 *
 * Hanya penjahit (posisi Penjahit) yang dimasukkan; nama kontak kanonik ikut
 * dijadikan alias kunci agar penjahit terpilih dari baris target tetap menemukan
 * kartunya walau ejaan nama register berbeda.
 */
export function buildStaffRecapIndex(
  rows: readonly EnrichedTargetRow[],
  people: readonly StaffSettlement[],
  contacts: readonly RecapContact[],
  totals: readonly PersonAccumTotal[] = [],
): Map<string, StaffDebtRow> {
  const targets = new Map<string, EnrichedTargetRow[]>();
  for (const row of rows) {
    const name = String(row.nama ?? '').trim();
    if (!name) continue;
    const group = targets.get(name);
    if (group) group.push(row);
    else targets.set(name, [row]);
  }
  const accumByName = new Map(totals.map((total) => [String(total.nama ?? '').trim(), total]));
  const index = new Map<string, StaffDebtRow>();

  const add = (lookup: string, person?: StaffSettlement) => {
    const name = lookup.trim();
    if (!name) return;
    const contact = person
      ? contacts.find((c) => Number(c.id) === person.staffId)
      : contacts.find((c) => (c.picPenjahit ?? '').trim() === name);
    const display = (contact?.picPenjahit ?? '').trim() || name;
    const rowTargets = targets.get(name) ?? targets.get(display) ?? [];
    const row: StaffDebtRow = {
      nama: display,
      start: (contact?.tanggalMulaiBekerja ?? '').trim() || undefined,
      person,
      accum: accumByName.get(name) ?? accumByName.get(display),
      targets: rowTargets,
    };
    const aliases = new Set([
      lookup,
      name,
      display,
      String(person?.nama ?? '').trim(),
      ...rowTargets.map((target) => String(target.nama ?? '')),
      ...rowTargets.map((target) => String(target.nama ?? '').trim()),
    ]);
    for (const alias of aliases) {
      if (alias && !index.has(alias)) index.set(alias, row);
    }
  };

  for (const person of people) {
    if (isPenjahitPosisi(person.posisi)) add(person.nama, person);
  }
  for (const total of totals) {
    if (!isPenjahitPosisi(total.posisi) || index.has(String(total.nama ?? '').trim())) continue;
    add(total.nama);
  }
  for (const row of rows) {
    if (!isPenjahitPosisi(row.posisi) || index.has(String(row.nama ?? '').trim())) continue;
    add(row.nama);
  }
  return index;
}
