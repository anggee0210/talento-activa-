import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion, resolverSesion } from '../../src/model/sesion.js';
import { generarToken } from '../../src/model/sesion-token.js';

const DIA = 24 * 60 * 60 * 1000;
const PASSWORD = 'contrasena-de-prueba-123';
const COOKIE_BORRADA = /^sesion=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=\/; HttpOnly; SameSite=Lax; Secure$/;
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

const me = (app: ReturnType<typeof crearApp>, cookie?: string) =>
  app.request('/api/me', { headers: cookie ? { cookie } : {} });
const logout = (app: ReturnType<typeof crearApp>, cookie?: string) =>
  app.request('/api/auth/logout', { method: 'POST', headers: cookie ? { cookie } : {} });

describe('sin red', () => {
  const app = crearApp({ sql: () => sqlFalso, seguro: true });

  it('GET /api/me sin cookie → 401 sin consultar la BD', async () => {
    const res = await me(app);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'No autenticado' });
  });

  it('GET /api/me con cookie de formato inválido → 401 y la cookie se limpia', async () => {
    const res = await me(app, 'sesion=basura');
    expect(res.status).toBe(401);
    expect(res.headers.get('set-cookie')).toMatch(COOKIE_BORRADA);
  });

  it('POST /api/auth/logout sin sesión → 200 y limpia la cookie (idempotente)', async () => {
    const res = await logout(app);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get('set-cookie')).toMatch(COOKIE_BORRADA);
  });

  it('logout solo por POST (GET no cierra sesión)', async () => {
    const res = await app.request('/api/auth/logout');
    expect(res.status).toBe(404);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('logout y /me contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql, app: ReturnType<typeof crearApp>) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      await fn(tx, crearApp({ sql: () => tx, seguro: true }));
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }
  const nuevoUsuario = (tx: Sql) =>
    crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: PASSWORD, rol: 'ALUMNO' });

  it('GET /api/me devuelve la proyección pública del usuario de la sesión (sin hash)', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id);
      const res = await me(app, `sesion=${token}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const texto = await res.text();
      expect(JSON.parse(texto)).toEqual({ usuario: { id: u.id, email: u.email, rol: 'ALUMNO', email_verified: false } });
      expect(texto).not.toContain('password_hash');
      expect(texto).not.toContain(token);
      expect(res.headers.get('set-cookie')).toBeNull(); // sesión recién creada: sin renovación
    });
  });

  it('GET /api/me con token desconocido → 401 y limpia la cookie', async () => {
    await enTransaccion(async (_tx, app) => {
      const res = await me(app, `sesion=${generarToken()}`);
      expect(res.status).toBe(401);
      expect(res.headers.get('set-cookie')).toMatch(COOKIE_BORRADA);
    });
  });

  it('GET /api/me renueva la cookie si quedan <15 días (renovación deslizante)', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, new Date(Date.now() - 20 * DIA)); // quedan 10 días
      const res = await me(app, `sesion=${token}`);
      expect(res.status).toBe(200);
      const cookie = res.headers.get('set-cookie')!;
      expect(cookie).toMatch(new RegExp(`^sesion=${token}; Expires=`)); // mismo token, nueva caducidad
      const expira = new Date(cookie.match(/Expires=([^;]+)/)![1]).getTime();
      expect(Math.abs(expira - (Date.now() + 30 * DIA))).toBeLessThan(60_000);
    });
  });

  it('POST /api/auth/logout borra la sesión en BD y limpia la cookie; repetirlo sigue dando 200', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id);
      const res = await logout(app, `sesion=${token}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('set-cookie')).toMatch(COOKIE_BORRADA);
      expect(await resolverSesion(tx, token)).toBeNull();
      expect((await me(app, `sesion=${token}`)).status).toBe(401);
      expect((await logout(app, `sesion=${token}`)).status).toBe(200);
    });
  });

  it('logout solo cierra la sesión de la cookie, no otras del mismo usuario', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const movil = await crearSesion(tx, u.id);
      const portatil = await crearSesion(tx, u.id);
      await logout(app, `sesion=${movil.token}`);
      expect(await resolverSesion(tx, portatil.token)).not.toBeNull();
    });
  });
});
