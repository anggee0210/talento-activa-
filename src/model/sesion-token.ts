// Token opaco de sesión y reglas de caducidad (sin BD).
// El token (32 bytes de randomBytes, base64url) solo viaja en la cookie;
// en la tabla "Session" se guarda únicamente su SHA-256 en hex.
import { createHash, randomBytes } from 'node:crypto';

const DIA_MS = 24 * 60 * 60 * 1000;
export const DURACION_SESION_MS = 30 * DIA_MS;
export const UMBRAL_RENOVACION_MS = 15 * DIA_MS;

/** 32 bytes en base64url sin relleno = 43 caracteres. */
const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const esTokenValido = (t: unknown): t is string => typeof t === 'string' && FORMATO_TOKEN.test(t);

export function generarToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function caducidadNueva(ahora = new Date()): Date {
  return new Date(ahora.getTime() + DURACION_SESION_MS);
}

/** Renovación deslizante: si quedan menos de 15 días, se extiende a 30. */
export function renovacionNecesaria(expira: Date, ahora = new Date()): boolean {
  return expira.getTime() - ahora.getTime() < UMBRAL_RENOVACION_MS;
}
