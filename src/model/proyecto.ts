// Proyectos del alumno (Project). Solo el dueño los crea, edita y borra: la
// propiedad se comprueba en la propia consulta (join con Student.user_id).
// Las empresas solo los ven si el perfil es visible (activo y con consentimiento).
// La miniatura (thumbnail_url) no es editable aquí: llegará con la subida a Storage.
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';
import { esUuid, validarNombre } from './validacion.js';

export const MAX_PROYECTOS = 20;
const DESCRIPCION_MAX = 1000;
const URL_MAX = 300;

export interface Proyecto {
  id: string;
  student_id: string;
  titulo: string;
  descripcion: string | null;
  url: string;
  thumbnail_url: string | null;
  created_at: Date;
}

/** Lo que ve una empresa de un proyecto. */
export type ProyectoPublico = Pick<Proyecto, 'id' | 'titulo' | 'descripcion' | 'url' | 'thumbnail_url'>;

export class LimiteProyectosError extends Error {
  constructor() {
    super(`Has alcanzado el máximo de ${MAX_PROYECTOS} proyectos`);
    this.name = 'LimiteProyectosError';
  }
}

const COLUMNAS = 'id, student_id, titulo, descripcion, url, thumbnail_url, created_at';
const COLUMNAS_P = COLUMNAS.split(', ').map((c) => `p.${c}`).join(', '); // con alias de tabla
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function validarUrl(valor: unknown): string {
  if (typeof valor !== 'string') throw new DatosNoValidosError('URL no válida');
  const limpio = valor.trim();
  if (limpio.length === 0 || limpio.length > URL_MAX) throw new DatosNoValidosError('URL no válida');
  let u: URL;
  try {
    u = new URL(limpio);
  } catch {
    throw new DatosNoValidosError('URL no válida');
  }
  const host = u.hostname;
  // Solo https a un dominio público: sin credenciales, sin localhost ni IPs.
  if (u.protocol !== 'https:' || u.username || u.password || !host.includes('.') || IPV4.test(host) || host.startsWith('[')) {
    throw new DatosNoValidosError('URL no válida');
  }
  return limpio;
}

function validarDescripcion(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor !== 'string') throw new DatosNoValidosError('Descripción no válida');
  const limpio = valor.trim();
  if (limpio.length > DESCRIPCION_MAX) throw new DatosNoValidosError('Descripción no válida');
  return limpio || null;
}

const VALIDADORES: Record<string, (v: unknown) => unknown> = {
  titulo: (v) => validarNombre(v),
  descripcion: validarDescripcion,
  url: validarUrl,
};

/** Solo campos permitidos (lista propia, nunca heredada del prototipo). */
function validarCampos(datos: Record<string, unknown>): Record<string, unknown> {
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new DatosNoValidosError();
  const salida: Record<string, unknown> = {};
  for (const clave of Object.keys(datos)) {
    if (!Object.hasOwn(VALIDADORES, clave)) throw new DatosNoValidosError();
    salida[clave] = VALIDADORES[clave](datos[clave]);
  }
  return salida;
}

/** Crea un proyecto para el alumno `userId`. null si no tiene ficha. */
export async function crearProyecto(
  sql: Sql, actorId: string | null, userId: string, datos: Record<string, unknown>,
): Promise<Proyecto | null> {
  const campos = validarCampos(datos);
  if (!('titulo' in campos) || !('url' in campos)) throw new DatosNoValidosError();
  if (!esUuid(userId)) return null;

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    // for update sobre la ficha: el límite se cumple también con altas simultáneas.
    const [alumno] = await tx`select id from "Student" where user_id = ${userId} for update`;
    if (!alumno) return null;
    const [{ n }] = await tx`select count(*)::int as n from "Project" where student_id = ${alumno.id}`;
    if (n >= MAX_PROYECTOS) throw new LimiteProyectosError();

    const [p] = await tx<Proyecto[]>`
      -- clock_timestamp(): hora real de cada inserción (now() es fija en toda la
      -- transacción y empataría el orden de creación).
      insert into "Project" (student_id, titulo, descripcion, url, created_at)
      values (${alumno.id}, ${campos.titulo as string}, ${(campos.descripcion as string | null) ?? null}, ${campos.url as string}, clock_timestamp())
      returning ${tx.unsafe(COLUMNAS)}`;
    await registrarAuditoria(tx, { idUsuario: actorId, tabla: 'Project', idRegistro: p.id, operacion: 'INSERT', datosNuevos: p });
    return p;
  }) as Proyecto | null;
}

