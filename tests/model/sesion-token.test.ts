import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  generarToken,
  hashToken,
  caducidadNueva,
  renovacionNecesaria,
  DURACION_SESION_MS,
  UMBRAL_RENOVACION_MS,
} from '../../src/model/sesion-token.js';

const DIA = 24 * 60 * 60 * 1000;
const AHORA = new Date('2026-11-26T10:00:00.000Z');

describe('generarToken', () => {
  it('son 32 bytes en base64url (43 caracteres, sin relleno)', () => {
    const t = generarToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(t, 'base64url')).toHaveLength(32);
  });

  it('no es un uuid ni se repite', () => {
    const tokens = new Set(Array.from({ length: 1000 }, generarToken));
    expect(tokens.size).toBe(1000);
    for (const t of tokens) expect(t).not.toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/i);
  });
});

describe('hashToken', () => {
  it('es el SHA-256 en hexadecimal del token', () => {
    const t = generarToken();
    expect(hashToken(t)).toBe(createHash('sha256').update(t).digest('hex'));
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('nunca contiene el token en claro', () => {
    const t = generarToken();
    expect(hashToken(t)).not.toContain(t);
  });
});

describe('duración y renovación deslizante', () => {
  it('la sesión dura 30 días y el umbral de renovación es de 15', () => {
    expect(DURACION_SESION_MS).toBe(30 * DIA);
    expect(UMBRAL_RENOVACION_MS).toBe(15 * DIA);
    expect(caducidadNueva(AHORA)).toEqual(new Date(AHORA.getTime() + 30 * DIA));
  });

  it('renueva si quedan menos de 15 días', () => {
    expect(renovacionNecesaria(new Date(AHORA.getTime() + 15 * DIA - 1), AHORA)).toBe(true);
    expect(renovacionNecesaria(new Date(AHORA.getTime() + 1 * DIA), AHORA)).toBe(true);
  });

  it('no renueva si quedan 15 días o más', () => {
    expect(renovacionNecesaria(new Date(AHORA.getTime() + 15 * DIA), AHORA)).toBe(false);
    expect(renovacionNecesaria(new Date(AHORA.getTime() + 29 * DIA), AHORA)).toBe(false);
  });
});
