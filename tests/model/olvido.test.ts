import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { borrarAlumno, borrarMiCuenta, ContrasenaIncorrectaError } from '../../src/model/olvido.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { altaEmpresa } from '../../src/model/empresa.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { actualizarFicha } from '../../src/model/ficha.js';
import { activarPerfil } from '../../src/model/estado.js';
import { crearSesion } from '../../src/model/sesion.js';
import { hashPassword } from '../../src/model/password.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const PASSWORD = 'mi-contrasena-123';

describe('derecho al olvido: validación (sin red)', () => {
  it('ids no uuid → false/null sin consultar la BD', async () => {
    expect(await borrarAlumno(sqlFalso, null, { studentId: 'x' })).toBe(false);
    expect(await borrarAlumno(sqlFalso, null, { userId: 'x' })).toBe(false);
    expect(await borrarMiCuenta(sqlFalso, 'x', PASSWORD)).toBe(false);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('derecho al olvido contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { tx: Sql; userId: string; studentId: string; email: string; companyId: string; edicion: string };
  /** Alumno con ficha rellena, perfil activo, sesión, skill, idioma, proyecto, bookmark y recordatorio. */
  async function alumnoCompleto(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const edicion = (await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 })).id;
      const email = emailUnico();
      const { usuario, alumno } = await altaAlumno(tx, null, { email, nombre: 'Ana Pérez', edition_id: edicion });
      await tx`update "User" set password_hash = ${await hashPassword(PASSWORD)}, email_verified = true where id = ${usuario.id}`;
      await actualizarFicha(tx, usuario.id, usuario.id, { bio: 'Bio personal', ubicacion: 'Girona' });
      await activarPerfil(tx, usuario.id, true);
      await crearSesion(tx, usuario.id);
      const [skill] = await tx`insert into "Skill" (nombre) values (${`skill-${randomUUID()}`}) returning id`;
      await tx`insert into "Skill_student_rel" (skill_id, student_id, nivel) values (${skill.id}, ${alumno.id}, 'medio')`;
      const [idioma] = await tx`insert into "Language" (nombre) values (${`idioma-${randomUUID()}`}) returning id`;
      await tx`insert into "Language_student_rel" (language_id, student_id, nivel) values (${idioma.id}, ${alumno.id}, 'B2')`;
      await tx`insert into "Project" (student_id, titulo, url) values (${alumno.id}, 'Mi proyecto', 'https://github.com/ana/p')`;
      const companyId = (await altaEmpresa(tx, null, { nombre: `Acme ${randomUUID()}`, email: emailUnico(), es_socia: true })).empresa.id;
      await tx`insert into "Company_student_rel" (company_id, student_id) values (${companyId}, ${alumno.id})`;
      await tx`insert into "Reminder_state" (student_id) values (${alumno.id})`;
      await fn({ tx, userId: usuario.id, studentId: alumno.id, email, companyId, edicion });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  async function quedaAlgo(tx: Sql, c: Ctx) {
    const cuenta = async (q: PromiseLike<readonly unknown[]>) => (await q).length;
    return {
      user: await cuenta(tx`select 1 from "User" where id = ${c.userId}`),
      student: await cuenta(tx`select 1 from "Student" where id = ${c.studentId}`),
      session: await cuenta(tx`select 1 from "Session" where user_id = ${c.userId}`),
      token: await cuenta(tx`select 1 from "Email_verification_token" where user_id = ${c.userId}`),
      skills: await cuenta(tx`select 1 from "Skill_student_rel" where student_id = ${c.studentId}`),
      idiomas: await cuenta(tx`select 1 from "Language_student_rel" where student_id = ${c.studentId}`),
      proyectos: await cuenta(tx`select 1 from "Project" where student_id = ${c.studentId}`),
      bookmarks: await cuenta(tx`select 1 from "Company_student_rel" where student_id = ${c.studentId}`),
      recordatorio: await cuenta(tx`select 1 from "Reminder_state" where student_id = ${c.studentId}`),
    };
  }
  const NADA = { user: 0, student: 0, session: 0, token: 0, skills: 0, idiomas: 0, proyectos: 0, bookmarks: 0, recordatorio: 0 };

  it('borrarAlumno (admin) elimina cuenta, ficha y todo lo vinculado; la edición y la empresa siguen', async () => {
    await alumnoCompleto(async (c) => {
      expect(await borrarAlumno(c.tx, null, { studentId: c.studentId })).toBe(true);
      expect(await quedaAlgo(c.tx, c)).toEqual(NADA);
      expect(await c.tx`select 1 from "Edition" where id = ${c.edicion}`).toHaveLength(1);
      expect(await c.tx`select 1 from "Company" where id = ${c.companyId}`).toHaveLength(1);
      // El email queda libre: se puede volver a invitar.
      expect(await c.tx`select 1 from "User" where lower(email) = lower(${c.email})`).toHaveLength(0);
    });
  });

  it('la auditoría conserva la traza pero ya no contiene datos personales del alumno', async () => {
    await alumnoCompleto(async (c) => {
      const antes = await c.tx`
        select count(*)::int as n from "Audit_log" where id_registro in (${c.userId}, ${c.studentId})`;
      expect(antes[0].n).toBeGreaterThan(0);

      await borrarAlumno(c.tx, null, { studentId: c.studentId });

      const despues = await c.tx`
        select tabla, operacion, datos_anteriores, datos_nuevos from "Audit_log"
        where id_registro in (${c.userId}, ${c.studentId})
           or datos_anteriores->>'user_id' = ${c.userId} or datos_nuevos->>'user_id' = ${c.userId}
           or datos_anteriores->>'student_id' = ${c.studentId} or datos_nuevos->>'student_id' = ${c.studentId}`;
      expect(despues.length).toBeGreaterThan(antes[0].n); // traza conservada + la propia baja
      const texto = JSON.stringify(despues);
      for (const dato of [c.email, 'Ana Pérez', 'Bio personal', 'Girona']) expect(texto).not.toContain(dato);

      const baja = despues.find((l) => l.tabla === 'Student' && l.operacion === 'DELETE');
      expect(baja).toBeDefined();
      expect(baja!.datos_anteriores).toBeNull();
      expect(baja!.datos_nuevos).toEqual({ motivo: 'derecho_al_olvido' });
    });
  });

  it('borrarMiCuenta: con la contraseña correcta borra todo; con otra lanza error y no borra nada', async () => {
    await alumnoCompleto(async (c) => {
      await expect(borrarMiCuenta(c.tx, c.userId, 'otra-contrasena-123')).rejects.toBeInstanceOf(ContrasenaIncorrectaError);
      expect((await quedaAlgo(c.tx, c)).student).toBe(1);
      expect(await borrarMiCuenta(c.tx, c.userId, PASSWORD)).toBe(true);
      expect(await quedaAlgo(c.tx, c)).toEqual(NADA);
    });
  });

  it('inexistente → false; un usuario que no es alumno no se borra por esta vía', async () => {
    await alumnoCompleto(async (c) => {
      expect(await borrarAlumno(c.tx, null, { studentId: randomUUID() })).toBe(false);
      const [socio] = await c.tx`select user_id from "Company_user_rel" where company_id = ${c.companyId}`;
      expect(await borrarAlumno(c.tx, null, { userId: socio.user_id })).toBe(false);
      expect(await c.tx`select 1 from "User" where id = ${socio.user_id}`).toHaveLength(1);
    });
  });
}, 30_000);
