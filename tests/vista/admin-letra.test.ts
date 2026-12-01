// Letra más grande en el panel de administración (petición de la responsable).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/view/public/estilos.css', 'utf8');
const bloque = css.slice(css.indexOf('/* Panel con letra grande'));
const tamano = (selector: string) => {
  const m = bloque.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{[^}]*font-size:\\s*(\\d+)px`));
  return m ? Number(m[1]) : 0;
};

describe('panel con letra grande', () => {
  it('textos principales con tamaños mínimos', () => {
    expect(bloque.length).toBeGreaterThan(0);
    expect(tamano('.app .lateral__enlace')).toBeGreaterThanOrEqual(18);
    expect(tamano('.app .kpi__valor')).toBeGreaterThanOrEqual(40);
    expect(tamano('.app .kpi__etiqueta')).toBeGreaterThanOrEqual(16);
    expect(tamano('.app .vista__titulo')).toBeGreaterThanOrEqual(34);
    expect(tamano('.app .tabla')).toBeGreaterThanOrEqual(17);
    expect(tamano('.app .tabla th')).toBeGreaterThanOrEqual(14);
    expect(tamano('.app .estado-chip')).toBeGreaterThanOrEqual(14);
  });
});
