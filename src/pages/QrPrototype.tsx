import { useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { MobilePageTitle } from '@/components/Layout/MobilePageTitle';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { QrPrototypeCustomer, QrPrototypeOperator, type QrCustomerScan } from './QrPrototypeMobile';

export default function QrPrototype() {
  const [tab, setTab] = useState('station');
  const [customerScan, setCustomerScan] = useState<QrCustomerScan>();
  const customerKey = customerScan?.type === 'product' ? customerScan.serial : customerScan?.tailorId;
  const tabStyle = 'bg-white text-slate-700 ring-offset-white focus-visible:ring-slate-600 data-[state=active]:bg-white data-[state=active]:text-slate-950 data-[state=active]:shadow-none data-[state=active]:ring-1 data-[state=active]:ring-inset data-[state=active]:ring-slate-400';
  return <section aria-label="Prototipe QR produksi" className="w-full flex-1 bg-white text-slate-950">
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 pb-8 pt-3 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight"><MobilePageTitle>Stasiun QR</MobilePageTitle></h1>
        <Badge variant="outline" className="border-slate-300 bg-white text-slate-700"><ScanLine aria-hidden="true" />Prototipe · Data contoh</Badge>
      </header>
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        <TabsList aria-label="Alur QR" className="h-auto max-w-full flex-wrap justify-start gap-1 border border-slate-200 bg-white">
          <TabsTrigger value="admin" className={tabStyle}>Website admin</TabsTrigger><TabsTrigger value="station" className={tabStyle}>HP penjahit / operator</TabsTrigger><TabsTrigger value="customer" className={tabStyle}>HP customer</TabsTrigger>
        </TabsList>
        <TabsContent value="admin"><AdminDemo onCustomer={(scan) => { setCustomerScan(scan); setTab('customer'); }} /></TabsContent>
        <TabsContent value="station"><QrPrototypeOperator /></TabsContent>
        <TabsContent value="customer"><QrPrototypeCustomer key={customerKey} initialScan={customerScan} /></TabsContent>
      </Tabs>
    </div>
  </section>;
}

function AdminDemo({ onCustomer }: { onCustomer: (scan: QrCustomerScan) => void }) {
  return <button type="button" onClick={() => onCustomer({ type: 'product', serial: 'G0005-005' })}>Buka contoh halaman produk</button>;
}
