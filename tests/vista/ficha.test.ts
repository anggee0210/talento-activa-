import { describe, it, expect } from 'vitest';
import { app } from '../../src/app.js';
import {
  decidirAccesoAlumno, cambiosFicha, validarProyecto, listaCompetencias, resumenEstado, CAMPOS_EDITABLES,
} from '../../src/view/ficha/logica.js';

const ORIGINAL = {
  nombre: 'Ana', bio: null, ubicacion: 'Girona', disponibilidad_traslado: false, modalidad: null,
  estado_laboral: 'buscando', linkedin: null, github: null,
  privacy: { bio: false, ubicacion: true, disponibilidad_traslado: false, modalidad: false, estado_laboral: false, linkedin: false, github: false, current_company_id: false },
};

describe('decidirAccesoAlumno', () => {
  it('ALUMNO verificado se queda; el resto va a su sitio', () => {
    expect(decidirAccesoAlumno(200, { rol: 'ALUMNO', email_verified: true })).toBe('ok');
    expect(decidirAccesoAlumno(401, null)).toBe('/');
    expect(decidirAccesoAlumno(200, { rol: 'ADMIN', email_verified: true })).toBe('/admin.html');
    expect(decidirAccesoAlumno(200, { rol: 'ALUMNO', email_verified: false })).toBe('/');
  });
});

describe('cambiosFicha', () => {
  it('sin cambios → null', () => {
    expect(cambiosFicha(ORIGINAL, { ...ORIGINAL, privacy: { ...ORIGINAL.privacy } })).toBeNull();
  });

  it('solo envía lo que cambió; texto vacío → null; privacy solo con los interruptores tocados', () => {
    const editado = {
      ...ORIGINAL, bio: '  Hola  ', ubicacion: '', modalidad: 'remoto',
      privacy: { ...ORIGINAL.privacy, bio: true, ubicacion: true },
    };
    expect(cambiosFicha(ORIGINAL, editado)).toEqual({ bio: 'Hola', ubicacion: null, modalidad: 'remoto', privacy: { bio: true } });
  });

  it('nunca envía campos que el alumno no puede editar', () => {
    expect(CAMPOS_EDITABLES).not.toContain('estado');
    expect(CAMPOS_EDITABLES).not.toContain('current_company_id');
    const conExtras = { ...ORIGINAL, estado: 'activo', privacy: { ...ORIGINAL.privacy } } as typeof ORIGINAL;
    expect(cambiosFicha(ORIGINAL, conExtras)).toBeNull();
  });
});

describe('validarProyecto', () => {
  it('título y URL https obligatorios; descripción opcional', () => {
    expect(validarProyecto({ titulo: ' Web ', url: ' https://ana.dev ', descripcion: '' }))
      .toEqual({ ok: true, datos: { titulo: 'Web', url: 'https://ana.dev', descripcion: null } });
    expect(validarProyecto({ titulo: '', url: 'https://ana.dev', descripcion: '' })).toMatchObject({ ok: false });
    expect(validarProyecto({ titulo: 'Web', url: 'http://ana.dev', descripcion: '' })).toMatchObject({ ok: false });
    expect(validarProyecto({ titulo: 'Web', url: 'ana.dev', descripcion: '' })).toMatchObject({ ok: false });
  });
});

describe('listaCompetencias', () => {
  it('quita filas vacías, avisa de repetidos y respeta el máximo', () => {
    expect(listaCompetencias([{ id: 'a', nivel: 'medio' }, { id: '', nivel: 'medio' }], 30))
      .toEqual({ ok: true, datos: [{ id: 'a', nivel: 'medio' }] });
    expect(listaCompetencias([{ id: 'a', nivel: 'medio' }, { id: 'a', nivel: 'basico' }], 30)).toMatchObject({ ok: false });
    expect(listaCompetencias([{ id: 'a', nivel: 'B2' }, { id: 'b', nivel: 'C1' }], 1)).toMatchObject({ ok: false });
  });
});

describe('resumenEstado', () => {
  it('oculto invita a publicar; visible ofrece ocultar', () => {
    expect(resumenEstado('inactivo')).toMatchObject({ visible: false, accion: 'Publicar mi perfil' });
    expect(resumenEstado('activo')).toMatchObject({ visible: true, accion: 'Ocultar mi perfil' });
  });
});

describe('página de la ficha', () => {
  it('GET /ficha.html con marca, secciones, consentimiento y su script', async () => {
    const res = await app.request('/ficha.html');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<title>[^<]*Xarxatec Activa[^<]*<\/title>/);
    for (const id of ['estado-perfil', 'form-datos', 'seccion-empleo', 'seccion-proyectos', 'seccion-competencias', 'form-borrar', 'boton-salir']) {
      expect(html, id).toContain(`id="${id}"`);
    }
    expect(html).toMatch(/id="consentimiento"[^>]*type="checkbox"|type="checkbox"[^>]*id="consentimiento"/);
    expect(html).toContain('/js/ficha.js');
  });
});
