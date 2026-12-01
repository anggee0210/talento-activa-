// Garantía heredada de register (retirado): en las altas por invitación el admin no
// elige ni ve la contraseña. La cuenta nace con un hash Argon2id de una contraseña
// aleatoria que nadie conoce, y una contraseña enviada en el cuerpo se ignora.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearApp } from '../../src/app.js';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion } from '../../src/model/sesion.js';
import { crearEdicion } from '../../src/model/edicion.js';
import { enviadorEnMemoria } from '../../src/model/email.js';

const PASSWORD = 'contrasena-de-prueba-123';
const ORIGEN = 'http://localhost';
const emailUnico = () => `test-${randomUUID()}@ejemplo.test`;
const post = (app: ReturnType<typeof crearApp>, ruta: string, body: unknown, cookie = '') =>
  app.request(ruta, {
    method: 'POST',
    headers: { cookie, origin: ORIGEN, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('altas por invitación: el admin no fija la contraseña', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  it('alumnos y empresas: hash Argon2id aleatorio y distinto; la contraseña del cuerpo se ignora; no sale en la respuesta', async () => {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, origenes: [ORIGEN], seguro: true, email: enviadorEnMemoria() });
      const admin = await crearUsuario(tx, null, { email: emailUnico(), password: PASSWORD, rol: 'ADMIN' });
      await tx`update "User" set email_verified = true where id = ${admin.id}`;
      const cookie = `sesion=${(await crearSesion(tx, admin.id)).token}`;
      const edicion = (await crearEdicion(tx, null, { nombre: 'Ed', anio: 2026 })).id;

      const emailAlumno = emailUnico();
      const emailSocio = emailUnico();
      const altas = [
        await post(app, '/api/alumnos', { email: emailAlumno, nombre: 'Ana', edition_id: edicion, password: PASSWORD }, cookie),
        await post(app, '/api/empresas', { nombre: `Acme ${randomUUID()}`, email: emailSocio, password: PASSWORD }, cookie),
      ];
      for (const res of altas) {
        expect(res.status).toBe(201);
        const texto = await res.text();
        expect(texto).not.toContain('password');
        expect(texto).not.toContain('argon2');
      }

      const filas = await tx`select password_hash from "User" where lower(email) in (lower(${emailAlumno}), lower(${emailSocio}))`;
      expect(filas).toHaveLength(2);
      for (const f of filas) expect(f.password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(filas[0].password_hash).not.toBe(filas[1].password_hash);

      for (const email of [emailAlumno, emailSocio]) {
        expect((await post(app, '/api/auth/login', { email, password: PASSWORD })).status).toBe(401);
      }
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }, 30_000);
});
