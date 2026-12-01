// Ficha del alumno (Student): lectura y edición por el propio alumno, y privacidad por campo.
// Privacidad por defecto (decisión de la responsable): un campo solo es visible para
// empresas si el alumno lo marca visible en `privacy`; el nombre siempre es visible.
// (El estado activo/inactivo y el consentimiento se gestionan aparte.)
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';

export const CAMPOS_PRIVADOS = [
  'foto_url', 'bio', 'ubicacion', 'disponibilidad_traslado', 'modalidad',
  'estado_laboral', 'cv_url', 'linkedin', 'github',
  'current_company_id', // empleo: la empresa (socia) donde trabaja
] as const;
export type CampoPrivado = (typeof CAMPOS_PRIVADOS)[number];

export type Modalidad = 'remoto' | 'presencial' | 'hibrido';
export type EstadoLaboral = 'buscando' | 'trabajando';

export interface Ficha {
  id: string;
  user_id: string;
  edition_id: string;
  nombre: string;
  foto_url: string | null;
  bio: string | null;
  ubicacion: string | null;
  disponibilidad_traslado: boolean;
  modalidad: Modalidad | null;
  estado_laboral: EstadoLaboral | null;
  cv_url: string | null;
  linkedin: string | null;
  github: string | null;
  current_company_id: string | null; // el alumno decide su visibilidad, no su valor
  estado: 'activo' | 'inactivo';
  privacy: Record<CampoPrivado, boolean>;
  consent_at: Date | null;
  filled_at: Date | null;
  created_at: Date;
}

/** Lo que una empresa puede ver de la ficha: id, nombre, edición y los campos visibles. */
export type FichaEmpresa = Pick<Ficha, 'id' | 'nombre' | 'edition_id'> & Partial<Pick<Ficha, CampoPrivado>>;

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const COLUMNAS_FICHA = `id, user_id, edition_id, nombre, foto_url, bio, ubicacion, disponibilidad_traslado,
  modalidad, estado_laboral, cv_url, linkedin, github, current_company_id, estado, privacy, consent_at, filled_at, created_at`;

const MODALIDADES: readonly string[] = ['remoto', 'presencial', 'hibrido'];
const ESTADOS_LABORALES: readonly string[] = ['buscando', 'trabajando'];
const URL_MAX = 300;

/** privacy guardado → todos los campos con booleano (lo no configurado = oculto). */
function normalizarPrivacy(guardado: unknown): Record<CampoPrivado, boolean> {
  const p = (guardado && typeof guardado === 'object' ? guardado : {}) as Record<string, unknown>;
  return Object.fromEntries(CAMPOS_PRIVADOS.map((c) => [c, p[c] === true])) as Record<CampoPrivado, boolean>;
}

/** Uso interno del modelo (empleo.ts): fila de "Student" → Ficha con privacy completa. */
export const normalizar = (fila: Ficha): Ficha => ({ ...fila, privacy: normalizarPrivacy(fila.privacy) });

export function proyectarParaEmpresa(f: Ficha): FichaEmpresa {
  const p: FichaEmpresa = { id: f.id, nombre: f.nombre, edition_id: f.edition_id };
  for (const c of CAMPOS_PRIVADOS) {
    if (f.privacy[c] === true) (p as Record<string, unknown>)[c] = f[c];
  }
  return p;
}

// ---- Validación de los cambios que puede hacer el alumno ----

function texto(valor: unknown, max: number, obligatorio = false): string | null {
  if (valor === null && !obligatorio) return null;
  if (typeof valor !== 'string') throw new DatosNoValidosError();
  const limpio = valor.trim();
  if (limpio.length > max) throw new DatosNoValidosError();
  if (limpio.length === 0) {
    if (obligatorio) throw new DatosNoValidosError();
    return null;
  }
  return limpio;
}

function enumerado(valor: unknown, permitidos: readonly string[]): string | null {
  if (valor === null) return null;
  if (typeof valor !== 'string' || !permitidos.includes(valor)) throw new DatosNoValidosError();
  return valor;
}

