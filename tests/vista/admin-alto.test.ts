// El panel de la tabla (Ediciones, Alumnos, Empresas) llega hasta el final de la
// pantalla aunque haya pocas filas (petición de la responsable).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/view/public/estilos.css', 'utf8');
const bloque = css.slice(css.indexOf('/* Panel a alto completo'));

describe('panel a alto completo', () => {
  it('el contenido ocupa al menos el alto de la pantalla y la vista activa lo rellena', () => {
    expect(bloque).toMatch(/\.contenido\s*\{[^}]*min-height:\s*100vh/);
    expect(bloque).toMatch(/\.vista\s*\{[^}]*flex:\s*1/);
  });

  it('la caja de la tabla se estira hasta abajo', () => {
    expect(bloque).toMatch(/\.caja--tabla\s*\{[^}]*flex:\s*1/);
  });
});
