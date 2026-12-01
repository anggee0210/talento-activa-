import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';
import { puedeReenviarInvitacion, mensajeReenvio } from '../../src/view/admin/logica.js';

describe('reenviar invitación desde el panel', () => {
  it('solo para cuentas aún no activadas', () => {
    expect(puedeReenviarInvitacion({ email_verified: false })).toBe(true);
    expect(puedeReenviarInvitacion({ email_verified: true })).toBe(false);
  });

  it('mensajes según la respuesta del servidor', () => {
    expect(mensajeReenvio(200, null, 'ana@x.com')).toBe('Invitación reenviada a ana@x.com. El enlace anterior ya no vale.');
    expect(mensajeReenvio(409, { error: 'La cuenta ya está activada' }, 'ana@x.com')).toBe('La cuenta ya está activada');
    expect(mensajeReenvio(502, { error: 'x' }, 'ana@x.com')).toMatch(/no se pudo enviar/i);
    expect(mensajeReenvio(500, null, 'ana@x.com')).toMatch(/inténtalo/i);
  });

  it('la tabla de alumnos tiene columna de acciones', async () => {
    const html = await (await app.request('/admin.html')).text();
    const tabla = html.slice(html.indexOf('id="seccion-alumnos"'), html.indexOf('id="lista-alumnos"'));
    expect(tabla).toMatch(/<th scope="col"><span class="solo-lector">Acciones<\/span><\/th>/);
  });
});
