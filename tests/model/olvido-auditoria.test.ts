// Revisión 2026-12-01 (2), hallazgos 1 y 4: tras el derecho al olvido no puede quedar
// NINGÚN dato personal del alumno en Audit_log. Se busca en todo el texto de la
// auditoría (no con el mismo filtro que usa la implementación) y los datos se crean
// con las funciones reales del modelo (ficha, proyectos, competencias, empleo).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { borrarAlumno, borrarMiCuenta } from '../../src/model/olvido.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { actualizarFicha } from '../../src/model/ficha.js';
import { activarPerfil } from '../../src/model/estado.js';
import { crearProyecto, actualizarProyecto, borrarProyecto } from '../../src/model/proyecto.js';
import { crearEntradaCatalogo, reemplazarSkills } from '../../src/model/competencias.js';
import { hashPassword } from '../../src/model/password.js';

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}
const PASSWORD = 'mi-contrasena-123';

describe.skipIf(!hayBD)('derecho al olvido: auditoría limpia de datos personales', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  for (const via of ['admin', 'alumno'] as const) {
    it(`(${via}) ningún dato personal sobrevive en Audit_log`, async () => {
      await expect(sql.begin(async (tx0) => {
        const tx = tx0 as unknown as Sql;
        const marca = randomUUID().slice(0, 8);
        const datos = {
          email: `olvido-${marca}@ejemplo.test`, nombre: `Nombre ${marca}`, bio: `Bio ${marca}`,
          ubicacion: `Ciudad ${marca}`, titulo: `Proyecto ${marca}`, url: `https://ejemplo.com/${marca}`,
          titulo2: `Borrado ${marca}`,
        };
        const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
        const { usuario, alumno } = await altaAlumno(tx, null, { email: datos.email, nombre: datos.nombre, edition_id: ed.id });
        const u = usuario.id;
        await tx`update "User" set password_hash = ${await hashPassword(PASSWORD)}, email_verified = true where id = ${u}`;
        await actualizarFicha(tx, u, u, { bio: datos.bio, ubicacion: datos.ubicacion, privacy: { bio: true } });
        await activarPerfil(tx, u, true);
        const p = (await crearProyecto(tx, u, u, { titulo: datos.titulo, url: datos.url }))!;
        await actualizarProyecto(tx, u, u, p.id, { descripcion: `Desc ${marca}` });
        const q = (await crearProyecto(tx, u, u, { titulo: datos.titulo2, url: `${datos.url}/b` }))!;
        await borrarProyecto(tx, u, u, q.id);
        const skill = await crearEntradaCatalogo(tx, null, 'skills', `Skill ${marca}`);
        await reemplazarSkills(tx, u, u, [{ id: skill.id, nivel: 'medio' }]);

        if (via === 'admin') expect(await borrarAlumno(tx, null, { studentId: alumno.id })).toBe(true);
        else expect(await borrarMiCuenta(tx, u, PASSWORD)).toBe(true);

        const [{ texto }] = await tx`
          select coalesce(string_agg(coalesce(datos_anteriores::text, '') || ' ' || coalesce(datos_nuevos::text, ''), ' '), '') as texto
          from "Audit_log"`;
        for (const [campo, valor] of Object.entries(datos)) {
          expect(texto.includes(valor), `${campo} sigue en Audit_log`).toBe(false);
        }
        expect(texto).not.toContain(`Desc ${marca}`);
        // La traza existe (tabla/operación) y la baja queda registrada.
        const [baja] = await tx`
          select id_usuario, datos_nuevos from "Audit_log"
          where tabla = 'Student' and id_registro = ${alumno.id} and operacion = 'DELETE'`;
        expect(baja.datos_nuevos).toEqual({ motivo: 'derecho_al_olvido' });
        // El catálogo no es dato personal: se conserva.
        expect(texto).toContain(`Skill ${marca}`);
        throw new Rollback();
      })).rejects.toBeInstanceOf(Rollback);
    });
  }
});
