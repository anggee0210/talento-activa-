// Estado del perfil del alumno (Student.estado):
// - activo: consultable por empresas. Solo lo activa el PROPIO alumno y con
//   consentimiento explícito (RGPD); se registra consent_at.
// - inactivo: los datos siguen en el sistema pero ocultos a empresas. Lo pone
//   el alumno o un admin. Se conserva consent_at (histórico del consentimiento).
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';
import { esUuid } from './validacion.js';
import { COLUMNAS_FICHA, normalizar, type Ficha } from './ficha.js';
import type { AlumnoRef } from './empleo.js';

async function cambiar(
  sql: Sql,
  actorId: string | null,
  ref: AlumnoRef,
  cambios: (antes: Ficha) => Record<string, unknown> | null,
): Promise<Ficha | null> {
  const porUsuario = 'userId' in ref;
  const id = porUsuario ? ref.userId : ref.studentId;
  if (!esUuid(id)) return null;

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [fila] = await tx<Ficha[]>`
      select ${tx.unsafe(COLUMNAS_FICHA)} from "Student"
      where ${porUsuario ? tx`user_id = ${id}` : tx`id = ${id}`} for update`;
    if (!fila) return null;
    const antes = normalizar(fila);
    const nuevos = cambios(antes);
    if (!nuevos) return antes; // sin cambios: nada que guardar ni auditar

    const [despues] = await tx<Ficha[]>`
      update "Student" set ${tx(nuevos as never, Object.keys(nuevos) as never)}
      where id = ${antes.id} returning ${tx.unsafe(COLUMNAS_FICHA)}`;
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Student', idRegistro: antes.id, operacion: 'UPDATE',
      datosAnteriores: Object.fromEntries(Object.keys(nuevos).map((k) => [k, antes[k as keyof Ficha]])),
      datosNuevos: nuevos,
    });
    return normalizar(despues);
  }) as Ficha | null;
}

/** El propio alumno publica su perfil. Exige consentimiento === true. null si no tiene ficha. */
export async function activarPerfil(sql: Sql, userId: string, consentimiento: boolean, ahora = new Date()): Promise<Ficha | null> {
  if (consentimiento !== true) throw new DatosNoValidosError('Hace falta el consentimiento explícito');
  return cambiar(sql, userId, { userId }, () => ({ estado: 'activo', consent_at: ahora }));
}

/** El alumno (por userId) o un admin (por studentId) oculta el perfil. Idempotente. */
export async function inactivarPerfil(sql: Sql, actorId: string | null, ref: AlumnoRef): Promise<Ficha | null> {
  return cambiar(sql, actorId, ref, (antes) => (antes.estado === 'inactivo' ? null : { estado: 'inactivo' }));
}