export async function listarMisProyectos(sql: Sql, userId: string): Promise<Proyecto[]> {
  if (!esUuid(userId)) return [];
  return await sql<Proyecto[]>`
    select ${sql.unsafe(COLUMNAS_P)}
    from "Project" p join "Student" s on s.id = p.student_id
    where s.user_id = ${userId}
    order by p.created_at asc, p.id asc`;
}

/** Edición parcial de un proyecto propio. null si no existe o no es suyo. */
export async function actualizarProyecto(
  sql: Sql, actorId: string | null, userId: string, proyectoId: string, cambios: Record<string, unknown>,
): Promise<Proyecto | null> {
  const campos = validarCampos(cambios);
  if (Object.keys(campos).length === 0) throw new DatosNoValidosError();
  if (!esUuid(userId) || !esUuid(proyectoId)) return null;

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [antes] = await tx<Proyecto[]>`
      select ${tx.unsafe(COLUMNAS_P)}
      from "Project" p join "Student" s on s.id = p.student_id
      where p.id = ${proyectoId} and s.user_id = ${userId}
      for update of p, s`;
    if (!antes) return null;
    const [despues] = await tx<Proyecto[]>`
      update "Project" set ${tx(campos as never, Object.keys(campos) as never)}
      where id = ${proyectoId} returning ${tx.unsafe(COLUMNAS)}`;
    // student_id en la traza: permite vaciarla si el alumno ejerce el derecho al olvido.
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Project', idRegistro: proyectoId, operacion: 'UPDATE',
      datosAnteriores: { ...Object.fromEntries(Object.keys(campos).map((k) => [k, antes[k as keyof Proyecto]])), student_id: antes.student_id },
      datosNuevos: { ...campos, student_id: antes.student_id },
    });
    return despues;
  }) as Proyecto | null;
}

/** Borra un proyecto propio. false si no existe o no es suyo. */
export async function borrarProyecto(sql: Sql, actorId: string | null, userId: string, proyectoId: string): Promise<boolean> {
  if (!esUuid(userId) || !esUuid(proyectoId)) return false;
  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    // Bloquea la ficha (como crear/editar): serializa con el derecho al olvido.
    const [duenio] = await tx`select 1 from "Student" where user_id = ${userId} for share`;
    if (!duenio) return false;
    const [borrado] = await tx<Proyecto[]>`
      delete from "Project" p using "Student" s
      where p.id = ${proyectoId} and s.id = p.student_id and s.user_id = ${userId}
      returning ${tx.unsafe(COLUMNAS_P)}`;
    if (!borrado) return false;
    await registrarAuditoria(tx, { idUsuario: actorId, tabla: 'Project', idRegistro: proyectoId, operacion: 'DELETE', datosAnteriores: borrado });
    return true;
  }) as boolean;
}

/** Proyectos de un perfil para empresas; null si el perfil no es visible. */
export async function listarProyectosVisibles(sql: Sql, studentId: string): Promise<ProyectoPublico[] | null> {
  if (!esUuid(studentId)) return null;
  const [visible] = await sql`
    select 1 from "Student" where id = ${studentId} and estado = 'activo' and consent_at is not null`;
  if (!visible) return null;
  return await sql<ProyectoPublico[]>`
    select id, titulo, descripcion, url, thumbnail_url from "Project"
    where student_id = ${studentId} order by created_at asc, id asc`;
}