/** URL https de un dominio concreto (o sus subdominios). Evita enlaces a otros sitios. */
function urlDe(dominio: string) {
  return (valor: unknown): string | null => {
    const limpio = texto(valor, URL_MAX);
    if (limpio === null) return null;
    let u: URL;
    try {
      u = new URL(limpio);
    } catch {
      throw new DatosNoValidosError();
    }
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password || (host !== dominio && !host.endsWith(`.${dominio}`))) {
      throw new DatosNoValidosError();
    }
    return limpio;
  };
}

const VALIDADORES: Record<string, (v: unknown) => unknown> = {
  nombre: (v) => texto(v, 120, true),
  bio: (v) => texto(v, 2000),
  ubicacion: (v) => texto(v, 120),
  disponibilidad_traslado: (v) => {
    if (typeof v !== 'boolean') throw new DatosNoValidosError();
    return v;
  },
  modalidad: (v) => enumerado(v, MODALIDADES),
  estado_laboral: (v) => enumerado(v, ESTADOS_LABORALES),
  linkedin: urlDe('linkedin.com'),
  github: urlDe('github.com'),
};

function validarPrivacy(valor: unknown): Partial<Record<CampoPrivado, boolean>> {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new DatosNoValidosError();
  const salida: Partial<Record<CampoPrivado, boolean>> = {};
  for (const [campo, visible] of Object.entries(valor)) {
    if (!(CAMPOS_PRIVADOS as readonly string[]).includes(campo) || typeof visible !== 'boolean') {
      throw new DatosNoValidosError();
    }
    salida[campo as CampoPrivado] = visible;
  }
  return salida;
}

// ---- Acceso a datos ----

export async function obtenerFicha(sql: Sql, userId: string): Promise<Ficha | null> {
  if (typeof userId !== 'string' || !FORMATO_UUID.test(userId)) return null;
  const [f] = await sql<Ficha[]>`select ${sql.unsafe(COLUMNAS_FICHA)} from "Student" where user_id = ${userId}`;
  return f ? normalizar(f) : null;
}

/**
 * Edición parcial de la ficha del alumno `userId` (actorId = quien edita).
 * Cualquier campo no editable o no válido → DatosNoValidosError (nada se guarda).
 * null si el usuario no tiene ficha.
 */
export async function actualizarFicha(
  sql: Sql,
  actorId: string | null,
  userId: string,
  cambios: Record<string, unknown>,
  ahora = new Date(),
): Promise<Ficha | null> {
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) throw new DatosNoValidosError();
  const claves = Object.keys(cambios);
  if (claves.length === 0) throw new DatosNoValidosError();

  const columnas: Record<string, unknown> = {};
  let privacy: Partial<Record<CampoPrivado, boolean>> | undefined;
  for (const clave of claves) {
    if (clave === 'privacy') privacy = validarPrivacy(cambios.privacy);
    else if (VALIDADORES[clave]) columnas[clave] = VALIDADORES[clave](cambios[clave]);
    else throw new DatosNoValidosError();
  }
  if (typeof userId !== 'string' || !FORMATO_UUID.test(userId)) return null;

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [fila] = await tx<Ficha[]>`
      select ${tx.unsafe(COLUMNAS_FICHA)} from "Student" where user_id = ${userId} for update`;
    if (!fila) return null;
    const antes = normalizar(fila);

    const nuevos: Record<string, unknown> = { ...columnas, filled_at: ahora };
    if (privacy) nuevos.privacy = { ...antes.privacy, ...privacy };
    // Coherencia con el empleo: quien vuelve a buscar ya no trabaja en esa empresa.
    if (columnas.estado_laboral === 'buscando' && antes.current_company_id !== null) nuevos.current_company_id = null;

    const valores = { ...nuevos, ...(nuevos.privacy ? { privacy: tx.json(nuevos.privacy as never) } : {}) };
    const [despues] = await tx<Ficha[]>`
      update "Student" set ${tx(valores as never, Object.keys(valores) as never)}
      where id = ${antes.id}
      returning ${tx.unsafe(COLUMNAS_FICHA)}`;

    const anteriores = Object.fromEntries(Object.keys(nuevos).map((k) => [k, antes[k as keyof Ficha]]));
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Student', idRegistro: antes.id, operacion: 'UPDATE',
      datosAnteriores: anteriores, datosNuevos: nuevos,
    });
    return normalizar(despues);
  }) as Ficha | null;
}
