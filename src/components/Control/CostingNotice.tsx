import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { costingNotice } from '@/lib/costingNotice';
import { readApprovals } from '@/services/control';
import { Button } from '@/components/ui/button';

export function CostingNotice({ onOpen }: { onOpen: () => void }) {
  const { profile } = useAuth();
  const [label, setLabel] = useState('');
  useEffect(() => {
    if (profile.role !== 'owner') return;
    let revision = 0;
    const refresh = () => {
      if (document.hidden) return;
      const request = ++revision;
      void readApprovals().then(rows => {
        if (request === revision) setLabel(costingNotice(rows));
      }, () => { if (request === revision) setLabel(''); });
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('costing-queue-changed', refresh);
    return () => {
      revision++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('costing-queue-changed', refresh);
    };
  }, [profile.id, profile.role]);
  if (profile.role !== 'owner' || !label) return null;
  return <div className="flex justify-center pb-2" aria-live="polite">
    <Button type="button" variant="ghost" size="icon" className="relative" title={label} aria-label={label} onClick={onOpen}>
      <Bell className="size-5" />
      <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-[11px] leading-4 text-primary-foreground">{label.split(' ')[0]}</span>
    </Button>
  </div>;
}
