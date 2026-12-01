// Letra más grande en la ficha del alumno (petición de la responsable), solo en la ficha.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/view/public/estilos.css', 'utf8');
const bloque = css.slice(css.indexOf('/* Ficha con letra grande'));
const tamano = (selector: string) => {
  const m = bloque.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\#]/g, '\\$&')}[^{}]*\\{[^}]*font-size:\\s*(\\d+)px`));
  return m ? Number(m[1]) : 0;
};

describe('ficha con letra grande', () => {
  it('títulos, textos, etiquetas y campos con tamaños mínimos, limitados a la ficha', () => {
    expect(bloque.length).toBeGreaterThan(0);
    expect(tamano('#ficha .titulo-limpio')).toBeGreaterThanOrEqual(42);
    expect(tamano('#ficha .caja__titulo')).toBeGreaterThanOrEqual(28);
    expect(tamano('#ficha .texto-suave')).toBeGreaterThanOrEqual(18);
    expect(tamano('#ficha .campo-login label')).toBeGreaterThanOrEqual(18);
    expect(tamano('#ficha .campo-login input')).toBeGreaterThanOrEqual(19);
    expect(tamano('#ficha .visible')).toBeGreaterThanOrEqual(16);
    expect(tamano('#ficha .proyecto__titulo')).toBeGreaterThanOrEqual(20);
    // Nada del bloque se sale de la ficha (no toca el acceso ni el panel).
    const selectores = [...bloque.matchAll(/(^|\n)\s*([^@{}\n][^{}\n]*)\{/g)].map((m) => m[2].trim()).filter((s) => !s.startsWith('/*'));
    for (const s of selectores) for (const parte of s.split(',')) expect(parte.trim(), parte).toMatch(/^(#ficha|\.fondo-suave \.cabecera)/);
  });
});
