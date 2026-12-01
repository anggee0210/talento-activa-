import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { cargarDemo, borrarDemo, DOMINIO_DEMO } from '../../src/model/demo.js';
import { listarPerfilesVisibles } from '../../src/model/perfiles.js';
import { listarProyectosVisibles } from '../../src/model/proyecto.js';
import { competenciasVisibles } from '../../src/model/competencias.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('datos de demo', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(sql.begin(async (tx) => {
      await borrarDemo(tx as unknown as Sql); // parte de cero aunque la BD ya tenga la demo cargada
      await fn(tx as unknown as Sql);
      throw new Rollback();
    }))
      .rejects.toBeInstanceOf(Rollback);
  }
  const cuentasDemo = (tx: Sql) => tx`select rol from "User" where lower(email) like ${'%@' + DOMINIO_DEMO}`;

  it('carga ediciones, alumnos visibles con proyectos y skills, y una empresa socia; todo con emails del dominio de demo', async () => {
    await enTransaccion(async (tx) => {
      const r = await cargarDemo(tx);
      expect(r).toMatchObject({ ediciones: 2, alumnos: 4, empresas: 1 });

      const cuentas = await cuentasDemo(tx);
      expect(cuentas.filter((c) => c.rol === 'ALUMNO')).toHaveLength(4);
      expect(cuentas.filter((c) => c.rol === 'SOCIO')).toHaveLength(1);
      expect(cuentas.filter((c) => c.rol === 'ADMIN')).toHaveLength(0);

      // Al menos 3 perfiles visibles para empresas, con proyectos y competencias.
      const ids = (await tx`
        select s.id from "Student" s join "User" u on u.id = s.user_id
        where lower(u.email) like ${'%@' + DOMINIO_DEMO}`).map((f) => f.id as string);
      const visibles = (await listarPerfilesVisibles(tx)).filter((p) => ids.includes(p.id));
      expect(visibles.length).toBeGreaterThanOrEqual(3);
      expect((await listarProyectosVisibles(tx, visibles[0].id))!.length).toBeGreaterThan(0);
      expect((await competenciasVisibles(tx, visibles[0].id))!.skills.length).toBeGreaterThan(0);
    });
  });

  it('es idempotente: cargar dos veces no duplica', async () => {
    await enTransaccion(async (tx) => {
      await cargarDemo(tx);
      const segunda = await cargarDemo(tx);
      expect(segunda).toEqual({ ediciones: 0, alumnos: 0, empresas: 0 });
      expect(await cuentasDemo(tx)).toHaveLength(5);
    });
  });

  it('borrarDemo elimina cuentas, fichas, empresa y ediciones de demo, y no toca nada más', async () => {
    await enTransaccion(async (tx) => {
      const [ajena] = await tx`insert into "Edition" (nombre, anio) values ('Edición real', 2026) returning id`;
      await cargarDemo(tx);
      const r = await borrarDemo(tx);
      expect(r).toMatchObject({ alumnos: 4, empresas: 1, ediciones: 2 });
      expect(await cuentasDemo(tx)).toHaveLength(0);
      expect(await tx`select 1 from "Company" where nombre like 'Empresa Demo%'`).toHaveLength(0);
      expect(await tx`select 1 from "Edition" where id = ${ajena.id}`).toHaveLength(1);
    });
  });
}, 60_000);
