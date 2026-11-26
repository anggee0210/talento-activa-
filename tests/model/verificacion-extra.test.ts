import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql } from '../../src/model/db.js';

// Espía sobre hashPassword para comprobar que un token falso no cuesta un Argon2id.
vi.mock('../../src/model/password.js', async (original) => {
  const real = await original<typeof import('../../src/model/password.js')>();
  return { ...real, hashPassword: vi.fn(real.hashPassword) };
});

const { hashPassword } = await import('../../src/model/password.js');
const { crearConexion } = await import('../../src/model/db.js');
const { invitarUsuario } = await import('../../src/model/usuario.js');
const { generarToken } = await import('../../src/model/sesion-token.js');
const { crearTokenVerificacion, activarCuenta } = await import('../../src/model/verificacion.js');

const NUEVA = 'mi-contrasena-elegida-1';
const espiaHash = vi.mocked(hashPassword);
beforeEach(() => { espiaHash.mockClear(); });

describe('activarCuenta: coste con tokens falsos (sin red)', () => {
  it('token inexistente → null sin calcular Argon2id', async () => {
    const sqlVacio = Object.assign(() => Promise.resolve([]), {
      begin: () => { throw new Error('no debería abrir transacción'); },
    }) as unknown as Sql;
    expect(await activarCuenta(sqlVacio, generarToken(), NUEVA)).toBeNull();
    expect(espiaHash).not.toHaveBeenCalled();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('activarCuenta: uso único y cuentas ya activadas (BD)', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('dos activaciones simultáneas con el mismo enlace: solo una tiene éxito', async () => {
    const u = await invitarUsuario(sql, null, { email: `test-${randomUUID()}@ejemplo.test`, rol: 'ALUMNO' });
    try {
      const { token } = await crearTokenVerificacion(sql, null, u.id);
      const [a, b] = await Promise.all([
        activarCuenta(sql, token, NUEVA),
        activarCuenta(sql, token, 'otra-contrasena-elegida-2'),
      ]);
      expect([a, b].filter((r) => r !== null)).toHaveLength(1);
    } finally {
      await sql`delete from "Audit_log" where id_registro = ${u.id}
        or datos_nuevos->>'user_id' = ${u.id} or datos_anteriores->>'user_id' = ${u.id}`;
      await sql`delete from "User" where id = ${u.id}`;
    }
  });

  it('un enlace de una cuenta ya verificada no sirve para cambiar la contraseña', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const u = await invitarUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, rol: 'SOCIO' });
      const { token } = await crearTokenVerificacion(tx, null, u.id);
      await tx`update "User" set email_verified = true where id = ${u.id}`; // p. ej. activada por otra vía
      expect(await activarCuenta(tx, token, NUEVA)).toBeNull();
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
