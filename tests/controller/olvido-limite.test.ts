// Revisión 2026-12-01 (2), hallazgo 2: la reconfirmación de contraseña del derecho
// al olvido comparte el límite de intentos del login (3 fallos → 1 hora).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { hashPassword } from '../../src/model/password.js';
import { crearLimitesLogin } from '../../src/model/limite-intentos.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}
const ORIGEN = 'http://localhost';
const PASSWORD = 'mi-contrasena-123';

describe.skipIf(!hayBD)('DELETE /api/ficha con límite de intentos', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('3 contraseñas erróneas → la 4.ª petición da 429 con Retry-After aunque sea correcta, y no borra', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({
        sql: () => tx, origenes: [ORIGEN], seguro: true,
        limitesLogin: crearLimitesLogin(), ipCliente: () => '9.9.9.9',
      });
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const a = await altaAlumno(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, nombre: 'Ana', edition_id: ed.id });
      await tx`update "User" set password_hash = ${await hashPassword(PASSWORD)}, email_verified = true where id = ${a.usuario.id}`;
      const cookie = `sesion=${(await crearSesion(tx, a.usuario.id)).token}`;
      const borrar = (password: string) => app.request('/api/ficha', {
        method: 'DELETE',
        headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
        body: JSON.stringify({ password }),
      });

      for (let i = 0; i < 3; i++) expect((await borrar('otra-contrasena-123')).status).toBe(403);
      const bloqueada = await borrar(PASSWORD);
      expect(bloqueada.status).toBe(429);
      expect(Number(bloqueada.headers.get('retry-after'))).toBeGreaterThan(3500);
      expect(await tx`select 1 from "User" where id = ${a.usuario.id}`).toHaveLength(1);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
