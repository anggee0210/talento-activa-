import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { cargarSesion, type EntornoSesion } from '../../src/controller/sesion-mw.js';
import { requiereRol } from '../../src/controller/autorizacion.js';
import { requiereVerificado } from '../../src/controller/verificado.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

function appDePrueba(sql: () => Sql) {
  const app = new Hono<EntornoSesion>();
  app.use('*', cargarSesion({ sql, seguro: true }));
  app.get('/negocio', requiereRol('ADMIN', 'SOCIO', 'ALUMNO'), requiereVerificado({ sql }), (c) => c.json({ ok: true }));
  return app;
}

describe('requiereVerificado (sin red)', () => {
  it('sin sesión → 401', async () => {
    const res = await appDePrueba(() => sqlFalso).request('/negocio');
    expect(res.status).toBe(401);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('requiereVerificado contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('cuenta sin verificar → 403 aunque conozca su contraseña; verificada → 200', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = appDePrueba(() => tx);
      const u = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      const cookie = `sesion=${(await crearSesion(tx, u.id)).token}`;

      const sinVerificar = await app.request('/negocio', { headers: { cookie } });
      expect(sinVerificar.status).toBe(403);
      expect(await sinVerificar.json()).toEqual({ error: 'Cuenta sin verificar' });

      await tx`update "User" set email_verified = true where id = ${u.id}`;
      expect((await app.request('/negocio', { headers: { cookie } })).status).toBe(200);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
