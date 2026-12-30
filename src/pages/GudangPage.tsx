import { useState } from 'react';
import { ChevronDown, Download, Upload } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { Access } from '@/lib/dashboardAccess';
import { warehouseAccess } from '@/lib/gudang';
import { Inbound } from '@/components/Gudang/Inbound';
import { Outbound } from '@/components/Gudang/Outbound';
import './GudangPage.css';

export default function GudangPage({ access }: { access: Access }) {
  const { profile, signOut } = useAuth();
  const name = profile.displayName || profile.username;
  const rights = warehouseAccess(access);
  const [inbound, setInbound] = useState(true);
  const showInbound = rights.inbound !== 'none' && (inbound || rights.outbound === 'none');
  return <div className="gudang">
    <header><div className="bar">
      <img src="/livou-group.png" alt="LIVOU GROUP" />
      <span className="brand">Portal Gudang</span>
      <DropdownMenu>
        <DropdownMenuTrigger className="push plain" aria-label="Menu akun">
          <span className="avatar">{name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}</span><ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{name} · {access.title || profile.role}</DropdownMenuLabel>
          {!access.isGudang && <DropdownMenuItem asChild><a href="/">Dashboard</a></DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => void signOut()}>Keluar</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div></header>
    <main>
      <nav aria-label="Portal Gudang">
        {rights.inbound !== 'none' && <button aria-pressed={showInbound} onClick={() => setInbound(true)}><Download />Inbound</button>}
        {rights.outbound !== 'none' && <button aria-pressed={!showInbound} onClick={() => setInbound(false)}><Upload />Outbound</button>}
      </nav>
      {showInbound ? <Inbound key={rights.inbound} write={!!rights.receive} /> : rights.outbound !== 'none'
        ? <Outbound key={rights.outbound} write={!!rights.dispatch} /> : <p role="alert">Akses gudang tidak tersedia.</p>}
    </main>
  </div>;
}
