import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';
import {
  decidirAcceso, datosNuevaEdicion, datosNuevoAlumno, datosNuevaEmpresa, formatearFecha, mensajeErrorApi,
} from '../../src/view/admin/logica.js';

describe('decidirAcceso', () => {
  it('ADMIN verificado se queda; sin sesión → acceso; otros roles → su página', () => {
    expect(decidirAcceso(200, { rol: 'ADMIN', email_verified: true })).toBe('ok');
    expect(decidirAcceso(401, null)).toBe('/');
    expect(decidirAcceso(200, { rol: 'ALUMNO', email_verified: true })).toBe('/ficha.html');
    expect(decidirAcceso(200, { rol: 'SOCIO', email_verified: true })).toBe('/alumnos.html');
    expect(decidirAcceso(200, { rol: 'ADMIN', email_verified: false })).toBe('/');
  });
});

describe('formularios del panel', () => {
  it('nueva edición: valida y convierte (año numérico, fechas vacías → null)', () => {
    expect(datosNuevaEdicion({ nombre: '  Primavera ', anio: '2026', fecha_inicio: '', fecha_fin: '2026-06-30' }))
      .toEqual({ ok: true, datos: { nombre: 'Primavera', anio: 2026, fecha_inicio: null, fecha_fin: '2026-06-30' } });
    expect(datosNuevaEdicion({ nombre: '', anio: '2026', fecha_inicio: '', fecha_fin: '' })).toMatchObject({ ok: false });
    expect(datosNuevaEdicion({ nombre: 'X', anio: 'dos mil', fecha_inicio: '', fecha_fin: '' })).toMatchObject({ ok: false });
    expect(datosNuevaEdicion({ nombre: 'X', anio: '2026', fecha_inicio: '2026-06-01', fecha_fin: '2026-05-01' })).toMatchObject({ ok: false });
  });

  it('nuevo alumno y nueva empresa: nombre y email obligatorios', () => {
    expect(datosNuevoAlumno({ nombre: ' Ana ', email: ' ana@x.com ' }, 'ed-1'))
      .toEqual({ ok: true, datos: { nombre: 'Ana', email: 'ana@x.com', edition_id: 'ed-1' } });
    expect(datosNuevoAlumno({ nombre: 'Ana', email: 'no-es-email' }, 'ed-1')).toMatchObject({ ok: false });
    expect(datosNuevoAlumno({ nombre: 'Ana', email: 'ana@x.com' }, '')).toMatchObject({ ok: false });
    expect(datosNuevaEmpresa({ nombre: 'Acme', email: 'rrhh@acme.com', contacto: '', es_socia: true }))
      .toEqual({ ok: true, datos: { nombre: 'Acme', email: 'rrhh@acme.com', es_socia: true } });
    expect(datosNuevaEmpresa({ nombre: 'Acme', email: 'rrhh@acme.com', contacto: ' RRHH ', es_socia: false }))
      .toEqual({ ok: true, datos: { nombre: 'Acme', email: 'rrhh@acme.com', es_socia: false, contacto: 'RRHH' } });
  });
});

describe('utilidades', () => {
  it('formatearFecha: YYYY-MM-DD → DD/MM/AAAA; null → guion', () => {
    expect(formatearFecha('2026-02-02')).toBe('02/02/2026');
    expect(formatearFecha(null)).toBe('—');
  });

  it('mensajeErrorApi traduce los estados habituales', () => {
    expect(mensajeErrorApi(409, { error: 'No se ha podido completar el registro' })).toMatch(/ya tiene una cuenta/i);
    expect(mensajeErrorApi(404, { error: 'Edición no encontrada' })).toBe('Edición no encontrada');
    expect(mensajeErrorApi(400, null)).toMatch(/revisa/i);
    expect(mensajeErrorApi(502, { error: 'x' })).toMatch(/email/i);
    expect(mensajeErrorApi(500, null)).toMatch(/inténtalo/i);
  });
});

describe('página del panel', () => {
  it('GET /admin.html: HTML con marca, secciones y su script', async () => {
    const res = await app.request('/admin.html');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<title>[^<]*Xarxatec Activa[^<]*<\/title>/);
    for (const id of ['seccion-ediciones', 'seccion-alumnos', 'seccion-empresas', 'boton-salir']) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('/js/admin.js');
  });
});
