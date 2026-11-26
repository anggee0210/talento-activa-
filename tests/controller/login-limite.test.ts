import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { crearConexion, type Sql } from '../../src/model/db.js';
import { crearApp, app as appReal } from '../../src/app.js';
import { crearUsuario } from '../../src/model/usuario.js';
import { crearLimitesLogin } from '../../src/model/limite-intentos.js';

const PASSWORD = 'contrasena-de-prueba-123';
const ERROR_LIMITE = { error: 'Demasiados intentos. Vuelve a intentarlo dentro de una hora.' };
const hayBD = !!process.env.DATABASE_URL;
class Rollback extends Error {}

describe('la app real lleva limitador de intentos', () => {
  it('app (la que arranca server.ts) tiene el límite activado', () => {
    expect((appReal as unknown as { limitesLogin?: unknown }).limitesLogin).toBeDefined();
  });
});

describe.skipIf(!hayBD)('POST /api/auth/login con límite de intentos', () => {
  let sql: Sql;
  beforeAll(() => { sql = crearConexion(); });
  afterAll(async () => { await sql?.end(); });

  async function enTransaccion(fn: (tx: Sql, login: (email: string, password: string, ip?: string) => Promise<Response> | Response) => Promise<void>) {
    await expect(sql.begin(async (tx0) => {
      const tx = tx0 as unknown as Sql;
      const app = crearApp({ sql: () => tx, seguro: true, limitesLogin: crearLimitesLogin(), ipCliente: (c) => c.req.header('x-ip-prueba') ?? '127.0.0.1' });
      const login = (email: string, password: string, ip = '1.1.1.1') => app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-ip-prueba': ip },
        body: JSON.stringify({ email, password }),
      });
      await fn(tx, login);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  }
  const nuevo = (tx: Sql) => crearUsuario(tx, null, { email: `test-${randomUUID()}@ejemplo.test`, password: PASSWORD, rol: 'SOCIO' });

  it('3 fallos → el 4.º intento da 429 con Retry-After de 1 hora, aunque la contraseña sea correcta', async () => {
    await enTransaccion(async (tx, login) => {
      const u = await nuevo(tx);
      for (let i = 0; i < 3; i++) expect((await login(u.email, 'mal-mal-mal-mal')).status).toBe(401);
      const res = await login(u.email, PASSWORD);
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual(ERROR_LIMITE);
      expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(3500);
      expect(Number(res.headers.get('retry-after'))).toBeLessThanOrEqual(3600);
      expect(res.headers.get('set-cookie')).toBeNull();
    });
  });

  it('anti-enumeración: un email inexistente se bloquea exactamente igual', async () => {
    await enTransaccion(async (_tx, login) => {
      const email = `nadie-${randomUUID()}@ejemplo.test`;
      for (let i = 0; i < 3; i++) expect((await login(email, PASSWORD)).status).toBe(401);
      const res = await login(email, PASSWORD);
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual(ERROR_LIMITE);
    });
  });

  it('desde otro dispositivo (otra IP) la persona real puede seguir entrando', async () => {
    await enTransaccion(async (tx, login) => {
      const u = await nuevo(tx);
      for (let i = 0; i < 3; i++) await login(u.email, 'mal-mal-mal-mal', '6.6.6.6');
      expect((await login(u.email, PASSWORD, '6.6.6.6')).status).toBe(429);
      expect((await login(u.email, PASSWORD, '2.2.2.2')).status).toBe(200);
    });
  });

  it('un acierto antes del tercer fallo reinicia el contador', async () => {
    await enTransaccion(async (tx, login) => {
      const u = await nuevo(tx);
      await login(u.email, 'mal-mal-mal-mal');
      await login(u.email, 'mal-mal-mal-mal');
      expect((await login(u.email, PASSWORD)).status).toBe(200);
      await login(u.email, 'mal-mal-mal-mal');
      await login(u.email, 'mal-mal-mal-mal');
      expect((await login(u.email, PASSWORD)).status).toBe(200);
    });
  });

  it('los cuerpos mal formados (400) no cuentan como intento', async () => {
    await enTransaccion(async (tx, login) => {
      const u = await nuevo(tx);
      for (let i = 0; i < 5; i++) expect((await login(u.email, 5 as unknown as string)).status).toBe(400);
      expect((await login(u.email, PASSWORD)).status).toBe(200);
    });
  });
});
