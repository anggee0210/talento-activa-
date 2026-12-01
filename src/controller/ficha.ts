// Controlador de la ficha del propio alumno: /api/ficha (solo ALUMNO verificado).
import { Hono, type Context } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { actualizarFicha, obtenerFicha, type Ficha } from '../model/ficha.js';
import type { EntornoSesion } from './sesion-mw.js';
import { rutaNegocio } from './negocio.js';
import { leerObjeto } from './cuerpo.js';
import { asignarEmpleo, listarEmpresasSocias } from '../model/empleo.js';
import { activarPerfil, inactivarPerfil } from '../model/estado.js';
import { borrarMiCuenta, ContrasenaIncorrectaError } from '../model/olvido.js';
import { cookieBorrado, esProduccion } from './cookie-sesion.js';
import {
  actualizarProyecto, borrarProyecto, crearProyecto, listarMisProyectos, LimiteProyectosError, type Proyecto,
} from '../model/proyecto.js';
import { obtenerMisCompetencias, reemplazarIdiomas, reemplazarSkills } from '../model/competencias.js';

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

  rutas.use('*', ...rutaNegocio(deps, 'ALUMNO'));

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

  // Derecho al olvido: el alumno borra su cuenta y todos sus datos (irreversible),
  // reconfirmando su contraseña. Limpia la cookie: la sesión ya no existe.
  rutas.delete('/', async (c) => {
    const body = await leerObjeto(c);
    if (typeof body?.password !== 'string') return c.json(ERROR_DATOS, 400);
    try {
      const borrado = await borrarMiCuenta(deps.sql(), c.get('actor')!.id, body.password);
      if (!borrado) return c.json(ERROR_SIN_FICHA, 404);
    } catch (e) {
      if (e instanceof ContrasenaIncorrectaError) return c.json({ error: e.message }, 403);
      throw e;
    }
    c.header('Set-Cookie', cookieBorrado(deps.seguro ?? esProduccion()));
    return c.json({ ok: true });
  });

  // Proyectos del propio alumno.
  const proyectoParaAlumno = ({ student_id: _, ...resto }: Proyecto) => resto;
  const errorProyecto = (c: Context, e: unknown) => {
    if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
    if (e instanceof LimiteProyectosError) return c.json({ error: e.message }, 409);
    throw e;
  };

  rutas.get('/proyectos', async (c) =>
    c.json({ proyectos: (await listarMisProyectos(deps.sql(), c.get('actor')!.id)).map(proyectoParaAlumno) }));

  rutas.post('/proyectos', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    const id = c.get('actor')!.id;
    try {
      const proyecto = await crearProyecto(deps.sql(), id, id, body);
      return proyecto ? c.json({ proyecto: proyectoParaAlumno(proyecto) }, 201) : c.json(ERROR_SIN_FICHA, 404);
    } catch (e) {
      return errorProyecto(c, e);
    }
  });

  rutas.patch('/proyectos/:pid', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    const id = c.get('actor')!.id;
    try {
      const proyecto = await actualizarProyecto(deps.sql(), id, id, c.req.param('pid'), body);
      return proyecto ? c.json({ proyecto: proyectoParaAlumno(proyecto) }) : c.json(ERROR_SIN_FICHA, 404);
    } catch (e) {
      return errorProyecto(c, e);
    }
  });

  rutas.delete('/proyectos/:pid', async (c) => {
    const id = c.get('actor')!.id;
    return (await borrarProyecto(deps.sql(), id, id, c.req.param('pid'))) ? c.json({ ok: true }) : c.json(ERROR_SIN_FICHA, 404);
  });

  // Skills e idiomas: se leen juntos y se reemplaza cada lista completa.
  rutas.get('/competencias', async (c) => {
    const competencias = await obtenerMisCompetencias(deps.sql(), c.get('actor')!.id);
    return competencias ? c.json(competencias) : c.json(ERROR_SIN_FICHA, 404);
  });

  for (const [ruta, reemplazar, clave] of [
    ['/skills', reemplazarSkills, 'skills'], ['/idiomas', reemplazarIdiomas, 'idiomas'],
  ] as const) {
    rutas.put(ruta, async (c) => {
      let lista: unknown;
      try {
        lista = await c.req.json();
      } catch {
        return c.json(ERROR_DATOS, 400);
      }
      const id = c.get('actor')!.id;
      try {
        const resultado = await reemplazar(deps.sql(), id, id, lista as never);
        return resultado ? c.json({ [clave]: resultado }) : c.json(ERROR_SIN_FICHA, 404);
      } catch (e) {
        if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
        throw e;
      }
    });
  }

  // Estado del perfil: activar exige consentimiento explícito; inactivar, nada.
  rutas.put('/estado', async (c) => {
    const body = await leerObjeto(c);
    const id = c.get('actor')!.id;
    try {
      let ficha;
      if (body?.estado === 'activo') ficha = await activarPerfil(deps.sql(), id, body.consentimiento as boolean);
      else if (body?.estado === 'inactivo') ficha = await inactivarPerfil(deps.sql(), id, { userId: id });
      else return c.json(ERROR_DATOS, 400);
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
