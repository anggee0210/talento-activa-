import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { enviadorEnMemoria, type EnviadorEmail } from '../../src/model/email.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const URL_BASE = 'https://talento.ejemplo.test';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const enviar = (cookie: string, body: unknown, method = 'POST') => ({
  method,
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('/api/empresas sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN], email: enviadorEnMemoria() });

  it('exige sesión → 401', async () => {
    expect((await app.request('/api/empresas')).status).toBe(401);
    expect((await app.request('/api/empresas', enviar('', { nombre: 'Acme', email: emailUnico() }))).status).toBe(401);
    expect((await app.request(`/api/empresas/${randomUUID()}`, enviar('', { es_socia: true }, 'PATCH'))).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('/api/empresas contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { app: ReturnType<typeof crearApp>; cookie: string; tx: Sql; buzon: ReturnType<typeof enviadorEnMemoria> };
  async function enTransaccion(rol: Rol, verificado: boolean, fn: (ctx: Ctx) => Promise<void>, email?: EnviadorEmail) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const buzon = enviadorEnMemoria();
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true, email: email ?? buzon, urlBase: URL_BASE });
      const u = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol });
      if (verificado) await tx`update "User" set email_verified = true where id = ${u.id}`;
      const cookie = `sesion=${(await crearSesion(tx, u.id)).token}`;
      await fn({ app, cookie, tx, buzon });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('SOCIO y ALUMNO → 403; ADMIN sin verificar → 403; no se crea nada', async () => {
    for (const [rol, verificado] of [['SOCIO', true], ['ALUMNO', true], ['ADMIN', false]] as const) {
      await enTransaccion(rol, verificado, async ({ app, cookie, tx, buzon }) => {
        const nombre = `Acme ${randomUUID()}`;
        expect((await app.request('/api/empresas', enviar(cookie, { nombre, email: emailUnico() }))).status).toBe(403);
        expect((await app.request('/api/empresas', { headers: { cookie } })).status).toBe(403);
        expect(await tx`select 1 from "Company" where nombre = ${nombre}`).toHaveLength(0);
        expect(buzon.enviados).toHaveLength(0);
      });
    }
  });

  it('ADMIN da de alta (201) con invitación por email, la lista y la marca como socia', async () => {
    await enTransaccion('ADMIN', true, async ({ app, cookie, buzon }) => {
      const email = emailUnico();
      const nombre = `Acme ${randomUUID()}`;
      const res = await app.request('/api/empresas', enviar(cookie, { nombre, email, es_socia: false, contacto: 'RRHH', created_by: randomUUID(), id: randomUUID() }));
      expect(res.status).toBe(201);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const cuerpo = await res.json();
      expect(cuerpo).toEqual({
        empresa: { id: expect.any(String), nombre, es_socia: false, contacto: 'RRHH', created_by: expect.any(String) },
        usuario: { id: expect.any(String), email, rol: 'SOCIO', email_verified: false },
      });
      expect(buzon.enviados.map((m) => m.para)).toEqual([email]);
      expect(buzon.enviados[0].texto).toMatch(/activar\.html#token=[A-Za-z0-9_-]{43}/);

      const lista = await app.request('/api/empresas', { headers: { cookie } });
      expect(lista.status).toBe(200);
      expect((await lista.json()).empresas).toContainEqual({
        ...cuerpo.empresa, usuarios: [{ id: cuerpo.usuario.id, email, email_verified: false }],
      });

      const marcar = await app.request(`/api/empresas/${cuerpo.empresa.id}`, enviar(cookie, { es_socia: true, nombre: 'Otro' }, 'PATCH'));
      expect(marcar.status).toBe(200);
      expect(await marcar.json()).toEqual({ empresa: { ...cuerpo.empresa, es_socia: true } });
    });
  }, 30_000);

  it('errores: 400 datos no válidos, 409 email repetido, 404 empresa inexistente, 502 si falla el email', async () => {
    await enTransaccion('ADMIN', true, async ({ app, cookie }) => {
      for (const body of [{ nombre: '', email: emailUnico() }, { nombre: 'Acme', email: 'no-es-email' }, { nombre: 'Acme', email: emailUnico(), es_socia: 'si' }, [], 'x']) {
        const res = await app.request('/api/empresas', enviar(cookie, body));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'Datos no válidos' });
      }
      const email = emailUnico();
      expect((await app.request('/api/empresas', enviar(cookie, { nombre: 'Acme', email }))).status).toBe(201);
      const repetido = await app.request('/api/empresas', enviar(cookie, { nombre: 'Acme 2', email }));
      expect(repetido.status).toBe(409);
      expect(await repetido.json()).toEqual({ error: 'No se ha podido completar el registro' });

      for (const id of [randomUUID(), 'no-es-uuid']) {
        expect((await app.request(`/api/empresas/${id}`, enviar(cookie, { es_socia: true }, 'PATCH'))).status).toBe(404);
      }
      expect((await app.request(`/api/empresas/${randomUUID()}`, enviar(cookie, { es_socia: 'si' }, 'PATCH'))).status).toBe(400);
    });
  }, 30_000);

  it('si falla el envío del email → 502, pero el alta queda hecha', async () => {
    const roto: EnviadorEmail = { nombre: 'roto', enviar: async () => { throw new Error('proveedor caído'); } };
    await enTransaccion('ADMIN', true, async ({ app, cookie, tx }) => {
      const nombre = `Acme ${randomUUID()}`;
      expect((await app.request('/api/empresas', enviar(cookie, { nombre, email: emailUnico() }))).status).toBe(502);
      expect(await tx`select 1 from "Company" where nombre = ${nombre}`).toHaveLength(1);
    }, roto);
  });
});
