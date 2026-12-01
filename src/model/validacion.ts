// Validadores comunes del modelo.
import { DatosNoValidosError } from './errores.js';

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const esUuid = (v: unknown): v is string => typeof v === 'string' && FORMATO_UUID.test(v);

/** Nombre obligatorio: texto recortado de 1 a `max` caracteres. */
export function validarNombre(nombre: unknown, max = 120): string {
  if (typeof nombre !== 'string') throw new DatosNoValidosError('Nombre no válido');
  const limpio = nombre.trim();
  if (limpio.length === 0 || limpio.length > max) throw new DatosNoValidosError('Nombre no válido');
  return limpio;
}
