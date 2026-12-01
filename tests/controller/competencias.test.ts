import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { activarPerfil } from '../../src/model/estado.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const enviar = (cookie: string, method: string, body: unknown) => ({
  method,
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('catálogo y competencias sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });
  it('exigen sesión → 401', async () => {
    expect((await app.request('/api/catalogo/skills')).status).toBe(401);
    expect((await app.request('/api/catalogo/skills', enviar('', 'POST', { nombre: 'X' }))).status).toBe(401);
    expect((await app.request('/api/ficha/competencias')).status).toBe(401);
    expect((await app.request('/api/ficha/skills', enviar('', 'PUT', []))).status).toBe(401);
    expect((await app.request(`/api/perfiles/${randomUUID()}/competencias`)).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('catálogo y competencias contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { app: ReturnType<typeof crearApp>; tx: Sql; alumno: string; alumnoId: string; admin: string; socio: string; studentId: string };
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
      await fn({
        app, tx, alumno: await cookieDe(a.usuario.id), alumnoId: a.usuario.id,
        admin: await nuevo('ADMIN'), socio: await nuevo('SOCIO'), studentId: a.alumno.id,
      });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('catálogo: todos los roles lo leen; solo ADMIN añade (201, duplicado 409)', async () => {
    await escenario(async ({ app, alumno, admin, socio }) => {
      for (const cookie of [alumno, admin, socio]) {
        const res = await app.request('/api/catalogo/idiomas', { headers: { cookie } });
        expect(res.status).toBe(200);
        expect(Array.isArray((await res.json()).entradas)).toBe(true);
      }
      const nombre = `Tec ${randomUUID()}`;
      for (const cookie of [alumno, socio]) {
        expect((await app.request('/api/catalogo/skills', enviar(cookie, 'POST', { nombre }))).status).toBe(403);
      }
      const creada = await app.request('/api/catalogo/skills', enviar(admin, 'POST', { nombre }));
      expect(creada.status).toBe(201);
      expect((await creada.json()).entrada).toEqual({ id: expect.any(String), nombre });
      expect((await app.request('/api/catalogo/skills', enviar(admin, 'POST', { nombre: nombre.toLowerCase() }))).status).toBe(409);
      expect((await app.request('/api/catalogo/skills', enviar(admin, 'POST', { nombre: '' }))).status).toBe(400);
      expect((await app.request('/api/catalogo/otro', { headers: { cookie: admin } })).status).toBe(404);
    });
  }, 30_000);

  it('el alumno fija skills e idiomas, los lee, y la empresa los ve solo con perfil visible', async () => {
    await escenario(async ({ app, tx, alumno, alumnoId, admin, socio, studentId }) => {
      const skill = (await (await app.request('/api/catalogo/skills', enviar(admin, 'POST', { nombre: `Tec ${randomUUID()}` }))).json()).entrada;
      const idioma = (await (await app.request('/api/catalogo/idiomas', enviar(admin, 'POST', { nombre: `Idioma ${randomUUID()}` }))).json()).entrada;

      const s = await app.request('/api/ficha/skills', enviar(alumno, 'PUT', [{ id: skill.id, nivel: 'avanzado' }]));
      expect(s.status).toBe(200);
      expect((await s.json()).skills).toEqual([{ ...skill, nivel: 'avanzado' }]);
      expect((await app.request('/api/ficha/idiomas', enviar(alumno, 'PUT', [{ id: idioma.id, nivel: 'C1' }]))).status).toBe(200);
      expect((await app.request('/api/ficha/idiomas', enviar(alumno, 'PUT', [{ id: idioma.id, nivel: 'avanzado' }]))).status).toBe(400);
      expect((await app.request('/api/ficha/skills', enviar(alumno, 'PUT', { id: skill.id }))).status).toBe(400);

      const mias = await (await app.request('/api/ficha/competencias', { headers: { cookie: alumno } })).json();
      expect(mias).toEqual({ skills: [{ ...skill, nivel: 'avanzado' }], idiomas: [{ ...idioma, nivel: 'C1' }] });

      const ver = () => app.request(`/api/perfiles/${studentId}/competencias`, { headers: { cookie: socio } });
      expect((await ver()).status).toBe(404);
      await activarPerfil(tx, alumnoId, true);
      const visto = await ver();
      expect(visto.status).toBe(200);
      expect(await visto.json()).toEqual(mias);

      expect((await app.request('/api/ficha/skills', enviar(socio, 'PUT', []))).status).toBe(403);
    });
  }, 30_000);
});
