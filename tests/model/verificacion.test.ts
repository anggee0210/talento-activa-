import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { invitarUsuario, crearUsuario } from '../../src/model/usuario.js';
import { crearSesion, resolverSesion } from '../../src/model/sesion.js';
import { autenticar } from '../../src/model/autenticacion.js';
import { hashToken, generarToken } from '../../src/model/sesion-token.js';
import { crearTokenVerificacion, activarCuenta, CADUCIDAD_INVITACION_MS } from '../../src/model/verificacion.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

const DIA = 24 * 60 * 60 * 1000;
const AHORA = new Date('2026-11-26T10:00:00.000Z');
const NUEVA = 'mi-contrasena-elegida-1';
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

describe('activarCuenta: validación (sin red)', () => {
  it('token con formato inválido → null sin consultar la BD', async () => {
    expect(await activarCuenta(sqlFalso, 'corto', NUEVA, AHORA)).toBeNull();
  });

  it('contraseña no válida → DatosNoValidosError sin consultar la BD (no gasta el enlace)', async () => {
    await expect(activarCuenta(sqlFalso, generarToken(), 'corta', AHORA)).rejects.toBeInstanceOf(DatosNoValidosError);
    await expect(activarCuenta(sqlFalso, generarToken(), 'contraseña-con-eñe', AHORA)).rejects.toBeInstanceOf(DatosNoValidosError);
  });

  it('la invitación caduca a los 7 días', () => {
    expect(CADUCIDAD_INVITACION_MS).toBe(7 * DIA);
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('verificación de email contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(sql.begin(async (tx0) => { await fn(tx0 as unknown as Sql); throw new Rollback(); }))
      .rejects.toBeInstanceOf(Rollback);
  }
  const invitado = (tx: Sql) => invitarUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, rol: 'ALUMNO' });

  it('crearTokenVerificacion: token opaco; en BD solo su SHA-256 y caducidad a 7 días', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      const { token, expira } = await crearTokenVerificacion(tx, null, u.id, AHORA);
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(expira).toEqual(new Date(AHORA.getTime() + 7 * DIA));
      const [fila] = await tx`select token_sha256, expires_at, used_at from "Email_verification_token" where user_id = ${u.id}`;
      expect(fila).toEqual({ token_sha256: hashToken(token), expires_at: expira, used_at: null });
    });
  });

  it('activarCuenta: fija la contraseña elegida, marca email_verified y permite entrar', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      const { token } = await crearTokenVerificacion(tx, null, u.id, AHORA);
      const activado = await activarCuenta(tx, token, NUEVA, new Date(AHORA.getTime() + DIA));
      expect(activado).toMatchObject({ id: u.id, email: u.email, email_verified: true });
      expect(activado).not.toHaveProperty('password_hash');
      expect(await autenticar(tx, u.email, NUEVA)).toMatchObject({ id: u.id, email_verified: true });
    });
  });

  it('antes de activar nadie puede entrar (la contraseña inicial es aleatoria)', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      expect(await autenticar(tx, u.email, NUEVA)).toBeNull();
    });
  });

  it('un solo uso: el segundo intento con el mismo enlace → null y no cambia la contraseña', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      const { token } = await crearTokenVerificacion(tx, null, u.id, AHORA);
      expect(await activarCuenta(tx, token, NUEVA, AHORA)).not.toBeNull();
      expect(await activarCuenta(tx, token, 'otra-contrasena-distinta', AHORA)).toBeNull();
      expect(await autenticar(tx, u.email, NUEVA)).not.toBeNull();
    });
  });

  it('caducado (a los 7 días exactos) → null', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      const { token } = await crearTokenVerificacion(tx, null, u.id, AHORA);
      expect(await activarCuenta(tx, token, NUEVA, new Date(AHORA.getTime() + CADUCIDAD_INVITACION_MS))).toBeNull();
    });
  });

  it('token desconocido → null', async () => {
    await enTransaccion(async (tx) => {
      expect(await activarCuenta(tx, generarToken(), NUEVA, AHORA)).toBeNull();
    });
  });

  it('reenviar invalida el enlace anterior', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      const viejo = await crearTokenVerificacion(tx, null, u.id, AHORA);
      const nuevo = await crearTokenVerificacion(tx, null, u.id, AHORA);
      expect(await activarCuenta(tx, viejo.token, NUEVA, AHORA)).toBeNull();
      expect(await activarCuenta(tx, nuevo.token, NUEVA, AHORA)).not.toBeNull();
    });
  });

  it('al activar se cierran las sesiones que hubiera abiertas de esa cuenta', async () => {
    await enTransaccion(async (tx) => {
      const u = await crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: 'contrasena-de-prueba-123', rol: 'SOCIO' });
      const sesion = await crearSesion(tx, u.id);
      const { token } = await crearTokenVerificacion(tx, null, u.id, AHORA);
      await activarCuenta(tx, token, NUEVA, AHORA);
      expect(await resolverSesion(tx, sesion.token)).toBeNull();
    });
  });

  it('audita la activación sin hash de contraseña ni token', async () => {
    await enTransaccion(async (tx) => {
      const u = await invitado(tx);
      const { token } = await crearTokenVerificacion(tx, null, u.id, AHORA);
      await activarCuenta(tx, token, NUEVA, AHORA);
      const logs = await tx`
        select tabla, operacion, id_usuario,
               coalesce(datos_anteriores::text,'') || coalesce(datos_nuevos::text,'') as txt
        from "Audit_log" where (tabla = 'User' and id_registro = ${u.id} and operacion = 'UPDATE')
           or (tabla = 'Email_verification_token' and (datos_nuevos->>'user_id' = ${u.id} or datos_anteriores->>'user_id' = ${u.id}))`;
      expect(logs.some((l) => l.tabla === 'User' && l.txt.includes('"email_verified": true'))).toBe(true);
      expect(logs.some((l) => l.tabla === 'Email_verification_token' && l.operacion === 'INSERT')).toBe(true);
      for (const l of logs) {
        expect(l.txt).not.toContain('argon2');
        expect(l.txt).not.toContain(token);
        expect(l.txt).not.toContain(hashToken(token));
      }
      const userUpdate = logs.find((l) => l.tabla === 'User')!;
      expect(userUpdate.id_usuario).toBe(u.id); // lo hace el propio invitado
    });
  });
});
