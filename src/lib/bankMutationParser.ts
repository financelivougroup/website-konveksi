import { monthKey } from './monthYear.ts';
import { isRealDate } from './typedDate.ts';

/**
 * Pembaca CSV mutasi bank: ekspor BCA, dan tabel berkolom Debet/Kredit (BRI atau umum).
 *
 * Sengaja murni, tanpa DOM dan jaringan, supaya bisa dites langsung. Nominal atau
 * tanggal yang bisa dibaca dua cara tidak ditebak: barisnya masuk `skipped` beserta
 * nomor baris di berkas asli, supaya tidak ada mutasi yang hilang diam-diam. Letak kolom
 * juga harus terbukti: jumlah selnya sama dengan kepala, dan saldo per barisnya cocok.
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
/** Satu baris di bawah kepala tabel. `period` null bila baris Periode ada tetapi tidak terbaca. */
type DataLine = { line: number; cells: string[]; badQuotes: boolean; period?: Period | null };
/** `textBranch`: cabang di tabel ini bertanda petik, jadi yang tanpa tanda petik bukan cabang. */
type Table = { columns: Columns; textBranch: boolean; today: string; delimiter: string };

const DIRECTIONS: Record<string, MutationDirection> = {
  D: 'DEBIT', DB: 'DEBIT', DR: 'DEBIT', DEBET: 'DEBIT', DEBIT: 'DEBIT',
  C: 'CREDIT', CR: 'CREDIT', K: 'CREDIT', KR: 'CREDIT', KREDIT: 'CREDIT', CREDIT: 'CREDIT',
};

// Dicocokkan dengan hasil label(): huruf kecil, tanpa tanda baca dan keterangan mata uang.
const COLUMNS = {
  date: /^(tanggal|tgl|date)( (transaksi|trx|tran|mutasi|posting|buku))?$|^(transaction|trx|posting) date$/,
  effective: /^tgl efektif$/,
  description: /^(keterangan|ket|uraian|deskripsi|desk|description|remarks?|berita)( (transaksi|trx|tran|mutasi))?$|^(transaction|trx) (description|remarks?)$/,
  remark: /^remark custom$/,
  sign: /^glsign$/,
  opening: /^saldo awal mutasi$/,
  branch: /^(kode )?(cabang|cab|branch)$/,
  amount: /^(jumlah|nominal|amount|mutasi|nilai)( (transaksi|mutasi))?$|^transaction amount$/,
  direction: /^(db cr|d c|d k|dk|debet kredit|debit kredit|debit credit|((tipe|jenis|type)( mutasi)?))$/,
  debit: /^(mutasi )?(debet|debit)$/,
  credit: /^(mutasi )?(kredit|credit)$/,
  balance: /^(saldo|balance)( akhir)?( mutasi)?$/,
  account: /^(no|nomor) rek(ening)?$|^norek$|^account (no|number)$/,
  currency: /^(kode )?mata uang$|^currency( code)?$|^ccy$/,
};
/**
 * Indeks tiap kolom, -1 bila tidak ada. `unnamed` = kolom tanpa nama, tempat BCA menaruh DB/CR.
 * `used` = jumlah kolom sampai yang terakhir dipakai; sesudahnya hanya sel kosong tambahan Excel.
 */
type Columns = { header: string[]; used: number; unnamed: number; personal: boolean; bank: MutationBank | null } & Record<keyof typeof COLUMNS, number>;

