// Alta de un ADMIN (staff). Uso: npm run crear-admin -- correo@dominio.org
// Crea la cuenta sin verificar y envía el enlace de activación al email indicado
// (en desarrollo, sin RESEND_API_KEY, el email se muestra en esta consola).
// Nunca se pasa una contraseña por la línea de comandos.
import { cargarEnv } from '../src/config/env.js';
import { crearConexion } from '../src/model/db.js';
import { emitirEnlaceAdmin } from '../src/model/staff.js';
import { CuentaYaActivadaError } from '../src/model/verificacion.js';
import { emailInvitacion, enviadorPorDefecto, urlBasePorDefecto } from '../src/model/email.js';
import { EmailYaRegistradoError } from '../src/model/usuario.js';
import { DatosNoValidosError } from '../src/model/errores.js';

cargarEnv();
const email = process.argv[2];
if (!email) {
  console.error('Uso: npm run crear-admin -- correo@dominio.org');
  process.exit(1);
}

// Antes de tocar la BD: que se pueda enviar el email y generar el enlace.
let enviador: ReturnType<typeof enviadorPorDefecto>;
let urlBase: string;
try {
  enviador = enviadorPorDefecto();
  urlBase = urlBasePorDefecto();
} catch (e) {
  console.error('Configuración incompleta:', (e as Error).message);
  console.error('En local ejecuta con NODE_ENV=development para ver el email en la consola.');
  process.exit(1);
}
if (enviador.nombre === 'sin-configurar') {
  console.error('No hay forma de enviar el email (falta RESEND_API_KEY). En local usa NODE_ENV=development.');
  process.exit(1);
}

const sql = crearConexion();
try {
  const { usuario, token, expira, nuevo } = await emitirEnlaceAdmin(sql, email);
  console.log(nuevo ? `ADMIN creado: ${usuario.email}.` : `El ADMIN ${usuario.email} ya existía sin activar: se emite un enlace nuevo.`);
  try {
    await enviador.enviar(emailInvitacion(usuario.email, token, urlBase, expira));
    console.log(`Enlace de activación enviado (caduca ${expira.toLocaleString('es-ES')}).`);
  } catch (e) {
    console.error('La cuenta existe, pero NO se pudo enviar el email:', (e as Error).message);
    console.error('Vuelve a ejecutar este mismo comando para emitir un enlace nuevo.');
    process.exitCode = 1;
  }
} catch (e) {
  if (e instanceof DatosNoValidosError) console.error('El email no es válido.');
  else if (e instanceof EmailYaRegistradoError) console.error('Ese email ya pertenece a una cuenta que no es ADMIN.');
  else if (e instanceof CuentaYaActivadaError) console.error('Ese ADMIN ya está activado: entra con su contraseña.');
  else console.error('No se ha podido crear el ADMIN:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
