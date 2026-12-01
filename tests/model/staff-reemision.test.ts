// Revisión 2026-12-01 (2), hallazgo 3: si el email de activación del ADMIN no llega,
// el script debe poder emitir un enlace nuevo para esa cuenta (aún sin verificar).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { emitirEnlaceAdmin } from '../../src/model/staff.js';
import { activarCuenta, CuentaYaActivadaError } from '../../src/model/verificacion.js';
import { crearUsuario, EmailYaRegistradoError } from '../../src/model/usuario.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}
const emailUnico = () => `admin-${randomUUID()}@ejemplo.test`;

describe.skipIf(!hayBD)('emitirEnlaceAdmin', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }))
      .rejects.toBeInstanceOf(Rollback);
  }

  it('email nuevo → crea el ADMIN (nuevo: true); repetido sin verificar → enlace nuevo que invalida el anterior', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      const primero = await emitirEnlaceAdmin(tx, email);
      expect(primero).toMatchObject({ nuevo: true, usuario: { email, rol: 'ADMIN', email_verified: false } });
      const segundo = await emitirEnlaceAdmin(tx, email.toUpperCase());
      expect(segundo).toMatchObject({ nuevo: false, usuario: { id: primero.usuario.id } });
      expect(segundo.token).not.toBe(primero.token);

      expect(await activarCuenta(tx, primero.token, 'mi-contrasena-de-admin-1')).toBeNull();
      expect(await activarCuenta(tx, segundo.token, 'mi-contrasena-de-admin-1')).toMatchObject({ email_verified: true });

      // Ya activado: no se emiten más enlaces.
      await expect(emitirEnlaceAdmin(tx, email)).rejects.toBeInstanceOf(CuentaYaActivadaError);
    });
  });

  it('el email pertenece a una cuenta que no es ADMIN → EmailYaRegistradoError (no se toca)', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      await crearUsuario(tx, null, { email, password: 'contrasena-de-prueba-123', rol: 'SOCIO' });
      await expect(emitirEnlaceAdmin(tx, email)).rejects.toBeInstanceOf(EmailYaRegistradoError);
    });
  });
});
