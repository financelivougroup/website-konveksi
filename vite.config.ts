import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'

// https://vite.dev/config/
export default defineConfig(({ command, mode, isPreview }) => {
  const proxyLocalAuth = command === 'serve' && !isPreview &&
    loadEnv(mode, process.cwd()).VITE_DEV_LOCAL_AUTH_PROXY === 'true';

  return {
    base: '/',
    plugins: [inspectAttr({ predicate: (node) => {
      // Plugin dev menyuntikkan `code-path` ke setiap JSXElement. `<Fragment>`
      // hanya menerima `key` dan `children`, jadi lewati agar React tidak
      // mencetak "Invalid prop `code-path` supplied to React.Fragment".
      const element = node as unknown as { type?: string; openingElement?: { name?: { type?: string; name?: string } } };
      return !(element.type === 'JSXElement' && element.openingElement?.name?.type === 'JSXIdentifier' && element.openingElement?.name?.name === 'Fragment');
    } }), react()],
    server: {
      port: 3000,
      watch: {
        ignored: ['**/.scratch/**', '**/.claude/worktrees/**'],
      },
      proxy: proxyLocalAuth ? {
        '^/api/admin/accounts$': { target: 'http://127.0.0.1:54439', changeOrigin: true },
        // Only forward the GoTrue endpoints required by the dashboard session.
        '^/auth/v1/(token|logout|user)(\\?|$)': {
          target: 'http://127.0.0.1:54421',
          changeOrigin: true,
        },
      } : undefined,
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    // Dev only: re-bundle dependencies on each server start so a stale
    // pre-bundle can never serve 504 "Outdated Optimize Dep" after an install
    // (that failure leaves #root empty, i.e. a blank white page).
    optimizeDeps: command === 'serve' ? { force: true, include: ['jsqr'] } : undefined,
  };
});
