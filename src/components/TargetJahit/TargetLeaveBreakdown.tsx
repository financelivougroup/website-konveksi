import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { LeaveAdjustment } from '@/lib/targetLeave';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/utils';

export function TargetLeaveBreakdown({ leave, salary, workdays, target }: {
  leave: LeaveAdjustment; salary: number; workdays: number; target: number;
}) {
  return <Popover>
    <PopoverTrigger asChild>
      <Button variant="link" className="h-auto p-0 text-inherit underline decoration-dotted underline-offset-4 tabular-nums"
        onClick={event => event.stopPropagation()}>{formatCurrency(target)}</Button>
    </PopoverTrigger>
    <PopoverContent align="end" className="space-y-2 text-sm tabular-nums">
      <div className="flex justify-between">Target awal <span>{formatCurrency(salary)}</span></div>
      <div className="flex justify-between">Hari kerja efektif <span>{workdays}</span></div>
      <div className="flex justify-between">Izin disetujui <span>{leave.days.toLocaleString('id-ID')} hari</span></div>
      <ul className="max-h-32 overflow-y-auto text-xs text-muted-foreground">
        {[...leave.dates].map(([date, days]) => <li key={date} className="flex justify-between">
          {date.split('-').reverse().join('/')} <span>{days.toLocaleString('id-ID')} hari</span>
        </li>)}
      </ul>
      <div className="flex justify-between">Potongan target <span>{formatCurrency(leave.deduction)}</span></div>
      <div className="flex justify-between border-t pt-2 font-medium">Target akhir <span>{formatCurrency(target)}</span></div>
    </PopoverContent>
  </Popover>;
}
