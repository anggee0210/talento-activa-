import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearAdmin } from '../../src/model/staff.js';
import { activarCuenta } from '../../src/model/verificacion.js';
import { autenticar } from '../../src/model/autenticacion.js';
import { EmailYaRegistradoError } from '../../src/model/usuario.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `admin-${randomUUID()}@ejemplo.test`;

describe('crearAdmin: validación (sin red)', () => {
  it('email no válido → DatosNoValidosError', async () => {
    for (const email of ['', 'no-es-email', undefined]) {
      await expect(crearAdmin(sqlFalso, email as string)).rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('crearAdmin contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }))
      .rejects.toBeInstanceOf(Rollback);
  }

  it('crea un ADMIN sin verificar con contraseña aleatoria y un enlace que permite activarlo y entrar', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      const { usuario, token, expira } = await crearAdmin(tx, email);
      expect(usuario).toMatchObject({ email, rol: 'ADMIN', email_verified: false });
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(expira.getTime()).toBeGreaterThan(Date.now());

      const [fila] = await tx`select password_hash from "User" where id = ${usuario.id}`;
      expect(fila.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);

      await activarCuenta(tx, token, 'mi-contrasena-de-admin-1');
      expect(await autenticar(tx, email, 'mi-contrasena-de-admin-1')).toMatchObject({ rol: 'ADMIN', email_verified: true });

      // Alta del sistema: auditada sin autor.
      const [log] = await tx`select id_usuario, operacion from "Audit_log" where tabla = 'User' and id_registro = ${usuario.id} and operacion = 'INSERT'`;
      expect(log).toEqual({ id_usuario: null, operacion: 'INSERT' });
    });
  });

  it('email ya registrado → EmailYaRegistradoError', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      await crearAdmin(tx, email);
      await expect(crearAdmin(tx, email.toUpperCase())).rejects.toBeInstanceOf(EmailYaRegistradoError);
    });
  });
}, 30_000);
