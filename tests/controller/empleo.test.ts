import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { altaEmpresa } from '../../src/model/empresa.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const put = (cookie: string, body: unknown) => ({
  method: 'PUT',
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('rutas de empleo sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });
  it('exigen sesión → 401', async () => {
    expect((await app.request('/api/ficha/empresas-socias')).status).toBe(401);
    expect((await app.request('/api/ficha/empleo', put('', { current_company_id: null }))).status).toBe(401);
    expect((await app.request(`/api/alumnos/${randomUUID()}/empleo`, put('', { current_company_id: null }))).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('rutas de empleo contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = {
    app: ReturnType<typeof crearApp>; tx: Sql; alumno: string; admin: string; socio: string;
    studentId: string; socia: string; noSocia: string;
  };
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
      const socia = (await altaEmpresa(tx, null, { nombre: `Socia ${randomUUID()}`, email: emailUnico(), es_socia: true })).empresa.id;
      const noSocia = (await altaEmpresa(tx, null, { nombre: `NoSocia ${randomUUID()}`, email: emailUnico() })).empresa.id;
      await fn({
        app, tx, alumno: await cookieDe(a.usuario.id), admin: await nuevo('ADMIN'), socio: await nuevo('SOCIO'),
        studentId: a.alumno.id, socia, noSocia,
      });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('el alumno ve las socias y declara su empleo; empresa no socia → 400', async () => {
    await escenario(async ({ app, alumno, socia, noSocia }) => {
      const lista = await app.request('/api/ficha/empresas-socias', { headers: { cookie: alumno } });
      expect(lista.status).toBe(200);
      const { empresas } = await lista.json();
      expect(empresas.map((e: { id: string }) => e.id)).toContain(socia);
      expect(empresas.map((e: { id: string }) => e.id)).not.toContain(noSocia);

      const res = await app.request('/api/ficha/empleo', put(alumno, { current_company_id: socia }));
      expect(res.status).toBe(200);
      const { ficha } = await res.json();
      expect(ficha).toMatchObject({ current_company_id: socia, estado_laboral: 'trabajando' });
      expect(ficha).not.toHaveProperty('user_id');

      for (const body of [{ current_company_id: noSocia }, { current_company_id: 'x' }, {}, []]) {
        const r = await app.request('/api/ficha/empleo', put(alumno, body));
        expect(r.status).toBe(400);
        expect(await r.json()).toEqual({ error: 'Datos no válidos' });
      }
    });
  }, 30_000);

  it('el admin asigna y quita el empleo de un alumno; alumno inexistente → 404', async () => {
    await escenario(async ({ app, admin, studentId, socia }) => {
      const res = await app.request(`/api/alumnos/${studentId}/empleo`, put(admin, { current_company_id: socia }));
      expect(res.status).toBe(200);
      expect((await res.json()).alumno).toMatchObject({ id: studentId, current_company_id: socia, estado_laboral: 'trabajando' });

      const quitar = await app.request(`/api/alumnos/${studentId}/empleo`, put(admin, { current_company_id: null }));
      expect((await quitar.json()).alumno.current_company_id).toBeNull();

      for (const id of [randomUUID(), 'no-es-uuid']) {
        expect((await app.request(`/api/alumnos/${id}/empleo`, put(admin, { current_company_id: null }))).status).toBe(404);
      }
    });
  }, 30_000);

  it('roles: SOCIO y ADMIN no usan las rutas del alumno; SOCIO y ALUMNO no usan la del admin', async () => {
    await escenario(async ({ app, alumno, admin, socio, studentId, socia }) => {
      for (const cookie of [admin, socio]) {
        expect((await app.request('/api/ficha/empresas-socias', { headers: { cookie } })).status).toBe(403);
        expect((await app.request('/api/ficha/empleo', put(cookie, { current_company_id: socia }))).status).toBe(403);
      }
      for (const cookie of [alumno, socio]) {
        expect((await app.request(`/api/alumnos/${studentId}/empleo`, put(cookie, { current_company_id: socia }))).status).toBe(403);
      }
    });
  }, 30_000);
});
