import { AppDatePicker } from '@/components/AppDatePicker';

interface ComplainDatePickerProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
}

// Satu tanggal per complain — delegasi ke AppDatePicker bersama.
export function ComplainDatePicker({ id, value, onChange }: ComplainDatePickerProps) {
  return <AppDatePicker id={id} value={value} onChange={onChange} required />;
}
