import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const ORIGEN = 'http://localhost';
const json = (cookie: string, body: unknown, method = 'POST') => ({
  method,
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('/api/ediciones sin sesión (sin red)', () => {
  const app = crearApp({ sql: () => sqlFalso, origenes: [ORIGEN] });

  it('todas las rutas exigen sesión → 401', async () => {
    expect((await app.request('/api/ediciones')).status).toBe(401);
    expect((await app.request(`/api/ediciones/${randomUUID()}`)).status).toBe(401);
    expect((await app.request('/api/ediciones', json('', { nombre: 'x', anio: 2026 }))).status).toBe(401);
    expect((await app.request(`/api/ediciones/${randomUUID()}/cerrar`, json('', {}))).status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('/api/ediciones contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  /** App ligada a una transacción revertida + cookie de un usuario del rol dado. */
  async function enTransaccion(rol: Rol, verificado: boolean, fn: (app: ReturnType<typeof crearApp>, cookie: string, tx: Sql, idUsuario: string) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const u = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol });
      if (verificado) await tx`update "User" set email_verified = true where id = ${u.id}`;
      const cookie = `sesion=${(await crearSesion(tx, u.id)).token}`;
      await fn(app, cookie, tx, u.id);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('SOCIO y ALUMNO → 403; ADMIN sin verificar → 403', async () => {
    for (const rol of ['SOCIO', 'ALUMNO'] as const) {
      await enTransaccion(rol, true, async (app, cookie) => {
        expect((await app.request('/api/ediciones', { headers: { cookie } })).status).toBe(403);
        expect((await app.request('/api/ediciones', json(cookie, { nombre: 'x', anio: 2026 }))).status).toBe(403);
      });
    }
    await enTransaccion('ADMIN', false, async (app, cookie) => {
      const res = await app.request('/api/ediciones', { headers: { cookie } });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Cuenta sin verificar' });
    });
  });

  it('ADMIN crea (201), consulta, lista y cierra una edición, auditado con su id', async () => {
    await enTransaccion('ADMIN', true, async (app, cookie, tx, idAdmin) => {
      const nombre = `Edición ${randomUUID()}`;
      const resCrear = await app.request('/api/ediciones', json(cookie, { nombre, anio: 2026, fecha_inicio: '2026-02-01', estado: 'cerrada', id: randomUUID() }));
      expect(resCrear.status).toBe(201);
      expect(resCrear.headers.get('cache-control')).toBe('no-store');
      const { edicion } = await resCrear.json();
      // Campos no permitidos (estado, id) se ignoran: nace abierta con id propio.
      expect(edicion).toEqual({ id: expect.any(String), nombre, anio: 2026, fecha_inicio: '2026-02-01', fecha_fin: null, estado: 'abierta' });

      const resVer = await app.request(`/api/ediciones/${edicion.id}`, { headers: { cookie } });
      expect(resVer.status).toBe(200);
      expect(await resVer.json()).toEqual({ edicion });

      const resLista = await app.request('/api/ediciones', { headers: { cookie } });
      expect(resLista.status).toBe(200);
      expect((await resLista.json()).ediciones).toContainEqual(edicion);

      const resCerrar = await app.request(`/api/ediciones/${edicion.id}/cerrar`, json(cookie, {}));
      expect(resCerrar.status).toBe(200);
      expect(await resCerrar.json()).toEqual({ edicion: { ...edicion, estado: 'cerrada' } });

      const resOtra = await app.request(`/api/ediciones/${edicion.id}/cerrar`, json(cookie, {}));
      expect(resOtra.status).toBe(409);

      // now() es constante dentro de la transacción: se ordena por operación.
      const logs = await tx`
        select operacion, id_usuario from "Audit_log" where tabla = 'Edition' and id_registro = ${edicion.id} order by operacion`;
      expect(logs.map((l) => [l.operacion, l.id_usuario])).toEqual([['INSERT', idAdmin], ['UPDATE', idAdmin]]);
    });
  });

  it('datos no válidos → 400 genérico; id inexistente o mal formado → 404', async () => {
    await enTransaccion('ADMIN', true, async (app, cookie) => {
      for (const body of [{ nombre: '', anio: 2026 }, { nombre: 'x', anio: 1900 }, { nombre: 'x', anio: 2026, fecha_fin: 'mañana' }, [], 'texto']) {
        const res = await app.request('/api/ediciones', json(cookie, body));
        expect(res.status).toBe(400);
        expect(await res.json()).toEqual({ error: 'Datos no válidos' });
      }
      for (const id of [randomUUID(), 'no-es-uuid']) {
        expect((await app.request(`/api/ediciones/${id}`, { headers: { cookie } })).status).toBe(404);
        expect((await app.request(`/api/ediciones/${id}/cerrar`, json(cookie, {}))).status).toBe(404);
      }
    });
  });
});
