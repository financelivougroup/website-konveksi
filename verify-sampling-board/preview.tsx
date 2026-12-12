import React from 'react';
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { AuthProvider } from '@/contexts/AuthContext';
import { SamplingPage } from '@/pages/SamplingPage';
const role = new URLSearchParams(location.search).get('role') || 'finance';
createRoot(document.getElementById('root')!).render(<AuthProvider value={{ profile: { role } as never, signOut: async () => {} }}><div style={{padding: '12px', fontSize: '12px'}}>TEST ONLY — mocked transport, no live writes</div><SamplingPage /></AuthProvider>);
