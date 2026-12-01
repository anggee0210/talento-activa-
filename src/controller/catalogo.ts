// Catálogo de skills e idiomas: /api/catalogo/:tipo (tipo = skills | idiomas).
// Lo lee cualquier usuario verificado; solo el ADMIN añade entradas.
import { Hono } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { crearEntradaCatalogo, listarCatalogo, EntradaDuplicadaError, type TipoCatalogo } from '../model/competencias.js';
import type { EntornoSesion } from './sesion-mw.js';
import { rutaNegocio } from './negocio.js';
import { requiereRol } from './autorizacion.js';
import { leerObjeto } from './cuerpo.js';

const esTipo = (t: string): t is TipoCatalogo => t === 'skills' || t === 'idiomas';

export function rutasCatalogo(deps: { sql: () => Sql; seguro?: boolean }) {
  const rutas = new Hono<EntornoSesion>();
  rutas.use('*', ...rutaNegocio(deps, 'ADMIN', 'SOCIO', 'ALUMNO'));

  rutas.get('/:tipo', async (c) => {
    const tipo = c.req.param('tipo');
    if (!esTipo(tipo)) return c.json({ error: 'No encontrado' }, 404);
    return c.json({ entradas: await listarCatalogo(deps.sql(), tipo) });
  });

  rutas.post('/:tipo', requiereRol('ADMIN'), async (c) => {
    const tipo = c.req.param('tipo');
    if (!esTipo(tipo)) return c.json({ error: 'No encontrado' }, 404);
    const body = await leerObjeto(c);
    try {
      const entrada = await crearEntradaCatalogo(deps.sql(), c.get('actor')!.id, tipo, body?.nombre as string);
      return c.json({ entrada }, 201);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json({ error: 'Datos no válidos' }, 400);
      if (e instanceof EntradaDuplicadaError) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  return rutas;
}
