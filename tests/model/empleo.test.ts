import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { asignarEmpleo, listarEmpresasSocias } from '../../src/model/empleo.js';
import { actualizarFicha, obtenerFicha } from '../../src/model/ficha.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { altaEmpresa, marcarSocia } from '../../src/model/empresa.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('asignarEmpleo: validación (sin red)', () => {
  it('current_company_id debe ser uuid o null', async () => {
    for (const id of ['no-es-uuid', 3, undefined, '']) {
      await expect(asignarEmpleo(sqlFalso, null, { userId: randomUUID() }, id as string))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('alumno identificado con id no uuid → null sin consultar la BD', async () => {
    expect(await asignarEmpleo(sqlFalso, null, { userId: 'x' }, null)).toBeNull();
    expect(await asignarEmpleo(sqlFalso, null, { studentId: 'x' }, null)).toBeNull();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('empleo del alumno contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { tx: Sql; userId: string; studentId: string; socia: string; noSocia: string };
  async function escenario(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario, alumno } = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      const socia = (await altaEmpresa(tx, null, { nombre: `Socia ${randomUUID()}`, email: emailUnico(), es_socia: true })).empresa.id;
      const noSocia = (await altaEmpresa(tx, null, { nombre: `NoSocia ${randomUUID()}`, email: emailUnico() })).empresa.id;
      await fn({ tx, userId: usuario.id, studentId: alumno.id, socia, noSocia });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('el alumno declara una empresa socia: queda asignada, pasa a trabajando, fija filled_at y se audita', async () => {
    await escenario(async ({ tx, userId, studentId, socia }) => {
      const ahora = new Date('2026-12-01T10:00:00Z');
      const f = await asignarEmpleo(tx, userId, { userId }, socia, ahora);
      expect(f).toMatchObject({ current_company_id: socia, estado_laboral: 'trabajando', filled_at: ahora });
      // La visibilidad no cambia: sigue oculta por defecto.
      expect(f!.privacy.current_company_id).toBe(false);

      const [log] = await tx`
        select id_usuario, datos_anteriores, datos_nuevos from "Audit_log"
        where tabla = 'Student' and id_registro = ${studentId} and operacion = 'UPDATE'`;
      expect(log.id_usuario).toBe(userId);
      expect(log.datos_anteriores).toMatchObject({ current_company_id: null, estado_laboral: null });
      expect(log.datos_nuevos).toMatchObject({ current_company_id: socia, estado_laboral: 'trabajando' });
    });
  });

  it('empresa no socia o inexistente → DatosNoValidosError y no cambia nada', async () => {
    await escenario(async ({ tx, userId, noSocia }) => {
      for (const id of [noSocia, randomUUID()]) {
        await expect(asignarEmpleo(tx, userId, { userId }, id)).rejects.toBeInstanceOf(DatosNoValidosError);
      }
      expect((await obtenerFicha(tx, userId))!.current_company_id).toBeNull();
    });
  });

  it('el admin asigna por id de alumno (sin tocar filled_at) y puede quitarlo con null', async () => {
    await escenario(async ({ tx, userId, studentId, socia }) => {
      const adminId = null;
      const f = await asignarEmpleo(tx, adminId, { studentId }, socia);
      expect(f).toMatchObject({ current_company_id: socia, estado_laboral: 'trabajando', filled_at: null });
      const g = await asignarEmpleo(tx, adminId, { studentId }, null);
      // Quitar la empresa no cambia el estado laboral (puede trabajar en una no socia).
      expect(g).toMatchObject({ current_company_id: null, estado_laboral: 'trabajando' });
      expect(await obtenerFicha(tx, userId)).toEqual(g);
      expect(await asignarEmpleo(tx, adminId, { studentId: randomUUID() }, null)).toBeNull();
    });
  });

  it('si la empresa deja de ser socia, el vínculo se mantiene', async () => {
    await escenario(async ({ tx, userId, socia }) => {
      await asignarEmpleo(tx, userId, { userId }, socia);
      await marcarSocia(tx, null, socia, false);
      expect((await obtenerFicha(tx, userId))!.current_company_id).toBe(socia);
    });
  });

  it('coherencia: pasar a "buscando" en la ficha vacía la empresa; otros cambios no la tocan', async () => {
    await escenario(async ({ tx, userId, socia }) => {
      await asignarEmpleo(tx, userId, { userId }, socia);
      expect((await actualizarFicha(tx, userId, userId, { bio: 'Hola' }))!.current_company_id).toBe(socia);
      const f = await actualizarFicha(tx, userId, userId, { estado_laboral: 'buscando' });
      expect(f).toMatchObject({ estado_laboral: 'buscando', current_company_id: null });
    });
  });

  it('listarEmpresasSocias devuelve solo socias, con id y nombre, ordenadas por nombre', async () => {
    await escenario(async ({ tx, socia, noSocia }) => {
      const lista = await listarEmpresasSocias(tx);
      expect(lista.map((e) => e.id)).toContain(socia);
      expect(lista.map((e) => e.id)).not.toContain(noSocia);
      for (const e of lista) expect(Object.keys(e).sort()).toEqual(['id', 'nombre']);
      const nombres = lista.map((e) => e.nombre);
      expect(nombres).toEqual([...nombres].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    });
  });
}, 30_000);
