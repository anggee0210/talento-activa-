import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';
import { crearUsuario } from '../../src/model/usuario.js';

const ERROR_LOGIN = { error: 'Email o contraseña incorrectos' };
const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('anti-enumeración con contraseñas de formato inválido', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('mismo 401 exista o no el email, con contraseña corta, larga (257) o no ASCII', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, seguro: true });
      const u = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ALUMNO' });
      const inexistente = `nadie-${randomUUID()}@ejemplo.test`;
      for (const email of [u.email, inexistente]) {
        for (const password of ['corta', 'a'.repeat(257), 'contraseña-con-eñe']) {
          const res = await app.request('/api/auth/login', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email, password }),
          });
          expect(res.status, `${email === u.email ? 'existe' : 'no existe'} / ${password.slice(0, 10)}`).toBe(401);
          expect(await res.json()).toEqual(ERROR_LOGIN);
        }
      }
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
