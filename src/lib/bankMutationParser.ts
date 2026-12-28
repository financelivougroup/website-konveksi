import { monthKey } from './monthYear.ts';
import { isRealDate } from './typedDate.ts';

/**
 * Pembaca CSV mutasi bank: ekspor BCA, dan tabel berkolom Debet/Kredit (BRI atau umum).
 *
 * Sengaja murni, tanpa DOM dan jaringan, supaya bisa dites langsung. Nominal atau
 * tanggal yang bisa dibaca dua cara tidak ditebak: barisnya masuk `skipped` beserta
 * nomor baris di berkas asli, supaya tidak ada mutasi yang hilang diam-diam.
 */
export type MutationBank = 'BCA' | 'BRI';
export type MutationDirection = 'DEBIT' | 'CREDIT';

/** Satu baris masukan RPC `bank_mutation_import`. */
export interface MutationRow {
  /** `YYYY-MM-DD`; null untuk PEND, tanggalnya diisi server. */
  date: string | null;
  /** Belum dibukukan bank (PEND). */
  pending: boolean;
  description: string;
  branch: string | null;
  amount: number;
  direction: MutationDirection;
  balance: number | null;
  /** Semua kolom asal. Kolom tanpa nama menjadi `Kolom 5`. */
  raw: Record<string, string>;
}

export interface MutationFile {
  /** null bila isi berkas tidak cukup jelas; pengguna yang memilih. */
  bank: MutationBank | null;
  /** Hanya angka; '' bila tidak tertulis di berkas. */
  accountNo: string;
  rows: MutationRow[];
  skipped: { line: number; reason: string }[];
}

export const MAX_MUTATION_ROWS = 5000;

type Period = [from: string, to: string];

const DIRECTIONS: Record<string, MutationDirection> = {
  D: 'DEBIT', DB: 'DEBIT', DR: 'DEBIT', DEBET: 'DEBIT', DEBIT: 'DEBIT',
  C: 'CREDIT', CR: 'CREDIT', K: 'CREDIT', KR: 'CREDIT', KREDIT: 'CREDIT', CREDIT: 'CREDIT',
};

// Dicocokkan dengan hasil label(): huruf kecil, tanpa tanda baca dan keterangan mata uang.
const COLUMNS = {
  date: /^(tanggal|tgl|date)( (transaksi|trx|tran|mutasi|posting|buku))?$|^(transaction|trx|posting) date$/,
  description: /^(keterangan|ket|uraian|deskripsi|desk|description|remarks?|berita)( (transaksi|trx|tran|mutasi))?$|^(transaction|trx) (description|remarks?)$/,
  branch: /^(kode )?(cabang|cab|branch)$/,
  amount: /^(jumlah|nominal|amount|mutasi|nilai)( (transaksi|mutasi))?$|^transaction amount$/,
  direction: /^(db cr|d c|d k|dk|debet kredit|debit kredit|debit credit|((tipe|jenis|type)( mutasi)?))$/,
  debit: /^(mutasi )?(debet|debit)$/,
  credit: /^(mutasi )?(kredit|credit)$/,
  balance: /^(saldo|balance)( akhir)?( mutasi)?$/,
  account: /^(no|nomor) rek(ening)?$|^norek$|^account (no|number)$/,
};
/** Indeks tiap kolom, -1 bila tidak ada. `unnamed` = kolom tanpa nama, tempat BCA menaruh DB/CR. */
type Columns = { header: string[]; unnamed: number } & Record<keyof typeof COLUMNS, number>;

const OPENING_CLOSING = /^(saldo (awal|akhir)|(opening|beginning|closing|ending) balance)$/;
const SUMMARY = /^(saldo (awal|akhir)|(jumlah )?(mutasi )?(debet|debit|db|kredit|credit|cr))$/;
const TIME = /[\sT]\d{1,2}[:.]\d{2}([:.]\d{2})?$/;
const PENDING = /^pend(ing)?$/i;
/** Berbentuk tanggal (atau PEND), belum tentu tanggalnya ada di kalender. */
const isDay = (cell: string) => PENDING.test(cell) || /^(\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?|\d{4}-\d{2}-\d{2})$/.test(cell.replace(TIME, ''));

