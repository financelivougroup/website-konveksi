import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';

interface RupiahInputProps extends Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type' | 'inputMode' | 'ref'> {
  /** Digit polos tanpa titik; string kosong bila belum diisi. */
  value: string;
  onValueChange: (digits: string) => void;
}

/**
 * Isian nominal rupiah dengan titik ribuan saat diketik. Nilai yang keluar
 * tetap digit polos, jadi pemeriksaan dan penyimpanannya tidak berubah.
 */
export function RupiahInput({ value, onValueChange, ...props }: RupiahInputProps) {
  const input = useRef<HTMLInputElement>(null);
  const digitsAfterCaret = useRef<number | null>(null);
  const amount = Number(value);

  // Titik yang bergeser membuat kursor melompat ke akhir saat mengedit di
  // tengah angka, jadi posisinya dihitung ulang dari jumlah digit di kanannya.
  useLayoutEffect(() => {
    const keep = digitsAfterCaret.current;
    const element = input.current;
    if (keep === null || !element) return;
    digitsAfterCaret.current = null;
    let position = element.value.length;
    for (let seen = 0; position > 0 && seen < keep; position -= 1) {
      if (/\d/.test(element.value[position - 1])) seen += 1;
    }
    // Berhenti di kiri titik supaya Backspace berikutnya menghapus angka.
    if (element.value[position - 1] === '.') position -= 1;
    element.setSelectionRange(position, position);
  });

  return (
    <Input
      {...props}
      ref={input}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      value={value.trim() !== '' && Number.isFinite(amount) ? amount.toLocaleString('id-ID') : ''}
      onChange={(event) => {
        // Harga impor bisa berdesimal ("148.148,148"). Angka di belakang koma
        // dibuang, bukan disambung, supaya nilainya tidak menjadi 1000 kali lipat.
        const whole = event.target.value.split(',')[0];
        const caret = event.target.selectionStart ?? whole.length;
        digitsAfterCaret.current = whole.slice(caret).replace(/\D/g, '').length;
        onValueChange(whole.replace(/\D/g, ''));
      }}
    />
  );
}
