import { useState, useEffect } from 'react'
import { Loader2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { fetchProfile, fetchProfileByUsername, signOut as authSignOut } from '@/lib/auth'
import type { Profile } from '@/lib/auth'
import { AuthProvider } from '@/contexts/AuthContext'
import LoginPage from '@/pages/LoginPage'

// Mode pengembangan untuk DB lokal tanpa sesi Supabase Auth.
// Hanya aktif bila VITE_DEV_AUTO_LOGIN=true; produksi tetap memakai login.
const DEV_AUTO_LOGIN = import.meta.env.DEV && import.meta.env.VITE_DEV_AUTO_LOGIN === 'true'
const DEV_USERNAME = import.meta.env.VITE_DEV_USERNAME || 'jan_chun_siong'

export function AuthGate({ children }: { children: React.ReactNode }) {
  // Direct dev sign-in entry. Keep the chosen mode while navigating the dashboard.
  const [allowPreview] = useState(() => DEV_AUTO_LOGIN && new URLSearchParams(window.location.search).get('login') !== '1')
  const [checking, setChecking] = useState(true)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [isPreview, setIsPreview] = useState(false)

  useEffect(() => {
    let active = true
    let revision = 0
    let currentUserId: string | null | undefined

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const userId = session?.user.id ?? null
      if (userId === currentUserId) return
      currentUserId = userId
      const request = ++revision
      // Defer follow-up Supabase calls until outside the auth callback's lock.
      setTimeout(async () => {
        if (!active || request !== revision) return
        if (userId) {
          const { data } = await fetchProfile(userId)
          if (!active || request !== revision) return
          if (!data) void authSignOut()
          setProfile(data)
          setIsPreview(false)
        } else if (allowPreview && event === 'INITIAL_SESSION') {
          const { data, error } = await fetchProfileByUsername(DEV_USERNAME)
          if (!active || request !== revision) return
          if (error) console.error('[auth] dev auto-login gagal memuat profil', error)
          setProfile(data)
          setIsPreview(Boolean(data))
        } else {
          setProfile(null)
          setIsPreview(false)
        }
        setChecking(false)
      }, 0)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [allowPreview])

  if (checking) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-sky-500" />
      </div>
    )
  }

  if (!profile) return <LoginPage />

  const signOut = isPreview ? async () => { window.location.assign('/?login=1') } : authSignOut
  const value = { profile, signOut }
  return <AuthProvider value={value}>{children}</AuthProvider>
}
