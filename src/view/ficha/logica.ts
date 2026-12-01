// Lógica pura de la ficha del alumno (sin DOM, testeable). El servidor vuelve a validarlo todo.
import { destinoPorRol } from '../login/logica.js';

export type Resultado<T> = { ok: true; datos: T } | { ok: false; error: string };

/** Lo que el alumno puede editar por PATCH /api/ficha (además de privacy). */
export const CAMPOS_EDITABLES = [
  'nombre', 'bio', 'ubicacion', 'disponibilidad_traslado', 'modalidad', 'estado_laboral', 'linkedin', 'github',
] as const;
type Campo = (typeof CAMPOS_EDITABLES)[number];

export interface DatosFicha {
  nombre: string;
  bio: string | null;
  ubicacion: string | null;
  disponibilidad_traslado: boolean;
  modalidad: string | null;
  estado_laboral: string | null;
  linkedin: string | null;
  github: string | null;
  privacy: Record<string, boolean>;
}

export function decidirAccesoAlumno(estado: number, usuario: { rol: string; email_verified: boolean } | null): string {
  if (estado !== 200 || !usuario || !usuario.email_verified) return '/';
  return usuario.rol === 'ALUMNO' ? 'ok' : destinoPorRol(usuario.rol);
}

const normalizar = (v: unknown) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v);

/** Solo los campos (y los interruptores de privacidad) que han cambiado; null si nada. */
export function cambiosFicha(original: DatosFicha, editado: DatosFicha): Record<string, unknown> | null {
  const cambios: Record<string, unknown> = {};
  for (const campo of CAMPOS_EDITABLES) {
    const antes = normalizar(original[campo as Campo]);
    const ahora = normalizar(editado[campo as Campo]);
    if (antes !== ahora) cambios[campo] = ahora;
  }
  const privacy: Record<string, boolean> = {};
  for (const [campo, visible] of Object.entries(editado.privacy)) {
    if (Object.hasOwn(original.privacy, campo) && original.privacy[campo] !== visible) privacy[campo] = visible;
  }
  if (Object.keys(privacy).length > 0) cambios.privacy = privacy;
  return Object.keys(cambios).length > 0 ? cambios : null;
}

export function validarProyecto(c: { titulo: string; url: string; descripcion: string }):
  Resultado<{ titulo: string; url: string; descripcion: string | null }> {
  const titulo = c.titulo.trim();
  const url = c.url.trim();
  if (!titulo) return { ok: false, error: 'Escribe el título del proyecto.' };
  let valida = false;
  try { valida = new URL(url).protocol === 'https:'; } catch { /* no es URL */ }
  if (!valida) return { ok: false, error: 'La URL debe empezar por https:// (repositorio o web del proyecto).' };
  return { ok: true, datos: { titulo, url, descripcion: c.descripcion.trim() || null } };
}

export function listaCompetencias(filas: { id: string; nivel: string }[], maximo: number): Resultado<{ id: string; nivel: string }[]> {
  const elegidas = filas.filter((f) => f.id);
  if (new Set(elegidas.map((f) => f.id)).size !== elegidas.length) return { ok: false, error: 'Hay una opción repetida.' };
  if (elegidas.length > maximo) return { ok: false, error: `Puedes elegir como máximo ${maximo}.` };
  return { ok: true, datos: elegidas.map(({ id, nivel }) => ({ id, nivel })) };
}

export function resumenEstado(estado: string): { visible: boolean; titulo: string; detalle: string; accion: string } {
  return estado === 'activo'
    ? { visible: true, titulo: 'Tu perfil es visible', detalle: 'Las empresas pueden ver tu nombre, tu edición y los campos que marques como visibles.', accion: 'Ocultar mi perfil' }
    : { visible: false, titulo: 'Tu perfil está oculto', detalle: 'Las empresas no pueden verte. Revisa tus datos y publícalo cuando quieras.', accion: 'Publicar mi perfil' };
}
