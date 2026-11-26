import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';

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

describe.skipIf(!hayBD)('POST /api/auth/register contra la BD', () => {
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
  async function sesionDe(tx: Sql, rol: Rol) {
    const u = await crearUsuario(tx, null, { email: emailUnico(), password: PASSWORD, rol });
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

  it('ADMIN crea la cuenta: 201, email_verified=false y proyección pública sin hash', async () => {
    await enTransaccion(async (tx, app) => {
      const { cookie } = await sesionDe(tx, 'ADMIN');
      for (const rol of ['SOCIO', 'ALUMNO'] as Rol[]) {
        const email = emailUnico();
        const res = await registrar(app, { email, rol }, cookie);
        expect(res.status).toBe(201);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const texto = await res.text();
        expect(JSON.parse(texto)).toEqual({ usuario: { id: expect.any(String), email, rol, email_verified: false } });
        expect(texto).not.toContain('password');
        expect(texto).not.toContain('argon2');
      }
    });
  });

  it('el admin no elige ni ve la contraseña: se guarda un hash aleatorio que nadie conoce', async () => {
    await enTransaccion(async (tx, app) => {
      const { cookie } = await sesionDe(tx, 'ADMIN');
      const a = await (await registrar(app, { email: emailUnico(), rol: 'ALUMNO' }, cookie)).json();
      const b = await (await registrar(app, { email: emailUnico(), rol: 'ALUMNO' }, cookie)).json();
      const filas = await tx`select password_hash from "User" where id in (${a.usuario.id}, ${b.usuario.id})`;
      expect(filas).toHaveLength(2);
      for (const f of filas) expect(f.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(filas[0].password_hash).not.toBe(filas[1].password_hash);
    });
  });

  it('ignora una contraseña enviada por el admin', async () => {
    await enTransaccion(async (tx, app) => {
      const { cookie } = await sesionDe(tx, 'ADMIN');
      const email = emailUnico();
      await registrar(app, { email, rol: 'SOCIO', password: PASSWORD }, cookie);
      const login = await app.request('/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      expect(login.status).toBe(401);
    });
  });

  it('audita el alta con el admin como autor', async () => {
    await enTransaccion(async (tx, app) => {
      const { u: admin, cookie } = await sesionDe(tx, 'ADMIN');
      const { usuario } = await (await registrar(app, { email: emailUnico(), rol: 'ALUMNO' }, cookie)).json();
      const [log] = await tx`select id_usuario, operacion from "Audit_log" where tabla = 'User' and id_registro = ${usuario.id}`;
      expect(log).toEqual({ id_usuario: admin.id, operacion: 'INSERT' });
    });
  });

  it('email ya registrado (sin distinguir mayúsculas) → 409 genérico', async () => {
    await enTransaccion(async (tx, app) => {
      const { cookie } = await sesionDe(tx, 'ADMIN');
      const email = emailUnico();
      await registrar(app, { email, rol: 'ALUMNO' }, cookie);
      const res = await registrar(app, { email: email.toUpperCase(), rol: 'SOCIO' }, cookie);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: 'No se ha podido completar el registro' });
    });
  });

  it('datos no válidos → 400: JSON roto, email inválido, rol desconocido o ADMIN (el staff va aparte)', async () => {
    await enTransaccion(async (tx, app) => {
      const { cookie } = await sesionDe(tx, 'ADMIN');
      const malos: unknown[] = [
        '{roto', {}, { email: 'no-es-email', rol: 'ALUMNO' }, { email: emailUnico() },
        { email: emailUnico(), rol: 'ROOT' }, { email: emailUnico(), rol: 'ADMIN' }, { email: 5, rol: 'SOCIO' },
      ];
      for (const body of malos) {
        const res = await registrar(app, body, cookie);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(await res.json()).toEqual({ error: 'Datos no válidos' });
      }
    });
  });
});
