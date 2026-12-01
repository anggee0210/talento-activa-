// Skills e idiomas del alumno: catálogo (Skill, Language) + relación N:M con nivel
// (Skill_student_rel, Language_student_rel). El catálogo lo amplía el admin; el
// alumno elige de él y fija su nivel, reemplazando su lista completa.
// Las empresas lo ven solo si el perfil es visible (activo y con consentimiento).
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';
import { esUuid, validarNombre } from './validacion.js';

export const MAX_SKILLS = 30;
export const MAX_IDIOMAS = 10;

export type TipoCatalogo = 'skills' | 'idiomas';
export interface EntradaCatalogo { id: string; nombre: string }
export interface Competencia { id: string; nombre: string; nivel: string }
export interface Competencias { skills: Competencia[]; idiomas: Competencia[] }

export class EntradaDuplicadaError extends Error {
  constructor() {
    super('Ya existe en el catálogo');
    this.name = 'EntradaDuplicadaError';
  }
}

// Configuración por tipo. Los nombres de tabla/columna son constantes del código
// (nunca vienen de la petición), por eso pueden ir como identificadores.
const TIPOS = {
  skills: {
    catalogo: 'Skill', rel: 'Skill_student_rel', fk: 'skill_id', max: MAX_SKILLS,
    niveles: ['basico', 'medio', 'avanzado'] as readonly string[],
  },
  idiomas: {
    catalogo: 'Language', rel: 'Language_student_rel', fk: 'language_id', max: MAX_IDIOMAS,
    niveles: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'nativo'] as readonly string[],
  },
} as const;

function config(tipo: unknown) {
  if (tipo !== 'skills' && tipo !== 'idiomas') throw new DatosNoValidosError('Catálogo no válido');
  return TIPOS[tipo];
}

const porNombre = <T extends { nombre: string }>(lista: T[]) =>
  lista.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));

// ---- Catálogo ----

export async function listarCatalogo(sql: Sql, tipo: TipoCatalogo): Promise<EntradaCatalogo[]> {
  const c = config(tipo);
  return porNombre([...(await sql<EntradaCatalogo[]>`select id, nombre from ${sql(c.catalogo)}`)]);
}

export async function crearEntradaCatalogo(sql: Sql, actorId: string | null, tipo: TipoCatalogo, nombre: string): Promise<EntradaCatalogo> {
  const c = config(tipo);
  const limpio = validarNombre(nombre, 60);
  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    // Bloqueo de la tabla en modo compartido-exclusivo: dos altas iguales a la vez
    // no pueden colarse entre la comprobación y el insert.
    await tx`lock table ${tx(c.catalogo)} in share row exclusive mode`;
    const [existe] = await tx`select 1 from ${tx(c.catalogo)} where lower(nombre) = lower(${limpio})`;
    if (existe) throw new EntradaDuplicadaError();
    const [e] = await tx<EntradaCatalogo[]>`insert into ${tx(c.catalogo)} (nombre) values (${limpio}) returning id, nombre`;
    await registrarAuditoria(tx, { idUsuario: actorId, tabla: c.catalogo, idRegistro: e.id, operacion: 'INSERT', datosNuevos: e });
    return e;
  }) as EntradaCatalogo;
}

// ---- Competencias del alumno ----

interface Eleccion { id: string; nivel: string }

function validarLista(tipo: TipoCatalogo, lista: unknown): Eleccion[] {
  const c = config(tipo);
  if (!Array.isArray(lista) || lista.length > c.max) throw new DatosNoValidosError();
  const vistos = new Set<string>();
  return lista.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new DatosNoValidosError();
    const claves = Object.keys(item);
    if (claves.length !== 2 || !claves.includes('id') || !claves.includes('nivel')) throw new DatosNoValidosError();
    const { id, nivel } = item as Record<string, unknown>;
    if (!esUuid(id) || typeof nivel !== 'string' || !c.niveles.includes(nivel) || vistos.has(id)) {
      throw new DatosNoValidosError();
    }
    vistos.add(id);
    return { id, nivel };
  });
}

async function leer(sql: Sql, tipo: TipoCatalogo, studentId: string): Promise<Competencia[]> {
  const c = config(tipo);
  return porNombre([...(await sql<Competencia[]>`
    select k.id, k.nombre, r.nivel from ${sql(c.rel)} r
    join ${sql(c.catalogo)} k on k.id = r.${sql(c.fk)}
    where r.student_id = ${studentId}`)]);
}

async function reemplazar(sql: Sql, tipo: TipoCatalogo, actorId: string | null, userId: string, lista: unknown): Promise<Competencia[] | null> {
  const c = config(tipo);
  const nuevas = validarLista(tipo, lista);
  if (!esUuid(userId)) return null;

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [alumno] = await tx`select id from "Student" where user_id = ${userId} for update`;
    if (!alumno) return null;

    if (nuevas.length > 0) {
      const ids = nuevas.map((n) => n.id);
      const existentes = await tx`select id from ${tx(c.catalogo)} where id in ${tx(ids)}`;
      if (existentes.length !== ids.length) throw new DatosNoValidosError('Entrada fuera del catálogo');
    }

    const anteriores = await tx<Eleccion[]>`
      select ${tx(c.fk)} as id, nivel from ${tx(c.rel)} where student_id = ${alumno.id} order by ${tx(c.fk)}`;
    await tx`delete from ${tx(c.rel)} where student_id = ${alumno.id}`;
    if (nuevas.length > 0) {
      const filas = nuevas.map((n) => ({ [c.fk]: n.id, student_id: alumno.id, nivel: n.nivel }));
      await tx`insert into ${tx(c.rel)} ${tx(filas as never, c.fk, 'student_id', 'nivel')}`;
    }
    // PK compuesta: se audita con la ficha como registro (el derecho al olvido la vacía).
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: c.rel, idRegistro: alumno.id, operacion: 'UPDATE',
      datosAnteriores: { student_id: alumno.id, [tipo]: [...anteriores] },
      datosNuevos: { student_id: alumno.id, [tipo]: nuevas },
    });
    return leer(tx, tipo, alumno.id);
  }) as Competencia[] | null;
}

export const reemplazarSkills = (sql: Sql, actorId: string | null, userId: string, lista: Eleccion[]) =>
  reemplazar(sql, 'skills', actorId, userId, lista);
export const reemplazarIdiomas = (sql: Sql, actorId: string | null, userId: string, lista: Eleccion[]) =>
  reemplazar(sql, 'idiomas', actorId, userId, lista);

export async function obtenerMisCompetencias(sql: Sql, userId: string): Promise<Competencias | null> {
  if (!esUuid(userId)) return null;
  const [alumno] = await sql`select id from "Student" where user_id = ${userId}`;
  if (!alumno) return null;
  return { skills: await leer(sql, 'skills', alumno.id), idiomas: await leer(sql, 'idiomas', alumno.id) };
}

/** Para empresas: null si el perfil no es visible (activo y con consentimiento). */
export async function competenciasVisibles(sql: Sql, studentId: string): Promise<Competencias | null> {
  if (!esUuid(studentId)) return null;
  const [visible] = await sql`
    select 1 from "Student" where id = ${studentId} and estado = 'activo' and consent_at is not null`;
  if (!visible) return null;
  return { skills: await leer(sql, 'skills', studentId), idiomas: await leer(sql, 'idiomas', studentId) };
}
