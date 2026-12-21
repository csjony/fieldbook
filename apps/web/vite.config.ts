import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: { '/graphql': process.env.FIELDBOOK_API ?? 'http://localhost:4000' },
  },
  test: { environment: 'happy-dom' },
});
