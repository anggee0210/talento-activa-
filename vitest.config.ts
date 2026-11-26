import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Carga .env dentro de cada proceso de test (los workers no heredan el de la config).
    setupFiles: ['tests/setup-env.ts'],
  },
});
