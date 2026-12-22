import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { setupFiles: ['contracts/offline.mjs'] } });
