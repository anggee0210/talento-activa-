// Auditoría: cada mutación escribe en "Audit_log" desde la capa de aplicación.
// Llamar con la misma transacción (tx) que la mutación para que ambas sean atómicas.
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';

export type Operacion = 'INSERT' | 'UPDATE' | 'DELETE';
const OPERACIONES: readonly string[] = ['INSERT', 'UPDATE', 'DELETE'];

/** Campos que JAMÁS se auditan (hash de contraseña, contraseña, tokens). */
const CAMPOS_SENSIBLES = new Set(['password_hash', 'password', 'token', 'token_sha256']);

export interface EntradaAuditoria {
  idUsuario: string | null; // null si lo genera el sistema
  tabla: string;
  idRegistro: string | null;
  operacion: Operacion;
  datosAnteriores?: unknown;
  datosNuevos?: unknown;
}

/** Copia profunda sin los campos sensibles. null/undefined → null. */
export function sanitizarDatos(datos: unknown): unknown {
  if (datos === null || datos === undefined) return null;
  if (Array.isArray(datos)) return datos.map(sanitizarDatos);
  if (datos instanceof Date) return datos.toISOString();
  if (typeof datos === 'object') {
    const limpio: Record<string, unknown> = {};
    for (const [clave, valor] of Object.entries(datos)) {
      if (!CAMPOS_SENSIBLES.has(clave)) limpio[clave] = sanitizarDatos(valor);
    }
    return limpio;
  }
  return datos;
}

/** Inserta la entrada en "Audit_log" y devuelve su id. */
export async function registrarAuditoria(sql: Sql, e: EntradaAuditoria): Promise<string> {
  if (!OPERACIONES.includes(e.operacion)) throw new DatosNoValidosError('Operación de auditoría no válida');
  if (!e.tabla) throw new DatosNoValidosError('Falta la tabla auditada');

  const anteriores = sanitizarDatos(e.datosAnteriores);
  const nuevos = sanitizarDatos(e.datosNuevos);
  const [fila] = await sql`
    insert into "Audit_log" (id_usuario, tabla, id_registro, operacion, datos_anteriores, datos_nuevos)
    values (
      ${e.idUsuario}, ${e.tabla}, ${e.idRegistro}, ${e.operacion},
      ${anteriores === null ? null : sql.json(anteriores as never)},
      ${nuevos === null ? null : sql.json(nuevos as never)}
    )
    returning id`;
  return fila.id as string;
}
