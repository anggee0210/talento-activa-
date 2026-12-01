import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { enviadorEnMemoria, type EnviadorEmail } from '../../src/model/email.js';
import { generarToken } from '../../src/model/sesion-token.js';
import { crearEdicion } from '../../src/model/edicion.js';

const URL_BASE = 'https://talento.ejemplo.test';
const ELEGIDA = 'mi-contrasena-elegida-1';
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

const post = (app: ReturnType<typeof crearApp>, ruta: string, body: unknown, cookie?: string) =>
  app.request(ruta, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
const tokenDelEmail = (texto: string) => texto.match(/activar\.html#token=([A-Za-z0-9_-]{43})/)?.[1];

describe('POST /api/auth/activar (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, email: enviadorEnMemoria(), urlBase: URL_BASE });

  it('token con formato inválido → 400 genérico', async () => {
    const res = await post(app, '/api/auth/activar', { token: 'corto', password: ELEGIDA });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Enlace no válido o caducado' });
  });

  it('cuerpo incompleto → 400 datos no válidos', async () => {
    const res = await post(app, '/api/auth/activar', { token: generarToken() });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Datos no válidos' });
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('flujo de invitación contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql, app: ReturnType<typeof crearApp>, buzon: ReturnType<typeof enviadorEnMemoria>, admin: string) => Promise<void>, email?: EnviadorEmail) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const buzon = enviadorEnMemoria();
      const app = crearApp({ sql: () => tx, seguro: true, email: email ?? buzon, urlBase: URL_BASE });
      const a = await crearUsuario(tx, null, { email: `admin-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      await tx`update "User" set email_verified = true where id = ${a.id}`;
      edicionActual = (await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 })).id;
      const { token } = await crearSesion(tx, a.id);
      await fn(tx, app, buzon, `sesion=${token}`);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }
  const login = (app: ReturnType<typeof crearApp>, email: string, password: string) =>
    post(app, '/api/auth/login', { email, password });
  // Las invitaciones salen de las altas de alumnos y empresas (register está retirado).
  let edicionActual = '';
  const invitar = (app: ReturnType<typeof crearApp>, email: string, rol: 'ALUMNO' | 'SOCIO', admin: string) =>
    rol === 'ALUMNO'
      ? post(app, '/api/alumnos', { email, nombre: 'Ana', edition_id: edicionActual }, admin)
      : post(app, '/api/empresas', { nombre: `Acme ${randomUUID()}`, email }, admin);

  it('invitar → email con enlace → elegir contraseña → entrar', async () => {
    await enTransaccion(async (_tx, app, buzon, admin) => {
      const email = `test-${randomUUID()}@ejemplo.test`;
      expect((await invitar(app, email, 'ALUMNO', admin)).status).toBe(201);

      expect(buzon.enviados).toHaveLength(1);
      expect(buzon.enviados[0].para).toBe(email);
      const token = tokenDelEmail(buzon.enviados[0].texto)!;
      expect(token).toBeDefined();

      expect((await login(app, email, ELEGIDA)).status).toBe(401); // aún no puede entrar
      const res = await post(app, '/api/auth/activar', { token, password: ELEGIDA });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });

      const entrada = await login(app, email, ELEGIDA);
      expect(entrada.status).toBe(200);
      expect((await entrada.json()).usuario.email_verified).toBe(true);
    });
  });

  it('el enlace es de un solo uso', async () => {
    await enTransaccion(async (_tx, app, buzon, admin) => {
      await invitar(app, `test-${randomUUID()}@ejemplo.test`, 'SOCIO', admin);
      const token = tokenDelEmail(buzon.enviados[0].texto)!;
      expect((await post(app, '/api/auth/activar', { token, password: ELEGIDA })).status).toBe(200);
      const otra = await post(app, '/api/auth/activar', { token, password: 'otra-contrasena-123' });
      expect(otra.status).toBe(400);
      expect(await otra.json()).toEqual({ error: 'Enlace no válido o caducado' });
    });
  });

  it('una contraseña no válida → 400 y el enlace sigue sirviendo', async () => {
    await enTransaccion(async (_tx, app, buzon, admin) => {
      await invitar(app, `test-${randomUUID()}@ejemplo.test`, 'SOCIO', admin);
      const token = tokenDelEmail(buzon.enviados[0].texto)!;
      const mala = await post(app, '/api/auth/activar', { token, password: 'contraseña-con-eñe' });
      expect(mala.status).toBe(400);
      expect(await mala.json()).toEqual({ error: expect.stringContaining('ASCII') });
      expect((await post(app, '/api/auth/activar', { token, password: ELEGIDA })).status).toBe(200);
    });
  });

  it('si falla el envío del email → 502, la cuenta queda creada y se puede reenviar', async () => {
    const roto: EnviadorEmail = { nombre: 'roto', enviar: async () => { throw new Error('SMTP caído'); } };
    await enTransaccion(async (tx, app, _buzon, admin) => {
      const email = `test-${randomUUID()}@ejemplo.test`;
      const res = await invitar(app, email, 'ALUMNO', admin);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'Alumno dado de alta, pero no se pudo enviar la invitación' });
      expect(await tx`select 1 from "User" where lower(email) = lower(${email})`).toHaveLength(1);
    }, roto);
  });

  it('reenviar invitación (solo ADMIN): manda un enlace nuevo e invalida el anterior', async () => {
    await enTransaccion(async (tx, app, buzon, admin) => {
      const email = `test-${randomUUID()}@ejemplo.test`;
      await invitar(app, email, 'ALUMNO', admin);
      const viejo = tokenDelEmail(buzon.enviados[0].texto)!;

      const socio = await crearUsuario(tx, null, { email: `s-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'SOCIO' });
      const cookieSocio = `sesion=${(await crearSesion(tx, socio.id)).token}`;
      expect((await post(app, '/api/auth/invitaciones/reenviar', { email }, cookieSocio)).status).toBe(403);

      const res = await post(app, '/api/auth/invitaciones/reenviar', { email: email.toUpperCase() }, admin);
      expect(res.status).toBe(200);
      expect(buzon.enviados).toHaveLength(2);
      const nuevo = tokenDelEmail(buzon.enviados[1].texto)!;
      expect(nuevo).not.toBe(viejo);
      expect((await post(app, '/api/auth/activar', { token: viejo, password: ELEGIDA })).status).toBe(400);
      expect((await post(app, '/api/auth/activar', { token: nuevo, password: ELEGIDA })).status).toBe(200);
    });
  });

  it('reenviar exige ADMIN verificado: sin verificar → 403 y no se envía nada', async () => {
    await enTransaccion(async (tx, app, buzon, admin) => {
      const email = `test-${randomUUID()}@ejemplo.test`;
      await invitar(app, email, 'ALUMNO', admin);
      const otro = await crearUsuario(tx, null, { email: `admin2-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      const cookieSinVerificar = `sesion=${(await crearSesion(tx, otro.id)).token}`;
      const res = await post(app, '/api/auth/invitaciones/reenviar', { email }, cookieSinVerificar);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Cuenta sin verificar' });
      expect(buzon.enviados).toHaveLength(1);
    });
  });

  it('reenviar: cuenta ya activada → 409; email desconocido → 404', async () => {
    await enTransaccion(async (_tx, app, buzon, admin) => {
      const email = `test-${randomUUID()}@ejemplo.test`;
      await invitar(app, email, 'ALUMNO', admin);
      await post(app, '/api/auth/activar', { token: tokenDelEmail(buzon.enviados[0].texto), password: ELEGIDA });
      const yaActiva = await post(app, '/api/auth/invitaciones/reenviar', { email }, admin);
      expect(yaActiva.status).toBe(409);
      expect(await yaActiva.json()).toEqual({ error: 'La cuenta ya está activada' });
      const desconocido = await post(app, '/api/auth/invitaciones/reenviar', { email: `nadie-${randomUUID()}@ejemplo.test` }, admin);
      expect(desconocido.status).toBe(404);
    });
  });
}, 30_000); // altas con Argon2id contra la BD remota
