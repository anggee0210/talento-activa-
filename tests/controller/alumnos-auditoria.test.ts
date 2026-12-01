// Revisión 2026-12-01, hallazgo 3: cobertura heredada de register (retirado).
// El alta de un alumno por HTTP audita todas sus filas con el admin como autor.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { enviadorEnMemoria } from '../../src/model/email.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('POST /api/alumnos: autoría en la auditoría', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('los INSERT de User, Email_verification_token y Student llevan el id del admin', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: ['http://localhost'], seguro: true, email: enviadorEnMemoria() });
      const admin = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      await tx`update "User" set email_verified = true where id = ${admin.id}`;
      const cookie = `sesion=${(await crearSesion(tx, admin.id)).token}`;
      const edicion = (await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 })).id;

      const res = await app.request('/api/alumnos', {
        method: 'POST',
        headers: { cookie, origin: 'http://localhost', 'content-type': 'application/json' },
        body: JSON.stringify({ email: `test-${randomUUID()}@ejemplo.test`, nombre: 'Ana', edition_id: edicion }),
      });
      expect(res.status).toBe(201);
      const { alumno } = await res.json();

      const logs = await tx`
        select tabla, id_usuario from "Audit_log"
        where operacion = 'INSERT' and (
          (tabla = 'Student' and id_registro = ${alumno.id}) or
          (tabla = 'User' and id_registro = ${alumno.user_id}) or
          (tabla = 'Email_verification_token' and datos_nuevos->>'user_id' = ${alumno.user_id})
        )
        order by tabla`;
      expect(logs.map((l) => [l.tabla, l.id_usuario])).toEqual([
        ['Email_verification_token', admin.id], ['Student', admin.id], ['User', admin.id],
      ]);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }, 30_000);
});
