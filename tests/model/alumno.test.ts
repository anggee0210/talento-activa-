import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { altaAlumno, listarAlumnosDeEdicion, EdicionNoEncontradaError } from '../../src/model/alumno.js';
import { crearEdicion, cerrarEdicion } from '../../src/model/edicion.js';
import { EmailYaRegistradoError } from '../../src/model/usuario.js';
import { DatosNoValidosError } from '../../src/model/errores.js';
import { hashToken } from '../../src/model/sesion-token.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('altaAlumno: validación (sin red)', () => {
  it('rechaza nombres vacíos, no texto o de más de 120 caracteres', async () => {
    for (const nombre of ['', '   ', undefined, 7, 'x'.repeat(121)]) {
      await expect(altaAlumno(sqlFalso, null, { email: emailUnico(), nombre: nombre as string, edition_id: randomUUID() }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('rechaza un edition_id que no es uuid', async () => {
    for (const edition_id of ['', 'no-es-uuid', undefined, 3]) {
      await expect(altaAlumno(sqlFalso, null, { email: emailUnico(), nombre: 'Ana', edition_id: edition_id as string }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('listarAlumnosDeEdicion con id no uuid → [] sin consultar la BD', async () => {
    expect(await listarAlumnosDeEdicion(sqlFalso, 'no-es-uuid')).toEqual([]);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('alta de alumnos contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(
      sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('crea usuario ALUMNO sin verificar + ficha Student inactiva en la edición + enlace de activación, todo auditado', async () => {
    await enTransaccion(async (tx) => {
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const email = emailUnico();
      const r = await altaAlumno(tx, null, { email, nombre: '  Ana Pérez  ', edition_id: ed.id });

      expect(r.alumno).toEqual({
        id: expect.any(String), user_id: r.usuario.id, edition_id: ed.id,
        nombre: 'Ana Pérez', estado: 'inactivo', created_at: expect.any(Date),
      });
      expect(r.usuario).toMatchObject({ email, rol: 'ALUMNO', email_verified: false });
      expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(r.expira).toBeInstanceOf(Date);

      const [t] = await tx`select user_id from "Email_verification_token" where token_sha256 = ${hashToken(r.token)}`;
      expect(t.user_id).toBe(r.usuario.id);

      const tablas = (await tx`
        select tabla from "Audit_log" where operacion = 'INSERT' and id_registro in (${r.alumno.id}, ${r.usuario.id})`)
        .map((l) => l.tabla).sort();
      expect(tablas).toEqual(['Student', 'User']);
    });
  });

  it('se puede dar de alta en una edición cerrada (los alumnos se dan de alta al finalizar)', async () => {
    await enTransaccion(async (tx) => {
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      await cerrarEdicion(tx, null, ed.id);
      const r = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      expect(r.alumno.edition_id).toBe(ed.id);
    });
  });

  it('edición inexistente → EdicionNoEncontradaError y no se crea el usuario', async () => {
    await enTransaccion(async (tx) => {
      const email = emailUnico();
      await expect(altaAlumno(tx, null, { email, nombre: 'Ana', edition_id: randomUUID() }))
        .rejects.toBeInstanceOf(EdicionNoEncontradaError);
      expect(await tx`select 1 from "User" where lower(email) = lower(${email})`).toHaveLength(0);
    });
  });

  it('email ya registrado → EmailYaRegistradoError y no se crea otra ficha', async () => {
    await enTransaccion(async (tx) => {
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const email = emailUnico();
      await altaAlumno(tx, null, { email, nombre: 'Ana', edition_id: ed.id });
      await expect(altaAlumno(tx, null, { email: email.toUpperCase(), nombre: 'Otra', edition_id: ed.id }))
        .rejects.toBeInstanceOf(EmailYaRegistradoError);
      expect(await tx`select 1 from "Student" where edition_id = ${ed.id}`).toHaveLength(1);
    });
  });

  it('listarAlumnosDeEdicion devuelve los alumnos de esa edición ordenados por nombre, con email y verificación', async () => {
    await enTransaccion(async (tx) => {
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const otra = await crearEdicion(tx, null, { nombre: 'Otra', anio: 2026 });
      const b = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Berta', edition_id: ed.id });
      const a = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Carla', edition_id: otra.id });

      const lista = await listarAlumnosDeEdicion(tx, ed.id);
      expect(lista).toEqual([
        { id: a.alumno.id, user_id: a.usuario.id, edition_id: ed.id, nombre: 'Ana', estado: 'inactivo', created_at: expect.any(Date), email: a.usuario.email, email_verified: false },
        { id: b.alumno.id, user_id: b.usuario.id, edition_id: ed.id, nombre: 'Berta', estado: 'inactivo', created_at: expect.any(Date), email: b.usuario.email, email_verified: false },
      ]);
      expect(lista[0]).not.toHaveProperty('password_hash');
    });
  });
});
