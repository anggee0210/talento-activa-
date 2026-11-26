import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import {
  crearUsuario,
  buscarUsuarioPorEmail,
  buscarUsuarioPorId,
  EmailYaRegistradoError,
} from '../../src/model/usuario.js';
import { verificarPassword } from '../../src/model/password.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const PASSWORD = 'contraseña-de-prueba-123';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('crearUsuario: validación (sin red)', () => {
  const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

  it('rechaza emails no válidos', async () => {
    for (const email of ['', 'sin-arroba', 'a@', '@b.c', 'a b@c.d', `${'a'.repeat(250)}@b.cd`, undefined]) {
      await expect(crearUsuario(sqlFalso, null, { email: email as string, password: PASSWORD, rol: 'ALUMNO' }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('rechaza roles desconocidos', async () => {
    await expect(crearUsuario(sqlFalso, null, { email: emailUnico(), password: PASSWORD, rol: 'ROOT' as never }))
      .rejects.toBeInstanceOf(DatosNoValidosError);
  });

  it('rechaza contraseñas fuera de 12–256', async () => {
    await expect(crearUsuario(sqlFalso, null, { email: emailUnico(), password: 'corta', rol: 'ALUMNO' }))
      .rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('modelo User contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  // Todo dentro de una transacción revertida: no deja usuarios ni auditoría.
  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(
      sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('crea la cuenta con email_verified=false y devuelve la proyección pública (sin hash)', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      const u = await crearUsuario(tx, null, { email, password: PASSWORD, rol: 'SOCIO' });
      expect(u).toEqual({
        id: expect.any(String),
        email,
        rol: 'SOCIO',
        email_verified: false,
        created_at: expect.any(Date),
      });
      expect(u).not.toHaveProperty('password_hash');
    });
  });

  it('guarda la contraseña como hash Argon2id verificable, nunca en claro', async () => {
    await enTransaccion(async (tx) => {
      const u = await crearUsuario(tx, null, { email: emailUnico(), password: PASSWORD, rol: 'ALUMNO' });
      const [fila] = await tx`select password_hash from "User" where id = ${u.id}`;
      expect(fila.password_hash).toMatch(/^\$argon2id\$/);
      expect(fila.password_hash).not.toContain(PASSWORD);
      expect(await verificarPassword(fila.password_hash, PASSWORD)).toBe(true);
    });
  });

  it('quita espacios alrededor del email', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      const u = await crearUsuario(tx, null, { email: `  ${email}  `, password: PASSWORD, rol: 'ALUMNO' });
      expect(u.email).toBe(email);
    });
  });

  it('email duplicado (sin distinguir mayúsculas) → EmailYaRegistradoError con mensaje genérico', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      await crearUsuario(tx, null, { email, password: PASSWORD, rol: 'ALUMNO' });
      const intento = crearUsuario(tx, null, { email: email.toUpperCase(), password: PASSWORD, rol: 'SOCIO' });
      await expect(intento).rejects.toBeInstanceOf(EmailYaRegistradoError);
      await expect(intento).rejects.toThrow('No se ha podido completar el registro');
    });
  });

  it('audita el INSERT con el actor y sin el hash de la contraseña', async () => {
    await enTransaccion(async (tx) => {
      const admin = await crearUsuario(tx, null, { email: emailUnico(), password: PASSWORD, rol: 'ADMIN' });
      const u = await crearUsuario(tx, admin.id, { email: emailUnico(), password: PASSWORD, rol: 'ALUMNO' });
      const [log] = await tx`
        select id_usuario, operacion, datos_nuevos, datos_nuevos::text as txt
        from "Audit_log" where tabla = 'User' and id_registro = ${u.id}`;
      expect(log.id_usuario).toBe(admin.id);
      expect(log.operacion).toBe('INSERT');
      expect(log.datos_nuevos).toMatchObject({ email: u.email, rol: 'ALUMNO', email_verified: false });
      expect(log.txt).not.toContain('argon2');
      expect(log.txt).not.toContain('password');
    });
  });

  it('si falla la auditoría no queda el usuario creado (atómico)', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      // Actor inexistente: viola la FK de Audit_log.id_usuario → la auditoría falla.
      await expect(crearUsuario(tx, randomUUID(), { email, password: PASSWORD, rol: 'ALUMNO' })).rejects.toThrow();
      const filas = await tx`select 1 from "User" where lower(email) = lower(${email})`;
      expect(filas).toHaveLength(0);
    });
  });

  it('buscarUsuarioPorEmail ignora mayúsculas y espacios y trae el hash (para login)', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      const u = await crearUsuario(tx, null, { email, password: PASSWORD, rol: 'ALUMNO' });
      const encontrado = await buscarUsuarioPorEmail(tx, `  ${email.toUpperCase()} `);
      expect(encontrado).toMatchObject({ id: u.id, rol: 'ALUMNO', email_verified: false });
      expect(encontrado!.password_hash).toMatch(/^\$argon2id\$/);
      expect(await buscarUsuarioPorEmail(tx, emailUnico())).toBeNull();
    });
  });

  it('buscarUsuarioPorId devuelve la proyección pública o null', async () => {
    await enTransaccion(async (tx) => {
      const u = await crearUsuario(tx, null, { email: emailUnico(), password: PASSWORD, rol: 'ALUMNO' });
      expect(await buscarUsuarioPorId(tx, u.id)).toEqual(u);
      expect(await buscarUsuarioPorId(tx, randomUUID())).toBeNull();
      expect(await buscarUsuarioPorId(tx, 'no-es-uuid')).toBeNull();
    });
  });
});
