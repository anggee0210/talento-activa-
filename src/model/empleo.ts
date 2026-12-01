// Empleo del alumno (Student.current_company_id). Reglas (decididas por la responsable):
// - Lo declara el alumno y el admin puede asignarlo, cambiarlo o quitarlo (auditado).
// - Solo se puede asignar una empresa SOCIA; si después deja de serlo, el vínculo se mantiene.
// - Asignar una empresa implica estado_laboral = 'trabajando'. Quitarla no cambia el estado
//   (puede trabajar en una no socia). Pasar a 'buscando' en la ficha la vacía (ver ficha.ts).
// - La visibilidad la decide siempre el alumno (privacy.current_company_id, oculta por defecto).
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';
import { COLUMNAS_FICHA, normalizar, type Ficha } from './ficha.js';

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esUuid = (v: unknown): v is string => typeof v === 'string' && FORMATO_UUID.test(v);

/** El alumno se identifica por su usuario (él mismo) o por el id de su ficha (admin). */
export type AlumnoRef = { userId: string } | { studentId: string };

export async function listarEmpresasSocias(sql: Sql): Promise<{ id: string; nombre: string }[]> {
  return await sql<{ id: string; nombre: string }[]>`
    select id, nombre from "Company" where es_socia order by nombre asc, id asc`;
}

/**
 * Asigna (uuid de empresa socia) o quita (null) el empleo. null si el alumno no existe.
 * filled_at solo se actualiza cuando es el propio alumno quien lo declara.
 */
export async function asignarEmpleo(
  sql: Sql,
  actorId: string | null,
  ref: AlumnoRef,
  companyId: string | null,
  ahora = new Date(),
): Promise<Ficha | null> {
  if (companyId !== null && !esUuid(companyId)) throw new DatosNoValidosError();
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

    if (companyId !== null) {
      // for share: que no deje de ser socia a mitad de la asignación.
      const [empresa] = await tx`select es_socia from "Company" where id = ${companyId} for share`;
      if (!empresa?.es_socia) throw new DatosNoValidosError('La empresa no es socia');
    }

    const nuevos: Record<string, unknown> = { current_company_id: companyId };
    if (companyId !== null) nuevos.estado_laboral = 'trabajando';
    if (actorId !== null && actorId === antes.user_id) nuevos.filled_at = ahora;

    const [despues] = await tx<Ficha[]>`
      update "Student" set ${tx(nuevos as never, Object.keys(nuevos) as never)}
      where id = ${antes.id}
      returning ${tx.unsafe(COLUMNAS_FICHA)}`;
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Student', idRegistro: antes.id, operacion: 'UPDATE',
      datosAnteriores: Object.fromEntries(Object.keys(nuevos).map((k) => [k, antes[k as keyof Ficha]])),
      datosNuevos: nuevos,
    });
    return normalizar(despues);
  }) as Ficha | null;
}
