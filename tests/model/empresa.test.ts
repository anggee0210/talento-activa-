import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { altaEmpresa, listarEmpresas, marcarSocia } from '../../src/model/empresa.js';
import { crearUsuario, EmailYaRegistradoError } from '../../src/model/usuario.js';
import { DatosNoValidosError } from '../../src/model/errores.js';
import { hashToken } from '../../src/model/sesion-token.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;

describe('altaEmpresa / marcarSocia: validación (sin red)', () => {
  it('rechaza nombres vacíos, no texto o de más de 120 caracteres', async () => {
    for (const nombre of ['', '  ', undefined, 1, 'x'.repeat(121)]) {
      await expect(altaEmpresa(sqlFalso, null, { nombre: nombre as string, email: emailUnico() }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('rechaza es_socia que no sea booleano y contacto no texto o de más de 200 caracteres', async () => {
    for (const es_socia of ['true', 1, null]) {
      await expect(altaEmpresa(sqlFalso, null, { nombre: 'Acme', email: emailUnico(), es_socia: es_socia as unknown as boolean }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
    for (const contacto of [3, 'x'.repeat(201)]) {
      await expect(altaEmpresa(sqlFalso, null, { nombre: 'Acme', email: emailUnico(), contacto: contacto as string }))
        .rejects.toBeInstanceOf(DatosNoValidosError);
    }
  });

  it('marcarSocia: id no uuid → null; valor no booleano → DatosNoValidosError (sin consultar la BD)', async () => {
    expect(await marcarSocia(sqlFalso, null, 'no-es-uuid', true)).toBeNull();
    await expect(marcarSocia(sqlFalso, null, randomUUID(), 'si' as never)).rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('empresas contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql, adminId: string) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const admin = await crearUsuario(tx, null, { email: emailUnico(), password: 'contrasena-de-prueba-123', rol: 'ADMIN' });
      await fn(tx, admin.id);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }

  it('crea la empresa (no socia por defecto), su usuario SOCIO sin verificar enlazado y el enlace de activación, auditado', async () => {
    await enTransaccion(async (tx, adminId) => {
      const email = emailUnico();
      const r = await altaEmpresa(tx, adminId, { nombre: '  Acme  ', email, contacto: ' RRHH, 93 000 00 00 ' });

      expect(r.empresa).toEqual({ id: expect.any(String), nombre: 'Acme', es_socia: false, contacto: 'RRHH, 93 000 00 00', created_by: adminId });
      expect(r.usuario).toMatchObject({ email, rol: 'SOCIO', email_verified: false });
      expect(r.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(await tx`select 1 from "Email_verification_token" where token_sha256 = ${hashToken(r.token)} and user_id = ${r.usuario.id}`).toHaveLength(1);
      expect(await tx`select 1 from "Company_user_rel" where company_id = ${r.empresa.id} and user_id = ${r.usuario.id}`).toHaveLength(1);

      const tablas = (await tx`
        select tabla from "Audit_log" where operacion = 'INSERT' and id_usuario = ${adminId}
          and tabla in ('Company', 'Company_user_rel', 'User')`).map((l) => l.tabla).sort();
      expect(tablas).toEqual(['Company', 'Company_user_rel', 'User']);
    });
  });

  it('es_socia=true y contacto ausente → null', async () => {
    await enTransaccion(async (tx, adminId) => {
      const r = await altaEmpresa(tx, adminId, { nombre: 'Acme', email: emailUnico(), es_socia: true });
      expect(r.empresa).toMatchObject({ es_socia: true, contacto: null });
    });
  });

  it('email ya registrado → EmailYaRegistradoError y no queda la empresa creada', async () => {
    await enTransaccion(async (tx, adminId) => {
      const email = emailUnico();
      await altaEmpresa(tx, adminId, { nombre: 'Primera', email });
      const nombre = `Segunda ${randomUUID()}`;
      await expect(altaEmpresa(tx, adminId, { nombre, email: email.toUpperCase() })).rejects.toBeInstanceOf(EmailYaRegistradoError);
      expect(await tx`select 1 from "Company" where nombre = ${nombre}`).toHaveLength(0);
    });
  });

  it('marcarSocia cambia es_socia y audita el UPDATE con antes/después; inexistente → null', async () => {
    await enTransaccion(async (tx, adminId) => {
      const { empresa } = await altaEmpresa(tx, adminId, { nombre: 'Acme', email: emailUnico() });
      expect(await marcarSocia(tx, adminId, empresa.id, true)).toEqual({ ...empresa, es_socia: true });

      const [log] = await tx`
        select * from "Audit_log" where tabla = 'Company' and id_registro = ${empresa.id} and operacion = 'UPDATE'`;
      expect(log.id_usuario).toBe(adminId);
      expect(log.datos_anteriores).toMatchObject({ es_socia: false });
      expect(log.datos_nuevos).toMatchObject({ es_socia: true });

      expect(await marcarSocia(tx, adminId, randomUUID(), true)).toBeNull();
    });
  });

  it('listarEmpresas ordena por nombre e incluye los emails de sus usuarios (sin hash)', async () => {
    await enTransaccion(async (tx, adminId) => {
      const marca = randomUUID();
      const b = await altaEmpresa(tx, adminId, { nombre: `B ${marca}`, email: emailUnico() });
      const a = await altaEmpresa(tx, adminId, { nombre: `A ${marca}`, email: emailUnico() });
      const lista = (await listarEmpresas(tx)).filter((e) => e.nombre.endsWith(marca));
      expect(lista).toEqual([
        { ...a.empresa, usuarios: [{ id: a.usuario.id, email: a.usuario.email, email_verified: false }] },
        { ...b.empresa, usuarios: [{ id: b.usuario.id, email: b.usuario.email, email_verified: false }] },
      ]);
    });
  });
}, 30_000);
