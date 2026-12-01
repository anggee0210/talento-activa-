// Derecho al olvido (RGPD art. 17): no es un estado, es un BORRADO.
// Se elimina la cuenta del alumno y, en cascada (FKs on delete cascade), su ficha,
// proyectos, skills, idiomas, bookmarks, Reminder_state, sesiones y tokens.
// Audit_log conserva la traza (tabla, operación, fecha) pero se vacían los datos
// personales que guardaba de este alumno. La baja se audita sin datos personales.
import type { Sql } from './db.js';
import { registrarAuditoria } from './auditoria.js';
import { esUuid } from './validacion.js';
import { verificarPassword } from './password.js';
import type { AlumnoRef } from './empleo.js';

export class ContrasenaIncorrectaError extends Error {
  constructor() {
    super('Contraseña incorrecta');
    this.name = 'ContrasenaIncorrectaError';
  }
}

/** Borra al alumno y todos sus datos. false si no existe (o no es alumno). */
export async function borrarAlumno(sql: Sql, actorId: string | null, ref: AlumnoRef): Promise<boolean> {
  const porUsuario = 'userId' in ref;
  const id = porUsuario ? ref.userId : ref.studentId;
  if (!esUuid(id)) return false;

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [alumno] = await tx<{ id: string; user_id: string }[]>`
      select id, user_id from "Student"
      where ${porUsuario ? tx`user_id = ${id}` : tx`id = ${id}`} for update`;
    if (!alumno) return false;

    // 1) Borrado de la cuenta: la cascada se lleva el resto. Este DELETE espera a
    //    cualquier transacción concurrente que tocara filas del alumno (p. ej. editar
    //    un proyecto), así que su traza ya estará confirmada cuando se limpie.
    await tx`delete from "User" where id = ${alumno.user_id}`;

    // 2) Ahora sí: la auditoría deja de contener datos personales de este alumno.
    await tx`
      update "Audit_log" set datos_anteriores = null, datos_nuevos = null
      where id_registro in (${alumno.id}, ${alumno.user_id})
         or datos_anteriores->>'user_id' = ${alumno.user_id} or datos_nuevos->>'user_id' = ${alumno.user_id}
         or datos_anteriores->>'student_id' = ${alumno.id} or datos_nuevos->>'student_id' = ${alumno.id}`;

    // 3) Traza de la baja, sin datos personales. Si la pidió el propio alumno, su
    //    usuario ya no existe: el autor queda vacío (como haría la FK on delete set null).
    await registrarAuditoria(tx, {
      idUsuario: actorId === alumno.user_id ? null : actorId, tabla: 'Student', idRegistro: alumno.id,
      operacion: 'DELETE', datosNuevos: { motivo: 'derecho_al_olvido' },
    });
    return true;
  }) as boolean;
}

/** El propio alumno ejerce el derecho al olvido reconfirmando su contraseña. */
export async function borrarMiCuenta(sql: Sql, userId: string, password: string): Promise<boolean> {
  if (!esUuid(userId)) return false;
  const [u] = await sql<{ password_hash: string }[]>`select password_hash from "User" where id = ${userId}`;
  if (!u) return false;
  if (!(await verificarPassword(u.password_hash, password))) throw new ContrasenaIncorrectaError();
  return borrarAlumno(sql, userId, { userId });
}
