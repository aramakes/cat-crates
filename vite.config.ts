// Cat Crates: a small game in the ARA Games collection. Relative paths (base './') so it runs under
// the GitHub Pages subpath /cat-crates/.
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  test: { include: ['schemas/**/*.test.ts', 'kit/**/*.test.ts', 'src/**/*.test.ts', 'tools/**/*.test.ts'] },
});
