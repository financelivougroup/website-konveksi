import { AppDatePicker } from '@/components/AppDatePicker';

interface DatePickerFieldProps {
  id?: string;
  /** 'YYYY-MM-DD'. */
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  /** Batas atas tanggal yang boleh dipilih (inklusif). */
  maxDate?: Date;
  /** Batas bawah tanggal yang boleh dipilih (inklusif). */
  minDate?: Date;
  className?: string;
  popoverClassName?: string;
}

/**
 * Pemilih tanggal satu-per-satu untuk form entry produksi.
 *
 * Delegasi ke AppDatePicker bersama (field teks dd/MM/yyyy yang bisa diketik +
 * popover kalender dengan grid bulan dan preset Hari ini/Kemarin). Nilai tetap
 * disimpan sebagai string 'YYYY-MM-DD' agar sesuai dengan kolom
 * `tanggal_laporan` / `tanggal_import` di database.
 */
export function DatePickerField(props: DatePickerFieldProps) {
  return <AppDatePicker {...props} />;
}
