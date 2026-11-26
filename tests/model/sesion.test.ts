import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearSesion, resolverSesion, borrarSesion } from '../../src/model/sesion.js';
import { hashToken, generarToken } from '../../src/model/sesion-token.js';

const DIA = 24 * 60 * 60 * 1000;
const PASSWORD = 'contrasena-de-prueba-123';
const AHORA = new Date('2026-11-26T10:00:00.000Z');
const en = (dias: number) => new Date(AHORA.getTime() + dias * DIA);

describe('resolverSesion / borrarSesion sin red', () => {
  const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

  it('token con formato no válido → null sin consultar la BD', async () => {
    expect(await resolverSesion(sqlFalso, '', AHORA)).toBeNull();
    expect(await resolverSesion(sqlFalso, 'corto', AHORA)).toBeNull();
    expect(await resolverSesion(sqlFalso, undefined as never, AHORA)).toBeNull();
  });

  it('borrar con token no válido no hace nada (idempotente)', async () => {
    await expect(borrarSesion(sqlFalso, 'corto')).resolves.toBeUndefined();
  });
});

const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe.skipIf(!hayBD)('sesiones contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(
      sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }),
    ).rejects.toBeInstanceOf(Rollback);
  }
  const nuevoUsuario = (tx: Sql, rol: 'ADMIN' | 'SOCIO' | 'ALUMNO' = 'ALUMNO') =>
    crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: PASSWORD, rol });

  it('crearSesion devuelve un token opaco y caduca a los 30 días', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const s = await crearSesion(tx, u.id, AHORA);
      expect(s.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(s.expira).toEqual(en(30));
    });
  });

  it('en la BD solo se guarda el SHA-256 del token, nunca el token', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      const filas = await tx`select token_sha256, expires_at from "Session" where user_id = ${u.id}`;
      expect(filas).toHaveLength(1);
      expect(filas[0].token_sha256).toBe(hashToken(token));
      const todo = await tx`select row_to_json(s)::text as txt from "Session" s where user_id = ${u.id}`;
      expect(todo[0].txt).not.toContain(token);
    });
  });

  it('resolverSesion devuelve el Actor {id, rol} de una sesión válida', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx, 'SOCIO');
      const { token } = await crearSesion(tx, u.id, AHORA);
      const r = await resolverSesion(tx, token, en(1));
      expect(r).toEqual({ actor: { id: u.id, rol: 'SOCIO' }, expira: en(30), renovada: false });
    });
  });

  it('token desconocido → null', async () => {
    await enTransaccion(async (tx) => {
      expect(await resolverSesion(tx, generarToken(), AHORA)).toBeNull();
    });
  });

  it('sesión caducada → null y se borra la fila', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      expect(await resolverSesion(tx, token, en(30))).toBeNull(); // justo al caducar
      expect(await tx`select 1 from "Session" where user_id = ${u.id}`).toHaveLength(0);
    });
  });

  it('usuario borrado → null (y la sesión ya no existe)', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      await tx`delete from "User" where id = ${u.id}`;
      expect(await resolverSesion(tx, token, en(1))).toBeNull();
      expect(await tx`select 1 from "Session" where token_sha256 = ${hashToken(token)}`).toHaveLength(0);
    });
  });

  it('renovación deslizante: con <15 días restantes extiende a 30 desde ahora', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      const momento = en(16); // quedan 14 días
      const r = await resolverSesion(tx, token, momento);
      const esperada = new Date(momento.getTime() + 30 * DIA);
      expect(r).toEqual({ actor: { id: u.id, rol: 'ALUMNO' }, expira: esperada, renovada: true });
      const [fila] = await tx`select expires_at from "Session" where token_sha256 = ${hashToken(token)}`;
      expect(fila.expires_at).toEqual(esperada);
    });
  });

  it('sin renovación si quedan 15 días o más', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      const r = await resolverSesion(tx, token, en(15)); // quedan exactamente 15
      expect(r?.renovada).toBe(false);
      expect(r?.expira).toEqual(en(30));
    });
  });

  it('borrarSesion elimina la sesión y es idempotente', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      await borrarSesion(tx, token);
      expect(await resolverSesion(tx, token, en(1))).toBeNull();
      await expect(borrarSesion(tx, token)).resolves.toBeUndefined();
    });
  });

  it('audita crear, renovar y borrar sin token ni hash del token', async () => {
    await enTransaccion(async (tx) => {
      const u = await nuevoUsuario(tx);
      const { token } = await crearSesion(tx, u.id, AHORA);
      await resolverSesion(tx, token, en(16));
      await borrarSesion(tx, token);
      const logs = await tx`
        select operacion, id_usuario, coalesce(datos_anteriores::text,'') || coalesce(datos_nuevos::text,'') as txt
        from "Audit_log" where tabla = 'Session' and (datos_nuevos->>'user_id' = ${u.id} or datos_anteriores->>'user_id' = ${u.id})
        order by "timestamp", operacion desc`;
      expect(logs.map((l) => l.operacion).sort()).toEqual(['DELETE', 'INSERT', 'UPDATE']);
      for (const l of logs) {
        expect(l.id_usuario).toBe(u.id);
        expect(l.txt).not.toContain(token);
        expect(l.txt).not.toContain(hashToken(token));
      }
    });
  });
});
