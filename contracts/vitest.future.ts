import { defineConfig } from 'vitest/config';
export default defineConfig({
    test: { include: ['contracts/*.contract.ts'], setupFiles: ['contracts/offline.mjs'] },
});
