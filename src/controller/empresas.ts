// Controlador de administración de empresas: /api/empresas/* (solo ADMIN verificado).
import { Hono } from 'hono';
import type { Sql } from '../model/db.js';
import { DatosNoValidosError } from '../model/errores.js';
import { EmailYaRegistradoError } from '../model/usuario.js';
import { altaEmpresa, listarEmpresas, marcarSocia } from '../model/empresa.js';
import { cargarSesion, type EntornoSesion } from './sesion-mw.js';
import { requiereRol } from './autorizacion.js';
import { requiereVerificado } from './verificado.js';
import { leerObjeto } from './cuerpo.js';
import { enviadorInvitacion, type DepsInvitacionEmail } from './invitacion-email.js';

export interface DepsEmpresas extends DepsInvitacionEmail {
  sql: () => Sql;
  seguro?: boolean;
}

const ERROR_DATOS = { error: 'Datos no válidos' } as const;

export function rutasEmpresas(deps: DepsEmpresas) {
  const rutas = new Hono<EntornoSesion>();
  const enviarInvitacion = enviadorInvitacion(deps);

  rutas.use('*', cargarSesion(deps), requiereRol('ADMIN'), requiereVerificado(deps), async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  rutas.get('/', async (c) => c.json({ empresas: await listarEmpresas(deps.sql()) }));

  // Alta: empresa + primer usuario SOCIO por invitación + email.
  rutas.post('/', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    let alta: Awaited<ReturnType<typeof altaEmpresa>>;
    try {
      // Solo los campos permitidos: id y created_by los decide el sistema.
      alta = await altaEmpresa(deps.sql(), c.get('actor')!.id, {
        nombre: body.nombre as string,
        email: body.email as string,
        es_socia: body.es_socia as boolean | undefined,
        contacto: body.contacto as string | undefined,
      });
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      if (e instanceof EmailYaRegistradoError) return c.json({ error: e.message }, 409);
      throw e;
    }
    if (!(await enviarInvitacion(alta.usuario.email, alta.token, alta.expira))) {
      return c.json({ error: 'Empresa dada de alta, pero no se pudo enviar la invitación' }, 502);
    }
    const { empresa, usuario: u } = alta;
    return c.json({ empresa, usuario: { id: u.id, email: u.email, rol: u.rol, email_verified: u.email_verified } }, 201);
  });

  // Marcar/desmarcar como socia (único campo modificable por ahora).
  rutas.patch('/:id', async (c) => {
    const body = await leerObjeto(c);
    if (!body) return c.json(ERROR_DATOS, 400);
    try {
      const empresa = await marcarSocia(deps.sql(), c.get('actor')!.id, c.req.param('id'), body.es_socia as boolean);
      return empresa ? c.json({ empresa }) : c.json({ error: 'No encontrado' }, 404);
    } catch (e) {
      if (e instanceof DatosNoValidosError) return c.json(ERROR_DATOS, 400);
      throw e;
    }
  });

  return rutas;
}
