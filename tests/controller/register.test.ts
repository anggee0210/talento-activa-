import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { enviadorEnMemoria } from '../../src/model/email.js';

// POST /api/auth/register está RETIRADO (decisión de la responsable, 2026-12-01):
// las altas van por /api/alumnos (cuenta + ficha) y /api/empresas (empresa + usuario),
// para que no existan cuentas ALUMNO sin ficha ni SOCIO sin empresa.
// Las garantías que antes se probaban aquí (contraseña aleatoria, auditoría, 409, 400)
// se prueban sobre esas rutas (alumnos, empresas, alta-sin-password).

const PASSWORD = 'contrasena-de-prueba-123';
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

const registrar = (app: ReturnType<typeof crearApp>, body: unknown, cookie?: string) =>
  app.request('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('POST /api/auth/register sin sesión (sin red)', () => {
  it('no hay registro público: sin sesión → 401', async () => {
    const app = crearApp({ sql: () => sqlFalso });
    const res = await registrar(app, { email: emailUnico(), rol: 'ALUMNO' });
    expect(res.status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('POST /api/auth/register contra la BD (retirado)', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql, app: ReturnType<typeof crearApp>, buzon: ReturnType<typeof enviadorEnMemoria>) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const buzon = enviadorEnMemoria();
      await fn(tx, crearApp({ sql: () => tx, seguro: true, email: buzon }), buzon);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }
  async function sesionDe(tx: Sql, rol: Rol, verificado = true) {
    const u = await crearUsuario(tx, null, { email: emailUnico(), password: PASSWORD, rol });
    if (verificado) await tx`update "User" set email_verified = true where id = ${u.id}`;
    const { token } = await crearSesion(tx, u.id);
    return { u, cookie: `sesion=${token}` };
  }

  it('solo ADMIN: SOCIO y ALUMNO reciben 403 y no se crea nada', async () => {
    await enTransaccion(async (tx, app) => {
      for (const rol of ['SOCIO', 'ALUMNO'] as Rol[]) {
        const { cookie } = await sesionDe(tx, rol);
        const email = emailUnico();
        const res = await registrar(app, { email, rol: 'ALUMNO' }, cookie);
        expect(res.status).toBe(403);
        expect(await tx`select 1 from "User" where lower(email) = lower(${email})`).toHaveLength(0);
      }
    });
  });

  it('ADMIN sin verificar → 403 "Cuenta sin verificar" y no se crea nada', async () => {
    await enTransaccion(async (tx, app) => {
      const { cookie } = await sesionDe(tx, 'ADMIN', false);
      const email = emailUnico();
      const res = await registrar(app, { email, rol: 'SOCIO' }, cookie);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Cuenta sin verificar' });
      expect(await tx`select 1 from "User" where lower(email) = lower(${email})`).toHaveLength(0);
    });
  });

  it('ADMIN verificado → 410 indicando las rutas de alta; no crea cuenta ni envía email', async () => {
    await enTransaccion(async (tx, app, buzon) => {
      const { cookie } = await sesionDe(tx, 'ADMIN');
      for (const rol of ['SOCIO', 'ALUMNO'] as Rol[]) {
        const email = emailUnico();
        const res = await registrar(app, { email, rol }, cookie);
        expect(res.status).toBe(410);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(await res.json()).toEqual({ error: 'Ruta retirada: da de alta con /api/alumnos o /api/empresas' });
        expect(await tx`select 1 from "User" where lower(email) = lower(${email})`).toHaveLength(0);
      }
      expect(buzon.enviados).toHaveLength(0);
    });
  });
});
