import { defineConfig, exports, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: '3we-games',
    compatibilityDate: '2026-12-24',
    triggers: [triggers.fetch({ pattern: '3we.org/*', zone: '3we.org' })],
    entrypoint: './windward/server/worker.mjs',
    assets: { runWorkerFirst: ['/api/sandbox/*'] },
    exports: {
      RedlineRoom: exports.durableObject({ storage: 'sqlite' }),
      WindwardRoom: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
