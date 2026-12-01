// Tercera ampliación de la letra del panel (petición de la responsable: «más grandes»).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/view/public/estilos.css', 'utf8');
const inicio = css.indexOf('/* Panel con letra muy grande');
const bloque = css.slice(inicio, css.indexOf('/* Ficha con letra grande'));
const tamano = (selector: string) => {
  const m = bloque.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^{}]*\\{[^}]*font-size:\\s*(\\d+)px`));
  return m ? Number(m[1]) : 0;
};

describe('panel con letra muy grande', () => {
  it('va antes del bloque de la ficha (no invade su zona)', () => {
    expect(inicio).toBeGreaterThan(0);
    expect(inicio).toBeLessThan(css.indexOf('/* Ficha con letra grande'));
  });

  it('tamaños mayores que la segunda ampliación (escritorio)', () => {
    expect(tamano('.app .lateral__enlace')).toBeGreaterThanOrEqual(22);
    expect(tamano('.app .kpi__valor')).toBeGreaterThanOrEqual(64);
    expect(tamano('.app .kpi__etiqueta')).toBeGreaterThanOrEqual(23);
    expect(tamano('.app .vista__titulo')).toBeGreaterThanOrEqual(54);
    expect(tamano('.app .vista .texto-suave')).toBeGreaterThanOrEqual(24);
    expect(tamano('.app .tabla')).toBeGreaterThanOrEqual(24);
    expect(tamano('.app .tabla th')).toBeGreaterThanOrEqual(18);
    expect(tamano('.app .estado-chip')).toBeGreaterThanOrEqual(18);
  });

  it('incluye límites para móvil dentro del propio bloque', () => {
    expect(bloque).toMatch(/@media \(max-width: 900px\)[\s\S]*\.app \.kpi__valor/);
  });
});
