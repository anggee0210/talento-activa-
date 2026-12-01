// Alta de un ADMIN (staff). Uso: npm run crear-admin -- correo@dominio.org
// Crea la cuenta sin verificar y envía el enlace de activación al email indicado
// (en desarrollo, sin RESEND_API_KEY, el email se muestra en esta consola).
// Nunca se pasa una contraseña por la línea de comandos.
import { cargarEnv } from '../src/config/env.js';
import { crearConexion } from '../src/model/db.js';
import { crearAdmin } from '../src/model/staff.js';
import { emailInvitacion, enviadorPorDefecto, urlBasePorDefecto } from '../src/model/email.js';
import { EmailYaRegistradoError } from '../src/model/usuario.js';
import { DatosNoValidosError } from '../src/model/errores.js';

cargarEnv();
const email = process.argv[2];
if (!email) {
  console.error('Uso: npm run crear-admin -- correo@dominio.org');
  process.exit(1);
}

const sql = crearConexion();
try {
  const { usuario, token, expira } = await crearAdmin(sql, email);
  await enviadorPorDefecto().enviar(emailInvitacion(usuario.email, token, urlBasePorDefecto(), expira));
  console.log(`ADMIN creado: ${usuario.email}. Se ha enviado el enlace de activación (caduca ${expira.toLocaleString('es-ES')}).`);
} catch (e) {
  if (e instanceof DatosNoValidosError) console.error('El email no es válido.');
  else if (e instanceof EmailYaRegistradoError) console.error('Ese email ya tiene una cuenta.');
  else console.error('No se ha podido crear el ADMIN:', (e as Error).message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
