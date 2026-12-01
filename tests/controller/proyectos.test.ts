import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { activarPerfil } from '../../src/model/estado.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const enviar = (cookie: string, method: string, body?: unknown) => ({
  method,
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

describe('/api/ficha/proyectos sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });
  it('exigen sesión → 401', async () => {
    expect((await app.request('/api/ficha/proyectos')).status).toBe(401);
    expect((await app.request('/api/ficha/proyectos', enviar('', 'POST', { titulo: 'x', url: 'https://a.com' }))).status).toBe(401);
    expect((await app.request(`/api/perfiles/${randomUUID()}/proyectos`)).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('/api/ficha/proyectos contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { app: ReturnType<typeof crearApp>; tx: Sql; ana: string; anaId: string; berta: string; socio: string; anaStudent: string };
  async function escenario(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const cookieDe = async (userId: string) => {
        await tx`update "User" set email_verified = true where id = ${userId}`;
        return `sesion=${(await crearSesion(tx, userId)).token}`;
      };
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const a = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      const b = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Berta', edition_id: ed.id });
      const s = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol: 'SOCIO' });
      await fn({
        app, tx, ana: await cookieDe(a.usuario.id), anaId: a.usuario.id, berta: await cookieDe(b.usuario.id),
        socio: await cookieDe(s.id), anaStudent: a.alumno.id,
      });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('CRUD del propio alumno: crear 201, listar, editar, borrar; ajeno → 404', async () => {
    await escenario(async ({ app, ana, berta }) => {
      const res = await app.request('/api/ficha/proyectos', enviar(ana, 'POST', { titulo: 'Gestor', url: 'https://github.com/ana/g', thumbnail_url: 'https://x.test/a.png' }));
      expect(res.status).toBe(400); // thumbnail_url no es editable por esta vía

      const ok = await app.request('/api/ficha/proyectos', enviar(ana, 'POST', { titulo: 'Gestor', url: 'https://github.com/ana/g' }));
      expect(ok.status).toBe(201);
      expect(ok.headers.get('cache-control')).toBe('no-store');
      const { proyecto } = await ok.json();
      expect(proyecto).toMatchObject({ titulo: 'Gestor', url: 'https://github.com/ana/g', descripcion: null, thumbnail_url: null });
      expect(proyecto).not.toHaveProperty('student_id');

      const lista = await (await app.request('/api/ficha/proyectos', { headers: { cookie: ana } })).json();
      expect(lista.proyectos).toEqual([proyecto]);

      expect((await app.request(`/api/ficha/proyectos/${proyecto.id}`, enviar(berta, 'PATCH', { titulo: 'X' }))).status).toBe(404);
      expect((await app.request(`/api/ficha/proyectos/${proyecto.id}`, enviar(berta, 'DELETE'))).status).toBe(404);

      const editado = await app.request(`/api/ficha/proyectos/${proyecto.id}`, enviar(ana, 'PATCH', { descripcion: 'Con Node' }));
      expect(editado.status).toBe(200);
      expect((await editado.json()).proyecto).toMatchObject({ id: proyecto.id, descripcion: 'Con Node' });
      expect((await app.request(`/api/ficha/proyectos/${proyecto.id}`, enviar(ana, 'PATCH', { url: 'http://inseguro.com' }))).status).toBe(400);

      expect((await app.request(`/api/ficha/proyectos/${proyecto.id}`, enviar(ana, 'DELETE'))).status).toBe(200);
      expect((await app.request(`/api/ficha/proyectos/${proyecto.id}`, enviar(ana, 'DELETE'))).status).toBe(404);
    });
  }, 30_000);

  it('empresa: ve los proyectos solo de perfiles visibles; si no → 404', async () => {
    await escenario(async ({ app, tx, ana, anaId, socio, anaStudent }) => {
      await app.request('/api/ficha/proyectos', enviar(ana, 'POST', { titulo: 'Gestor', url: 'https://github.com/ana/g' }));
      const ver = () => app.request(`/api/perfiles/${anaStudent}/proyectos`, { headers: { cookie: socio } });
      expect((await ver()).status).toBe(404);
      await activarPerfil(tx, anaId, true);
      const res = await ver();
      expect(res.status).toBe(200);
      expect((await res.json()).proyectos).toEqual([
        { id: expect.any(String), titulo: 'Gestor', descripcion: null, url: 'https://github.com/ana/g', thumbnail_url: null },
      ]);
      // Las rutas del alumno no son para empresas.
      expect((await app.request('/api/ficha/proyectos', { headers: { cookie: socio } })).status).toBe(403);
    });
  }, 30_000);
});
