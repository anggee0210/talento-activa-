import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Sql } from '../../src/model/db.js';

// Espía sobre verificarPassword (real por debajo) para comprobar qué hash se verifica.
vi.mock('../../src/model/password.js', async (original) => {
  const real = await original<typeof import('../../src/model/password.js')>();
  return { ...real, verificarPassword: vi.fn(real.verificarPassword) };
});

const { autenticar } = await import('../../src/model/autenticacion.js');
const { hashPassword, verificarPassword, HASH_SEÑUELO } = await import('../../src/model/password.js');

const PASSWORD = 'contrasena-de-prueba-123';
const HASH_REAL = await hashPassword(PASSWORD);
const FILA = { id: '00000000-0000-4000-8000-000000000001', email: 'a@b.cd', rol: 'SOCIO', email_verified: true, created_at: new Date(), password_hash: HASH_REAL };

// BD falsa e instantánea: así solo se mide Argon2 (la red no tapa la diferencia).
const sqlCon = (filas: unknown[]) => (() => Promise.resolve(filas)) as unknown as Sql;
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const espia = vi.mocked(verificarPassword);

beforeEach(() => espia.mockClear());

describe('autenticar', () => {
  it('credenciales correctas → usuario', async () => {
    expect(await autenticar(sqlCon([FILA]), 'a@b.cd', PASSWORD)).toEqual(FILA);
  });

  it('contraseña incorrecta o email inexistente → null', async () => {
    expect(await autenticar(sqlCon([FILA]), 'a@b.cd', PASSWORD + 'x')).toBeNull();
    expect(await autenticar(sqlCon([]), 'nadie@b.cd', PASSWORD)).toBeNull();
  });

  it('email inexistente: verifica exactamente una vez contra HASH_SEÑUELO', async () => {
    await autenticar(sqlCon([]), 'nadie@b.cd', PASSWORD);
    expect(espia).toHaveBeenCalledTimes(1);
    expect(espia).toHaveBeenCalledWith(HASH_SEÑUELO, PASSWORD);
  });

  it('email existente: verifica exactamente una vez contra el hash real', async () => {
    await autenticar(sqlCon([FILA]), 'a@b.cd', PASSWORD + 'x');
    expect(espia).toHaveBeenCalledTimes(1);
    expect(espia).toHaveBeenCalledWith(HASH_REAL, PASSWORD + 'x');
  });

  it('mismo coste temporal exista o no el email (sin red de por medio)', async () => {
    const medir = async (sql: Sql) => {
      const t0 = performance.now();
      await autenticar(sql, 'a@b.cd', PASSWORD + 'x');
      return performance.now() - t0;
    };
    const mediana = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    await medir(sqlCon([FILA])); await medir(sqlCon([])); // calentamiento
    const existe: number[] = [];
    const noExiste: number[] = [];
    for (let i = 0; i < 9; i++) {
      existe.push(await medir(sqlCon([FILA])));
      noExiste.push(await medir(sqlCon([])));
    }
    // Sin señuelo el caso "no existe" tardaría ~0 ms (ratio ≈ 0).
    const ratio = mediana(noExiste) / mediana(existe);
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(1.6);
  }, 30_000);

  it('email de más de 254 caracteres → null sin consultar la BD', async () => {
    expect(await autenticar(sqlFalso, `${'a'.repeat(250)}@b.cd`, PASSWORD)).toBeNull();
  });

  it('entradas que no son texto → null sin consultar la BD', async () => {
    expect(await autenticar(sqlFalso, undefined as never, PASSWORD)).toBeNull();
    expect(await autenticar(sqlFalso, 'a@b.cd', 5 as never)).toBeNull();
  });
});
