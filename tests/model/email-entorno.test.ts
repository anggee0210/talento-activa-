import { describe, it, expect } from 'vitest';
import { urlBasePorDefecto } from '../../src/model/email.js';

describe('entorno de tests y emails reales', () => {
  it('los tests nunca ven RESEND_API_KEY del .env (no se envían emails reales al ejecutar la suite)', () => {
    if (process.env.TEST_EMAIL_REAL === '1') return; // activación explícita y deliberada
    expect(process.env.RESEND_API_KEY).toBeUndefined();
    expect(process.env.EMAIL_REMITENTE).toBeUndefined();
  });
});

describe('urlBasePorDefecto (base de los enlaces de los emails)', () => {
  const con = (env: Record<string, string | undefined>) => urlBasePorDefecto(env);

  it('usa APP_URL si está', () => {
    expect(con({ APP_URL: 'https://talento.ejemplo.org', NODE_ENV: 'production' })).toBe('https://talento.ejemplo.org');
  });

  it('sin APP_URL: localhost en development y test', () => {
    expect(con({ NODE_ENV: 'development' })).toBe('http://localhost:3000');
    expect(con({ NODE_ENV: 'test' })).toBe('http://localhost:3000');
  });

  it('sin APP_URL en producción (o sin NODE_ENV) falla en cerrado', () => {
    expect(() => con({ NODE_ENV: 'production' })).toThrow('APP_URL');
    expect(() => con({})).toThrow('APP_URL');
  });

  it('en producción exige https (el token y la contraseña no viajan sin TLS)', () => {
    expect(() => con({ APP_URL: 'http://talento.ejemplo.org', NODE_ENV: 'production' })).toThrow('https');
    expect(con({ APP_URL: 'http://localhost:3000', NODE_ENV: 'development' })).toBe('http://localhost:3000');
  });
});