const OPENING_CLOSING = /^(saldo (awal|akhir)|(opening|beginning|closing|ending) balance)$/;
const SUMMARY = /^(saldo (awal|akhir)|(starting|ending) balance|(jumlah )?(mutasi )?(debet|debit|db|kredit|credit|cr))$/;
const TIME = /[\sT]\d{1,2}[:.]\d{2}([:.]\d{2})?$/;
const PENDING = /^pend(ing)?$/i;
const NAMED_MONTH = /^(\d{1,2})-([a-z]{3})-(\d{4})$/i;
const YEAR_FIRST = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/;
const WRONG_WIDTH = 'Jumlah kolom tidak sesuai', MANY_BANKS = 'Berkas berisi lebih dari satu bank.';
const TOO_MANY = 'Maksimal 5.000 mutasi sekali impor. Pilih periode yang lebih pendek.';
/** Berbentuk tanggal (atau PEND), belum tentu tanggalnya ada di kalender. */
function isDay(cell: string) {
  const date = cell.replace(TIME, '');
  return PENDING.test(cell) || NAMED_MONTH.test(date) || YEAR_FIRST.test(date) || /^\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?$/.test(date);
}

/** Tanpa spasi tepi dan tanpa tanda petik penanda teks di depan sel. */
const clean = (cell: string | undefined) => (cell ?? '').trim().replace(/^'/, '').trim();

/** Sel bertanda petik di depan, penanda teks KlikBCA pada tanggal dan cabang. */
const isText = (cell: string | undefined) => !!cell?.trim().startsWith("'");

/** Isi sel untuk alasan: kolom yang bergeser bisa berisi keterangan panjang. */
const shown = (cell: string) => (cell.length > 40 ? `${cell.slice(0, 40)}…` : cell || 'kosong');

/** 'No. Rekening' -> 'no rekening', 'Debet (Rp)' -> 'debet', 'Saldo Awal : 1.000' -> 'saldo awal'. */
const label = (cell: string) => clean(cell).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z]+/g, ' ').trim().replace(/ (rp|idr)$/, '');

/** 'Label,=,nilai' atau baris berisi satu dua sel: bukan mutasi yang kehilangan tanggal. */
const isNote = (cells: string[]) => cells[1] === '=' || cells.filter(Boolean).length < 3;

/**
 * Satu catatan CSV mulai dari `start`. Tanda kutip hanya berlaku di awal sel, seperti aturan CSV.
 * `badQuotes`: ada teks sesudah kutip penutup, atau di catatan berkutip ada sel yang kehilangan kutip pembuka.
 */
function readRecord(text: string, start: number, delimiter: string) {
  const cells: string[] = [];
  let cell = '', state: 'plain' | 'open' | 'closed' = 'plain', lines = 1, i = start, quoted = false, trailing = false, unpaired = false;
  const endCell = () => {
    unpaired ||= state === 'plain' && /"("|\s*$)/.test(cell);
    cells.push(cell);
    cell = '';
  };
  for (; i < text.length; i += 1) {
    const char = text[i];
    if (state === 'open') {
      if (char !== '"') { cell += char; if (char === '\n') lines += 1; }
      else if (text[i + 1] === '"') { cell += '"'; i += 1; }
      else state = 'closed';
    } else if (char === delimiter) { endCell(); state = 'plain'; }
    else if (char === '\n') break;
    else if (char === '"' && state === 'plain' && !cell.trim()) { state = 'open'; quoted = true; cell = ''; }
    else { trailing ||= state === 'closed' && char.trim() !== ''; cell += char; }
  }
  endCell();
  return { cells, lines, end: i + 1, closed: state !== 'open', badQuotes: trailing || (quoted && unpaired) };
}