/** Tanpa spasi tepi dan tanpa tanda petik penanda teks di depan sel. */
const clean = (cell: string | undefined) => (cell ?? '').trim().replace(/^'/, '').trim();

/** Isi sel untuk alasan: kolom yang bergeser bisa berisi keterangan panjang. */
const shown = (cell: string) => (cell.length > 40 ? `${cell.slice(0, 40)}…` : cell || 'kosong');

/** 'No. Rekening' -> 'no rekening', 'Debet (Rp)' -> 'debet', 'Saldo Awal : 1.000' -> 'saldo awal'. */
const label = (cell: string) => clean(cell).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z]+/g, ' ').trim().replace(/ (rp|idr)$/, '');

/** Satu catatan CSV mulai dari `start`. Tanda kutip hanya berlaku di awal sel, seperti aturan CSV. */
function readRecord(text: string, start: number, delimiter: string) {
  const cells: string[] = [];
  let cell = '', quoted = false, lines = 1, i = start;
  for (; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else { cell += char; if (char === '\n') lines += 1; }
    } else if (char === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (char === delimiter) { cells.push(cell); cell = ''; }
    else if (char === '\n') break;
    else cell += char;
  }
  cells.push(cell);
  return { cells, lines, end: i + 1, closed: !quoted };
}

/** Letak tiap kolom, atau null bila baris ini bukan kepala tabel mutasi. */
function columnsOf(cells: string[]): Columns | null {
  const names = cells.map(label);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([key, name]) => [key, names.findIndex(value => name.test(value))])) as Record<keyof typeof COLUMNS, number>;
  if (at.date < 0 || at.description < 0 || (at.amount < 0 && (at.debit < 0 || at.credit < 0))) return null;
  return { header: cells.map(clean), unnamed: names[at.amount + 1] === '' ? at.amount + 1 : names.indexOf(''), ...at };
}

const isBlank = (text: string) => /^[-–]*$/.test(text);

/**
 * Nominal tanpa tanda minus. Sel kosong menjadi 0; null bila tidak terbaca atau meragukan.
 * Ribuan harus berkelompok tiga dan desimal paling banyak dua angka, jadi tidak ada teks
 * yang cocok dengan kedua cara tulis tetapi nilainya berbeda.
 */
function readAmount(text: string): number | null {
  if (isBlank(text)) return 0;
  const value = text.replace(/^(rp|idr)\.?\s*/i, '').replace(/[.,]-+$/, '');
  if (!value) return null;
  let normalized: string;
  if (/^(0|[1-9]\d*|[1-9]\d{0,2}(,\d{3})+)?(\.\d{1,2})?$/.test(value)) normalized = value.replace(/,/g, '');
  else if (/^(0|[1-9]\d*|[1-9]\d{0,2}(\.\d{3})+)?(,\d{1,2})?$/.test(value)) normalized = value.replace(/\./g, '').replace(',', '.');
  else return null;
  // numeric(16,2); angka JSON harus tetap persis sampai sen.
  const [whole, fraction = ''] = normalized.split('.');
  const amount = Number(normalized);
  if (whole.length > 14 || !Number.isSafeInteger(Math.round(amount * 100))) return null;
  return amount.toFixed(2) === `${whole || '0'}.${fraction.padEnd(2, '0')}` ? amount : null;
}

/** '1.500.000,00 DB' -> nominal dan arahnya. null bila akhirannya bukan DB/CR, misalnya mata uang lain. */
function splitMark(text: string): { number: string; direction?: MutationDirection } | null {
  const match = /^(.*\d[.,-]*)\s*([a-z]+)$/i.exec(text);
  if (!match) return { number: text };
  const direction = DIRECTIONS[match[2].toUpperCase()];
  return direction ? { number: match[1], direction } : null;
}

