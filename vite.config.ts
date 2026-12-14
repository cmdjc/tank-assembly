import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the build also works under the GitHub Pages sub-path.
  base: './',
  server: { port: 5173, strictPort: true },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The headless fights and mesh sweeps take several times longer on CI than locally.
    testTimeout: 30000,
  },
});
