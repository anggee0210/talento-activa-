import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { activarPerfil, inactivarPerfil } from '../../src/model/estado.js';
import { listarPerfilesVisibles, obtenerPerfilVisible } from '../../src/model/perfiles.js';
import { actualizarFicha, obtenerFicha } from '../../src/model/ficha.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('estado: validación (sin red)', () => {
  it('activar sin consentimiento explícito (true) → DatosNoValidosError', async () => {
    for (const c of [false, undefined, 'true', 1, null]) {
      await expect(activarPerfil(sqlFalso, randomUUID(), c as boolean)).rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('ids no uuid → null sin consultar la BD', async () => {
    expect(await activarPerfil(sqlFalso, 'x', true)).toBeNull();
    expect(await inactivarPerfil(sqlFalso, null, { studentId: 'x' })).toBeNull();
    expect(await obtenerPerfilVisible(sqlFalso, 'x')).toBeNull();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('estado activo/inactivo y visibilidad para empresas contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { tx: Sql; userId: string; studentId: string };
  async function conAlumno(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario, alumno } = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      await fn({ tx, userId: usuario.id, studentId: alumno.id });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('el alumno activa con consentimiento: estado activo, consent_at registrado y auditado', async () => {
    await conAlumno(async ({ tx, userId, studentId }) => {
      const ahora = new Date('2026-12-01T10:00:00Z');
      const f = await activarPerfil(tx, userId, true, ahora);
      expect(f).toMatchObject({ estado: 'activo', consent_at: ahora });
      const [log] = await tx`
        select id_usuario, datos_anteriores, datos_nuevos from "Audit_log"
        where tabla = 'Student' and id_registro = ${studentId} and operacion = 'UPDATE'`;
      expect(log.id_usuario).toBe(userId);
      expect(log.datos_anteriores).toMatchObject({ estado: 'inactivo', consent_at: null });
      expect(log.datos_nuevos).toMatchObject({ estado: 'activo', consent_at: ahora.toISOString() });
    });
  });

  it('inactivar (alumno o admin) oculta el perfil; conserva los datos y el consentimiento; repetirlo no audita de nuevo', async () => {
    await conAlumno(async ({ tx, userId, studentId }) => {
      await actualizarFicha(tx, userId, userId, { bio: 'Hola', privacy: { bio: true } });
      await activarPerfil(tx, userId, true);
      const f = await inactivarPerfil(tx, null, { studentId });
      expect(f).toMatchObject({ estado: 'inactivo', bio: 'Hola', consent_at: expect.any(Date) });
      await inactivarPerfil(tx, userId, { userId });
      const logs = await tx`
        select 1 from "Audit_log" where tabla = 'Student' and id_registro = ${studentId}
          and operacion = 'UPDATE' and datos_nuevos->>'estado' = 'inactivo'`;
      expect(logs).toHaveLength(1);
    });
  });

  it('alumno inexistente → null', async () => {
    await conAlumno(async ({ tx }) => {
      expect(await activarPerfil(tx, randomUUID(), true)).toBeNull();
      expect(await inactivarPerfil(tx, null, { studentId: randomUUID() })).toBeNull();
    });
  });

  it('enforcement: las empresas solo ven perfiles activos con consentimiento, y solo los campos visibles', async () => {
    await conAlumno(async ({ tx, userId, studentId }) => {
      await actualizarFicha(tx, userId, userId, { bio: 'Hola', ubicacion: 'Girona', privacy: { bio: true } });
      const ids = async () => (await listarPerfilesVisibles(tx)).map((p) => p.id);

      // Recién dado de alta: inactivo → invisible.
      expect(await ids()).not.toContain(studentId);
      expect(await obtenerPerfilVisible(tx, studentId)).toBeNull();

      await activarPerfil(tx, userId, true);
      expect(await ids()).toContain(studentId);
      const p = await obtenerPerfilVisible(tx, studentId);
      expect(p).toEqual({ id: studentId, nombre: 'Ana', edition_id: expect.any(String), bio: 'Hola' });
      expect(p).not.toHaveProperty('ubicacion');

      await inactivarPerfil(tx, null, { studentId });
      expect(await ids()).not.toContain(studentId);
      expect(await obtenerPerfilVisible(tx, studentId)).toBeNull();
    });
  });

  it('enforcement: activo sin consentimiento registrado (dato inconsistente) sigue invisible', async () => {
    await conAlumno(async ({ tx, studentId, userId }) => {
      await tx`update "Student" set estado = 'activo', consent_at = null where id = ${studentId}`;
      expect((await obtenerFicha(tx, userId))!.estado).toBe('activo');
      expect(await obtenerPerfilVisible(tx, studentId)).toBeNull();
      expect((await listarPerfilesVisibles(tx)).map((p) => p.id)).not.toContain(studentId);
    });
  });
}, 30_000);
