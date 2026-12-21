import { History } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePageActivity } from '@/contexts/PageActivityContext';
import { cn } from '@/lib/utils';

/** Ikon riwayat di header halaman; membuka panel Activity Log halaman ini. */
export function ActivityLogButton({ className }: { className?: string }) {
  const activity = usePageActivity();
  if (!activity?.visible) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Activity Log"
      title="Activity Log"
      aria-expanded={activity.open}
      aria-controls={activity.open ? 'page-activity' : undefined}
      className={cn('size-8 shrink-0 text-muted-foreground hover:text-foreground', className)}
      onClick={activity.toggle}
    >
      <History className="size-4" aria-hidden="true" />
    </Button>
  );
}
