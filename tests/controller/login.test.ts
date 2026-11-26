import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion, resolverSesion } from '../../src/model/sesion.js';
import { hashToken } from '../../src/model/sesion-token.js';

const PASSWORD = 'contrasena-de-prueba-123';
const ERROR_LOGIN = { error: 'Email o contraseña incorrectos' };
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

function login(app: ReturnType<typeof crearApp>, body: unknown, cookie?: string) {
  return app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const tokenDe = (res: Response) => res.headers.get('set-cookie')?.match(/^sesion=([A-Za-z0-9_-]{43});/)?.[1];

describe('POST /api/auth/login: validación (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso });

  it('JSON mal formado → 400 sin cookie', async () => {
    const res = await login(app, '{no es json');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Datos no válidos' });
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('faltan email o password, o no son texto → 400', async () => {
    for (const body of [{}, { email: 'a@b.c' }, { password: PASSWORD }, { email: 1, password: PASSWORD }, [], null]) {
      const res = await login(app, body);
      expect(res.status).toBe(400);
    }
  });

  it('solo acepta POST', async () => {
    const res = await app.request('/api/auth/login');
    expect(res.status).toBe(404);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('POST /api/auth/login contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  // La app usa la transacción del test: todo se revierte al terminar.
  async function enTransaccion(fn: (tx: Sql, app: ReturnType<typeof crearApp>) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      await fn(tx, crearApp({ sql: () => tx, seguro: true }));
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }
  const nuevoUsuario = (tx: Sql, email = `test-${randomUUID()}@ejemplo.test`) =>
    crearUsuario(tx, null, { email, password: PASSWORD, rol: 'SOCIO' });

  it('credenciales correctas → 200, usuario público y cookie de sesión válida', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const res = await login(app, { email: u.email, password: PASSWORD });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toEqual({ usuario: { id: u.id, email: u.email, rol: 'SOCIO', email_verified: false } });

      const cookie = res.headers.get('set-cookie')!;
      expect(cookie).toMatch(/^sesion=[A-Za-z0-9_-]{43}; Expires=[^;]+ GMT; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
      const token = tokenDe(res)!;
      expect((await resolverSesion(tx, token))?.actor).toEqual({ id: u.id, rol: 'SOCIO' });
    });
  });

  it('el token solo viaja en la cookie: nunca en el cuerpo', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const res = await login(app, { email: u.email, password: PASSWORD });
      const texto = await res.text();
      expect(texto).not.toContain(tokenDe(res)!);
      expect(texto).not.toContain('password_hash');
      expect(texto).not.toContain('argon2');
    });
  });

  it('el email no distingue mayúsculas ni espacios', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const res = await login(app, { email: `  ${u.email.toUpperCase()} `, password: PASSWORD });
      expect(res.status).toBe(200);
    });
  });

  it('anti-enumeración: email inexistente y contraseña incorrecta dan exactamente la misma respuesta', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const malaPassword = await login(app, { email: u.email, password: PASSWORD + 'x' });
      const noExiste = await login(app, { email: `nadie-${randomUUID()}@ejemplo.test`, password: PASSWORD });
      for (const res of [malaPassword, noExiste]) {
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual(ERROR_LOGIN);
        expect(res.headers.get('set-cookie')).toBeNull();
      }
    });
  });

  it('anti-enumeración: contraseña con formato no válido da el mismo 401 (no un 400)', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      for (const password of ['corta', 'contraseña-con-eñe']) {
        const res = await login(app, { email: u.email, password });
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual(ERROR_LOGIN);
      }
    });
  });

  it('anti-enumeración: mismo coste temporal exista o no el email (HASH_SEÑUELO)', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const medir = async (email: string) => {
        const t0 = performance.now();
        await login(app, { email, password: PASSWORD + 'x' });
        return performance.now() - t0;
      };
      const mediana = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
      await medir(u.email); // calentamiento
      const existe: number[] = [];
      const noExiste: number[] = [];
      for (let i = 0; i < 7; i++) {
        existe.push(await medir(u.email));
        noExiste.push(await medir(`nadie-${randomUUID()}@ejemplo.test`));
      }
      const ratio = mediana(noExiste) / mediana(existe);
      // Sin señuelo el email inexistente tardaría solo la consulta (~10× menos).
      expect(ratio).toBeGreaterThan(0.6);
      expect(ratio).toBeLessThan(1.6);
    });
  }, 60_000);

  it('crea siempre una sesión nueva e invalida la previa que traía la cookie', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const previa = await crearSesion(tx, u.id);
      const res = await login(app, { email: u.email, password: PASSWORD }, `sesion=${previa.token}`);
      expect(res.status).toBe(200);
      const nuevo = tokenDe(res)!;
      expect(nuevo).not.toBe(previa.token);
      expect(await resolverSesion(tx, previa.token)).toBeNull();
      expect(await tx`select 1 from "Session" where token_sha256 = ${hashToken(previa.token)}`).toHaveLength(0);
      expect(await resolverSesion(tx, nuevo)).not.toBeNull();
    });
  });

  it('un login fallido no toca la sesión previa', async () => {
    await enTransaccion(async (tx, app) => {
      const u = await nuevoUsuario(tx);
      const previa = await crearSesion(tx, u.id);
      const res = await login(app, { email: u.email, password: PASSWORD + 'x' }, `sesion=${previa.token}`);
      expect(res.status).toBe(401);
      expect(await resolverSesion(tx, previa.token)).not.toBeNull();
    });
  });
});
