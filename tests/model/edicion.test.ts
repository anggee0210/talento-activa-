import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import {
  crearEdicion,
  listarEdiciones,
  buscarEdicionPorId,
  cerrarEdicion,
  EdicionYaCerradaError,
} from '../../src/model/edicion.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const VALIDA = { nombre: 'Edición primavera', anio: 2026 };

describe('crearEdicion: validación (sin red)', () => {
  it('rechaza nombres vacíos, no texto o de más de 120 caracteres', async () => {
    for (const nombre of ['', '   ', undefined, 42, 'x'.repeat(121)]) {
      await expect(crearEdicion(sqlFalso, null, { ...VALIDA, nombre: nombre as string }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('rechaza años no enteros o fuera de 2000–2100', async () => {
    for (const anio of [1999, 2101, 2026.5, '2026', undefined, NaN]) {
      await expect(crearEdicion(sqlFalso, null, { ...VALIDA, anio: anio as number }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('rechaza fechas que no son YYYY-MM-DD o no existen en el calendario', async () => {
    for (const f of ['2026-13-01', '2026-02-30', '01/02/2026', '2026-1-1', 20260101, '2026-01-01T00:00:00Z']) {
      await expect(crearEdicion(sqlFalso, null, { ...VALIDA, fecha_inicio: f as string }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
      await expect(crearEdicion(sqlFalso, null, { ...VALIDA, fecha_fin: f as string }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('rechaza fecha_fin anterior a fecha_inicio', async () => {
    await expect(crearEdicion(sqlFalso, null, { ...VALIDA, fecha_inicio: '2026-06-01', fecha_fin: '2026-05-31' }))
      .rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

describe('buscar/cerrar con id no uuid (sin red)', () => {
  it('buscarEdicionPorId y cerrarEdicion devuelven null sin consultar la BD', async () => {
    expect(await buscarEdicionPorId(sqlFalso, 'no-es-uuid')).toBeNull();
    expect(await cerrarEdicion(sqlFalso, null, 'no-es-uuid')).toBeNull();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('modelo Edition contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  // Todo dentro de una transacción revertida: no deja ediciones ni auditoría.
  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(
      sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('crea la edición abierta, con nombre recortado y fechas como YYYY-MM-DD, y audita el INSERT', async () => {
    await enTransaccion(async (tx) => {
      const nombre = `Edición ${randomUUID()}`;
      const e = await crearEdicion(tx, null, { nombre: `  ${nombre}  `, anio: 2026, fecha_inicio: '2026-02-01', fecha_fin: '2026-06-30' });
      expect(e).toEqual({ id: expect.any(String), nombre, anio: 2026, fecha_inicio: '2026-02-01', fecha_fin: '2026-06-30', estado: 'abierta' });

      const [log] = await tx`select * from "Audit_log" where tabla = 'Edition' and id_registro = ${e.id}`;
      expect(log.operacion).toBe('INSERT');
      expect(log.datos_anteriores).toBeNull();
      expect(log.datos_nuevos).toMatchObject({ nombre, estado: 'abierta' });
    });
  });

  it('las fechas son opcionales (null)', async () => {
    await enTransaccion(async (tx) => {
      const e = await crearEdicion(tx, null, VALIDA);
      expect(e.fecha_inicio).toBeNull();
      expect(e.fecha_fin).toBeNull();
    });
  });

  it('buscarEdicionPorId devuelve la edición o null si no existe', async () => {
    await enTransaccion(async (tx) => {
      const e = await crearEdicion(tx, null, VALIDA);
      expect(await buscarEdicionPorId(tx, e.id)).toEqual(e);
      expect(await buscarEdicionPorId(tx, randomUUID())).toBeNull();
    });
  });

  it('listarEdiciones ordena por año descendente y luego por nombre', async () => {
    await enTransaccion(async (tx) => {
      const marca = randomUUID();
      const b = await crearEdicion(tx, null, { nombre: `B ${marca}`, anio: 2025 });
      const a = await crearEdicion(tx, null, { nombre: `A ${marca}`, anio: 2025 });
      const c = await crearEdicion(tx, null, { nombre: `C ${marca}`, anio: 2026 });
      const ids = (await listarEdiciones(tx)).map((e) => e.id).filter((id) => [a.id, b.id, c.id].includes(id));
      expect(ids).toEqual([c.id, a.id, b.id]);
    });
  });

  it('cerrarEdicion la pasa a cerrada y audita el UPDATE con antes/después', async () => {
    await enTransaccion(async (tx) => {
      const e = await crearEdicion(tx, null, VALIDA);
      const cerrada = await cerrarEdicion(tx, null, e.id);
      expect(cerrada).toEqual({ ...e, estado: 'cerrada' });

      const [log] = await tx`
        select * from "Audit_log" where tabla = 'Edition' and id_registro = ${e.id} and operacion = 'UPDATE'`;
      expect(log.datos_anteriores).toMatchObject({ estado: 'abierta' });
      expect(log.datos_nuevos).toMatchObject({ estado: 'cerrada' });
    });
  });

  it('cerrar una edición ya cerrada → EdicionYaCerradaError (sin nueva auditoría)', async () => {
    await enTransaccion(async (tx) => {
      const e = await crearEdicion(tx, null, VALIDA);
      await cerrarEdicion(tx, null, e.id);
      await expect(cerrarEdicion(tx, null, e.id)).rejects.toBeInstanceOf(EdicionYaCerradaError);
      const logs = await tx`select 1 from "Audit_log" where id_registro = ${e.id} and operacion = 'UPDATE'`;
      expect(logs).toHaveLength(1);
    });
  });

  it('cerrar una edición inexistente → null', async () => {
    await enTransaccion(async (tx) => {
      expect(await cerrarEdicion(tx, null, randomUUID())).toBeNull();
    });
  });
});
