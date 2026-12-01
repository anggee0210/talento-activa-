// Perfiles visibles para empresas. Enforcement de privacidad en dos capas:
// 1) la CONSULTA solo devuelve alumnos activos y con consentimiento registrado
//    (un inactivo nunca sale de la BD hacia una vista de empresa);
// 2) proyectarParaEmpresa deja solo el nombre y los campos marcados visibles.
import type { Sql } from './db.js';
import { esUuid } from './validacion.js';
import { COLUMNAS_FICHA, normalizar, proyectarParaEmpresa, type Ficha, type FichaEmpresa } from './ficha.js';

export async function listarPerfilesVisibles(sql: Sql): Promise<FichaEmpresa[]> {
  const filas = await sql<Ficha[]>`
    select ${sql.unsafe(COLUMNAS_FICHA)} from "Student"
    where estado = 'activo' and consent_at is not null
    order by nombre asc, id asc`;
  return filas.map((f) => proyectarParaEmpresa(normalizar(f)));
}

/** null si no existe, está inactivo o no consintió (indistinguibles para la empresa). */
export async function obtenerPerfilVisible(sql: Sql, studentId: string): Promise<FichaEmpresa | null> {
  if (!esUuid(studentId)) return null;
  const [f] = await sql<Ficha[]>`
    select ${sql.unsafe(COLUMNAS_FICHA)} from "Student"
    where id = ${studentId} and estado = 'activo' and consent_at is not null`;
  return f ? proyectarParaEmpresa(normalizar(f)) : null;
}
