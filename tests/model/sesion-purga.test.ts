import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion, resolverSesion } from '../../src/model/sesion.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const DIA = 24 * 60 * 60 * 1000;
const AHORA = new Date('2026-11-26T10:00:00.000Z');

describe('crearSesion: validación (sin red)', () => {
  it('userId que no es uuid → DatosNoValidosError sin consultar la BD', async () => {
    const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
    await expect(crearSesion(sqlFalso, 'no-es-uuid', AHORA)).rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('purga y concurrencia de sesiones', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('la purga por caducidad se audita como acción del sistema (id_usuario null)', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const u = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ALUMNO' });
      const { token } = await crearSesion(tx, u.id, AHORA);
      expect(await resolverSesion(tx, token, new Date(AHORA.getTime() + 31 * DIA))).toBeNull();
      const logs = await tx`
        select id_usuario from "Audit_log"
        where tabla = 'Session' and operacion = 'DELETE' and datos_anteriores->>'user_id' = ${u.id}`;
      expect(logs).toHaveLength(1);
      expect(logs[0].id_usuario).toBeNull();
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });

  it('dos resoluciones simultáneas renuevan una sola vez', async () => {
    // Necesita dos conexiones reales: se crea y limpia fuera de una transacción.
    const u = await crearUsuario(sql, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'ALUMNO' });
    try {
      const { token } = await crearSesion(sql, u.id, AHORA);
      const momento = new Date(AHORA.getTime() + 16 * DIA);
      const [a, b] = await Promise.all([resolverSesion(sql, token, momento), resolverSesion(sql, token, momento)]);
      expect([a?.renovada, b?.renovada].sort()).toEqual([false, true]);
      const updates = await sql`
        select 1 from "Audit_log"
        where tabla = 'Session' and operacion = 'UPDATE' and datos_nuevos->>'user_id' = ${u.id}`;
      expect(updates).toHaveLength(1);
    } finally {
      await sql`delete from "Audit_log" where datos_nuevos->>'user_id' = ${u.id} or datos_anteriores->>'user_id' = ${u.id} or id_registro = ${u.id}`;
      await sql`delete from "User" where id = ${u.id}`; // cascada: borra la sesión
    }
  });
});
