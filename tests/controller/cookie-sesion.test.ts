import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  NOMBRE_COOKIE,
  cookieSesion,
  cookieBorrado,
  leerTokenSesion,
} from '../../src/controller/cookie-sesion.js';

const TOKEN = randomBytes(32).toString('base64url'); // 43 caracteres
const EXPIRA = new Date('2026-12-26T10:00:00.000Z');

function atributos(cookie: string) {
  const [par, ...resto] = cookie.split('; ');
  return { par, attrs: resto };
}

describe('cookieSesion', () => {
  it('se llama "sesion" y lleva el token como valor', () => {
    expect(NOMBRE_COOKIE).toBe('sesion');
    expect(atributos(cookieSesion(TOKEN, EXPIRA, false)).par).toBe(`sesion=${TOKEN}`);
  });

  it('lleva HttpOnly, SameSite=Lax y Path=/', () => {
    const { attrs } = atributos(cookieSesion(TOKEN, EXPIRA, false));
    expect(attrs).toContain('HttpOnly');
    expect(attrs).toContain('SameSite=Lax');
    expect(attrs).toContain('Path=/');
  });

  it('usa Expires con fecha absoluta y NUNCA Max-Age', () => {
    const cookie = cookieSesion(TOKEN, EXPIRA, false);
    expect(atributos(cookie).attrs).toContain('Expires=Sat, 26 Dec 2026 10:00:00 GMT');
    expect(cookie).not.toMatch(/max-age/i);
  });

  it('Secure solo en producción', () => {
    expect(atributos(cookieSesion(TOKEN, EXPIRA, true)).attrs).toContain('Secure');
    expect(atributos(cookieSesion(TOKEN, EXPIRA, false)).attrs).not.toContain('Secure');
  });

  it('no añade Domain (la cookie queda ligada al host exacto)', () => {
    expect(cookieSesion(TOKEN, EXPIRA, true)).not.toMatch(/domain=/i);
  });

  it('rechaza tokens con formato no válido (evita inyectar atributos en la cabecera)', () => {
    expect(() => cookieSesion('abc; Domain=evil.com', EXPIRA, false)).toThrow();
    expect(() => cookieSesion('corto', EXPIRA, false)).toThrow();
  });

  it('rechaza fechas no válidas', () => {
    expect(() => cookieSesion(TOKEN, new Date('no-fecha'), false)).toThrow();
  });
});

describe('cookieBorrado', () => {
  it('vacía el valor y caduca en el pasado, con los mismos flags', () => {
    const { par, attrs } = atributos(cookieBorrado(true));
    expect(par).toBe('sesion=');
    expect(attrs).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    expect(attrs).toEqual(expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/', 'Secure']));
    expect(cookieBorrado(true)).not.toMatch(/max-age/i);
  });

  it('sin Secure fuera de producción', () => {
    expect(atributos(cookieBorrado(false)).attrs).not.toContain('Secure');
  });
});

describe('leerTokenSesion (cabecera Cookie)', () => {
  it('extrae el token de la cookie "sesion" entre otras cookies', () => {
    expect(leerTokenSesion(`tema=oscuro; sesion=${TOKEN}; otra=1`)).toBe(TOKEN);
  });

  it('null si no hay cabecera o no está la cookie', () => {
    expect(leerTokenSesion(undefined)).toBeNull();
    expect(leerTokenSesion('')).toBeNull();
    expect(leerTokenSesion('tema=oscuro')).toBeNull();
  });

  it('no confunde cookies con nombre parecido', () => {
    expect(leerTokenSesion(`mi_sesion=${TOKEN}`)).toBeNull();
    expect(leerTokenSesion(`sesionx=${TOKEN}`)).toBeNull();
  });

  it('null si el valor no tiene formato de token (43 caracteres base64url)', () => {
    expect(leerTokenSesion('sesion=')).toBeNull();
    expect(leerTokenSesion('sesion=abc')).toBeNull();
    expect(leerTokenSesion(`sesion=${TOKEN}x`)).toBeNull();
    expect(leerTokenSesion(`sesion=${'+'.repeat(43)}`)).toBeNull();
  });
});
