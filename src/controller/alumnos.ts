// Controlador de administración de alumnos: /api/alumnos/* (solo ADMIN verificado).
import { Hono } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { EmailYaRegistradoError } from '../model/usuario.js';
import { altaAlumno, listarAlumnosDeEdicion, EdicionNoEncontradaError } from '../model/alumno.js';
import { enviadorInvitacion, type DepsInvitacionEmail } from './invitacion-email.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';
import { requiereVerificado } from './verificado.js';
import { leerObjeto } from './cuerpo.js';
import { asignarEmpleo } from '../model/empleo.js';

export interface DepsAlumnos extends DepsInvitacionEmail {
  sql: () => Sql;
  seguro?: boolean;
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rutasAlumnos(deps: DepsAlumnos) {
  const rutas = new Hono<EntornoSesion>();
  const enviarInvitacion = enviadorInvitacion(deps);

  rutas.use('*', cargarSesion(deps), requiereRol('ADMIN'), requiereVerificado(deps), async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  // Listado de administración por edición: GET /api/alumnos?edicion=<uuid>
  rutas.get('/', async (c) => {
    const edicion = c.req.query('edicion');
    if (!edicion || !FORMATO_UUID.test(edicion)) return c.json(ERROR_DATOS, 400);
    return c.json({ alumnos: await listarAlumnosDeEdicion(deps.sql(), edicion) });
  });

  // Alta de un alumno finalizado: cuenta ALUMNO + ficha en la edición + email de invitación.
  rutas.post('/', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    let alta: Awaited<ReturnType<typeof altaAlumno>>;
    try {
      alta = await altaAlumno(deps.sql(), c.get('actor')!.id, {
        email: body.email as string,
        nombre: body.nombre as string,
        edition_id: body.edition_id as string,
      });
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      if (e instanceof EdicionNoEncontradaError) return c.json({ error: e.message }, 404);
      if (e instanceof EmailYaRegistradoError) return c.json({ error: e.message }, 409);
      throw e;
    }
    if (!(await enviarInvitacion(alta.usuario.email, alta.token, alta.expira))) {
      return c.json({ error: 'Alumno dado de alta, pero no se pudo enviar la invitación' }, 502);
    }
    const { alumno, usuario } = alta;
    return c.json({
      alumno: {
        id: alumno.id, user_id: alumno.user_id, email: usuario.email, nombre: alumno.nombre,
        edition_id: alumno.edition_id, estado: alumno.estado, email_verified: usuario.email_verified,
      },
    }, 201);
  });

  // Empleo de un alumno (por id de su ficha): el admin lo asigna, cambia o quita.
  rutas.put('/:id/empleo', async (c) => {
    const body = await leerObjeto(c);
    if (!body || !('current_company_id' in body)) return c.json(ERROR_DATOS, 400);
    try {
      const ficha = await asignarEmpleo(deps.sql(), c.get('actor')!.id, { studentId: c.req.param('id') }, body.current_company_id as string | null);
      if (!ficha) return c.json({ error: 'No encontrado' }, 404);
      const { user_id: _, ...alumno } = ficha;
      return c.json({ alumno });
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      throw e;
    }
  });

  return rutas;
}
