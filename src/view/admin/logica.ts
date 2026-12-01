// Lógica pura del panel de administración (sin DOM, testeable).
// La validación aquí es solo de cortesía: el servidor vuelve a validarlo todo.
import { destinoPorRol } from '../login/logica.js';

const FORMATO_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type Resultado<T> = { ok: true; datos: T } | { ok: false; error: string };

/** 'ok' si puede usar el panel; si no, a dónde llevarle. */
export function decidirAcceso(estado: number, usuario: { rol: string; email_verified: boolean } | null): string {
  if (estado !== 200 || !usuario || !usuario.email_verified) return '/';
  return usuario.rol === 'ADMIN' ? 'ok' : destinoPorRol(usuario.rol);
}

export function datosNuevaEdicion(c: { nombre: string; anio: string; fecha_inicio: string; fecha_fin: string }):
  Resultado<{ nombre: string; anio: number; fecha_inicio: string | null; fecha_fin: string | null }> {
  const nombre = c.nombre.trim();
  if (!nombre) return { ok: false, error: 'Escribe el nombre de la edición.' };
  const anio = Number(c.anio);
  if (!/^\d{4}$/.test(c.anio.trim()) || anio < 2000 || anio > 2100) return { ok: false, error: 'El año debe tener 4 cifras (2000–2100).' };
  const fecha_inicio = c.fecha_inicio || null;
  const fecha_fin = c.fecha_fin || null;
  if (fecha_inicio && fecha_fin && fecha_fin < fecha_inicio) return { ok: false, error: 'La fecha de fin es anterior a la de inicio.' };
  return { ok: true, datos: { nombre, anio, fecha_inicio, fecha_fin } };
}

export function datosNuevoAlumno(c: { nombre: string; email: string }, edicionId: string):
  Resultado<{ nombre: string; email: string; edition_id: string }> {
  if (!edicionId) return { ok: false, error: 'Elige primero una edición.' };
  const nombre = c.nombre.trim();
  const email = c.email.trim();
  if (!nombre) return { ok: false, error: 'Escribe el nombre del alumno.' };
  if (!FORMATO_EMAIL.test(email)) return { ok: false, error: 'Escribe un email válido.' };
  return { ok: true, datos: { nombre, email, edition_id: edicionId } };
}

export function datosNuevaEmpresa(c: { nombre: string; email: string; contacto: string; es_socia: boolean }):
  Resultado<{ nombre: string; email: string; es_socia: boolean; contacto?: string }> {
  const nombre = c.nombre.trim();
  const email = c.email.trim();
  if (!nombre) return { ok: false, error: 'Escribe el nombre de la empresa.' };
  if (!FORMATO_EMAIL.test(email)) return { ok: false, error: 'Escribe el email de la persona de contacto.' };
  const contacto = c.contacto.trim();
  return { ok: true, datos: { nombre, email, es_socia: c.es_socia, ...(contacto ? { contacto } : {}) } };
}

export function formatearFecha(fecha: string | null): string {
  if (!fecha) return '—';
  const [a, m, d] = fecha.split('-');
  return `${d}/${m}/${a}`;
}

export function mensajeErrorApi(estado: number, cuerpo: { error?: string } | null): string {
  if (estado === 409 && cuerpo?.error === 'No se ha podido completar el registro') return 'Ese email ya tiene una cuenta.';
  if ((estado === 404 || estado === 409) && cuerpo?.error) return cuerpo.error;
  if (estado === 400) return 'Revisa los datos del formulario.';
  if (estado === 502) return 'Se ha guardado, pero no se pudo enviar el email de invitación.';
  return 'No se ha podido completar la acción. Inténtalo de nuevo.';
}

/** El reenvío solo tiene sentido mientras la cuenta no se haya activado. */
export function puedeReenviarInvitacion(alumno: { email_verified: boolean }): boolean {
  return !alumno.email_verified;
}

export function mensajeReenvio(estado: number, cuerpo: { error?: string } | null, email: string): string {
  if (estado === 200) return `Invitación reenviada a ${email}. El enlace anterior ya no vale.`;
  if (estado === 502) return 'No se pudo enviar el email. Inténtalo de nuevo en unos minutos.';
  return mensajeErrorApi(estado, cuerpo);
}

export type Seccion = 'ediciones' | 'alumnos' | 'empresas';
const SECCIONES: readonly string[] = ['ediciones', 'alumnos', 'empresas'];

/** #alumnos, #empresas…; cualquier otra cosa → ediciones. */
export function seccionDesdeHash(hash: string): Seccion {
  const s = hash.replace(/^#/, '');
  return (SECCIONES.includes(s) ? s : 'ediciones') as Seccion;
}

export function resumenPanel(ediciones: { estado: string }[], empresas: { es_socia: boolean }[]) {
  return {
    ediciones: ediciones.length,
    abiertas: ediciones.filter((e) => e.estado === 'abierta').length,
    empresas: empresas.length,
    socias: empresas.filter((e) => e.es_socia).length,
  };
}
