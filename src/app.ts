import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from '@hono/node-server/serve-static';
import { crearConexion, type Sql } from './model/db.js';
import { rutasAuth } from './controller/auth.js';
import { rutasMe } from './controller/me.js';
import { rutasEdiciones } from './controller/ediciones.js';
import { rutasAlumnos } from './controller/alumnos.js';
import { rutasEmpresas } from './controller/empresas.js';
import { rutasFicha } from './controller/ficha.js';
import { rutasPerfiles } from './controller/perfiles.js';
import { rutasCatalogo } from './controller/catalogo.js';
import { origenesDelEntorno, proteccionCsrf } from './controller/csrf.js';
import type { EnviadorEmail } from './model/email.js';
import { crearLimitesLogin, type LimitesLogin } from './model/limite-intentos.js';
import type { Context } from 'hono';

export interface DepsApp {
  sql: () => Sql; // perezoso: la conexión se abre la primera vez que una ruta la necesita
  seguro?: boolean;
  origenes?: string[]; // orígenes permitidos en mutaciones (por defecto ORIGENES_PERMITIDOS o el propio)
  email?: EnviadorEmail;
  urlBase?: string;
  limitesLogin?: LimitesLogin; // sin él no hay límite de intentos (solo para tests)
  ipCliente?: (c: Context) => string;
}

const TAMANO_MAX_CUERPO = 16 * 1024;

export function crearApp(deps: DepsApp) {
  // Controlador: rutas de la API bajo /api/*.
  const api = new Hono();
  api.use('*', proteccionCsrf(() => deps.origenes ?? origenesDelEntorno()));
  api.use('*', bodyLimit({
    maxSize: TAMANO_MAX_CUERPO,
    onError: (c) => c.json({ error: 'Cuerpo demasiado grande' }, 413),
  }));
  api.get('/health', (c) => c.json({ ok: true }));
  api.route('/auth', rutasAuth(deps));
  api.route('/me', rutasMe(deps));
  api.route('/ediciones', rutasEdiciones(deps));
  api.route('/alumnos', rutasAlumnos(deps));
  api.route('/empresas', rutasEmpresas(deps));
  api.route('/ficha', rutasFicha(deps));
  api.route('/perfiles', rutasPerfiles(deps));
  api.route('/catalogo', rutasCatalogo(deps));
  api.all('/*', (c) => c.json({ error: 'No encontrado' }, 404));

  const app = new Hono();
  app.route('/api', api);

  // Vista: ficheros estáticos de la interfaz.
  // Revalidar siempre: tras un cambio de la interfaz el navegador no muestra la versión vieja
  // (si no cambió, responde 304 sin volver a descargarla).
  app.use('/*', async (c, next) => {
    await next();
    if (c.res.ok) c.header('Cache-Control', 'no-cache');
  });
  app.use('/*', serveStatic({ root: './src/view/public' }));
  return Object.assign(app, { limitesLogin: deps.limitesLogin });
}

let conexion: Sql | undefined;
const sqlPorDefecto = () => (conexion ??= crearConexion());

// La app que arranca server.ts: siempre con límite de intentos de login.
export const app = crearApp({ sql: sqlPorDefecto, limitesLogin: crearLimitesLogin() });
