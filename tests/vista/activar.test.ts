import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';
import { leerTokenDelFragmento, validarNuevaPassword, mensajeDeError } from '../../src/view/activar/logica.js';

const TOKEN = 'A'.repeat(21) + '_-' + 'b'.repeat(20); // 43 caracteres base64url

describe('leerTokenDelFragmento', () => {
  it('extrae el token de #token=…', () => {
    expect(leerTokenDelFragmento(`#token=${TOKEN}`)).toBe(TOKEN);
  });

  it('null si falta, está vacío o no tiene formato de token', () => {
    for (const hash of ['', '#', '#token=', '#token=corto', `#otra=${TOKEN}`, `#token=${TOKEN}x`, '#token=<script>']) {
      expect(leerTokenDelFragmento(hash), hash).toBeNull();
    }
  });
});

describe('validarNuevaPassword (mismas reglas que el servidor)', () => {
  it('null si es válida y coincide con la confirmación', () => {
    expect(validarNuevaPassword('mi-contrasena-1', 'mi-contrasena-1')).toBeNull();
  });

  it('longitud 12–256', () => {
    expect(validarNuevaPassword('corta', 'corta')).toMatch(/12/);
    expect(validarNuevaPassword('a'.repeat(257), 'a'.repeat(257))).toMatch(/256/);
  });

  it('solo ASCII: avisa de tildes y ñ', () => {
    expect(validarNuevaPassword('contraseña-larga', 'contraseña-larga')).toMatch(/tildes/);
  });

  it('las dos contraseñas deben coincidir', () => {
    expect(validarNuevaPassword('mi-contrasena-1', 'mi-contrasena-2')).toMatch(/no coinciden/);
  });
});

describe('mensajeDeError (respuesta de POST /api/auth/activar)', () => {
  it('enlace caducado o usado → explica que pida uno nuevo', () => {
    expect(mensajeDeError(400, { error: 'Enlace no válido o caducado' })).toMatch(/nuevo enlace/);
  });

  it('contraseña rechazada → muestra el motivo del servidor', () => {
    expect(mensajeDeError(400, { error: 'La contraseña solo puede llevar caracteres ASCII' })).toBe('La contraseña solo puede llevar caracteres ASCII');
  });

  it('otros errores → mensaje genérico', () => {
    expect(mensajeDeError(500, null)).toMatch(/inténtalo/i);
  });
});

describe('página de activación', () => {
  it('GET /activar.html sirve el formulario para elegir contraseña', async () => {
    const res = await app.request('/activar.html');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<html lang="es"');
    expect(html).toContain('Activa tu cuenta');
    expect(html).toContain('autocomplete="new-password"');
    expect(html).toContain('/js/activar.js');
  });

  it('no filtra el token por Referer a terceros', async () => {
    const html = await (await app.request('/activar.html')).text();
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
  });
});
