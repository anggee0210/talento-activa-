// Los ficheros de la interfaz se revalidan siempre (Cache-Control: no-cache): tras
// un cambio de diseño, el navegador no sigue mostrando la versión antigua.
import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';

describe('caché de la interfaz', () => {
  for (const ruta of ['/', '/admin.html', '/ficha.html', '/estilos.css', '/js/admin.js']) {
    it(`${ruta} → Cache-Control: no-cache`, async () => {
      const res = await app.request(ruta);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-cache');
    });
  }

  it('la API no se ve afectada (sigue sin caché cuando corresponde)', async () => {
    const res = await app.request('/api/health');
    expect(res.headers.get('cache-control')).not.toBe('no-cache');
  });
});
