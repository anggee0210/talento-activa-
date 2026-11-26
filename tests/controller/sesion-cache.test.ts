import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Sql } from '../../src/model/db.js';
import { cargarSesion, type EntornoSesion } from '../../src/controller/sesion-mw.js';

const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;

describe('cargarSesion y la caché', () => {
  it('si emite Set-Cookie, la respuesta lleva Cache-Control: no-store aunque el handler lo olvide', async () => {
    const app = new Hono<EntornoSesion>();
    app.get('/publica', cargarSesion({ sql: () => sqlFalso, seguro: true }), (c) => c.json({ ok: true }));
    const res = await app.request('/publica', { headers: { cookie: 'sesion=basura' } });
    expect(res.headers.get('set-cookie')).toMatch(/^sesion=;/);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('sin Set-Cookie no impone Cache-Control', async () => {
    const app = new Hono<EntornoSesion>();
    app.get('/publica', cargarSesion({ sql: () => sqlFalso, seguro: true }), (c) => c.json({ ok: true }));
    const res = await app.request('/publica');
    expect(res.headers.get('cache-control')).toBeNull();
  });
});
