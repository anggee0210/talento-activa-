import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Carga .env dentro de cada proceso de test (los workers no heredan el de la config).
    setupFiles: ['tests/setup-env.ts'],
    // Los tests de BD van contra Supabase remoto (Argon2id + red) y en paralelo:
    // 5 s por defecto se queda corto con la suite completa. Solo es el límite de
    // espera; no cambia lo que comprueba ningún test.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
