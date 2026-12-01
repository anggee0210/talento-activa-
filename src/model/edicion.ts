// Modelo Edition: ediciones de la formación. El admin las crea (abiertas) y las cierra.
// Cada mutación se audita en la misma transacción.
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';

export type EstadoEdicion = 'abierta' | 'cerrada';

export interface Edicion {
  id: string;
  nombre: string;
  anio: number;
  fecha_inicio: string | null; // YYYY-MM-DD
  fecha_fin: string | null; // YYYY-MM-DD
  estado: EstadoEdicion;
}

export interface DatosNuevaEdicion {
  nombre: string;
  anio: number;
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
}

export class EdicionYaCerradaError extends Error {
  constructor() {
    super('La edición ya está cerrada');
    this.name = 'EdicionYaCerradaError';
  }
}

const NOMBRE_MAX = 120;
const ANIO_MIN = 2000;
const ANIO_MAX = 2100;
const FORMATO_FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Las fechas salen como texto YYYY-MM-DD (sin desfases de zona horaria al pasar por Date).
const COLUMNAS = 'id, nombre, anio, fecha_inicio::text as fecha_inicio, fecha_fin::text as fecha_fin, estado';

function validarNombre(nombre: unknown): string {
  if (typeof nombre !== 'string') throw new DatosNoValidosError('Nombre no válido');
  const limpio = nombre.trim();
  if (limpio.length === 0 || limpio.length > NOMBRE_MAX) throw new DatosNoValidosError('Nombre no válido');
  return limpio;
}

function validarAnio(anio: unknown): number {
  if (typeof anio !== 'number' || !Number.isInteger(anio) || anio < ANIO_MIN || anio > ANIO_MAX) {
    throw new DatosNoValidosError('Año no válido');
  }
  return anio;
}

/** null/undefined → null; si no, una fecha real del calendario en formato YYYY-MM-DD. */
function validarFecha(fecha: unknown): string | null {
  if (fecha === null || fecha === undefined) return null;
  const m = typeof fecha === 'string' ? FORMATO_FECHA.exec(fecha) : null;
  if (!m) throw new DatosNoValidosError('Fecha no válida');
  const [a, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, mes - 1, dia));
  if (d.getUTCFullYear() !== a || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) {
    throw new DatosNoValidosError('Fecha no válida');
  }
  return fecha as string;
}

export async function crearEdicion(sql: Sql, actorId: string | null, datos: DatosNuevaEdicion): Promise<Edicion> {
  const nombre = validarNombre(datos.nombre);
  const anio = validarAnio(datos.anio);
  const fechaInicio = validarFecha(datos.fecha_inicio);
  const fechaFin = validarFecha(datos.fecha_fin);
  // Comparación lexicográfica válida para YYYY-MM-DD.
  if (fechaInicio && fechaFin && fechaFin < fechaInicio) {
    throw new DatosNoValidosError('La fecha de fin es anterior a la de inicio');
  }

  return await sql.begin(async (tx) => {
    const [e] = await tx<Edicion[]>`
      insert into "Edition" (nombre, anio, fecha_inicio, fecha_fin, estado)
      values (${nombre}, ${anio}, ${fechaInicio}, ${fechaFin}, 'abierta')
      returning ${tx.unsafe(COLUMNAS)}`;
    await registrarAuditoria(tx as unknown as Sql, {
      idUsuario: actorId, tabla: 'Edition', idRegistro: e.id, operacion: 'INSERT', datosNuevos: e,
    });
    return e;
  }) as Edicion;
}

export async function listarEdiciones(sql: Sql): Promise<Edicion[]> {
  return await sql<Edicion[]>`
    select ${sql.unsafe(COLUMNAS)} from "Edition" order by anio desc, nombre asc, id asc`;
}

export async function buscarEdicionPorId(sql: Sql, id: string): Promise<Edicion | null> {
  if (typeof id !== 'string' || !FORMATO_UUID.test(id)) return null;
  const [e] = await sql<Edicion[]>`select ${sql.unsafe(COLUMNAS)} from "Edition" where id = ${id}`;
  return e ?? null;
}

/** Cierra la edición. null si no existe; EdicionYaCerradaError si ya estaba cerrada. */
export async function cerrarEdicion(sql: Sql, actorId: string | null, id: string): Promise<Edicion | null> {
  if (typeof id !== 'string' || !FORMATO_UUID.test(id)) return null;
  return await sql.begin(async (tx) => {
    // for update: dos cierres simultáneos no auditan dos veces.
    const [antes] = await tx<Edicion[]>`
      select ${tx.unsafe(COLUMNAS)} from "Edition" where id = ${id} for update`;
    if (!antes) return null;
    if (antes.estado === 'cerrada') throw new EdicionYaCerradaError();
    const [despues] = await tx<Edicion[]>`
      update "Edition" set estado = 'cerrada' where id = ${id}
      returning ${tx.unsafe(COLUMNAS)}`;
    await registrarAuditoria(tx as unknown as Sql, {
      idUsuario: actorId, tabla: 'Edition', idRegistro: id, operacion: 'UPDATE',
      datosAnteriores: antes, datosNuevos: despues,
    });
    return despues;
  }) as Edicion | null;
}
