// Revisión 2026-12-01, hallazgo 2 (decisión de la responsable): si el estado laboral
// no es 'trabajando' (incluido null), no puede quedar empresa asignada.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { asignarEmpleo } from '../../src/model/empleo.js';
import { actualizarFicha } from '../../src/model/ficha.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { altaEmpresa } from '../../src/model/empresa.js';
import { crearEdicion } from '../../src/model/edicion.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe.skipIf(!hayBD)('coherencia empleo ↔ estado laboral', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('estado_laboral null vacía la empresa; "trabajando" la conserva', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario } = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      const socia = (await altaEmpresa(tx, null, { nombre: `Socia ${randomUUID()}`, email: emailUnico(), es_socia: true })).empresa.id;
      const userId = usuario.id;

      await asignarEmpleo(tx, userId, { userId }, socia);
      expect((await actualizarFicha(tx, userId, userId, { estado_laboral: 'trabajando' }))!.current_company_id).toBe(socia);

      const f = await actualizarFicha(tx, userId, userId, { estado_laboral: null });
      expect(f).toMatchObject({ estado_laboral: null, current_company_id: null });

      const [log] = await tx`
        select datos_anteriores, datos_nuevos from "Audit_log"
        where tabla = 'Student' and id_registro = ${f!.id} and operacion = 'UPDATE'
          and datos_nuevos ? 'current_company_id' and datos_nuevos->>'estado_laboral' is null
          and datos_nuevos ? 'estado_laboral'`;
      expect(log.datos_anteriores).toMatchObject({ current_company_id: socia });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }, 30_000);
});
