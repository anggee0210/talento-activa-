// Lógica pura de la página de activación (sin DOM, testeable).

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** Token del fragmento "#token=…" (el fragmento nunca viaja al servidor). */
export function leerTokenDelFragmento(hash: string): string | null {
  const valor = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return valor && FORMATO_TOKEN.test(valor) ? valor : null;
}

/** Mismas reglas que el servidor; null si es válida. El servidor vuelve a validar. */
export function validarNuevaPassword(password: string, confirmacion: string): string | null {
  if (password.length < 12) return 'La contraseña debe tener al menos 12 caracteres.';
  if (password.length > 256) return 'La contraseña no puede superar los 256 caracteres.';
  if (!/^[\x20-\x7E]*$/.test(password)) {
    return 'Usa solo letras sin tildes ni ñ, números, espacios y símbolos del teclado.';
  }
  if (password !== confirmacion) return 'Las contraseñas no coinciden.';
  return null;
}

export function mensajeDeError(estado: number, cuerpo: { error?: string } | null): string {
  if (estado === 400 && cuerpo?.error === 'Enlace no válido o caducado') {
    return 'Este enlace ya se ha usado o ha caducado. Pide al equipo de Xarxatec Activa un nuevo enlace.';
  }
  if (estado === 400 && cuerpo?.error) return cuerpo.error;
  return 'No se ha podido activar la cuenta. Inténtalo de nuevo en unos minutos.';
}
