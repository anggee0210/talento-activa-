// Datos de demostración ficticios. Uso:
//   npm run demo:cargar   → crea ediciones, alumnos, proyectos, skills y una empresa socia
//   npm run demo:borrar   → los elimina (vía derecho al olvido; no toca nada más)
import { cargarEnv } from '../src/config/env.js';
import { crearConexion } from '../src/model/db.js';
import { borrarDemo, cargarDemo } from '../src/model/demo.js';

cargarEnv();
const accion = process.argv[2];
if (accion !== 'cargar' && accion !== 'borrar') {
  console.error('Uso: npm run demo:cargar | npm run demo:borrar');
  process.exit(1);
}
const sql = crearConexion();
try {
  const r = accion === 'cargar' ? await cargarDemo(sql) : await borrarDemo(sql);
  const verbo = accion === 'cargar' ? 'Creados' : 'Borrados';
  console.log(`${verbo}: ${r.ediciones} ediciones, ${r.alumnos} alumnos, ${r.empresas} empresas.`);
} catch (e) {
  console.error('No se ha podido completar:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
