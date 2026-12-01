import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { hashPassword } from '../../src/model/password.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const PASSWORD = 'mi-contrasena-123';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const borrar = (cookie: string, body?: unknown) => ({
  method: 'DELETE',
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

describe('rutas de borrado sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });
  it('exigen sesión → 401', async () => {
    expect((await app.request('/api/ficha', borrar('', { password: PASSWORD }))).status).toBe(401);
    expect((await app.request(`/api/alumnos/${randomUUID()}`, borrar(''))).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('derecho al olvido por HTTP contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { app: ReturnType<typeof crearApp>; tx: Sql; alumno: string; admin: string; studentId: string; userId: string };
  async function escenario(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const a = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      await tx`update "User" set password_hash = ${await hashPassword(PASSWORD)}, email_verified = true where id = ${a.usuario.id}`;
      const admin = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      await tx`update "User" set email_verified = true where id = ${admin.id}`;
      await fn({
        app, tx, studentId: a.alumno.id, userId: a.usuario.id,
        alumno: `sesion=${(await crearSesion(tx, a.usuario.id)).token}`,
        admin: `sesion=${(await crearSesion(tx, admin.id)).token}`,
      });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('el alumno borra su cuenta con su contraseña: 200, cookie limpiada y la sesión deja de valer', async () => {
    await escenario(async ({ app, tx, alumno, userId }) => {
      const mala = await app.request('/api/ficha', borrar(alumno, { password: 'otra-contrasena-123' }));
      expect(mala.status).toBe(403);
      expect(await mala.json()).toEqual({ error: 'Contraseña incorrecta' });
      expect((await app.request('/api/ficha', borrar(alumno, {}))).status).toBe(400);
      expect(await tx`select 1 from "User" where id = ${userId}`).toHaveLength(1);

      const res = await app.request('/api/ficha', borrar(alumno, { password: PASSWORD }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get('set-cookie')).toMatch(/^sesion=;/);
      expect(await tx`select 1 from "User" where id = ${userId}`).toHaveLength(0);
      expect((await app.request('/api/ficha', { headers: { cookie: alumno } })).status).toBe(401);
    });
  }, 30_000);

  it('el admin borra a un alumno a petición: 200; inexistente → 404; otros roles → 403', async () => {
    await escenario(async ({ app, tx, alumno, admin, studentId }) => {
      expect((await app.request(`/api/alumnos/${studentId}`, borrar(alumno))).status).toBe(403);
      const res = await app.request(`/api/alumnos/${studentId}`, borrar(admin));
      expect(res.status).toBe(200);
      expect(await tx`select 1 from "Student" where id = ${studentId}`).toHaveLength(0);
      for (const id of [studentId, randomUUID(), 'x']) {
        expect((await app.request(`/api/alumnos/${id}`, borrar(admin))).status).toBe(404);
      }
    });
  }, 30_000);
});