/** Tahun dua angka berarti 20xx. null bila tanggalnya tidak ada di kalender. */
function isoDate(day: string, month: string, year: string): string | null {
  const full = year.length === 2 ? `20${year}` : year;
  if (!full.startsWith('20') || !isRealDate(Number(day), Number(month), Number(full))) return null;
  return `${full}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/** Tahun untuk DD/MM: dari Periode bila ada, selain itu tahun berjalan atau setahun sebelumnya. */
function inferYear(day: string, month: string, period: Period | null, today: string): string | null {
  const at = (year: number) => isoDate(day, month, String(year));
  if (!period) {
    const year = Number(today.slice(0, 4)), date = at(year);
    return date && date <= today ? date : at(year - 1);
  }
  const [first, last] = period.map(date => Number(date.slice(0, 4)));
  const dates = Array.from({ length: last - first + 1 }, (_, i) => at(first + i)).filter(date => date !== null);
  const inside = dates.filter(date => date >= period[0] && date <= period[1]);
  const choices = inside.length ? inside : dates;
  return choices.length === 1 ? choices[0] : null;
}

function readDate(text: string, period: Period | null, today: string): string | null {
  const day = text.replace(TIME, '');
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (iso) return isoDate(iso[3], iso[2], iso[1]);
  const match = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(day);
  if (!match) return null;
  return match[3] ? isoDate(match[1], match[2], match[3]) : inferYear(match[1], match[2], period, today);
}

/** '01/12/2025 - 14/01/2026' atau 'Desember 2025'. */
function readPeriod(text: string): Period | null {
  const days = [...text.matchAll(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/g)].map(match => isoDate(match[1], match[2], match[3]));
  const months = [...text.matchAll(/[a-z]+ \d{4}/gi)].map(match => monthKey(match[0])).filter(Boolean).flatMap(month => [`${month}-01`, `${month}-31`]);
  const ends = (days.length ? days.filter(day => day !== null) : months).sort();
  return ends.length ? [ends[0], ends[ends.length - 1]] : null;
}

/** Nomor rekening dari satu teks. Notasi ilmiah Excel (1,23E+12) sudah kehilangan angka, jadi diabaikan. */
function readAccount(text: string): string {
  const digits = /\de\+?\d/i.test(text) ? '' : /\d[\d .-]*\d/.exec(text)?.[0].replace(/\D/g, '') ?? '';
  return digits.length >= 6 ? digits : '';
}

/** Mutasi yang terbaca, alasan bila tidak terbaca, atau null untuk baris kosong dan ringkasan. */
function readRow(source: string[], columns: Columns, period: Period | null, today: string): MutationRow | string | null {
  const cells = source.map(clean);
  const cell = (index: number) => cells[index] ?? '';
  const first = cells.find(Boolean), day = cell(columns.date);
  const description = cell(columns.description).replace(/\s+/g, ' ');
  // Baris bertanggal hanya dianggap ringkasan bila keterangannya persis Saldo Awal/Akhir.
  if (!first || OPENING_CLOSING.test(label(description))) return null;
  if (!isDay(day) && (SUMMARY.test(label(cells[0])) || /^total\b/.test(label(first)))) return null;
  // Koma ribuan atau koma keterangan yang tidak dikutip menggeser kolom.
  if (cells.slice(columns.header.length).some(Boolean)) return 'Jumlah kolom tidak sesuai';

  const pending = PENDING.test(day);
  const date = pending ? null : readDate(day, period, today);
  if (!pending && !date) return `Tanggal tidak terbaca: ${shown(day)}`;

  let amount: number | null, direction: MutationDirection | undefined;
  if (columns.debit >= 0 && columns.credit >= 0) {
    const debit = readAmount(cell(columns.debit)), credit = readAmount(cell(columns.credit));
    if (debit === null || credit === null) return `Nominal tidak terbaca: ${shown(cell(debit === null ? columns.debit : columns.credit))}`;
    if (debit && credit) return 'Debet dan Kredit sama-sama terisi';
    amount = debit || credit;
    direction = debit ? 'DEBIT' : 'CREDIT';
  } else {
    const inline = splitMark(cell(columns.amount));
    amount = inline && readAmount(inline.number);
    if (amount === null) return `Nominal tidak terbaca: ${shown(cell(columns.amount))}`;
    const column = [columns.direction, columns.unnamed].map(index => DIRECTIONS[cell(index).toUpperCase()]).find(Boolean);
    direction = inline?.direction && column && inline.direction !== column ? undefined : inline?.direction ?? column;
  }
  if (!amount) return 'Nominal kosong';
  if (!direction) return 'Arah DB/CR tidak jelas';

  // Saldo yang rusak biasanya tanda kolom bergeser, jadi barisnya tidak dipercaya.
  const saldo = cell(columns.balance), minus = saldo.startsWith('-');
  const parts = splitMark(minus ? saldo.slice(1) : saldo), left = parts && readAmount(parts.number);
  if (left === null) return `Saldo tidak terbaca: ${shown(saldo)}`;
  const balance = isBlank(saldo) ? null : left && (minus || parts?.direction === 'DEBIT') ? -left : left;

  const raw: Record<string, string> = {};
  columns.header.forEach((name, index) => {
    if (!name && !cell(index)) return;
    raw[name && !(name in raw) ? name : `${name || 'Kolom'} ${index + 1}`] = cell(index);
  });
  return { date, pending, description, branch: cell(columns.branch) || null, amount, direction, balance, raw };
}

/**
 * Baca satu berkas CSV mutasi. Berkas yang tidak bisa diimpor sama sekali melempar Error
 * dengan pesan singkat yang bisa langsung ditampilkan.
 */
export function parseMutationCsv(source: string, options: { bank?: MutationBank; today?: string } = {}): MutationFile {
  const today = options.today ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error('Berkas kosong.');
  const lines = text.split('\n');
  const delimiter = [',', ';'].find(mark => lines.some(line => columnsOf(readRecord(line, 0, mark).cells)));
  if (!delimiter) throw new Error('Berkas ini bukan CSV mutasi bank.');

  const rows: MutationRow[] = [], skipped: MutationFile['skipped'] = [], banks = new Set<MutationBank>();
  let columns: Columns | null = null, period: Period | null = null, accountNo = '';
  const setAccount = (value: string) => {
    if (value && accountNo && value !== accountNo) throw new Error('Berkas berisi lebih dari satu rekening.');
    accountNo ||= value;
  };

  for (let start = 0, line = 1; start < text.length;) {
    const record = readRecord(text, start, delimiter), at = line, table: Columns | null = columns;
    // Kutip yang lupa ditutup menelan baris berikutnya. Laporkan barisnya, lalu lanjut dari baris sesudahnya.
    const swallowed = table && lines.slice(at, at + record.lines - 1).some(inner => isDay(clean(inner.replace(/"/g, '').split(delimiter)[table.date])));
    if (!record.closed || swallowed) {
      skipped.push({ line: at, reason: 'Tanda kutip tidak ditutup' });
      start += lines[at - 1].length + 1;
      line += 1;
      continue;
    }
    start = record.end;
    line += record.lines;

    const header = columnsOf(record.cells);
    if (header) {
      columns = header;
      if (header.branch >= 0 && header.amount >= 0 && header.header[header.amount + 1] === '') banks.add('BCA');
      continue;
    }
    // Berkas gabungan bisa mengulang Periode dan rekening di tengah; baris bertanggal tidak pernah dibaca sebagai kepala.
    const info = record.cells.map(clean).join(' ').trim(), name = label(table ? record.cells[0] : info);
    if (!table && !/^(atas )?nama\b|^account name\b/.test(name)) {
      // Nama bank hanya dipercaya di kepala berkas, dan bukan di baris nama pemilik.
      if (/\bbca\b|bank central asia/i.test(info)) banks.add('BCA');
      if (/\bbri(mo)?\b|bank rakyat indonesia/i.test(info)) banks.add('BRI');
    }
    if (!table || !isDay(clean(record.cells[table.date]))) {
      if (/^period(e)?\b/.test(name)) { period = readPeriod(info); continue; }
      if (/^((no|nomor) rek(ening)?|account (no|number))\b/.test(name)) { setAccount(readAccount(info)); continue; }
    }
    if (!table) continue;

    const row = readRow(record.cells, table, period, today);
    if (typeof row === 'string') skipped.push({ line: at, reason: row });
    else if (row) {
      setAccount(readAccount(clean(record.cells[table.account])));
      if (rows.push(row) > MAX_MUTATION_ROWS) throw new Error('Maksimal 5.000 mutasi sekali impor. Pilih periode yang lebih pendek.');
    }
  }
  if (!rows.length && !skipped.length) throw new Error('Tidak ada mutasi di berkas ini.');
  return { bank: options.bank ?? (banks.size === 1 ? [...banks][0] : null), accountNo, rows, skipped };
}
