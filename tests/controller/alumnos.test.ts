import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { enviadorEnMemoria, type EnviadorEmail } from '../../src/model/email.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const URL_BASE = 'https://talento.ejemplo.test';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const post = (cookie: string, body: unknown) => ({
  method: 'POST',
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('/api/alumnos sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN], email: enviadorEnMemoria() });

  it('exige sesión → 401', async () => {
    expect((await app.request('/api/alumnos', post('', { email: emailUnico(), nombre: 'Ana', edition_id: randomUUID() }))).status).toBe(401);
    expect((await app.request(`/api/alumnos?edicion=${randomUUID()}`)).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('/api/alumnos contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { app: ReturnType<typeof crearApp>; cookie: string; tx: Sql; buzon: ReturnType<typeof enviadorEnMemoria>; edicion: string };
  async function enTransaccion(rol: Rol, verificado: boolean, fn: (ctx: Ctx) => Promise<void>, email?: EnviadorEmail) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const buzon = enviadorEnMemoria();
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true, email: email ?? buzon, urlBase: URL_BASE });
      const u = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol });
      if (verificado) await tx`update "User" set email_verified = true where id = ${u.id}`;
      const cookie = `sesion=${(await crearSesion(tx, u.id)).token}`;
      const edicion = (await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 })).id;
      await fn({ app, cookie, tx, buzon, edicion });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('SOCIO y ALUMNO → 403; ADMIN sin verificar → 403; no se crea nada', async () => {
    for (const [rol, verificado] of [['SOCIO', true], ['ALUMNO', true], ['ADMIN', false]] as const) {
      await enTransaccion(rol, verificado, async ({ app, cookie, tx, buzon, edicion }) => {
        const email = emailUnico();
        expect((await app.request('/api/alumnos', post(cookie, { email, nombre: 'Ana', edition_id: edicion }))).status).toBe(403);
        expect((await app.request(`/api/alumnos?edicion=${edicion}`, { headers: { cookie } })).status).toBe(403);
        expect(await tx`select 1 from "User" where lower(email) = lower(${email})`).toHaveLength(0);
        expect(buzon.enviados).toHaveLength(0);
      });
    }
  }, 30_000); // varias altas con Argon2id contra la BD remota

  it('ADMIN da de alta (201), se envía la invitación con el enlace y aparece en el listado de la edición', async () => {
    await enTransaccion('ADMIN', true, async ({ app, cookie, buzon, edicion }) => {
      const email = emailUnico();
      const res = await app.request('/api/alumnos', post(cookie, { email, nombre: 'Ana Pérez', edition_id: edicion, estado: 'activo', rol: 'ADMIN' }));
      expect(res.status).toBe(201);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const { alumno } = await res.json();
      // estado y rol del cuerpo se ignoran: nace ALUMNO e inactivo.
      expect(alumno).toEqual({ id: expect.any(String), user_id: expect.any(String), email, nombre: 'Ana Pérez', edition_id: edicion, estado: 'inactivo', email_verified: false });

      expect(buzon.enviados).toHaveLength(1);
      expect(buzon.enviados[0].para).toBe(email);
      expect(buzon.enviados[0].texto).toMatch(/activar\.html#token=[A-Za-z0-9_-]{43}/);
      // El token en claro solo viaja en el email, nunca en la respuesta.
      expect(JSON.stringify(alumno)).not.toMatch(/[A-Za-z0-9_-]{43}/);

      const lista = await app.request(`/api/alumnos?edicion=${edicion}`, { headers: { cookie } });
      expect(lista.status).toBe(200);
      expect((await lista.json()).alumnos).toEqual([{ ...alumno, created_at: expect.any(String) }]);
    });
  });

  it('errores: datos no válidos → 400, edición inexistente → 404, email repetido → 409 genérico', async () => {
    await enTransaccion('ADMIN', true, async ({ app, cookie, edicion }) => {
      for (const body of [{ email: 'no-es-email', nombre: 'Ana', edition_id: edicion }, { email: emailUnico(), nombre: '', edition_id: edicion },
        { email: emailUnico(), nombre: 'Ana', edition_id: 'x' }, [], 'texto']) {
        const res = await app.request('/api/alumnos', post(cookie, body));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'Datos no válidos' });
      }

      const sinEdicion = await app.request('/api/alumnos', post(cookie, { email: emailUnico(), nombre: 'Ana', edition_id: randomUUID() }));
      expect(sinEdicion.status).toBe(404);
      expect(await sinEdicion.json()).toEqual({ error: 'Edición no encontrada' });

      const email = emailUnico();
      expect((await app.request('/api/alumnos', post(cookie, { email, nombre: 'Ana', edition_id: edicion }))).status).toBe(201);
      const repetido = await app.request('/api/alumnos', post(cookie, { email, nombre: 'Ana', edition_id: edicion }));
      expect(repetido.status).toBe(409);
      expect(await repetido.json()).toEqual({ error: 'No se ha podido completar el registro' });

      expect((await app.request('/api/alumnos', { headers: { cookie } })).status).toBe(400);
      expect((await app.request('/api/alumnos?edicion=no-es-uuid', { headers: { cookie } })).status).toBe(400);
    });
  }, 30_000);

  it('si falla el envío del email → 502, pero el alta queda hecha (se puede reenviar la invitación)', async () => {
    const roto: EnviadorEmail = { nombre: 'roto', enviar: async () => { throw new Error('proveedor caído'); } };
    await enTransaccion('ADMIN', true, async ({ app, cookie, tx, edicion }) => {
      const email = emailUnico();
      const res = await app.request('/api/alumnos', post(cookie, { email, nombre: 'Ana', edition_id: edicion }));
      expect(res.status).toBe(502);
      expect(await tx`select 1 from "Student" s join "User" u on u.id = s.user_id where lower(u.email) = lower(${email})`).toHaveLength(1);
    }, roto);
  });
});
