import { useEffect, useMemo } from 'react';
import { PageHeader } from '@/components/Layout/PageHeader';
import { QrOperatorStation } from '@/components/Production/QrOperatorStation';
import { useAuth } from '@/contexts/AuthContext';
import { connectQrOperator, isQrOperatorAvailable } from '@/services/qrOperatorApp';
import { publishQrCustomerPublication } from '@/services/qrCustomerPublishClient';

export default function QrOperatorPage({ onUnresolvedChange }: { onUnresolvedChange: (unresolved: boolean) => void }) {
  const { profile } = useAuth();
  const service = useMemo(() => connectQrOperator(profile.id), [profile.id]);
  // Changing accounts destroys the private tab-only draft; never show it to another actor.
  useEffect(() => () => onUnresolvedChange(false), [profile.id, onUnresolvedChange]);
  // Owner-only publish: same profile.role pattern as the label admin gate.
  // The RPC re-checks profiles.role = 'owner' server-side regardless.
  return (
    <div className="flex min-h-full min-w-0 shrink-0 flex-col gap-3 px-3 pb-6 pt-3">
      <PageHeader title="Stasiun QR" />
      <QrOperatorStation key={profile.id} service={service} scanOnly={!isQrOperatorAvailable()} canPublish={profile.role === 'owner'} publishCustomer={publishQrCustomerPublication} onUnresolvedChange={onUnresolvedChange} />
    </div>
  );
}
