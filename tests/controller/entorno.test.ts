import { describe, it, expect, afterEach } from 'vitest';
import { esProduccion } from '../../src/controller/cookie-sesion.js';

// Fallo en cerrado: la cookie lleva Secure salvo que se diga explícitamente
// que es desarrollo o test (un despliegue sin NODE_ENV no debe perder Secure).
describe('esProduccion (decide el flag Secure)', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = original; });

  it('development y test no son producción', () => {
    process.env.NODE_ENV = 'development';
    expect(esProduccion()).toBe(false);
    process.env.NODE_ENV = 'test';
    expect(esProduccion()).toBe(false);
  });

  it('production, vacío o cualquier otro valor se tratan como producción', () => {
    for (const valor of ['production', '', 'staging', 'prod']) {
      process.env.NODE_ENV = valor;
      expect(esProduccion()).toBe(true);
    }
    delete process.env.NODE_ENV;
    expect(esProduccion()).toBe(true);
  });
});
