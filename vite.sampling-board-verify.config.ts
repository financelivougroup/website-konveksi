import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({ plugins: [react()], resolve: { alias: [
{ find: /^@\/services\/sampling$/, replacement: path.resolve('verify-sampling-board/sampling.ts') },
{ find: /^@\/services\/samplingBilling$/, replacement: path.resolve('verify-sampling-board/billing.ts') },
{ find: /^@\/services\/registerClient$/, replacement: path.resolve('verify-sampling-board/clients.ts') },
{ find: '@', replacement: path.resolve('src') }
] } });
