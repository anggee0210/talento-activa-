import { describe, it, expect } from 'vitest';
import { opcionesConexion, opcionesTls } from '../../src/model/db.js';
import { cargarEnv } from '../../src/config/env.js';

const CENTINELA = 'contraseña-centinela-XYZ';

describe('opcionesTls: TLS con verificación de certificado', () => {
  it('fuera de local exige la CA y verifica el certificado (nada de rejectUnauthorized:false)', () => {
    const tls = opcionesTls('require', '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----');
    expect(tls).toEqual({
      ca: '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----',
      rejectUnauthorized: true,
    });
  });

  it('fuera de local sin CA falla en cerrado con un error claro', () => {
    expect(() => opcionesTls('require', undefined)).toThrow('DATABASE_CA_CERT');
    expect(() => opcionesTls('require', '')).toThrow('DATABASE_CA_CERT');
  });

  it('en local no usa TLS', () => {
    expect(opcionesTls(false, undefined)).toBe(false);
  });
});

describe('opcionesConexion: errores robustos y sin secretos', () => {
  const casos: [string, string][] = [
    ['protocolo no Postgres', `mysql://u:${CENTINELA}@host/db`],
    ['marcador sin sustituir', `postgresql://u.x:[YOUR-PASSWORD]@h.pooler.supabase.com:6543/postgres?x=${CENTINELA}`],
    ['% mal codificado', `postgresql://u:${CENTINELA}%zz@host:5432/db`],
    ['basura', `no es una url ${CENTINELA}`],
  ];

  for (const [nombre, url] of casos) {
    it(`${nombre}: lanza un Error propio sin incluir la URL`, () => {
      expect.assertions(3);
      try {
        opcionesConexion(url);
      } catch (e) {
        expect(e).toBeInstanceOf(Error);
        expect(e).not.toBeInstanceOf(URIError);
        expect(String(e)).not.toContain(CENTINELA);
      }
    });
  }

  it('% mal codificado da un mensaje específico', () => {
    expect(() => opcionesConexion('postgresql://u:p%zz@host:5432/db')).toThrow('mal codificad');
  });

  it('IPv6 local ([::1]) no exige SSL', () => {
    expect(opcionesConexion('postgres://u:p@[::1]:5432/talento').ssl).toBe(false);
  });
});

describe('cargarEnv', () => {
  it('sin fichero .env no falla (se usan las variables del entorno)', () => {
    expect(() => cargarEnv('no-existe-este-fichero.env')).not.toThrow();
  });

  it('relanza errores que no sean "no existe" (p. ej. la ruta es un directorio)', () => {
    expect(() => cargarEnv('tests')).toThrow();
  });
});
