// Errores de dominio. Los controladores los traducen a respuestas HTTP.

/** Datos de entrada no válidos (→ 400). El mensaje nunca incluye el valor recibido. */
export class DatosNoValidosError extends Error {
  constructor(mensaje = 'Datos no válidos') {
    super(mensaje);
    this.name = 'DatosNoValidosError';
  }
}
