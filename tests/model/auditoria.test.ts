import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { registrarAuditoria, sanitizarDatos } from '../../src/model/auditoria.js';
import { DatosNoValidosError } from '../../src/model/errores.js';

describe('sanitizarDatos (sin red)', () => {
  it('elimina hash de contraseña, contraseña y tokens', () => {
    const limpio = sanitizarDatos({
      id: 'u1',
      email: 'a@b.c',
      password_hash: '$argon2id$...',
      password: 'en-claro',
      token: 'opaco',
      token_sha256: 'abc123',
    });
    expect(limpio).toEqual({ id: 'u1', email: 'a@b.c' });
  });

  it('elimina los campos sensibles también en objetos anidados y arrays', () => {
    const limpio = sanitizarDatos({
      usuario: { email: 'a@b.c', password_hash: 'h' },
      sesiones: [{ id: 's1', token_sha256: 'x' }],
    });
    expect(limpio).toEqual({ usuario: { email: 'a@b.c' }, sesiones: [{ id: 's1' }] });
  });

  it('no modifica el objeto original', () => {
    const original = { email: 'a@b.c', password_hash: 'h' };
    sanitizarDatos(original);
    expect(original).toEqual({ email: 'a@b.c', password_hash: 'h' });
  });

  it('null/undefined se quedan en null', () => {
    expect(sanitizarDatos(null)).toBeNull();
    expect(sanitizarDatos(undefined)).toBeNull();
  });
});

describe('registrarAuditoria: validación (sin red)', () => {
  it('rechaza operaciones distintas de INSERT/UPDATE/DELETE', async () => {
    const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
    await expect(
      registrarAuditoria(sqlFalso, { idUsuario: null, tabla: 'User', idRegistro: null, operacion: 'SELECT' as never }),
    ).rejects.toBeInstanceOf(DatosNoValidosError);
  });

  it('rechaza una tabla vacía', async () => {
    const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
    await expect(
      registrarAuditoria(sqlFalso, { idUsuario: null, tabla: '', idRegistro: null, operacion: 'INSERT' }),
    ).rejects.toBeInstanceOf(DatosNoValidosError);
  });
});

const hayBD = !!process.env.DATABASE_URL;

// Cada test corre dentro de una transacción que se revierte: no deja filas en la BD.
class Rollback extends Error {}

describe.skipIf(!hayBD)('registrarAuditoria contra la BD', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql) => Promise<void>) {
    await expect(
      sql.begin(async (tx) => { await fn(tx as unknown as Sql); throw new Rollback(); }),
    ).rejects.toBeInstanceOf(Rollback);
  }

  it('inserta la fila con todos los campos y devuelve su id', async () => {
    await enTransaccion(async (tx) => {
      const idRegistro = randomUUID();
      const id = await registrarAuditoria(tx, {
        idUsuario: null,
        tabla: 'Edition',
        idRegistro,
        operacion: 'UPDATE',
        datosAnteriores: { estado: 'abierta' },
        datosNuevos: { estado: 'cerrada' },
      });
      const [fila] = await tx`select * from "Audit_log" where id = ${id}`;
      expect(fila.id_usuario).toBeNull();
      expect(fila.tabla).toBe('Edition');
      expect(fila.id_registro).toBe(idRegistro);
      expect(fila.operacion).toBe('UPDATE');
      expect(fila.datos_anteriores).toEqual({ estado: 'abierta' });
      expect(fila.datos_nuevos).toEqual({ estado: 'cerrada' });
      expect(fila.timestamp).toBeInstanceOf(Date);
    });
  });

  it('nunca guarda el hash de contraseña ni tokens', async () => {
    await enTransaccion(async (tx) => {
      const id = await registrarAuditoria(tx, {
        idUsuario: null,
        tabla: 'User',
        idRegistro: randomUUID(),
        operacion: 'INSERT',
        datosNuevos: { email: 'a@b.c', rol: 'ALUMNO', password_hash: '$argon2id$secreto', token: 'opaco' },
      });
      const [fila] = await tx`select datos_nuevos::text as txt from "Audit_log" where id = ${id}`;
      expect(fila.txt).not.toContain('password_hash');
      expect(fila.txt).not.toContain('secreto');
      expect(fila.txt).not.toContain('opaco');
      expect(fila.txt).toContain('a@b.c');
    });
  });

  it('sin datos anteriores/nuevos guarda null (p. ej. INSERT sin estado previo)', async () => {
    await enTransaccion(async (tx) => {
      const id = await registrarAuditoria(tx, {
        idUsuario: null, tabla: 'Edition', idRegistro: randomUUID(), operacion: 'DELETE',
      });
      const [fila] = await tx`select datos_anteriores, datos_nuevos from "Audit_log" where id = ${id}`;
      expect(fila.datos_anteriores).toBeNull();
      expect(fila.datos_nuevos).toBeNull();
    });
  });
});
