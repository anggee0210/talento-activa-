import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const put = (cookie: string, body: unknown) => ({
  method: 'PUT',
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('rutas de estado y perfiles sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });
  it('exigen sesión → 401', async () => {
    expect((await app.request('/api/ficha/estado', put('', { estado: 'activo', consentimiento: true }))).status).toBe(401);
    expect((await app.request(`/api/alumnos/${randomUUID()}/estado`, put('', { estado: 'inactivo' }))).status).toBe(401);
    expect((await app.request('/api/perfiles')).status).toBe(401);
    expect((await app.request(`/api/perfiles/${randomUUID()}`)).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('estado y perfiles contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { app: ReturnType<typeof crearApp>; alumno: string; admin: string; socio: string; studentId: string };
  async function escenario(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const cookieDe = async (userId: string) => {
        await tx`update "User" set email_verified = true where id = ${userId}`;
        return `sesion=${(await crearSesion(tx, userId)).token}`;
      };
      const nuevo = async (rol: Rol) =>
        cookieDe((await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol })).id);
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const a = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      await fn({ app, alumno: await cookieDe(a.usuario.id), admin: await nuevo('ADMIN'), socio: await nuevo('SOCIO'), studentId: a.alumno.id });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('flujo: inactivo invisible → el alumno activa con consentimiento → visible para la empresa → el admin inactiva → invisible', async () => {
    await escenario(async ({ app, alumno, admin, socio, studentId }) => {
      const verPerfil = () => app.request(`/api/perfiles/${studentId}`, { headers: { cookie: socio } });
      const enLista = async () => ((await (await app.request('/api/perfiles', { headers: { cookie: socio } })).json()).perfiles as { id: string }[])
        .some((p) => p.id === studentId);

      expect((await verPerfil()).status).toBe(404);
      expect(await enLista()).toBe(false);

      const sinConsentir = await app.request('/api/ficha/estado', put(alumno, { estado: 'activo' }));
      expect(sinConsentir.status).toBe(400);

      const activar = await app.request('/api/ficha/estado', put(alumno, { estado: 'activo', consentimiento: true }));
      expect(activar.status).toBe(200);
      const { ficha } = await activar.json();
      expect(ficha).toMatchObject({ estado: 'activo', consent_at: expect.any(String) });
      expect(ficha).not.toHaveProperty('user_id');

      const visible = await verPerfil();
      expect(visible.status).toBe(200);
      expect(visible.headers.get('cache-control')).toBe('no-store');
      expect((await visible.json()).perfil).toEqual({ id: studentId, nombre: 'Ana', edition_id: expect.any(String) });
      expect(await enLista()).toBe(true);

      const inactivar = await app.request(`/api/alumnos/${studentId}/estado`, put(admin, { estado: 'inactivo' }));
      expect(inactivar.status).toBe(200);
      expect((await inactivar.json()).alumno).toMatchObject({ id: studentId, estado: 'inactivo' });
      expect((await verPerfil()).status).toBe(404);
      expect(await enLista()).toBe(false);
    });
  }, 30_000);

  it('el admin no puede activar (requiere el consentimiento del alumno) → 400; alumno inexistente → 404', async () => {
    await escenario(async ({ app, admin, studentId }) => {
      expect((await app.request(`/api/alumnos/${studentId}/estado`, put(admin, { estado: 'activo' }))).status).toBe(400);
      for (const id of [randomUUID(), 'x']) {
        expect((await app.request(`/api/alumnos/${id}/estado`, put(admin, { estado: 'inactivo' }))).status).toBe(404);
      }
    });
  }, 30_000);

  it('el alumno puede volver a inactivo; estados no válidos → 400', async () => {
    await escenario(async ({ app, alumno }) => {
      await app.request('/api/ficha/estado', put(alumno, { estado: 'activo', consentimiento: true }));
      const res = await app.request('/api/ficha/estado', put(alumno, { estado: 'inactivo' }));
      expect(res.status).toBe(200);
      expect((await res.json()).ficha.estado).toBe('inactivo');
      for (const body of [{ estado: 'borrado' }, {}, [], { estado: 'activo', consentimiento: 'si' }]) {
        expect((await app.request('/api/ficha/estado', put(alumno, body))).status).toBe(400);
      }
    });
  }, 30_000);

  it('roles: perfiles solo para SOCIO; estado del alumno solo ALUMNO; estado por admin solo ADMIN', async () => {
    await escenario(async ({ app, alumno, admin, socio, studentId }) => {
      for (const cookie of [alumno, admin]) {
        expect((await app.request('/api/perfiles', { headers: { cookie } })).status).toBe(403);
      }
      for (const cookie of [admin, socio]) {
        expect((await app.request('/api/ficha/estado', put(cookie, { estado: 'inactivo' }))).status).toBe(403);
      }
      for (const cookie of [alumno, socio]) {
        expect((await app.request(`/api/alumnos/${studentId}/estado`, put(cookie, { estado: 'inactivo' }))).status).toBe(403);
      }
      expect((await app.request('/api/perfiles/no-es-uuid', { headers: { cookie: socio } })).status).toBe(404);
    });
  }, 30_000);
});
