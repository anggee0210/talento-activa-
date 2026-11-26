// Carga .env si existe (sin sobrescribir variables ya definidas en el entorno).
export function cargarEnv(ruta = '.env') {
  try {
    process.loadEnvFile(ruta);
  } catch (e) {
    // Sin .env: se usan las variables del entorno (p. ej. en producción o CI).
    // Cualquier otro problema (permisos, es un directorio…) debe verse.
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}
