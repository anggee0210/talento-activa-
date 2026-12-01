// Controlador de la ficha del propio alumno: /api/ficha (solo ALUMNO verificado).
import { Hono } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { actualizarFicha, obtenerFicha, type Ficha } from '../model/ficha.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';
import { requiereVerificado } from './verificado.js';
import { leerObjeto } from './cuerpo.js';
import { asignarEmpleo, listarEmpresasSocias } from '../model/empleo.js';

export interface DepsFicha {
  sql: () => Sql;
  seguro?: boolean;
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;
const ERROR_SIN_FICHA = { error: 'No encontrado' } as const;

/** Respuesta al propio alumno: todo salvo el id interno de su usuario. */
const paraAlumno = ({ user_id: _, ...resto }: Ficha) => resto;

export function rutasFicha(deps: DepsFicha) {
  const rutas = new Hono<EntornoSesion>();

  rutas.use('*', cargarSesion(deps), requiereRol('ALUMNO'), requiereVerificado(deps), async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  rutas.get('/', async (c) => {
    const ficha = await obtenerFicha(deps.sql(), c.get('actor')!.id);
    return ficha ? c.json({ ficha: paraAlumno(ficha) }) : c.json(ERROR_SIN_FICHA, 404);
  });

  rutas.patch('/', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    const id = c.get('actor')!.id;
    try {
      const ficha = await actualizarFicha(deps.sql(), id, id, body);
      return ficha ? c.json({ ficha: paraAlumno(ficha) }) : c.json(ERROR_SIN_FICHA, 404);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      throw e;
    }
  });

  // Empleo: el alumno elige entre las empresas socias (o null para quitarlo).
  rutas.get('/empresas-socias', async (c) => c.json({ empresas: await listarEmpresasSocias(deps.sql()) }));

  rutas.put('/empleo', async (c) => {
    const body = await leerObjeto(c);
    if (!body || !('current_company_id' in body)) return c.json(ERROR_DATOS, 400);
    const id = c.get('actor')!.id;
    try {
      const ficha = await asignarEmpleo(deps.sql(), id, { userId: id }, body.current_company_id as string | null);
      return ficha ? c.json({ ficha: paraAlumno(ficha) }) : c.json(ERROR_SIN_FICHA, 404);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      throw e;
    }
  });

  return rutas;
}
