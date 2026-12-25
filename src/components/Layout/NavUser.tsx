import { useState } from 'react';
import { ChevronsUpDown, Loader2, LogOut } from 'lucide-react';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/contexts/AuthContext';
import { notify } from '@/lib/notify';

/**
 * 'finance' -> 'Finance', 'supervisor' -> 'Supervisor', 'staff' -> 'Staff'.
 *
 * Label TAMPILAN saja. Hak akses tetap ditentukan `canEditProductionLog`,
 * `canEditSalary`, dan policy RLS — bukan oleh teks ini.
 */
function roleLabel(role: string): string {
  return role ? role.charAt(0).toUpperCase() + role.slice(1) : '';
}

/**
 * Blok pengguna di kaki sidebar: nama, peran, dan tombol keluar.
 *
 * Dua perbaikan dari versi sebelumnya:
 *
 * 1. **Nama & peran diambil dari `AuthContext`.** Sebelumnya dibaca dari
 *    `localStorage['app.currentDisplayName']` — kunci yang TIDAK PERNAH ditulis
 *    oleh aplikasi mana pun (terverifikasi: hanya muncul di dokumen rencana lama
 *    dan berkas cadangan), sehingga selalu tampil "User / authenticated" siapa
 *    pun yang login. Identitas aslinya sudah tersedia di context.
 * 2. **Tombol "Keluar" benar-benar bekerja.** Sebelumnya ia tidak punya handler
 *    sama sekali — item menu tanpa aksi, jadi tidak mungkin keluar dari aplikasi.
 *
 * `AuthGate` mendengarkan `onAuthStateChange`, jadi begitu sesi berakhir halaman
 * login muncul sendiri; komponen ini ikut terlepas saat itu terjadi.
 */
export function NavUser({
  samplingUnresolved = false,
  qrUnresolved = false,
  compact = false,
  roleTitle,
}: { samplingUnresolved?: boolean; qrUnresolved?: boolean; compact?: boolean; roleTitle?: string } = {}) {
  const { profile, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);

  const displayName = profile.displayName || 'User';
  const role = roleTitle ?? roleLabel(profile.role);
  // Di rail 64px hanya avatar yang tampil; nama dan peran ada di menunya,
  // bukan di samping avatar yang tidak punya ruang.
  const showText = !compact;

  async function handleSignOut() {
    if (qrUnresolved) return;
    // Only voluntary logout is guarded; AuthGate still handles session expiration.
    if (samplingUnresolved && !window.confirm('Operasi Sampling belum terverifikasi. Keluar akan melepaskan action key dan input pemulihan, bukan membatalkan transaksi server. Catat action key dan periksa data sebelum membuat ulang. Tetap keluar?')) return;
    setSigningOut(true);
    try {
      await signOut();
      // Tidak ada yang perlu direset saat berhasil: AuthGate melepas seluruh
      // pohon aplikasi (termasuk komponen ini) begitu sesi berakhir.
    } catch (error) {
      // Gagal keluar (mis. jaringan putus): tombol dinyalakan lagi supaya bisa dicoba ulang.
      notify.error(error, 'Gagal keluar. Coba lagi.');
      setSigningOut(false);
    }
  }

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              aria-label={`${displayName} · ${role}`}
              className="h-10 px-1.5 py-1 data-[state=open]:bg-sidebar-accent"
            >
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg bg-sidebar-accent text-sidebar-accent-foreground">
                  {displayName.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                {showText && (
                  <>
                    <span className="truncate font-semibold">
                      {displayName}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {role}
                    </span>
                  </>
                )}
              </div>
              {showText && (
                <ChevronsUpDown className="ml-auto text-foreground group-data-[collapsible=icon]:hidden" aria-hidden="true" />
              )}
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-[--radix-dropdown-menu-trigger-width] min-w-56 rounded-lg"
            side="bottom"
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="font-normal">
              <span className="block truncate text-[13px] font-medium leading-[18px]">{displayName}</span>
              <span className="block truncate text-[12px] leading-4 text-muted-foreground">{role}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-sm text-rose-600 hover:text-rose-700"
              disabled={signingOut || qrUnresolved}
              onClick={() => void handleSignOut()}
            >
              {signingOut ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Keluar…
                </>
              ) : (
                <>
                  <LogOut className="h-3.5 w-3.5" />
                  Keluar
                </>
              )}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
