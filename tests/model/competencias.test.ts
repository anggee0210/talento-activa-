import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import {
  listarCatalogo, crearEntradaCatalogo, obtenerMisCompetencias, reemplazarSkills, reemplazarIdiomas,
  competenciasVisibles, EntradaDuplicadaError, MAX_SKILLS, MAX_IDIOMAS,
} from '../../src/model/competencias.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { activarPerfil } from '../../src/model/estado.js';
import { borrarAlumno } from '../../src/model/olvido.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('competencias: validación (sin red)', () => {
  it('reemplazarSkills rechaza formas y niveles no válidos', async () => {
    const id = randomUUID();
    const malos: unknown[] = [
      null, 'x', {}, [{ id, nivel: 'experto' }], [{ id: 'x', nivel: 'medio' }], [{ nivel: 'medio' }],
      [{ id, nivel: 'medio' }, { id, nivel: 'basico' }], // repetido
      [{ id, nivel: 'medio', extra: 1 }], [JSON.parse(`{"id":"${id}","nivel":"medio","__proto__":"x"}`)],
      Array.from({ length: MAX_SKILLS + 1 }, () => ({ id: randomUUID(), nivel: 'medio' })),
    ];
    for (const lista of malos) {
      await expect(reemplazarSkills(sqlFalso, null, randomUUID(), lista as never)).rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('reemplazarIdiomas usa los niveles MCER y su propio máximo', async () => {
    await expect(reemplazarIdiomas(sqlFalso, null, randomUUID(), [{ id: randomUUID(), nivel: 'medio' }] as never))
      .rejects.toBeInstanceOf(DatosNoValidosError);
    await expect(reemplazarIdiomas(sqlFalso, null, randomUUID(),
      Array.from({ length: MAX_IDIOMAS + 1 }, () => ({ id: randomUUID(), nivel: 'B2' })) as never))
      .rejects.toBeInstanceOf(DatosNoValidosError);
  });

  it('crearEntradaCatalogo rechaza nombres vacíos o largos; tipo desconocido', async () => {
    for (const nombre of ['', '  ', 'x'.repeat(61), 5]) {
      await expect(crearEntradaCatalogo(sqlFalso, null, 'skills', nombre as string)).rejects.toBeInstanceOf(DatosNoValidosError);
    }
    await expect(crearEntradaCatalogo(sqlFalso, null, 'otro' as never, 'X')).rejects.toBeInstanceOf(DatosNoValidosError);
  });

  it('ids no uuid → null sin consultar la BD', async () => {
    expect(await obtenerMisCompetencias(sqlFalso, 'x')).toBeNull();
    expect(await reemplazarSkills(sqlFalso, null, 'x', [])).toBeNull();
    expect(await competenciasVisibles(sqlFalso, 'x')).toBeNull();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('competencias contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  type Ctx = { tx: Sql; userId: string; studentId: string };
  async function conAlumno(fn: (c: Ctx) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario, alumno } = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      await fn({ tx, userId: usuario.id, studentId: alumno.id });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('catálogo: el admin añade entradas (duplicado sin distinguir mayúsculas → error) y se listan por nombre', async () => {
    await conAlumno(async ({ tx }) => {
      const nombre = `Tec ${randomUUID()}`;
      const e = await crearEntradaCatalogo(tx, null, 'skills', `  ${nombre}  `);
      expect(e).toEqual({ id: expect.any(String), nombre });
      await expect(crearEntradaCatalogo(tx, null, 'skills', nombre.toUpperCase())).rejects.toBeInstanceOf(EntradaDuplicadaError);
      const lista = await listarCatalogo(tx, 'skills');
      expect(lista).toContainEqual(e);
      const nombres = lista.map((x) => x.nombre);
      expect(nombres).toEqual([...nombres].sort((a, b) => a.localeCompare(b, 'es')));
      const [log] = await tx`select operacion from "Audit_log" where tabla = 'Skill' and id_registro = ${e.id}`;
      expect(log.operacion).toBe('INSERT');
      // Idiomas es un catálogo aparte.
      expect((await listarCatalogo(tx, 'idiomas')).map((x) => x.id)).not.toContain(e.id);
    });
  });

  it('el alumno reemplaza sus skills e idiomas; se leen con nombre y nivel; se audita antes/después', async () => {
    await conAlumno(async ({ tx, userId, studentId }) => {
      const [js, sqlSkill] = await Promise.all([
        crearEntradaCatalogo(tx, null, 'skills', `JS ${randomUUID()}`),
        crearEntradaCatalogo(tx, null, 'skills', `SQL ${randomUUID()}`),
      ]);
      const ingles = await crearEntradaCatalogo(tx, null, 'idiomas', `Inglés ${randomUUID()}`);

      expect(await obtenerMisCompetencias(tx, userId)).toEqual({ skills: [], idiomas: [] });

      await reemplazarSkills(tx, userId, userId, [{ id: js.id, nivel: 'avanzado' }, { id: sqlSkill.id, nivel: 'basico' }]);
      const r = await reemplazarSkills(tx, userId, userId, [{ id: sqlSkill.id, nivel: 'medio' }]);
      expect(r).toEqual([{ id: sqlSkill.id, nombre: sqlSkill.nombre, nivel: 'medio' }]);
      await reemplazarIdiomas(tx, userId, userId, [{ id: ingles.id, nivel: 'B2' }]);

      expect(await obtenerMisCompetencias(tx, userId)).toEqual({
        skills: [{ id: sqlSkill.id, nombre: sqlSkill.nombre, nivel: 'medio' }],
        idiomas: [{ id: ingles.id, nombre: ingles.nombre, nivel: 'B2' }],
      });

      const logs = await tx`
        select datos_anteriores, datos_nuevos from "Audit_log"
        where tabla = 'Skill_student_rel' and id_registro = ${studentId} order by datos_nuevos->>'n'`;
      expect(logs).toHaveLength(2);
      const ultimo = logs.find((l) => l.datos_nuevos.skills.length === 1)!;
      expect(ultimo.datos_anteriores.skills).toHaveLength(2);
      expect(ultimo.datos_nuevos).toEqual({ student_id: studentId, skills: [{ id: sqlSkill.id, nivel: 'medio' }] });
    });
  });

  it('entradas inexistentes en el catálogo → DatosNoValidosError y no cambia nada', async () => {
    await conAlumno(async ({ tx, userId }) => {
      await expect(reemplazarSkills(tx, userId, userId, [{ id: randomUUID(), nivel: 'medio' }])).rejects.toBeInstanceOf(DatosNoValidosError);
      // Un id de idioma no vale como skill.
      const ingles = await crearEntradaCatalogo(tx, null, 'idiomas', `Inglés ${randomUUID()}`);
      await expect(reemplazarSkills(tx, userId, userId, [{ id: ingles.id, nivel: 'medio' }])).rejects.toBeInstanceOf(DatosNoValidosError);
      expect(await obtenerMisCompetencias(tx, userId)).toEqual({ skills: [], idiomas: [] });
    });
  });

  it('usuario sin ficha → null', async () => {
    await conAlumno(async ({ tx }) => {
      expect(await obtenerMisCompetencias(tx, randomUUID())).toBeNull();
      expect(await reemplazarSkills(tx, null, randomUUID(), [])).toBeNull();
    });
  });

  it('empresas: solo con perfil visible; derecho al olvido borra relaciones y vacía la traza', async () => {
    await conAlumno(async ({ tx, userId, studentId }) => {
      const js = await crearEntradaCatalogo(tx, null, 'skills', `JS ${randomUUID()}`);
      await reemplazarSkills(tx, userId, userId, [{ id: js.id, nivel: 'avanzado' }]);
      expect(await competenciasVisibles(tx, studentId)).toBeNull();
      await activarPerfil(tx, userId, true);
      expect(await competenciasVisibles(tx, studentId)).toEqual({
        skills: [{ id: js.id, nombre: js.nombre, nivel: 'avanzado' }], idiomas: [],
      });

      await borrarAlumno(tx, null, { studentId });
      expect(await tx`select 1 from "Skill_student_rel" where student_id = ${studentId}`).toHaveLength(0);
      const logs = await tx`select datos_nuevos from "Audit_log" where tabla = 'Skill_student_rel' and id_registro = ${studentId}`;
      for (const l of logs) expect(l.datos_nuevos).toBeNull();
      // El catálogo no se toca.
      expect(await tx`select 1 from "Skill" where id = ${js.id}`).toHaveLength(1);
    });
  });
}, 30_000);
