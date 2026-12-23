import { lazy, Suspense, useState } from 'react';
import { ActivityLogButton } from '@/components/Control/ActivityLogButton';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { PillTabs, type PillTabItem } from '@/components/Production/PillTabs';
import { KaryawanTab } from '@/components/Contact/KaryawanTab';
import { ClientTab } from '@/components/Contact/ClientTab';
import { VendorTab } from '@/components/Contact/VendorTab';
import { useAuth } from '@/contexts/AuthContext';
import { showQrLabelAdmin } from '@/services/qrLabelAdmin';
import type { AccessLevel } from '@/lib/dashboardAccess';

const QrContactDemo = import.meta.env.DEV ? lazy(() => import('@/components/Contact/QrContactDemo')) : null;

/** Tab di halaman Contact. ID-nya memakai id modul lama supaya rujukan yang
 *  sudah ada (mis. `register-client` di App.tsx) tidak perlu berubah. */
type ContactTabId = 'register-penjahit' | 'register-client' | 'vendor';

const TABS: PillTabItem<ContactTabId>[] = [
  { id: 'register-penjahit', label: 'Karyawan' },
  { id: 'register-client', label: 'Client' },
  { id: 'vendor', label: 'Vendor' },
];

/**
 * Contact — satu menu untuk tiga master data: Karyawan, Client, Vendor.
 *
 * Sebelumnya ketiganya berdiri sebagai tiga menu sidebar terpisah. Yang
 * digabung adalah **cara menjangkaunya**, bukan isinya: tiap tab tetap
 * komponen tersendiri dengan state, pemuatan data, dan dialognya sendiri —
 * sehingga tombol Refresh/Tambah milik tiap tab mengurus datanya masing-masing,
 * dan berpindah tab tidak memuat ulang data tab lain.
 *
 * Tabnya memakai `PillTabs` yang sudah ada (pola halaman Production Order),
 * bukan komponen baru.
 *
 * `<main>` ada DI SINI, bukan di dalam tab: dua `<main>` bersarang tidak sah,
 * dan tinggi penuh milik halaman, bukan milik satu tab.
 */
export function ContactPage({ qrDemo = false, access = 'full' }: { qrDemo?: boolean; access?: AccessLevel }) {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState<ContactTabId>('register-penjahit');
  if (qrDemo && QrContactDemo) return <main className="flex min-h-0 min-w-0 flex-1 flex-col">
    <Suspense fallback={<p className="p-6 text-sm" role="status">Memuat Contact demo…</p>}><QrContactDemo /></Suspense>
  </main>;
  const qrEmployeeView = activeTab === 'register-penjahit' && showQrLabelAdmin(profile.role);
  const tabs = (
    <PillTabs
      items={TABS}
      active={activeTab}
      aria-label="Pilih master data Contact"
      onChange={setActiveTab}
    />
  );

  return (
    <main data-qr-admin-light={qrEmployeeView || undefined} className={`flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden ${qrEmployeeView ? 'bg-background text-foreground' : ''}`}>
      <div className="px-6 pt-3 pb-0">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h1 className="text-[17px] font-semibold tracking-tight text-slate-900"><MobilePageTitle>Contact</MobilePageTitle></h1>
          </div>
          <ActivityLogButton />
        </div>
      </div>

      {/* Isi tab mengisi sisa tinggi; tiap tab menggulir sendiri di dalamnya. */}
      <div className="flex-1 flex flex-col min-h-0">
        {activeTab === 'register-penjahit' && <KaryawanTab tabs={tabs} access={access} />}
        {activeTab === 'register-client' && <ClientTab tabs={tabs} access={access} />}
        {activeTab === 'vendor' && <VendorTab tabs={tabs} access={access} />}
      </div>
    </main>
  );
}

export default ContactPage;
