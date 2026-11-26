import { describe, it, expect } from 'vitest';
import type { Sql } from '../../src/model/db.js';
import { crearApp } from '../../src/app.js';

// Ninguno de estos casos debe llegar a la BD: se cortan antes.
const sqlFalso = (() => { throw new Error('no debería llegar a la BD'); }) as unknown as Sql;
const app = crearApp({ sql: () => sqlFalso, seguro: true });
const MUTACIONES = ['/api/auth/login', '/api/auth/logout', '/api/auth/register'];
const JSON_VALIDO = JSON.stringify({ email: 'atacante@ejemplo.test', password: 'contrasena-de-prueba-123' });

describe('protección CSRF en /api (métodos que no son GET/HEAD/OPTIONS)', () => {
  it('un cuerpo que no se envía como application/json → 415 (formularios text/plain, urlencoded, multipart)', async () => {
    for (const ruta of MUTACIONES) {
      for (const tipo of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) {
        const res = await app.request(ruta, { method: 'POST', headers: { 'content-type': tipo }, body: JSON_VALIDO });
        expect(res.status, `${ruta} ${tipo}`).toBe(415);
        expect(res.headers.get('set-cookie')).toBeNull();
      }
    }
  });

  it('cuerpo sin Content-Type → 415', async () => {
    const res = await app.request('/api/auth/login', { method: 'POST', body: JSON_VALIDO });
    expect(res.status).toBe(415);
  });

  it('Origin de otro sitio (o de un subdominio hermano) → 403', async () => {
    for (const ruta of MUTACIONES) {
      for (const origen of ['https://evil.example', 'https://otro.xarxatecactiva.com', 'null']) {
        const res = await app.request(ruta, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: origen },
          body: JSON_VALIDO,
        });
        expect(res.status, `${ruta} ${origen}`).toBe(403);
        expect(await res.json()).toEqual({ error: 'Origen no permitido' });
        expect(res.headers.get('set-cookie')).toBeNull();
      }
    }
  });

  it('logout forzado desde otro sitio → 403 y no borra la cookie', async () => {
    const res = await app.request('/api/auth/logout', { method: 'POST', headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('mismo origen (el de la propia app) pasa', async () => {
    const res = await app.request('http://localhost/api/auth/logout', { method: 'POST', headers: { origin: 'http://localhost' } });
    expect(res.status).toBe(200);
  });

  it('se puede fijar la lista de orígenes permitidos (detrás de un proxy)', async () => {
    const conLista = crearApp({ sql: () => sqlFalso, seguro: true, origenes: ['https://talento.xarxatecactiva.com'] });
    const ok = await conLista.request('http://interno:3000/api/auth/logout', { method: 'POST', headers: { origin: 'https://talento.xarxatecactiva.com' } });
    expect(ok.status).toBe(200);
    const ko = await conLista.request('http://interno:3000/api/auth/logout', { method: 'POST', headers: { origin: 'http://interno:3000' } });
    expect(ko.status).toBe(403);
  });

  it('GET no se ve afectado', async () => {
    const res = await app.request('/api/health', { headers: { origin: 'https://evil.example' } });
    expect(res.status).toBe(200);
  });
});

describe('límite de tamaño del cuerpo en /api', () => {
  it('más de 16 KB → 413 sin parsear ni consultar la BD', async () => {
    const enorme = JSON.stringify({ email: 'a@b.cd', password: 'x'.repeat(20_000) });
    const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: enorme });
    expect(res.status).toBe(413);
  });
});
