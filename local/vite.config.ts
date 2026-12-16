import { defineConfig } from 'vite'

export default defineConfig({
  // The UI holds nothing but public data, but it does drive a signing device and a
  // wallet, so it stays on loopback and is never built for a host.
  server: { host: '127.0.0.1', port: 4848, strictPort: true },
  preview: { host: '127.0.0.1', port: 4848, strictPort: true },
  build: { target: 'es2022', sourcemap: true },
})
