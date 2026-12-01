import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import {
  crearProyecto, listarMisProyectos, actualizarProyecto, borrarProyecto, listarProyectosVisibles,
  LimiteProyectosError, MAX_PROYECTOS,
} from '../../src/model/proyecto.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { activarPerfil, inactivarPerfil } from '../../src/model/estado.js';
import { borrarAlumno } from '../../src/model/olvido.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const VALIDO = { titulo: 'Gestor de tareas', url: 'https://github.com/ana/tareas' };

describe('proyectos: validación (sin red)', () => {
  const invalidos: Record<string, unknown>[] = [
    { ...VALIDO, titulo: '' }, { ...VALIDO, titulo: 'x'.repeat(121) }, { ...VALIDO, titulo: 3 },
    { ...VALIDO, descripcion: 'x'.repeat(1001) }, { ...VALIDO, descripcion: 5 },
    { ...VALIDO, url: '' }, { ...VALIDO, url: 'no es url' }, { ...VALIDO, url: 'http://github.com/ana/x' },
    { ...VALIDO, url: 'javascript:alert(1)' }, { ...VALIDO, url: 'https://usuario:clave@github.com/x' },
    { ...VALIDO, url: 'https://localhost/x' }, { ...VALIDO, url: `https://ejemplo.com/${'a'.repeat(300)}` },
    { titulo: 'Sin url' },
    { ...VALIDO, thumbnail_url: 'https://evil.test/x.png' }, { ...VALIDO, student_id: randomUUID() },
  ];
  for (const datos of invalidos) {
    it(`crear rechaza ${JSON.stringify(datos).slice(0, 70)}`, async () => {
      await expect(crearProyecto(sqlFalso, null, randomUUID(), datos)).rejects.toBeInstanceOf(DatosNoValidosError);
    });
  }

  it('actualizar: sin cambios, campos no editables o claves del prototipo → DatosNoValidosError', async () => {
    for (const cambios of [{}, { student_id: randomUUID() }, { id: randomUUID() }, JSON.parse('{"__proto__":"x"}'), { constructor: 'x' }]) {
      await expect(actualizarProyecto(sqlFalso, null, randomUUID(), randomUUID(), cambios)).rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('ids no uuid → null/[] sin consultar la BD', async () => {
    expect(await listarMisProyectos(sqlFalso, 'x')).toEqual([]);
    expect(await actualizarProyecto(sqlFalso, null, randomUUID(), 'x', { titulo: 'a' })).toBeNull();
    expect(await borrarProyecto(sqlFalso, null, randomUUID(), 'x')).toBe(false);
    expect(await listarProyectosVisibles(sqlFalso, 'x')).toBeNull();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('proyectos contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { tx: Sql; ana: string; anaStudent: string; berta: string };
  async function dosAlumnas(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const a = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      const b = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Berta', edition_id: ed.id });
      await fn({ tx, ana: a.usuario.id, anaStudent: a.alumno.id, berta: b.usuario.id });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('crea (recortando textos, descripción vacía → null), lista en orden de creación y audita', async () => {
    await dosAlumnas(async ({ tx, ana, anaStudent }) => {
      const p = await crearProyecto(tx, ana, ana, { titulo: '  Gestor  ', descripcion: '  ', url: ' https://github.com/ana/tareas ' });
      expect(p).toEqual({
        id: expect.any(String), student_id: anaStudent, titulo: 'Gestor', descripcion: null,
        url: 'https://github.com/ana/tareas', thumbnail_url: null, created_at: expect.any(Date),
      });
      const q = await crearProyecto(tx, ana, ana, { titulo: 'Web', url: 'https://ana.dev', descripcion: 'Portfolio' });
      expect((await listarMisProyectos(tx, ana)).map((x) => x.id)).toEqual([p!.id, q!.id]);

      const [log] = await tx`select id_usuario, operacion from "Audit_log" where tabla = 'Project' and id_registro = ${p!.id}`;
      expect(log).toEqual({ id_usuario: ana, operacion: 'INSERT' });
    });
  });

  it('usuario sin ficha → null; límite de proyectos por alumno', async () => {
    await dosAlumnas(async ({ tx, ana }) => {
      expect(await crearProyecto(tx, null, randomUUID(), VALIDO)).toBeNull();
      for (let i = 0; i < MAX_PROYECTOS; i++) await crearProyecto(tx, ana, ana, { ...VALIDO, titulo: `P${i}` });
      await expect(crearProyecto(tx, ana, ana, VALIDO)).rejects.toBeInstanceOf(LimiteProyectosError);
    });
  }, 60_000);

  it('editar y borrar solo el propio proyecto; el de otra alumna → null/false sin tocarlo', async () => {
    await dosAlumnas(async ({ tx, ana, berta }) => {
      const p = (await crearProyecto(tx, ana, ana, VALIDO))!;
      expect(await actualizarProyecto(tx, berta, berta, p.id, { titulo: 'Robado' })).toBeNull();
      expect(await borrarProyecto(tx, berta, berta, p.id)).toBe(false);
      expect((await listarMisProyectos(tx, ana))[0].titulo).toBe('Gestor de tareas');

      const e = await actualizarProyecto(tx, ana, ana, p.id, { titulo: 'Nuevo', descripcion: null });
      expect(e).toMatchObject({ id: p.id, titulo: 'Nuevo', descripcion: null, url: VALIDO.url });
      const [log] = await tx`
        select datos_anteriores, datos_nuevos from "Audit_log"
        where tabla = 'Project' and id_registro = ${p.id} and operacion = 'UPDATE'`;
      expect(log.datos_anteriores).toEqual({ titulo: 'Gestor de tareas', descripcion: null, student_id: p.student_id });
      expect(log.datos_nuevos).toEqual({ titulo: 'Nuevo', descripcion: null, student_id: p.student_id });

      expect(await borrarProyecto(tx, ana, ana, p.id)).toBe(true);
      expect(await listarMisProyectos(tx, ana)).toEqual([]);
      const [baja] = await tx`select datos_anteriores from "Audit_log" where tabla = 'Project' and id_registro = ${p.id} and operacion = 'DELETE'`;
      expect(baja.datos_anteriores).toMatchObject({ titulo: 'Nuevo', student_id: p.student_id });
    });
  });

  it('empresas: proyectos solo si el perfil es visible (activo y con consentimiento)', async () => {
    await dosAlumnas(async ({ tx, ana, anaStudent }) => {
      const p = (await crearProyecto(tx, ana, ana, VALIDO))!;
      expect(await listarProyectosVisibles(tx, anaStudent)).toBeNull();
      await activarPerfil(tx, ana, true);
      expect(await listarProyectosVisibles(tx, anaStudent)).toEqual([
        { id: p.id, titulo: p.titulo, descripcion: null, url: p.url, thumbnail_url: null },
      ]);
      await inactivarPerfil(tx, null, { userId: ana });
      expect(await listarProyectosVisibles(tx, anaStudent)).toBeNull();
    });
  });

  it('derecho al olvido: los proyectos desaparecen y su auditoría queda sin datos', async () => {
    await dosAlumnas(async ({ tx, ana, anaStudent }) => {
      const p = (await crearProyecto(tx, ana, ana, { ...VALIDO, titulo: 'Proyecto secreto' }))!;
      await borrarAlumno(tx, null, { studentId: anaStudent });
      expect(await tx`select 1 from "Project" where id = ${p.id}`).toHaveLength(0);
      const logs = await tx`select datos_nuevos from "Audit_log" where tabla = 'Project' and id_registro = ${p.id}`;
      expect(JSON.stringify(logs)).not.toContain('Proyecto secreto');
    });
  });
}, 30_000);
