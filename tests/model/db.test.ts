import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { crearConexion, opcionesConexion, type Sql } from '../../src/model/db.js';

describe('opcionesConexion (sin red)', () => {
  it('falla con un error claro si no hay DATABASE_URL', () => {
    expect(() => opcionesConexion(undefined)).toThrow('Falta DATABASE_URL');
    expect(() => opcionesConexion('')).toThrow('Falta DATABASE_URL');
  });

  it('rechaza una URL que no es de Postgres', () => {
    expect(() => opcionesConexion('mysql://u:p@host/db')).toThrow('DATABASE_URL no es una URL de Postgres');
  });

  it('el mensaje de error nunca incluye la URL (puede llevar la contraseña)', () => {
    try {
      opcionesConexion('mysql://usuario:secreto@host/db');
    } catch (e) {
      expect(String(e)).not.toContain('secreto');
    }
  });

  it('avisa si la contraseña de ejemplo de Supabase no se ha sustituido', () => {
    expect(() => opcionesConexion('postgresql://postgres.x:[YOUR-DATABASE-PASSWORD]@h.pooler.supabase.com:6543/postgres'))
      .toThrow('sustituye [YOUR-DATABASE-PASSWORD]');
    expect(() => opcionesConexion('postgresql://postgres.x:[YOUR-PASSWORD]@h.pooler.supabase.com:6543/postgres'))
      .toThrow('sustituye [YOUR-PASSWORD]');
  });

  it('exige SSL y desactiva sentencias preparadas (compatible con el pooler de Supabase)', () => {
    const o = opcionesConexion('postgresql://u:p@db.ejemplo.supabase.co:5432/postgres');
    expect(o.ssl).toBe('require');
    expect(o.prepare).toBe(false);
  });

  it('en local (localhost) no exige SSL', () => {
    const o = opcionesConexion('postgres://u:p@localhost:5432/talento');
    expect(o.ssl).toBe(false);
  });
});

const hayBD = !!process.env.DATABASE_URL;

describe.skipIf(!hayBD)('conexión real a la base de datos', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('ejecuta una consulta básica', async () => {
    const [fila] = await sql`select 1 as ok`;
    expect(fila.ok).toBe(1);
  });

  it('pasa los parámetros de forma segura (sin concatenar SQL)', async () => {
    const malicioso = "'; drop table x; --";
    const [fila] = await sql`select ${malicioso}::text as valor`;
    expect(fila.valor).toBe(malicioso);
  });
});
