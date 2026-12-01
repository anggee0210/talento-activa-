// Activación con el mismo diseño de tarjeta que el acceso, y corrección del fallo por
// el que se veían a la vez el formulario y "Cuenta activada" (captura de la responsable).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { app } from '../../src/app.js';

const pagina = async () => (await app.request('/activar.html')).text();

describe('activación: tarjeta sencilla', () => {
  it('tarjeta con título, formulario, dos contraseñas con botón de ver y botón de envío', async () => {
    const html = await pagina();
    const tarjeta = html.slice(html.indexOf('class="tarjeta-login"'));
    expect(tarjeta).toMatch(/^class="tarjeta-login"/);
    expect(tarjeta).toMatch(/<h2[^>]*>Activa tu cuenta<\/h2>/);
    expect(tarjeta).toMatch(/<label for="password">Nueva contraseña<\/label>/);
    expect(tarjeta).toMatch(/<label for="confirmacion">Repite la contraseña<\/label>/);
    expect(tarjeta.match(/data-ver="(password|confirmacion)"/g)).toHaveLength(2);
    expect(tarjeta).toMatch(/<button class="boton-login" type="submit">Activar cuenta<\/button>/);
  });

  it('"Cuenta activada" empieza oculta dentro de la misma tarjeta', async () => {
    const html = await pagina();
    expect(html).toMatch(/<section class="tarjeta-login" id="exito" hidden>/);
  });

  it('el atributo hidden siempre oculta, aunque una clase ponga display', () => {
    const css = readFileSync('src/view/public/estilos.css', 'utf8');
    expect(css).toMatch(/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  });
});
