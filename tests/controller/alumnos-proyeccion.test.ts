// Revisión 2026-12-01, hallazgo 4 (decisión de la responsable): una única
// proyección de administración del alumno, que incluye user_id en todas las rutas.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { altaEmpresa } from '../../src/model/empresa.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}
const ORIGEN = 'http://localhost';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const put = (cookie: string, body: unknown) => ({
  method: 'PUT',
  headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe.skipIf(!hayBD)('proyección de admin del alumno', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('PUT empleo y PUT estado devuelven user_id, igual que el alta y el listado', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true });
      const admin = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      await tx`update "User" set email_verified = true where id = ${admin.id}`;
      const cookie = `sesion=${(await crearSesion(tx, admin.id)).token}`;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const a = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      const socia = (await altaEmpresa(tx, null, { nombre: `Socia ${randomUUID()}`, email: emailUnico(), es_socia: true })).empresa.id;

      const empleo = await (await app.request(`/api/alumnos/${a.alumno.id}/empleo`, put(cookie, { current_company_id: socia }))).json();
      expect(empleo.alumno).toMatchObject({ id: a.alumno.id, user_id: a.usuario.id });
      const estado = await (await app.request(`/api/alumnos/${a.alumno.id}/estado`, put(cookie, { estado: 'inactivo' }))).json();
      expect(estado.alumno).toMatchObject({ id: a.alumno.id, user_id: a.usuario.id });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }, 30_000);
});
