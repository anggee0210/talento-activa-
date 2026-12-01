// Modificado con el OK de la responsable (2026-12-01): el acceso pasó al diseño de
// tarjeta sencilla sin pestañas (ver acceso-tarjeta.test.ts). Se conservan las
// garantías que siguen vigentes: sin registro público y sin restos de desarrollo.
import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';

describe('página de acceso', () => {
  it('NO ofrece registro público: un único formulario, solo email y contraseña, nunca /register', async () => {
    const html = await (await app.request('/')).text();
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html).toContain('id="form-login"');
    const campos = [...html.matchAll(/<input[^>]*name="([^"]+)"/g)].map((m) => m[1]);
    expect(campos).toEqual(['email', 'password']);
    expect(html).not.toContain('/api/auth/register');
    expect(html).toMatch(/invitaci/i);
  });

  it('sin restos de desarrollo en la página de acceso', async () => {
    const html = await (await app.request('/')).text();
    expect(html).not.toContain('Vista previa en desarrollo');
  });
});
