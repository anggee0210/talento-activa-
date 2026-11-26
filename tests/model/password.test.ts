import { describe, it, expect } from 'vitest';
import {
  hashPassword,
  verificarPassword,
  validarPassword,
  HASH_SEÑUELO,
} from '../../src/model/password.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const VALIDA = 'una-contrasena-segura';
// Formato PHC de Argon2id con los parámetros exigidos por el cliente.
const FORMATO_ARGON2ID = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;

describe('validarPassword (longitud 12–256)', () => {
  it('acepta los límites exactos: 12 y 256 caracteres', () => {
    expect(() => validarPassword('a'.repeat(12))).not.toThrow();
    expect(() => validarPassword('a'.repeat(256))).not.toThrow();
  });

  it('rechaza 11 y 257 caracteres con error de datos no válidos', () => {
    expect(() => validarPassword('a'.repeat(11))).toThrow(DatosNoValidosError);
    expect(() => validarPassword('a'.repeat(257))).toThrow(DatosNoValidosError);
  });

  it('rechaza vacía y valores que no son texto', () => {
    expect(() => validarPassword('')).toThrow(DatosNoValidosError);
    expect(() => validarPassword(undefined)).toThrow(DatosNoValidosError);
    expect(() => validarPassword(null)).toThrow(DatosNoValidosError);
    expect(() => validarPassword(123456789012)).toThrow(DatosNoValidosError);
  });

  it('solo admite ASCII imprimible: rechaza tildes, ñ, ç, ü, emojis y otros alfabetos', () => {
    for (const p of ['contraseñasegura', 'contraseña-tilde-é', 'cañon-ç-ü-segura', 'contrasena-🔒-segura', 'пароль-пароль-12']) {
      expect(() => validarPassword(p)).toThrow(DatosNoValidosError);
    }
  });

  it('rechaza caracteres de control (tabulador, salto de línea)', () => {
    expect(() => validarPassword('contrasena\tsegura')).toThrow(DatosNoValidosError);
    expect(() => validarPassword('contrasena\nsegura')).toThrow(DatosNoValidosError);
  });

  it('acepta letras, números, espacios y todos los símbolos del teclado', () => {
    expect(() => validarPassword('Una Frase Larga 2026')).not.toThrow();
    expect(() => validarPassword(' !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~')).not.toThrow();
  });

  it('el mensaje explica la regla de caracteres', () => {
    expect(() => validarPassword('contraseña-segura')).toThrow(/sin tildes|ASCII/);
  });

  it('el error no incluye la contraseña', () => {
    try {
      validarPassword('secreto');
      expect.unreachable();
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('secreto');
    }
  });
});

describe('hashPassword', () => {
  it('produce un hash Argon2id con m=19456, t=2, p=1', async () => {
    const hash = await hashPassword(VALIDA);
    expect(hash).toMatch(FORMATO_ARGON2ID);
  });

  it('nunca contiene la contraseña en claro', async () => {
    const hash = await hashPassword(VALIDA);
    expect(hash).not.toContain(VALIDA);
  });

  it('usa sal aleatoria: dos hashes de la misma contraseña difieren', async () => {
    const [a, b] = await Promise.all([hashPassword(VALIDA), hashPassword(VALIDA)]);
    expect(a).not.toBe(b);
  });

  it('rechaza contraseñas fuera de rango con DatosNoValidosError', async () => {
    await expect(hashPassword('corta')).rejects.toBeInstanceOf(DatosNoValidosError);
    await expect(hashPassword('a'.repeat(257))).rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

describe('verificarPassword', () => {
  it('true con la contraseña correcta, false con una incorrecta', async () => {
    const hash = await hashPassword(VALIDA);
    expect(await verificarPassword(hash, VALIDA)).toBe(true);
    expect(await verificarPassword(hash, VALIDA + 'x')).toBe(false);
  });

  it('devuelve false (sin lanzar) si el hash está corrupto', async () => {
    expect(await verificarPassword('no-es-un-hash', VALIDA)).toBe(false);
    expect(await verificarPassword('', VALIDA)).toBe(false);
  });

  it('devuelve false (sin lanzar) con contraseñas fuera de rango o no texto', async () => {
    const hash = await hashPassword(VALIDA);
    expect(await verificarPassword(hash, 'a'.repeat(257))).toBe(false);
    expect(await verificarPassword(hash, undefined)).toBe(false);
  });

  it('devuelve false (sin lanzar) con caracteres fuera de ASCII', async () => {
    const hash = await hashPassword(VALIDA);
    expect(await verificarPassword(hash, 'una-contraseña-segura')).toBe(false);
  });
});

describe('HASH_SEÑUELO (anti-enumeración en login)', () => {
  it('es un hash Argon2id con los mismos parámetros que los reales (mismo coste)', () => {
    expect(HASH_SEÑUELO).toMatch(FORMATO_ARGON2ID);
  });

  it('no verifica contra contraseñas previsibles', async () => {
    expect(await verificarPassword(HASH_SEÑUELO, VALIDA)).toBe(false);
    expect(await verificarPassword(HASH_SEÑUELO, 'a'.repeat(12))).toBe(false);
  });
});
