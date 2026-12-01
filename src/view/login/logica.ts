// Lógica pura de la página de acceso (sin DOM, testeable).

const FORMATO_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Comprobación mínima antes de enviar; las reglas reales las aplica el servidor. */
export function validarFormularioLogin(email: string, password: string): string | null {
  if (!FORMATO_EMAIL.test(email.trim())) return 'Introduce un email válido.';
  if (password.length === 0) return 'Introduce tu contraseña.';
  return null;
}

const DESTINOS: Record<string, string> = {
  ADMIN: '/admin.html',
  ALUMNO: '/ficha.html',
  SOCIO: '/alumnos.html',
};

export function destinoPorRol(rol: string): string {
  return Object.hasOwn(DESTINOS, rol) ? DESTINOS[rol] : '/';
}

/** Mensaje para el usuario según la respuesta de POST /api/auth/login. */
export function mensajeErrorLogin(estado: number, retryAfter: string | null): string {
  if (estado === 401) return 'Email o contraseña incorrectos.';
  if (estado === 429) {
    const segundos = Number(retryAfter);
    if (!Number.isFinite(segundos) || segundos <= 0) {
      return 'Demasiados intentos. Vuelve a intentarlo más tarde.';
    }
    const minutos = Math.ceil(segundos / 60);
    return `Demasiados intentos. Vuelve a intentarlo dentro de ${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}.`;
  }
  return 'No se ha podido iniciar sesión. Inténtalo de nuevo en unos minutos.';
}

export type Pestana = 'entrar' | 'crear';

/** #obtener-acceso abre directamente la pestaña que explica cómo conseguir cuenta. */
export function pestanaInicial(hash: string): Pestana {
  return hash === '#obtener-acceso' ? 'crear' : 'entrar';
}
