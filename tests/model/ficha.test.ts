import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import {
  obtenerFicha, actualizarFicha, proyectarParaEmpresa, CAMPOS_PRIVADOS, type Ficha,
} from '../../src/model/ficha.js';
import { altaAlumno } from '../../src/model/alumno.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

const fichaEjemplo = (privacy: Partial<Record<string, boolean>> = {}): Ficha => ({
  id: randomUUID(), user_id: randomUUID(), edition_id: randomUUID(), nombre: 'Ana',
  foto_url: 'https://x.test/f.jpg', bio: 'Bio', ubicacion: 'Barcelona', disponibilidad_traslado: true,
  modalidad: 'remoto', estado_laboral: 'buscando', cv_url: 'https://x.test/cv.pdf',
  linkedin: 'https://www.linkedin.com/in/ana', github: 'https://github.com/ana',
  current_company_id: randomUUID(), estado: 'activo', consent_at: null, filled_at: null, created_at: new Date(),
  privacy: Object.fromEntries(CAMPOS_PRIVADOS.map((c) => [c, privacy[c] === true])) as Ficha['privacy'],
});

describe('proyectarParaEmpresa (pura)', () => {
  it('sin configurar: solo id, nombre y edición (todo lo demás oculto por defecto)', () => {
    const f = fichaEjemplo();
    expect(proyectarParaEmpresa(f)).toEqual({ id: f.id, nombre: 'Ana', edition_id: f.edition_id });
  });

  it('el empleo (current_company_id) también es privado: oculto por defecto, visible solo si se marca', () => {
    expect(CAMPOS_PRIVADOS).toContain('current_company_id');
    const f = fichaEjemplo();
    expect(proyectarParaEmpresa(f)).not.toHaveProperty('current_company_id');
    const g = fichaEjemplo({ current_company_id: true });
    expect(proyectarParaEmpresa(g)).toEqual({ id: g.id, nombre: 'Ana', edition_id: g.edition_id, current_company_id: g.current_company_id });
  });

  it('muestra exactamente los campos marcados visibles; nunca user_id, privacy, estado ni fechas internas', () => {
    const f = fichaEjemplo({ bio: true, github: true, disponibilidad_traslado: true });
    expect(proyectarParaEmpresa(f)).toEqual({
      id: f.id, nombre: 'Ana', edition_id: f.edition_id, bio: 'Bio', github: 'https://github.com/ana', disponibilidad_traslado: true,
    });
  });

  it('todos visibles → todos los campos privados presentes', () => {
    const f = fichaEjemplo(Object.fromEntries(CAMPOS_PRIVADOS.map((c) => [c, true])));
    const p = proyectarParaEmpresa(f);
    for (const c of CAMPOS_PRIVADOS) expect(p).toHaveProperty(c, f[c]);
    for (const c of ['user_id', 'privacy', 'estado', 'consent_at', 'filled_at', 'created_at']) expect(p).not.toHaveProperty(c);
  });
});

