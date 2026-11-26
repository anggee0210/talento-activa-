import { describe, it, expect } from 'vitest';
import { opcionesConexion } from '../../src/model/db.js';

// postgres.js toma el destino de ?host= antes que del host de la URL: si se
// permitiera, "localhost?host=remoto" desactivaría TLS hacia un host remoto.
describe('opcionesConexion: parámetros que cambian destino o TLS', () => {
  const PROHIBIDOS = ['host', 'hostaddr', 'sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey'];

  for (const p of PROHIBIDOS) {
    it(`rechaza ?${p}= (incluso con host localhost)`, () => {
      expect(() => opcionesConexion(`postgres://u:p@localhost:5432/db?${p}=remoto.example.com`))
        .toThrow(`DATABASE_URL no puede llevar el parámetro "${p}"`);
    });
  }

  it('el nombre del parámetro no distingue mayúsculas', () => {
    expect(() => opcionesConexion('postgres://u:p@localhost:5432/db?HOST=remoto.example.com')).toThrow('"host"');
  });

  it('permite otros parámetros inofensivos', () => {
    expect(opcionesConexion('postgres://u:p@localhost:5432/db?application_name=talento').ssl).toBe(false);
  });
});
