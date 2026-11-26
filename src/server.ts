import { serve } from '@hono/node-server';
import { cargarEnv } from './config/env.js';
import { app } from './app.js';

// La conexión a la BD es perezosa: se abre en la primera petición, ya con .env cargado.
cargarEnv();

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Talento Activa en http://localhost:${info.port}`);
});
