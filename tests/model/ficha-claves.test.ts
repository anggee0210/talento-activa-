// Revisión 2026-12-01, hallazgo 1: las claves heredadas de Object.prototype no
// pueden colarse por la lista de campos editables de la ficha.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { actualizarFicha } from '../../src/model/ficha.js';
import { DatosNoValidosError } from '../../src/model/errores.js';
import { crearApp } from '../../src/app.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { altaAlumno } from '../../src/model/alumno.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const CLAVES_PROTOTIPO = ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__'];
// JSON.parse crea "__proto__" como clave propia (un literal no lo haría).
const cuerpo = (clave: string) => JSON.parse(`{${JSON.stringify(clave)}: "x"}`) as Record<string, unknown>;

describe('actualizarFicha: claves del prototipo (sin red)', () => {
  for (const clave of CLAVES_PROTOTIPO) {
    it(`"${clave}" → DatosNoValidosError sin consultar la BD`, async () => {
      await expect(actualizarFicha(sqlFalso, randomUUID(), randomUUID(), cuerpo(clave)))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    });
  }

  it('privacy con claves del prototipo → DatosNoValidosError', async () => {
    for (const clave of CLAVES_PROTOTIPO) {
      await expect(actualizarFicha(sqlFalso, randomUUID(), randomUUID(), { privacy: JSON.parse(`{${JSON.stringify(clave)}: true}`) }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('PATCH /api/ficha con claves del prototipo', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('responde 400 "Datos no válidos" (nunca 500)', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: ['http://localhost'], seguro: true });
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario } = await altaAlumno(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, nombre: 'Ana', edition_id: ed.id });
      await tx`update "User" set email_verified = true where id = ${usuario.id}`;
      const cookie = `sesion=${(await crearSesion(tx, usuario.id)).token}`;
      for (const clave of CLAVES_PROTOTIPO) {
        const res = await app.request('/api/ficha', {
          method: 'PATCH',
          headers: { cookie, origin: 'http://localhost', 'content-type': 'application/json' },
          body: `{${JSON.stringify(clave)}: "x"}`,
        });
        expect(res.status, clave).toBe(400);
        expect(await res.json()).toEqual({ error: 'Datos no válidos' });
      }
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }, 30_000);
});
