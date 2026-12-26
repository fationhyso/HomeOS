import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const engine = process.env.CASAOS_URL ?? 'http://127.0.0.1:8099'

export default defineConfig({
  base: '/next/',
  plugins: [react()],
  server: { proxy: { '/v1': { target: engine, ws: true }, '/v2': { target: engine, ws: true } } },
  test: { environment: 'jsdom', include: ['test/**/*.test.{ts,tsx}'], restoreMocks: true },
})
