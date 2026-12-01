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
const patch = (cookie: string, body: unknown) => ({
  method: 'PATCH',
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('/api/ficha sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });
  it('exige sesión → 401', async () => {
    expect((await app.request('/api/ficha')).status).toBe(401);
    expect((await app.request('/api/ficha', patch('', { bio: 'x' }))).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('/api/ficha contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  /** Alumno con ficha (verificado o no) y su cookie. */
  async function conAlumno(verificado: boolean, fn: (app: ReturnType<typeof crearApp>, cookie: string, tx: Sql) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario } = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      if (verificado) await tx`update "User" set email_verified = true where id = ${usuario.id}`;
      await fn(app, `sesion=${(await crearSesion(tx, usuario.id)).token}`, tx);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  async function conUsuario(rol: Rol, fn: (app: ReturnType<typeof crearApp>, cookie: string) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const u = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol });
      await tx`update "User" set email_verified = true where id = ${u.id}`;
      await fn(app, `sesion=${(await crearSesion(tx, u.id)).token}`);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('ADMIN y SOCIO → 403; ALUMNO sin verificar → 403', async () => {
    for (const rol of ['ADMIN', 'SOCIO'] as const) {
      await conUsuario(rol, async (app, cookie) => {
        expect((await app.request('/api/ficha', { headers: { cookie } })).status).toBe(403);
        expect((await app.request('/api/ficha', patch(cookie, { bio: 'x' }))).status).toBe(403);
      });
    }
    await conAlumno(false, async (app, cookie) => {
      expect((await app.request('/api/ficha', { headers: { cookie } })).status).toBe(403);
    });
  }, 30_000);

  it('ALUMNO sin ficha → 404', async () => {
    await conUsuario('ALUMNO', async (app, cookie) => {
      expect((await app.request('/api/ficha', { headers: { cookie } })).status).toBe(404);
      expect((await app.request('/api/ficha', patch(cookie, { bio: 'x' }))).status).toBe(404);
    });
  });

  it('ALUMNO lee su ficha (sin user_id) y la edita; los campos no editables → 400', async () => {
    await conAlumno(true, async (app, cookie) => {
      const res = await app.request('/api/ficha', { headers: { cookie } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const { ficha } = await res.json();
      expect(ficha).toMatchObject({ nombre: 'Ana', estado: 'inactivo', bio: null });
      expect(ficha).not.toHaveProperty('user_id');
      expect(ficha.privacy.bio).toBe(false);

      const edit = await app.request('/api/ficha', patch(cookie, { bio: 'Hola', privacy: { bio: true } }));
      expect(edit.status).toBe(200);
      const editada = (await edit.json()).ficha;
      expect(editada).toMatchObject({ bio: 'Hola', privacy: { bio: true } });
      expect(editada.filled_at).toEqual(expect.any(String));

      for (const body of [{ estado: 'activo' }, { foto_url: 'https://x.test/f.jpg' }, { github: 'http://github.com/a' }, {}, [], 'x']) {
        const r = await app.request('/api/ficha', patch(cookie, body));
        expect(r.status).toBe(400);
        expect(await r.json()).toEqual({ error: 'Datos no válidos' });
      }
    });
  });
});
