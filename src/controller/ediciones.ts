// Controlador de ediciones: /api/ediciones/* (solo ADMIN verificado).
// Solo orquesta: autoriza, lee el cuerpo, llama al modelo y responde.
import { Hono } from 'hono';
import { leerObjeto } from './cuerpo.js';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import {
  buscarEdicionPorId, cerrarEdicion, crearEdicion, listarEdiciones, EdicionYaCerradaError,
} from '../model/edicion.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';
import { requiereVerificado } from './verificado.js';

export interface DepsEdiciones {
  sql: () => Sql;
  seguro?: boolean;
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;
const ERROR_NO_ENCONTRADA = { error: 'No encontrado' } as const;

export function rutasEdiciones(deps: DepsEdiciones) {
  const rutas = new Hono<EntornoSesion>();
  rutas.use('*', cargarSesion(deps), requiereRol('ADMIN'), requiereVerificado(deps), async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  rutas.get('/', async (c) => c.json({ ediciones: await listarEdiciones(deps.sql()) }));

  rutas.get('/:id', async (c) => {
    const edicion = await buscarEdicionPorId(deps.sql(), c.req.param('id'));
    return edicion ? c.json({ edicion }) : c.json(ERROR_NO_ENCONTRADA, 404);
  });

  rutas.post('/', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    try {
      // Solo los campos permitidos: id y estado los decide el sistema.
      const edicion = await crearEdicion(deps.sql(), c.get('actor')!.id, {
        nombre: body.nombre as string,
        anio: body.anio as number,
        fecha_inicio: body.fecha_inicio as string | null | undefined,
        fecha_fin: body.fecha_fin as string | null | undefined,
      });
      return c.json({ edicion }, 201);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      throw e;
    }
  });

  rutas.post('/:id/cerrar', async (c) => {
    try {
      const edicion = await cerrarEdicion(deps.sql(), c.get('actor')!.id, c.req.param('id'));
      return edicion ? c.json({ edicion }) : c.json(ERROR_NO_ENCONTRADA, 404);
    } catch (e) {
      if (e instanceof EdicionYaCerradaError) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  return rutas;
}
