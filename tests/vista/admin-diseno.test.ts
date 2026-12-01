// Rediseño del panel (petición de la responsable): más profesional y adaptable a pantalla.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { app } from '../../src/app.js';
import { seccionDesdeHash, resumenPanel } from '../../src/view/admin/logica.js';

const pagina = async () => (await app.request('/admin.html')).text();

describe('navegación por secciones', () => {
  it('el fragmento elige la sección; por defecto, ediciones', () => {
    expect(seccionDesdeHash('#alumnos')).toBe('alumnos');
    expect(seccionDesdeHash('#empresas')).toBe('empresas');
    for (const h of ['', '#', '#ediciones', '#otra', '#constructor']) expect(seccionDesdeHash(h), h).toBe('ediciones');
  });
});

describe('resumen del panel', () => {
  it('cuenta ediciones abiertas y empresas socias', () => {
    expect(resumenPanel(
      [{ estado: 'abierta' }, { estado: 'cerrada' }, { estado: 'abierta' }],
      [{ es_socia: true }, { es_socia: false }],
    )).toEqual({ ediciones: 3, abiertas: 2, empresas: 2, socias: 1 });
  });
});

describe('estructura de la página', () => {
  it('menú lateral con las tres secciones, usuario y salir', async () => {
    const html = await pagina();
    const lateral = html.slice(html.indexOf('<aside class="lateral"'), html.indexOf('</aside>'));
    for (const s of ['ediciones', 'alumnos', 'empresas']) expect(lateral).toMatch(new RegExp(`data-seccion="${s}"`));
    expect(lateral).toContain('id="usuario-email"');
    expect(lateral).toContain('id="boton-salir"');
  });

  it('tarjetas de resumen y formularios plegables con botón accesible', async () => {
    const html = await pagina();
    expect(html).toContain('id="resumen"');
    for (const f of ['form-edicion', 'form-alumno', 'form-empresa']) {
      expect(html).toMatch(new RegExp(`aria-controls="${f}"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*aria-controls="${f}"`));
      expect(html).toMatch(new RegExp(`id="${f}"[^>]*hidden`));
    }
  });

  it('estilos adaptables: menú arriba y tablas como tarjetas en pantallas estrechas', () => {
    const css = readFileSync('src/view/public/estilos.css', 'utf8');
    const movil = css.slice(css.indexOf('/* ---------- Panel de administración (rediseño)'));
    expect(movil).toMatch(/@media \(max-width: 900px\)[\s\S]*\.lateral/);
    expect(movil).toMatch(/\.tabla--adaptable td::before\s*\{[^}]*content:\s*attr\(data-etiqueta\)/);
  });
});
