import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario, type Rol } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { cargarSesion, type EntornoSesion } from '../../src/controller/sesion-mw.js';
import { requiereRol, requiereSesion } from '../../src/controller/autorizacion.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

function appDePrueba(sql: () => Sql) {
  const app = new Hono<EntornoSesion>();
  app.use('*', cargarSesion({ sql, seguro: true }));
  app.get('/privada', requiereSesion(), (c) => c.json({ actor: c.get('actor') }));
  app.get('/admin', requiereRol('ADMIN'), (c) => c.json({ ok: 'admin' }));
  app.get('/empresas', requiereRol('ADMIN', 'SOCIO'), (c) => c.json({ ok: 'empresas' }));
  return app;
}

describe('autorización sin sesión (sin red)', () => {
  const app = appDePrueba(() => sqlFalso);

  it('sin cookie → 401 en cualquier ruta protegida', async () => {
    for (const ruta of ['/privada', '/admin', '/empresas']) {
      const res = await app.request(ruta);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'No autenticado' });
    }
  });

  it('requiereRol sin roles es un error de programación (no deja la ruta abierta)', () => {
    expect(() => requiereRol()).toThrow();
  });

  it('requiereRol con un rol desconocido es un error de programación', () => {
    expect(() => requiereRol('ROOT' as Rol)).toThrow();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('autorización por rol contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql, app: ReturnType<typeof appDePrueba>) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      await fn(tx, appDePrueba(() => tx));
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }
  async function cookieDe(tx: Sql, rol: Rol) {
    const u = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol });
    const { token } = await crearSesion(tx, u.id);
    return { u, cookie: `sesion=${token}` };
  }
  const pedir = (app: ReturnType<typeof appDePrueba>, ruta: string, cookie: string) =>
    app.request(ruta, { headers: { cookie } });

  it('requiereSesion deja pasar a cualquier rol y expone el Actor', async () => {
    await enTransaccion(async (tx, app) => {
      for (const rol of ['ADMIN', 'SOCIO', 'ALUMNO'] as Rol[]) {
        const { u, cookie } = await cookieDe(tx, rol);
        const res = await pedir(app, '/privada', cookie);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ actor: { id: u.id, rol } });
      }
    });
  });

  it('matriz de acceso por rol: 200 si el rol está permitido, 403 si no', async () => {
    await enTransaccion(async (tx, app) => {
      const esperado: Record<Rol, Record<string, number>> = {
        ADMIN: { '/admin': 200, '/empresas': 200 },
        SOCIO: { '/admin': 403, '/empresas': 200 },
        ALUMNO: { '/admin': 403, '/empresas': 403 },
      };
      for (const rol of Object.keys(esperado) as Rol[]) {
        const { cookie } = await cookieDe(tx, rol);
        for (const [ruta, estado] of Object.entries(esperado[rol])) {
          const res = await pedir(app, ruta, cookie);
          expect(res.status, `${rol} ${ruta}`).toBe(estado);
          if (estado === 403) expect(await res.json()).toEqual({ error: 'No autorizado' });
        }
      }
    });
  });

  it('el rol se lee de la BD en cada petición: un cambio de rol surte efecto al momento', async () => {
    await enTransaccion(async (tx, app) => {
      const { u, cookie } = await cookieDe(tx, 'ADMIN');
      expect((await pedir(app, '/admin', cookie)).status).toBe(200);
      await tx`update "User" set rol = 'ALUMNO' where id = ${u.id}`;
      expect((await pedir(app, '/admin', cookie)).status).toBe(403);
    });
  });

  it('usuario borrado → 401 aunque la cookie siga en el navegador', async () => {
    await enTransaccion(async (tx, app) => {
      const { u, cookie } = await cookieDe(tx, 'ADMIN');
      await tx`delete from "User" where id = ${u.id}`;
      expect((await pedir(app, '/admin', cookie)).status).toBe(401);
    });
  });
});
