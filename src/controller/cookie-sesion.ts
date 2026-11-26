// Cookie de sesión. El token viaja SOLO aquí: nunca en body, URL ni almacenamiento del navegador.
// Flags: HttpOnly, SameSite=Lax, Path=/, Secure solo en producción. Expires absoluto, nunca Max-Age.

import { esTokenValido } from '../model/sesion-token.js';

export const NOMBRE_COOKIE = 'sesion';

// Fallo en cerrado: solo development y test van sin Secure (un despliegue sin NODE_ENV lo lleva).
export const esProduccion = () => !['development', 'test'].includes(process.env.NODE_ENV ?? '');

function flags(seguro: boolean, expira: Date): string {
  const partes = [`Expires=${expira.toUTCString()}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (seguro) partes.push('Secure');
  return partes.join('; ');
}

/** Valor de Set-Cookie para establecer o renovar la sesión. */
export function cookieSesion(token: string, expira: Date, seguro = esProduccion()): string {
  if (!esTokenValido(token)) throw new Error('Token de sesión con formato no válido');
  if (Number.isNaN(expira.getTime())) throw new Error('Fecha de caducidad no válida');
  return `${NOMBRE_COOKIE}=${token}; ${flags(seguro, expira)}`;
}

/** Valor de Set-Cookie que borra la sesión en el navegador. */
export function cookieBorrado(seguro = esProduccion()): string {
  return `${NOMBRE_COOKIE}=; ${flags(seguro, new Date(0))}`;
}

/** Token de la cabecera Cookie, o null si falta o no tiene formato de token. */
export function leerTokenSesion(cabecera: string | undefined | null): string | null {
  if (!cabecera) return null;
  for (const trozo of cabecera.split(';')) {
    const i = trozo.indexOf('=');
    if (i === -1) continue;
    if (trozo.slice(0, i).trim() !== NOMBRE_COOKIE) continue;
    const valor = trozo.slice(i + 1).trim();
    return esTokenValido(valor) ? valor : null;
  }
  return null;
}
