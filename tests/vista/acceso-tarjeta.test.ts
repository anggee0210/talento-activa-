// Diseño del formulario de acceso elegido por la responsable (captura de referencia):
// tarjeta blanca sencilla, título "Acceso a la plataforma", etiquetas en minúscula,
// botón "Entrar" y nota de invitación al pie. Sin pestañas.
import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';

const pagina = async () => (await app.request('/')).text();

describe('acceso: tarjeta sencilla', () => {
  it('tarjeta con título, subtítulo de invitación y el formulario dentro', async () => {
    const html = await pagina();
    const tarjeta = html.slice(html.indexOf('class="tarjeta-login"'));
    expect(tarjeta).toMatch(/^class="tarjeta-login"/);
    expect(tarjeta).toMatch(/<h2[^>]*>Acceso a la plataforma<\/h2>/);
    expect(tarjeta).toContain('El acceso es solo por invitación');
    expect(tarjeta).toContain('id="form-login"');
    expect(tarjeta).toMatch(/<label for="email">Correo electrónico<\/label>/);
    expect(tarjeta).toMatch(/<label for="password">Contraseña<\/label>/);
    expect(tarjeta).toMatch(/<button class="boton-login" type="submit">Entrar<\/button>/);
    expect(tarjeta).toMatch(/¿Primera vez\?[^<]*correo de invitación/);
  });

  it('contraseña con botón accesible para mostrarla u ocultarla', async () => {
    const html = await pagina();
    expect(html).toMatch(/<button[^>]*type="button"[^>]*id="ver-password"[^>]*aria-label="Mostrar contraseña"[^>]*aria-pressed="false"/);
  });

  it('el título de la página nombra la acción', async () => {
    expect(await pagina()).toMatch(/<title>Iniciar sesión · Talento Xarxatec Activa<\/title>/);
  });
});