/** Letak tiap kolom, atau null bila baris ini bukan kepala tabel mutasi. */
function columnsOf(cells: string[], table: Columns | null = null): Columns | null {
  if (table && isDay(clean(cells[table.date]))) return null;
  // Kepala tidak memuat angka; keterangan yang menirukan nama kolom selalu ditemani nominal.
  if (cells.some(cell => /^\d[\d.,]*$/.test(clean(cell)))) return null;
  const names = cells.map(label);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([key, name]) => [key, names.findIndex(value => name.test(value))])) as Record<keyof typeof COLUMNS, number>;
  if (at.date < 0) at.date = at.effective;
  if (at.description < 0) at.description = names.indexOf('trremk');
  if (at.date < 0 || (at.description < 0 && at.remark < 0) || (at.amount < 0 && (at.debit < 0 || at.credit < 0))) return null;
  const signature = names.join(',').replace(/,+$/, '');
  const personal = /^(tanggal,keterangan,cabang,jumlah,,saldo|date,description,branch,amount,,balance)$/.test(signature);
  const bca = signature === 'tanggal transaksi,keterangan,cabang,jumlah,saldo'
    || (at.branch >= 0 && at.amount >= 0 && names[at.amount + 1] === '');
  const mutations = /^mutasi deb(et|it)$/.test(names[at.debit]) && names[at.credit] === 'mutasi kredit';
  const bri = (names.includes('tgl tran') && names.includes('desk tran'))
    || (mutations && names.some(name => /^(tgl tran|tgl efektif|desk tran|saldo akhir mutasi|remark custom)$/.test(name)));
  const unnamed = names[at.amount + 1] === '' ? at.amount + 1 : names.indexOf('');
  const used = Math.max(signature.split(',').length, at.amount >= 0 ? unnamed + 1 : 0);
  return { header: cells.map(clean), used, personal, bank: bca ? 'BCA' : bri ? 'BRI' : null, unnamed, ...at };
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

/** Saldo boleh minus atau berakhiran DB. null bila kosong, undefined bila tidak terbaca. */
function readBalance(text: string): number | null | undefined {
  if (isBlank(text)) return null;
  const minus = text.startsWith('-'), parts = splitMark(minus ? text.slice(1) : text), value = parts && readAmount(parts.number);
  if (value === null) return undefined;
  return value && (minus || parts?.direction === 'DEBIT') ? -value : value;
}

const cents = (value: number) => Math.round(value * 100);
const signed = (row: Pick<MutationRow, 'amount' | 'direction'>) => (row.direction === 'CREDIT' ? row.amount : -row.amount);

/** Nomor hari untuk mengukur jarak, setiap bulan dianggap 31 hari. */
const dayNumber = (year: number, month: number, day: number) => year * 372 + month * 31 + day;
const dayOf = (iso: string) => { const [year, month, day] = iso.split('-').map(Number); return dayNumber(year, month, day); };

