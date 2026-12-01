import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';
import { pestanaInicial } from '../../src/view/login/logica.js';

describe('pestanaInicial', () => {
  it('#obtener-acceso abre la pestaña de obtener acceso; cualquier otra cosa, la de iniciar sesión', () => {
    expect(pestanaInicial('#obtener-acceso')).toBe('crear');
    for (const h of ['', '#', '#entrar', '#otra', '#obtener-acceso-x']) expect(pestanaInicial(h), h).toBe('entrar');
  });
});

describe('página de acceso ordenada', () => {
  it('dos pestañas accesibles: Iniciar sesión y Obtener acceso, cada una con su panel', async () => {
    const html = await (await app.request('/')).text();
    expect(html).toMatch(/role="tablist"/);
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*id="tab-entrar"[^>]*aria-controls="panel-entrar"/);
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*id="tab-crear"[^>]*aria-controls="panel-crear"/);
    expect(html).toMatch(/id="panel-entrar"[^>]*role="tabpanel"/);
    expect(html).toMatch(/id="panel-crear"[^>]*role="tabpanel"/);
  });

  it('"Obtener acceso" explica la invitación y NO es un formulario de registro público', async () => {
    const html = await (await app.request('/')).text();
    const panel = html.slice(html.indexOf('id="panel-crear"'));
    expect(panel).toMatch(/invitaci/i);
    expect(panel.slice(0, panel.indexOf('</section>'))).not.toMatch(/<form|<input|type="password"/);
    expect(html).not.toContain('/api/auth/register');
  });

  it('sin restos de desarrollo en la página de acceso', async () => {
    const html = await (await app.request('/')).text();
    expect(html).not.toContain('Vista previa en desarrollo');
  });
});
