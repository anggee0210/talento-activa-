import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { app } from '../../src/app.js';

const PAGINAS = ['/', '/activar.html', '/alumnos.html'];

describe('marca Xarxatec Activa', () => {
  for (const ruta of PAGINAS) {
    it(`${ruta}: título y logotipo con "Xarxatec Activa"`, async () => {
      const html = await (await app.request(ruta)).text();
      expect(html).toMatch(/<title>[^<]*Xarxatec Activa[^<]*<\/title>/);
      expect(html).toMatch(/class="logo__texto"[^>]*>\s*<b>Xarxatec<\/b>\s*<span>Activa<\/span>/);
      expect(html).not.toContain('>TA<');
    });
  }

  it('las páginas de acceso llevan la red decorativa oculta a lectores de pantalla', async () => {
    for (const ruta of ['/', '/activar.html']) {
      const html = await (await app.request(ruta)).text();
      expect(html).toMatch(/<svg class="red"[^>]*aria-hidden="true"/);
      expect(html).toMatch(/class="cinta"[^>]*aria-hidden="true"/);
    }
  });

  it('las animaciones se desactivan con prefers-reduced-motion', () => {
    const css = readFileSync('src/view/public/estilos.css', 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*animation: none/);
  });
});
