// Las páginas piden estilos y scripts con número de versión (?v=…), para que un
// navegador con una copia antigua guardada descargue la nueva.
import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';

const PAGINAS = ['/', '/activar.html', '/admin.html', '/ficha.html', '/alumnos.html'];

describe('recursos con versión', () => {
  for (const ruta of PAGINAS) {
    it(`${ruta}: estilos y script con ?v=`, async () => {
      const html = await (await app.request(ruta)).text();
      expect(html).toMatch(/<link rel="stylesheet" href="\/estilos\.css\?v=[\w.-]+">/);
      expect(html).not.toMatch(/href="\/estilos\.css"/);
      for (const m of html.matchAll(/<script type="module" src="([^"]+)"/g)) expect(m[1]).toMatch(/^\/js\/\w+\.js\?v=[\w.-]+$/);
    });
  }

  it('el servidor sirve los recursos aunque lleven la versión', async () => {
    expect((await app.request('/estilos.css?v=prueba')).status).toBe(200);
    expect((await app.request('/js/admin.js?v=prueba')).status).toBe(200);
  });
});