describe('actualizarFicha: validación (sin red)', () => {
  const invalidos: Record<string, unknown>[] = [
    { nombre: '' }, { nombre: 'x'.repeat(121) }, { nombre: 3 },
    { bio: 'x'.repeat(2001) }, { bio: 5 }, { ubicacion: 'x'.repeat(121) },
    { disponibilidad_traslado: 'si' }, { modalidad: 'oficina' }, { estado_laboral: 'parado' },
    { linkedin: 'http://www.linkedin.com/in/ana' }, { linkedin: 'https://evil.test/in/ana' }, { linkedin: 'javascript:alert(1)' },
    { github: 'https://github.com.evil.test/ana' }, { github: 'no es url' }, { github: `https://github.com/${'a'.repeat(300)}` },
    { privacy: { bio: 'si' } }, { privacy: { password_hash: true } }, { privacy: [] }, { privacy: null },
    // Campos no editables por el alumno:
    { estado: 'activo' }, { foto_url: 'https://x.test/f.jpg' }, { edition_id: randomUUID() }, { user_id: randomUUID() },
    { current_company_id: randomUUID() }, // la empresa no la elige el alumno (solo su visibilidad)
    {},
  ];
  for (const cambios of invalidos) {
    it(`rechaza ${JSON.stringify(cambios).slice(0, 60)}`, async () => {
      await expect(actualizarFicha(sqlFalso, randomUUID(), randomUUID(), cambios)).rejects.toBeInstanceOf(DatosNoValidosError);
    });
  }

  it('obtenerFicha con id no uuid → null sin consultar la BD', async () => {
    expect(await obtenerFicha(sqlFalso, 'no-es-uuid')).toBeNull();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('ficha del alumno contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function conAlumno(fn: (tx: Sql, userId: string) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const ed = await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 });
      const { usuario } = await altaAlumno(tx, null, { email: emailUnico(), nombre: 'Ana', edition_id: ed.id });
      await fn(tx, usuario.id);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('obtenerFicha devuelve la ficha recién creada con privacy todo a false; usuario sin ficha → null', async () => {
    await conAlumno(async (tx, userId) => {
      const f = await obtenerFicha(tx, userId);
      expect(f).toMatchObject({
        user_id: userId, nombre: 'Ana', bio: null, linkedin: null, disponibilidad_traslado: false,
        estado: 'inactivo', consent_at: null, filled_at: null,
      });
      expect(f!.privacy).toEqual(Object.fromEntries(CAMPOS_PRIVADOS.map((c) => [c, false])));
      expect(await obtenerFicha(tx, randomUUID())).toBeNull();
    });
  });

  it('actualizarFicha aplica cambios parciales, recorta textos, vacío → null, mezcla privacy, fija filled_at y audita solo lo cambiado', async () => {
    await conAlumno(async (tx, userId) => {
      const ahora = new Date('2026-12-01T10:00:00Z');
      const f = await actualizarFicha(tx, userId, userId, {
        bio: '  Desarrolladora full stack  ', ubicacion: '', modalidad: 'hibrido', estado_laboral: 'buscando',
        disponibilidad_traslado: true, github: 'https://github.com/ana', linkedin: 'https://es.linkedin.com/in/ana',
        privacy: { bio: true, github: true },
      }, ahora);
      expect(f).toMatchObject({
        nombre: 'Ana', bio: 'Desarrolladora full stack', ubicacion: null, modalidad: 'hibrido', estado_laboral: 'buscando',
        disponibilidad_traslado: true, github: 'https://github.com/ana', linkedin: 'https://es.linkedin.com/in/ana',
        filled_at: ahora,
      });
      expect(f!.privacy).toMatchObject({ bio: true, github: true, linkedin: false, cv_url: false, current_company_id: false });

      // Segunda edición: privacy se mezcla (no se pierde lo anterior) y modalidad null la borra.
      const g = await actualizarFicha(tx, userId, userId, { privacy: { github: false, linkedin: true }, modalidad: null }, ahora);
      expect(g!.privacy).toMatchObject({ bio: true, github: false, linkedin: true });
      expect(g!.modalidad).toBeNull();
      expect(await obtenerFicha(tx, userId)).toEqual(g);

      const logs = await tx`
        select datos_anteriores, datos_nuevos, id_usuario from "Audit_log"
        where tabla = 'Student' and id_registro = ${g!.id} and operacion = 'UPDATE'`;
      expect(logs).toHaveLength(2);
      const ultimo = logs.find((l) => l.datos_nuevos.modalidad === null)!;
      expect(ultimo.id_usuario).toBe(userId);
      expect(Object.keys(ultimo.datos_nuevos).sort()).toEqual(['filled_at', 'modalidad', 'privacy']);
      expect(ultimo.datos_anteriores).toMatchObject({ modalidad: 'hibrido' });
    });
  });

  it('actualizarFicha de un usuario sin ficha → null', async () => {
    await conAlumno(async (tx) => {
      expect(await actualizarFicha(tx, null, randomUUID(), { bio: 'x' })).toBeNull();
    });
  });
}, 30_000);
