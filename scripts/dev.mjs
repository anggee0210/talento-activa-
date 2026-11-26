// Arranque de desarrollo: recompila la vista al guardar y reinicia el servidor
// al cambiar el backend. Uso: npm run dev
import { spawn } from 'node:child_process';

const vista = spawn(process.execPath, ['scripts/build-vista.mjs', '--watch'], { stdio: 'inherit' });
// NODE_ENV=development: la cookie de sesión va sin Secure solo en local.
const env = { ...process.env, NODE_ENV: process.env.NODE_ENV ?? 'development' };
const servidor = spawn('npx', ['tsx', 'watch', 'src/server.ts'], { stdio: 'inherit', shell: true, env });

const parar = () => { vista.kill(); servidor.kill(); process.exit(); };
process.on('SIGINT', parar);
process.on('SIGTERM', parar);
servidor.on('exit', parar);
