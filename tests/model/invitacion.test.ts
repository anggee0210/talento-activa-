import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { invitarUsuario, crearUsuario } from '../../src/model/usuario.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('invitarUsuario: reglas de dominio (sin red)', () => {
  it('no se puede invitar a un ADMIN (el staff se da de alta aparte)', async () => {
    await expect(invitarUsuario(sqlFalso, null, { email: emailUnico(), rol: 'ADMIN' }))
      .rejects.toBeInstanceOf(DatosNoValidosError);
  });

  it('rol desconocido → DatosNoValidosError', async () => {
    await expect(invitarUsuario(sqlFalso, null, { email: emailUnico(), rol: 'ROOT' as never }))
      .rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('invitarUsuario contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('crea SOCIO/ALUMNO sin verificar, con contraseña aleatoria distinta y auditado con el actor', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const admin = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      const a = await invitarUsuario(tx, admin.id, { email: emailUnico(), rol: 'SOCIO' });
      const b = await invitarUsuario(tx, admin.id, { email: emailUnico(), rol: 'ALUMNO' });
      expect(a).toMatchObject({ rol: 'SOCIO', email_verified: false });
      expect(b).toMatchObject({ rol: 'ALUMNO', email_verified: false });
      const filas = await tx`select password_hash from "User" where id in (${a.id}, ${b.id})`;
      expect(filas[0].password_hash).not.toBe(filas[1].password_hash);
      const logs = await tx`select id_usuario from "Audit_log" where tabla = 'User' and id_registro in (${a.id}, ${b.id})`;
      expect(logs.map((l) => l.id_usuario)).toEqual([admin.id, admin.id]);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
