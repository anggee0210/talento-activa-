import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { crearConexion, type Sql } from './model/db.js';
import { rutasAuth } from './controller/auth.js';
import { rutasMe } from './controller/me.js';

export interface DepsApp {
  sql: () => Sql; // perezoso: la conexión se abre la primera vez que una ruta la necesita
  seguro?: boolean;
}

export function crearApp(deps: DepsApp) {
  // Controlador: rutas de la API bajo /api/*.
  const api = new Hono();
  api.get('/health', (c) => c.json({ ok: true }));
  api.route('/auth', rutasAuth(deps));
  api.route('/me', rutasMe(deps));
  api.all('/*', (c) => c.json({ error: 'No encontrado' }, 404));

  const app = new Hono();
  app.route('/api', api);

  // Vista: ficheros estáticos de la interfaz.
  app.use('/*', serveStatic({ root: './src/view/public' }));
  return app;
}

let conexion: Sql | undefined;
const sqlPorDefecto = () => (conexion ??= crearConexion());

export const app = crearApp({ sql: sqlPorDefecto });
