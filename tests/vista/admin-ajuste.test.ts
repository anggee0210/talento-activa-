// El panel ocupa todo el ancho de la pantalla (petición de la responsable): sin tope
// de anchura en el contenido y con márgenes y menú lateral proporcionales.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync('src/view/public/estilos.css', 'utf8');
const ultimaRegla = (selector: string) => {
  const reglas = [...css.matchAll(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`, 'g'))];
  return reglas.at(-1)?.[1] ?? '';
};

describe('panel ajustado a la pantalla', () => {
  it('el contenido no tiene anchura máxima fija y usa márgenes proporcionales', () => {
    const contenido = ultimaRegla('.contenido');
    expect(contenido).toMatch(/max-width:\s*none/);
    expect(contenido).toMatch(/padding:[^;]*clamp\(/);
  });

  it('el menú lateral se adapta al ancho de la pantalla', () => {
    expect(ultimaRegla('.app')).toMatch(/grid-template-columns:\s*clamp\([^)]*\)\s+minmax\(0,\s*1fr\)/);
  });
});
