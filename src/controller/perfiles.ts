// Perfiles de alumnos para empresas: /api/perfiles (solo SOCIO verificado).
// Solo activos con consentimiento y solo los campos que el alumno hizo visibles.
import { Hono } from 'hono';
import type { Sql } from '../model/db.js';
import { listarPerfilesVisibles, obtenerPerfilVisible } from '../model/perfiles.js';
import { listarProyectosVisibles } from '../model/proyecto.js';
import { competenciasVisibles } from '../model/competencias.js';
import type { EntornoSesion } from './sesion-mw.js';
import { rutaNegocio } from './negocio.js';

export function rutasPerfiles(deps: { sql: () => Sql; seguro?: boolean }) {
  const rutas = new Hono<EntornoSesion>();
  rutas.use('*', ...rutaNegocio(deps, 'SOCIO'));

  rutas.get('/', async (c) => c.json({ perfiles: await listarPerfilesVisibles(deps.sql()) }));

  // Inexistente, inactivo o sin consentimiento → el mismo 404 (no se revela cuál).
  rutas.get('/:id', async (c) => {
    const perfil = await obtenerPerfilVisible(deps.sql(), c.req.param('id'));
    return perfil ? c.json({ perfil }) : c.json({ error: 'No encontrado' }, 404);
  });

  rutas.get('/:id/proyectos', async (c) => {
    const proyectos = await listarProyectosVisibles(deps.sql(), c.req.param('id'));
    return proyectos ? c.json({ proyectos }) : c.json({ error: 'No encontrado' }, 404);
  });

  rutas.get('/:id/competencias', async (c) => {
    const competencias = await competenciasVisibles(deps.sql(), c.req.param('id'));
    return competencias ? c.json(competencias) : c.json({ error: 'No encontrado' }, 404);
  });

  return rutas;
}
