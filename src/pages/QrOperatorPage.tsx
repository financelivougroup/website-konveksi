import { useEffect, useMemo } from 'react';
import { QrOperatorStation } from '@/components/Production/QrOperatorStation';
import { useAuth } from '@/contexts/AuthContext';
import { connectQrOperator, isQrOperatorAvailable } from '@/services/qrOperatorApp';

export default function QrOperatorPage({ onUnresolvedChange }: { onUnresolvedChange: (unresolved: boolean) => void }) {
  const { profile } = useAuth();
  const service = useMemo(() => connectQrOperator(profile.id), [profile.id]);
  // Changing accounts destroys the private tab-only draft; never show it to another actor.
  useEffect(() => () => onUnresolvedChange(false), [profile.id, onUnresolvedChange]);
  return <QrOperatorStation key={profile.id} service={service} scanOnly={!isQrOperatorAvailable()} onUnresolvedChange={onUnresolvedChange} />;
}
