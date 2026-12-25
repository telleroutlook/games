import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: [cloudflare({ persistState: mode !== 'test' })],
  environments: {
    client: {
      build: {
        rolldownOptions: {
          input: {
            games: 'index.html',
            redline: 'redline/index.html',
            windward: 'windward/index.html',
          },
        },
      },
    },
  },
}));