/** Tahun dua angka berarti 20xx. null bila tanggalnya tidak ada di kalender. */
function isoDate(day: string, month: string, year: string): string | null {
  const full = year.length === 2 ? `20${year}` : year;
  if (!full.startsWith('20') || !isRealDate(Number(day), Number(month), Number(full))) return null;
  return `${full}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

/**
 * Tahun untuk DD/MM. Tanpa Periode: tahun berjalan, atau setahun sebelumnya bila jatuh di masa depan.
 * Dengan Periode: tahun yang membuatnya masuk Periode, atau yang paling dekat. null bila masuk dua kali.
 */
function inferYear(day: string, month: string, period: Period | undefined, today: string): string | null {
  const at = (year: number) => isoDate(day, month, String(year));
  if (!period) {
    const year = Number(today.slice(0, 4)), date = at(year);
    return date && date <= today ? date : at(year - 1);
  }
  const [from, to] = period.map(dayOf), first = Number(period[0].slice(0, 4)), last = Number(period[1].slice(0, 4));
  const years = Array.from({ length: last - first + 3 }, (_, i) => first - 1 + i).map(year => {
    const number = dayNumber(year, Number(month), Number(day));
    return { year, gap: Math.max(from - number, number - to, 0) };
  }).sort((a, b) => a.gap - b.gap);
  return years[1].gap ? at(years[0].year) : null;
}

/** `swap` membaca hari dan bulan terbalik, hanya untuk memeriksa. Tanggal bernama bulan tidak berubah. */
function readDate(text: string, { period, today, swap = false }: { period?: Period | null; today: string; swap?: boolean }): string | null {
  const day = text.replace(TIME, '');
  const named = NAMED_MONTH.exec(day);
  if (named) {
    const month = monthKey(`${named[2].replace(/^agt$/i, 'Agustus')} ${named[3]}`);
    return month ? isoDate(named[1], month.slice(5), named[3]) : null;
  }
  const iso = YEAR_FIRST.exec(day), parts = iso ? [iso[4], iso[3], iso[1]] : /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(day)?.slice(1);
  if (!parts) return null;
  const [date, month] = swap ? [parts[1], parts[0]] : parts;
  if (parts[2]) return isoDate(date, month, parts[2]);
  return period === null ? null : inferYear(date, month, period, today);
}

/** '01/12/2025 - 14/01/2026' atau 'Desember 2025'. null bila bentuknya lain atau ada tanggal yang mustahil. */
function readPeriod(text: string): Period | null {
  if (/(?<!\d)\d{4}([/.-])\d{1,2}\1\d{1,2}(?!\d)/.test(text)) return null;
  const days = [...text.matchAll(/(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/g)].map(match => isoDate(match[1], match[2], match[3]));
  const months = [...text.matchAll(/[a-z]+ \d{4}/gi)].map(match => monthKey(match[0])).filter(Boolean).flatMap(month => [`${month}-01`, `${month}-31`]);
  const ends = (days.length ? days : months).filter(day => day !== null).sort();
  return ends.length && ends.length >= days.length ? [ends[0], ends[ends.length - 1]] : null;
}

/**
 * Nomor rekening dari satu teks. Nomor tersamar, notasi ilmiah (1,23E+12), dan berdesimal sudah kehilangan
 * angka: `digits` dikosongkan supaya diisi pengguna, `key` tetap membedakannya dari rekening lain.
 */
function readAccount(text: string): { key: string; digits: string } {
  const found = /(\d|[x*#•]{2,})\S*( (\d|[x*#•]{2,})\S*)*/i.exec(text)?.[0] ?? '';
  // Hanya satu pemisah di antara angka yang dibuang; deretan titik atau strip juga penyamaran.
  const key = found.toUpperCase().replace(/(?<=\w)[ .-](?=\w)|[.,;:)]$/g, '');
  return { key, digits: /^\d{6,}$/.test(key) && !/^\d+\.\d{1,2}$/.test(found) ? key : '' };
}

/** Semua nominal disimpan sebagai rupiah, jadi mata uang lain ditolak, bukan disalin angkanya. */
function requireRupiah(currency: string) {
  if (/[a-z$€£¥]/i.test(currency) && !/^(idr|rp|rupiah|indonesian?)\b/i.test(currency)) {
    throw new Error(`Rekening ini memakai ${shown(currency)}. Hanya mutasi Rupiah yang bisa diimpor.`);
  }
}

/** Tanggal berbeda yang terakhir sebelum tiap baris. */
function previousDates(dates: (number | null)[]) {
  let run: number | null = null, before: number | null = null;
  return dates.map(date => {
    if (date && date !== run) [before, run] = [run, date];
    return before;
  });
}

/**
 * Baris yang hari dan bulannya mungkin tertukar: tanggalnya di luar Periode, TGL_EFEKTIF, atau tanggal baris di
 * atas dan bawahnya, tetapi masuk bila ditukar. Tanggal yang hanya mungkin sebagai bulan/hari, misalnya 12/25/2026,
 * membuat semua tanggal sebentuk di tabel itu diragukan, kecuali ada juga yang hanya mungkin sebagai hari/bulan.
 */
function findSwappedDates(columns: Columns, records: DataLine[], today: string): boolean[] {
  const now = dayOf(today), dayFirst = new Set<string>(), monthFirst = new Set<string>();
  // Tidak ada di kalender atau di masa depan berarti mustahil.
  const proves = (one: number | null, two: number | null) => !!one && (!two || (one <= now && two > now));
  const days = records.map(({ cells, period }) => {
    const text = clean(cells[columns.date]), shape = text.replace(TIME, '').replace(/\d+/g, '0');
    const [date, other] = [false, true].map(swap => readDate(text, { period, today, swap })).map(iso => (iso ? dayOf(iso) : null));
    if (proves(date, other)) dayFirst.add(shape);
    if (proves(other, date)) monthFirst.add(shape);
    return { date, other, shape };
  });
  const dates = days.map(({ date }) => date), above = previousDates(dates), below = previousDates(dates.reverse()).reverse();
  return days.map(({ date, other, shape }, index) => {
    if (!date || !other || date === other) return false;
    if (proves(other, date) || (monthFirst.has(shape) && !dayFirst.has(shape))) return true;
    const { cells, period } = records[index], ranges = period ? [period.map(dayOf)] : [];
    const effective = clean(cells[columns.effective]).replace(TIME, '');
    const booked = columns.effective !== columns.date && YEAR_FIRST.test(effective) && readDate(effective, { today });
    if (booked) ranges.push([dayOf(booked) - 7, dayOf(booked) + 7]);
    // Mutasi tercetak berurutan. Baris paling ujung hanya punya satu tetangga, jadi selisihnya harus jauh.
    const up = above[index], down = below[index], near = up ?? down;
    if (up && down && Math.abs(up - down) <= 31) ranges.push([Math.min(up, down), Math.max(up, down)]);
    if (near && !(up && down) && Math.abs(date - near) > 31) ranges.push([near - 7, near + 7]);
    return ranges.some(([from, to]) => (date < from || date > to) && other >= from && other <= to);
  });
}

/** Mutasi yang terbaca, alasan bila tidak terbaca, atau null untuk baris kosong dan ringkasan. */
function readRow({ cells: source, badQuotes, period }: DataLine, { columns, textBranch, today, delimiter }: Table): MutationRow | string | null {
  // KlikBCA Individu tidak selalu mengutip keterangan berkoma. Pastikan keempat kolom bank utuh dari kanan.
  if (delimiter === ',' && columns.personal && source.length > columns.header.length && isDay(clean(source[0]))) {
    const [branch, amount, mark, balance] = source.slice(-4).map(clean);
    // Tanpa penanda teks pada cabang, 1234,5678,90 bisa berarti nominal 5678,90.
    const splitAmount = !isText(source.at(-4)) && /^\d{4}$/.test(clean(source.at(-5)));
    // Sel yang tercetak dua kali juga menambah kolom, tetapi bukan bagian dari keterangan.
    const text = source.slice(1, -4), half = text.length / 2;
    const repeated = source.some((cell, index) => cell.trim() && cell === source[index + 1]) || String(text.slice(0, half)) === String(text.slice(half));
    if (!/^\d{4}$/.test(branch) || splitAmount || repeated
      || !readAmount(amount) || !/^(DB|CR)$/i.test(mark) || isBlank(balance)
      || readAmount(balance.replace(/^-/, '')) === null) return WRONG_WIDTH;
    source = [source[0], text.join(','), ...source.slice(-4)];
  }
  const cells = source.map(clean);
  const cell = (index: number) => cells[index] ?? '';
  const first = cells.find(Boolean), day = cell(columns.date), sameWidth = source.length === columns.header.length;
  const description = (cell(columns.description) || cell(columns.remark)).replace(/\s+/g, ' ');
  // Pada ekspor bank yang dikenali, keterangan transaksi bebas. Ringkasan KlikBCA ada di kolom pertama.
  if (!first || (!columns.bank && OPENING_CLOSING.test(description.toLowerCase()))) return null;
  // Mutasi yang kehilangan tanggal bisa berawalan sama, tetapi selnya lebih banyak daripada ringkasan.
  if (!isDay(day) && SUMMARY.test(label(cells[0])) && (isNote(cells) || cells[0].includes(':'))) return null;
  if (!isDay(day) && /^total\b/.test(label(first)) && (isNote(cells) || (!columns.bank && sameWidth))) return null;
  if (badQuotes) return 'Tanda kutip tidak sesuai';
  // Koma ribuan atau koma keterangan yang tidak dikutip menggeser kolom.
  if (cells.slice(columns.used).some(Boolean)) return WRONG_WIDTH;
  // Cabang KlikBCA berupa kode, dan tanda petik menandai teks, bukan nominal. Selain itu selnya bergeser.
  if (columns.personal && isDay(day) && (!/^\d{0,4}$/.test(cell(columns.branch)) || isText(source[columns.amount])
    || (textBranch && !isText(source[columns.branch])))) return WRONG_WIDTH;

  const pending = PENDING.test(day);
  const date = pending ? null : readDate(day, { period, today });
  if (!pending && !date) {
    return `${period === null && readDate(day, { today }) ? 'Tahun tidak pasti, Periode tidak terbaca' : 'Tanggal tidak terbaca'}: ${shown(day)}`;
  }

  let amount: number | null, direction: MutationDirection | undefined;
  if (columns.debit >= 0 && columns.credit >= 0) {
    const debit = readAmount(cell(columns.debit)), credit = readAmount(cell(columns.credit));
    if (debit === null || credit === null) return `Nominal tidak terbaca: ${shown(cell(debit === null ? columns.debit : columns.credit))}`;
    if (debit && credit) return 'Debet dan Kredit sama-sama terisi';
    amount = debit || credit;
    // BRImo mencetak satu baris penanda untuk hari tanpa mutasi.
    if (!amount && columns.bank === 'BRI' && description === 'Transaksi tidak ditemukan' && !cell(columns.sign)
      && !isBlank(cell(columns.debit)) && !isBlank(cell(columns.credit)) && !isBlank(cell(columns.opening))
      && cell(columns.opening) === cell(columns.balance) && readAmount(cell(columns.opening)) !== null) return null;
    direction = debit ? 'DEBIT' : 'CREDIT';
  } else {
    const inline = splitMark(cell(columns.amount));
    amount = inline && readAmount(inline.number);
    if (amount === null) return `Nominal tidak terbaca: ${shown(cell(columns.amount))}`;
    direction = inline?.direction;
  }
  if (!amount) return 'Nominal kosong';
  for (const index of [columns.direction, columns.amount >= 0 ? columns.unnamed : -1, columns.sign]) {
    const mark = cell(index).toUpperCase();
    if (!mark) continue;
    const side = DIRECTIONS[mark];
    if (!side && index !== columns.sign) continue; // Misalnya Jenis = Transfer.
    if (!side || (direction && direction !== side)) return 'Arah DB/CR tidak jelas';
    direction = side;
  }
  if (!direction) return 'Arah DB/CR tidak jelas';

  // Saldo yang rusak biasanya tanda kolom bergeser, jadi barisnya tidak dipercaya.
  const balance = readBalance(cell(columns.balance));
  if (balance === undefined) return `Saldo tidak terbaca: ${shown(cell(columns.balance))}`;
  if (columns.opening >= 0 && columns.balance >= 0) {
    const opening = readBalance(cell(columns.opening));
    if (typeof opening !== 'number' || balance === null || cents(opening) + cents(signed({ amount, direction })) !== cents(balance)) {
      return 'Saldo awal, nominal, dan saldo akhir tidak cocok';
    }
  }
  if (!sameWidth) return WRONG_WIDTH;

  const raw: Record<string, string> = {};
  columns.header.forEach((name, index) => {
    if (!name && !cell(index)) return;
    raw[name && !(name in raw) ? name : `${name || 'Kolom'} ${index + 1}`] = cell(index);
  });
  // Server menolak keterangan kosong, dan satu baris saja menggagalkan seluruh impor.
  return { date, pending, description: description || 'Tanpa keterangan', branch: cell(columns.branch) || null, amount, direction, balance, raw };
}

/** Semua baris satu tabel. Kebiasaan lebar dan urutan tanggal baru terlihat bila dibaca bersama. */
function readTable(columns: Columns, records: DataLine[], today: string, delimiter: string): ReturnType<typeof readRow>[] {
  const width = columns.header.length, dated = records.filter(({ cells }) => isDay(clean(cells[columns.date])));
  // Sel kosong berlebih di ujung hanya kebiasaan format bila semua baris data memilikinya.
  const widths = new Set(dated.map(({ cells }) => (cells.slice(width).some(cell => cell.trim()) ? 0 : cells.length)));
  const padded = widths.size === 1 && Math.max(...widths) > width;
  const table = { columns, textBranch: dated.some(({ cells }) => isText(cells.at(-4))), today, delimiter };
  const rows = records.map(record => readRow(padded ? { ...record, cells: record.cells.slice(0, width) } : record, table));

  // Kolom yang bergeser juga bisa menyisakan sel kosong. Arah BCA menempel pada nominal dan BRI punya saldo awal;
  // tabel lain harus diakhiri saldo yang cocok dengan saldo baris sebelahnya.
  const proven = !padded || columns.bank === 'BCA' || (columns.opening >= 0 && columns.balance >= 0);
  const follows = (from?: typeof rows[number], to?: typeof rows[number]) => !!from && !!to && typeof from === 'object' && typeof to === 'object'
    && from.balance !== null && to.balance !== null && cents(from.balance) + cents(signed(to)) === cents(to.balance);
  const matches = (index: number) => columns.balance === columns.used - 1 && (follows(rows[index - 1], rows[index]) || follows(rows[index], rows[index + 1]));
  const swapped = findSwappedDates(columns, records, today);
  return rows.map((row, index) => {
    if (!row || typeof row === 'string') return row;
    if (!proven && !matches(index)) return WRONG_WIDTH;
    return swapped[index] ? `Hari dan bulan mungkin tertukar: ${shown(clean(records[index].cells[columns.date]))}` : row;
  });
}

/**
 * Baca satu berkas CSV mutasi. Berkas yang tidak bisa diimpor sama sekali melempar Error
 * dengan pesan singkat yang bisa langsung ditampilkan.
 */
export function parseMutationCsv(source: string, options: { bank?: MutationBank; today?: string } = {}): MutationFile {
  const today = options.today ?? new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
  let text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error('Berkas kosong.');
  // Excel bisa menyimpan tiap baris KlikBCA Bisnis sebagai satu sel. Buka satu lapis hanya untuk kepala persis ini.
  if (/^"(?:Tanggal Transaksi|""Tanggal Transaksi""),""Keterangan"",""Cabang"",""Jumlah"",""Saldo"""$/m.test(text)) {
    text = text.replace(/^"((?:[^"\n]|"")*)"$/gm, (_, row: string) => row.replace(/""/g, '"'));
  }
  const lines = text.split('\n');
  const found = [',', ';', '\t', '|'].flatMap(mark => {
    for (const line of lines) {
      const header = line.includes(mark) && columnsOf(readRecord(line, 0, mark).cells);
      if (header) return [{ mark, bank: header.bank }];
    }
    return [];
  });
  if (!found.length) throw new Error('Berkas ini bukan CSV mutasi bank.');
  if (found.some(({ bank }) => bank !== found[0].bank)) throw new Error(MANY_BANKS);
  if (found.length > 1) throw new Error('Berkas berisi dua tabel dengan pemisah kolom berbeda.');
  const delimiter = found[0].mark;

  const tables: { columns: Columns; bank: MutationBank | null; records: DataLine[] }[] = [];
  const rows: MutationRow[] = [], skipped: MutationFile['skipped'] = [];
  let period: DataLine['period'], accountKey = '', accountNo = '', banks = new Set<MutationBank>(), dated = 0;
  const setAccount = (value: string) => {
    const { key, digits } = readAccount(value);
    if (key && accountKey && key !== accountKey) throw new Error('Berkas berisi lebih dari satu rekening.');
    if (!accountKey) [accountKey, accountNo] = [key, digits];
  };

  for (let start = 0, line = 1; start < text.length;) {
    const record = readRecord(text, start, delimiter), at = line, open = tables.at(-1), table = open?.columns ?? null;
    // Kutip yang lupa ditutup menelan baris berikutnya. Laporkan barisnya, lalu lanjut dari baris sesudahnya.
    const swallowed = lines.slice(at, at + record.lines - 1).some(inner => (table
      ? isDay(clean(inner.replace(/"/g, '').split(delimiter)[table.date])) : columnsOf(readRecord(inner, 0, delimiter).cells)));
    if (!record.closed || swallowed) {
      skipped.push({ line: at, reason: 'Tanda kutip tidak ditutup' });
      start += lines[at - 1].length + 1;
      line += 1;
      continue;
    }
    start = record.end;
    line += record.lines;

    const header = columnsOf(record.cells, table);
    if (header) {
      for (const column of [header.amount, header.debit, header.credit, header.balance]) requireRupiah(/\(([A-Z]{3})\)/.exec(header.header[column] ?? '')?.[1] ?? '');
      // Kepala yang sama persis berarti tabel yang sama berlanjut.
      const continued = !banks.size && String(open?.columns.header) === String(header.header);
      if (header.bank) banks.add(header.bank);
      const bank = continued && open ? open.bank : banks.size === 1 ? [...banks][0] : null;
      if (open && open.bank !== bank) throw new Error(MANY_BANKS);
      tables.push({ columns: header, bank, records: [] });
      banks = new Set();
      continue;
    }
    // Berkas gabungan bisa mengulang Periode dan rekening di tengah; baris bertanggal tidak pernah dibaca sebagai kepala.
    const cells = record.cells.map(clean), info = cells.join(' ').trim(), name = label(table ? cells[0] : info);
    if (!table || (isNote(cells) && !isDay(cells[table.date] ?? ''))) {
      // Nama pemilik bisa memuat nama bank lain.
      if (!/^(atas )?nama\b|^(account )?name\b/.test(name)) {
        if (/\bbca\b|bank central asia/i.test(info)) banks.add('BCA');
        if (/\bbri(mo)?\b|bank rakyat indonesia/i.test(info)) banks.add('BRI');
      }
      if (/^period(e)?\b/.test(name)) { period = readPeriod(info); continue; }
      if (/^((no|nomor) rek(ening)?|account (no|number))\b/.test(name)) { setAccount(info); continue; }
      if (/^((kode )?mata uang|currency)\b/.test(name)) { requireRupiah(info.replace(/^.*?(mata uang|currency( code)?)\W*/i, '')); continue; }
    }
    // Baris di bawah kepala yang tidak dikenali tidak boleh dibaca dengan kolom tabel sebelumnya.
    if (table && !isNote(cells) && !/\d/.test(info) && cells.some(cell => COLUMNS.date.test(label(cell)))) throw new Error('Berkas berisi tabel lain yang tidak dikenali.');
    if (table && isDay(cells[table.date] ?? '')) dated += 1;
    // Jauh di atas batas: berhenti di sini, jangan sampai peramban macet.
    if (dated > 2 * MAX_MUTATION_ROWS) throw new Error(TOO_MANY);
    open?.records.push({ line: at, cells: record.cells, badQuotes: record.badQuotes, period });
  }

  for (const { columns, records } of tables) {
    readTable(columns, records, today, delimiter).forEach((row, index) => {
      const { line, cells } = records[index];
      if (typeof row === 'string') skipped.push({ line, reason: row });
      else if (row) {
        requireRupiah(clean(cells[columns.currency]));
        setAccount(clean(cells[columns.account]));
        if (rows.push(row) > MAX_MUTATION_ROWS) throw new Error(TOO_MANY);
      }
    });
  }
  if (!rows.length && !skipped.length) throw new Error('Tidak ada mutasi di berkas ini.');
  skipped.sort((a, b) => a.line - b.line);
  const bank = options.bank ?? tables[0]?.bank ?? null;
  // Rekening BRI 15 angka. Nol di depannya hilang bila berkas pernah disimpan dari Excel.
  return { bank, accountNo: bank === 'BRI' && /^\d{12,14}$/.test(accountNo) ? '' : accountNo, rows, skipped };
}
