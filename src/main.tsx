import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { ThemeProvider } from 'next-themes'
import { QR_CUSTOMER_PATH, QrCustomerRoute } from './pages/qrCustomerRoute'
import { PublicScanRoute, publicScanTokenFromPath } from './pages/publicScanRoute'
import './index.css'
import './kanban-mobile.css'

// Do not even initialize dashboard auth/Supabase on a public QR entry.
const AppEntry = QrCustomerRoute && window.location.pathname === QR_CUSTOMER_PATH
  ? QrCustomerRoute
  : PublicScanRoute && publicScanTokenFromPath(window.location.pathname) !== null
    ? PublicScanRoute
    : lazy(() => import('./App.tsx'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
      <BrowserRouter>
        <Suspense fallback={null}><AppEntry /></Suspense>
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
)
