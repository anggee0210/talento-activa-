// Segunda ampliación de la letra del panel (petición de la responsable: «más grandes»).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/view/public/estilos.css', 'utf8');
const bloque = css.slice(css.indexOf('/* Panel con letra extra grande'));
const tamano = (selector: string) => {
  const m = bloque.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^{}]*\\{[^}]*font-size:\\s*(\\d+)px`));
  return m ? Number(m[1]) : 0;
};

describe('panel con letra extra grande', () => {
  it('tamaños mayores que la ampliación anterior', () => {
    expect(bloque.length).toBeGreaterThan(0);
    expect(tamano('.app .lateral__enlace')).toBeGreaterThanOrEqual(20);
    expect(tamano('.app .kpi__valor')).toBeGreaterThanOrEqual(52);
    expect(tamano('.app .kpi__etiqueta')).toBeGreaterThanOrEqual(20);
    expect(tamano('.app .vista__titulo')).toBeGreaterThanOrEqual(44);
    expect(tamano('.app .vista .texto-suave')).toBeGreaterThanOrEqual(21);
    expect(tamano('.app .tabla')).toBeGreaterThanOrEqual(21);
    expect(tamano('.app .tabla th')).toBeGreaterThanOrEqual(16);
    expect(tamano('.app .estado-chip')).toBeGreaterThanOrEqual(16);
    expect(tamano('.app .campo-login label')).toBeGreaterThanOrEqual(19);
    expect(tamano('.app .campo-login input')).toBeGreaterThanOrEqual(20);
  });
});
