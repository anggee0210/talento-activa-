import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';
import { destinoPorRol, mensajeErrorLogin, validarFormularioLogin } from '../../src/view/login/logica.js';

describe('validarFormularioLogin', () => {
  it('null si hay email con formato y contraseña', () => {
    expect(validarFormularioLogin('ana@ejemplo.test', 'cualquier-cosa')).toBeNull();
  });

  it('pide email válido y contraseña (sin revelar reglas de la cuenta)', () => {
    expect(validarFormularioLogin('', 'x')).toMatch(/email/i);
    expect(validarFormularioLogin('no-es-email', 'x')).toMatch(/email/i);
    expect(validarFormularioLogin('ana@ejemplo.test', '')).toMatch(/contraseña/i);
  });
});

describe('destinoPorRol', () => {
  it('lleva a cada rol a su pantalla', () => {
    expect(destinoPorRol('ADMIN')).toBe('/admin.html');
    expect(destinoPorRol('ALUMNO')).toBe('/ficha.html');
    expect(destinoPorRol('SOCIO')).toBe('/alumnos.html');
  });

  it('rol desconocido → se queda en el acceso', () => {
    expect(destinoPorRol('ROOT')).toBe('/');
  });
});

describe('mensajeErrorLogin', () => {
  it('401 → mensaje genérico (anti-enumeración: no dice si el email existe)', () => {
    expect(mensajeErrorLogin(401, null)).toBe('Email o contraseña incorrectos.');
  });

  it('429 → bloqueo temporal con los minutos de Retry-After redondeados hacia arriba', () => {
    expect(mensajeErrorLogin(429, '3600')).toMatch(/60 minutos/);
    expect(mensajeErrorLogin(429, '61')).toMatch(/2 minutos/);
    expect(mensajeErrorLogin(429, '30')).toMatch(/1 minuto\b/);
    expect(mensajeErrorLogin(429, null)).toMatch(/más tarde/);
  });

  it('cualquier otro estado → error genérico', () => {
    for (const estado of [0, 400, 403, 500, 502]) {
      expect(mensajeErrorLogin(estado, null)).toMatch(/No se ha podido iniciar sesión/);
    }
  });
});

describe('página de acceso', () => {
  it('GET / sirve el login conectado a su script, con la tipografía de la marca', async () => {
    const res = await app.request('/');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<html lang="es"');
    expect(html).toContain('id="form-login"');
    expect(html).toContain('/js/login.js');
    expect(html).toContain('family=Heebo');
    expect(html).not.toContain('aún no está disponible');
  });
});
