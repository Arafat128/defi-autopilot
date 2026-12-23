import { defineConfig } from 'vitest/config'
import path from 'node:path'

process.env.VITE_CONFIG_NATIVE_IGNORE_WARNING = 'true'

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@autopilot/core': path.resolve(import.meta.dirname, 'packages/core/src/index.ts'),
    },
  },
})
