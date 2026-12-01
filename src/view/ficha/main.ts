// Ficha del alumno. Solo presentación: el backend valida y aplica todas las reglas.
// Los datos de la API se pintan con textContent / value (nunca innerHTML).
import { mensajeErrorApi } from '../admin/logica.js';
import {
  cambiosFicha, decidirAccesoAlumno, listaCompetencias, resumenEstado, validarProyecto, type DatosFicha,
} from './logica.js';

interface Ficha extends DatosFicha { id: string; estado: string; current_company_id: string | null }
interface Proyecto { id: string; titulo: string; url: string; descripcion: string | null }
interface Entrada { id: string; nombre: string }
interface Competencia { id: string; nombre: string; nivel: string }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const NIVELES = {
  skills: [['basico', 'Básico'], ['medio', 'Medio'], ['avanzado', 'Avanzado']],
  idiomas: [['A1', 'A1'], ['A2', 'A2'], ['B1', 'B1'], ['B2', 'B2'], ['C1', 'C1'], ['C2', 'C2'], ['nativo', 'Nativo']],
} as const;
const MAXIMOS = { skills: 30, idiomas: 10 } as const;

async function api(metodo: string, ruta: string, cuerpo?: unknown) {
  const res = await fetch(ruta, {
    method: metodo,
    credentials: 'same-origin',
    headers: cuerpo === undefined ? {} : { 'content-type': 'application/json' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  let datos: Record<string, unknown> | null = null;
  try { datos = await res.json(); } catch { /* sin cuerpo */ }
  if (res.status === 401) location.assign('/');
  return { ok: res.ok, estado: res.status, datos, retryAfter: res.headers.get('retry-after') };
}
const errorDe = (r: { estado: number; datos: Record<string, unknown> | null }) =>
  mensajeErrorApi(r.estado, r.datos as { error?: string } | null);

let temporizador: number | undefined;
function avisar(texto: string) {
  const aviso = $('aviso');
  aviso.textContent = texto;
  aviso.hidden = false;
  clearTimeout(temporizador);
  temporizador = window.setTimeout(() => { aviso.hidden = true; }, 4000);
}
function alertaEn(zona: HTMLElement, texto: string | null) {
  const alerta = zona.querySelector('.alerta') as HTMLElement;
  alerta.textContent = texto ?? '';
  alerta.hidden = !texto;
}

let ficha: Ficha;

// ---------- Estado del perfil ----------
function pintarEstado() {
  const r = resumenEstado(ficha.estado);
  $('estado-titulo').textContent = r.titulo;
  $('estado-detalle').textContent = r.detalle;
  $('estado-punto').classList.toggle('es-visible', r.visible);
  $('boton-estado').textContent = r.accion;
  $('consentimiento-zona').hidden = r.visible;
}

async function cambiarEstado() {
  const zona = $('estado-perfil');
  alertaEn(zona, null);
  const publicar = ficha.estado !== 'activo';
  const consentimiento = $<HTMLInputElement>('consentimiento').checked;
  if (publicar && !consentimiento) return alertaEn(zona, 'Para publicar tu perfil, marca la casilla de consentimiento.');
  const r = await api('PUT', '/api/ficha/estado', publicar ? { estado: 'activo', consentimiento: true } : { estado: 'inactivo' });
  if (!r.ok) return alertaEn(zona, errorDe(r));
  ficha = r.datos!.ficha as Ficha;
  pintarEstado();
  avisar(publicar ? 'Tu perfil ya es visible para las empresas.' : 'Tu perfil está oculto.');
}

// ---------- Datos y privacidad ----------
const form = () => $<HTMLFormElement>('form-datos');
const campo = (nombre: string) => form().elements.namedItem(nombre) as HTMLInputElement;

function pintarDatos() {
  for (const n of ['nombre', 'bio', 'ubicacion', 'modalidad', 'estado_laboral', 'linkedin', 'github']) {
    campo(n).value = (ficha[n as keyof DatosFicha] as string | null) ?? '';
  }
  campo('disponibilidad_traslado').checked = ficha.disponibilidad_traslado;
  for (const t of document.querySelectorAll<HTMLInputElement>('[data-privacy]')) t.checked = !!ficha.privacy[t.dataset.privacy!];
  $<HTMLInputElement>('f-empresa-visible').checked = !!ficha.privacy.current_company_id;
}

function leerDatos(): DatosFicha {
  const privacy: Record<string, boolean> = { ...ficha.privacy };
  for (const t of document.querySelectorAll<HTMLInputElement>('[data-privacy]')) privacy[t.dataset.privacy!] = t.checked;
  const texto = (n: string) => campo(n).value;
  return {
    nombre: texto('nombre'), bio: texto('bio'), ubicacion: texto('ubicacion'), modalidad: texto('modalidad'),
    estado_laboral: texto('estado_laboral'), linkedin: texto('linkedin'), github: texto('github'),
    disponibilidad_traslado: campo('disponibilidad_traslado').checked, privacy,
  };
}

async function guardarDatos(e: Event) {
  e.preventDefault();
  alertaEn(form(), null);
  if (!campo('nombre').value.trim()) return alertaEn(form(), 'El nombre no puede quedar vacío.');
  const cambios = cambiosFicha(ficha, leerDatos());
  if (!cambios) return avisar('No hay cambios que guardar.');
  const r = await api('PATCH', '/api/ficha', cambios);
  if (!r.ok) return alertaEn(form(), r.estado === 400 ? 'Revisa los datos: LinkedIn y GitHub deben ser enlaces https de su web.' : errorDe(r));
  ficha = r.datos!.ficha as Ficha;
  pintarDatos();
  await cargarEmpleo(); // pasar a "buscando" puede haber quitado la empresa
  avisar('Cambios guardados.');
}

// ---------- Empleo ----------
async function cargarEmpleo() {
  const r = await api('GET', '/api/ficha/empresas-socias');
  const socias = (r.datos?.empresas as Entrada[]) ?? [];
  const select = $<HTMLSelectElement>('f-empresa');
  select.replaceChildren(new Option('Ninguna (o no es socia)', ''), ...socias.map((s) => new Option(s.nombre, s.id)));
  select.value = ficha.current_company_id ?? '';
}

async function guardarEmpleo() {
  const zona = $('seccion-empleo');
  alertaEn(zona, null);
  const empresa = $<HTMLSelectElement>('f-empresa').value || null;
  const r = await api('PUT', '/api/ficha/empleo', { current_company_id: empresa });
  if (!r.ok) return alertaEn(zona, errorDe(r));
  ficha = r.datos!.ficha as Ficha;
  const visible = $<HTMLInputElement>('f-empresa-visible').checked;
  if (visible !== !!ficha.privacy.current_company_id) {
    const p = await api('PATCH', '/api/ficha', { privacy: { current_company_id: visible } });
    if (p.ok) ficha = p.datos!.ficha as Ficha;
  }
  pintarDatos(); // asignar empresa pone "trabajando"
  avisar(empresa ? 'Empleo guardado.' : 'Has quitado la empresa.');
}

// ---------- Proyectos ----------
let editando: string | null = null;

async function cargarProyectos() {
  const r = await api('GET', '/api/ficha/proyectos');
  const proyectos = (r.datos?.proyectos as Proyecto[]) ?? [];
  const lista = $('lista-proyectos');
  if (proyectos.length === 0) {
    const vacio = document.createElement('li');
    vacio.className = 'lista-proyectos__vacio';
    vacio.textContent = 'Aún no has añadido proyectos.';
    return lista.replaceChildren(vacio);
  }
  lista.replaceChildren(...proyectos.map((p) => {
    const li = document.createElement('li');
    li.className = 'proyecto';
    const info = document.createElement('div');
    const titulo = document.createElement('a');
    titulo.className = 'proyecto__titulo';
    titulo.href = p.url;
    titulo.target = '_blank';
    titulo.rel = 'noopener noreferrer';
    titulo.textContent = p.titulo;
    const desc = document.createElement('p');
    desc.className = 'proyecto__desc';
    desc.textContent = p.descripcion ?? p.url;
    info.append(titulo, desc);

    const acciones = document.createElement('div');
    acciones.className = 'proyecto__acciones';
    const editar = boton('Editar', () => empezarEdicion(p));
    const borrar = boton('Borrar', async () => {
      if (borrar.dataset.confirmar !== 'si') {
        borrar.dataset.confirmar = 'si';
        borrar.textContent = '¿Seguro?';
        setTimeout(() => { borrar.dataset.confirmar = ''; borrar.textContent = 'Borrar'; }, 4000);
        return;
      }
      const r2 = await api('DELETE', `/api/ficha/proyectos/${p.id}`);
      if (r2.ok) { avisar('Proyecto borrado.'); await cargarProyectos(); } else avisar(errorDe(r2));
    });
    acciones.append(editar, borrar);
    li.append(info, acciones);
    return li;
  }));
}

function boton(texto: string, alPulsar: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'boton-texto-limpio';
  b.textContent = texto;
  b.addEventListener('click', alPulsar);
  return b;
}

const formProyecto = () => $<HTMLFormElement>('form-proyecto');
const campoP = (n: string) => formProyecto().elements.namedItem(n) as HTMLInputElement;

function empezarEdicion(p: Proyecto) {
  editando = p.id;
  campoP('titulo').value = p.titulo;
  campoP('url').value = p.url;
  campoP('descripcion').value = p.descripcion ?? '';
  $('proyecto-modo').textContent = 'Editar proyecto';
  $('enviar-proyecto').textContent = 'Guardar proyecto';
  $('cancelar-proyecto').hidden = false;
  campoP('titulo').focus();
}
function terminarEdicion() {
  editando = null;
  formProyecto().reset();
  $('proyecto-modo').textContent = 'Añadir proyecto';
  $('enviar-proyecto').textContent = 'Añadir proyecto';
  $('cancelar-proyecto').hidden = true;
  alertaEn(formProyecto(), null);
}

async function guardarProyecto(e: Event) {
  e.preventDefault();
  alertaEn(formProyecto(), null);
  const v = validarProyecto({ titulo: campoP('titulo').value, url: campoP('url').value, descripcion: campoP('descripcion').value });
  if (!v.ok) return alertaEn(formProyecto(), v.error);
  const r = editando
    ? await api('PATCH', `/api/ficha/proyectos/${editando}`, v.datos)
    : await api('POST', '/api/ficha/proyectos', v.datos);
  if (!r.ok) return alertaEn(formProyecto(), r.estado === 400 ? 'Revisa el título y que el enlace sea https a una web pública.' : errorDe(r));
  avisar(editando ? 'Proyecto actualizado.' : 'Proyecto añadido.');
  terminarEdicion();
  await cargarProyectos();
}

// ---------- Competencias ----------
const catalogo: { skills: Entrada[]; idiomas: Entrada[] } = { skills: [], idiomas: [] };

function filaCompetencia(tipo: 'skills' | 'idiomas', valor?: Competencia) {
  const li = document.createElement('li');
  li.className = 'competencia';
  const elegir = document.createElement('select');
  elegir.setAttribute('aria-label', tipo === 'skills' ? 'Tecnología' : 'Idioma');
  elegir.append(new Option('Elige…', ''), ...catalogo[tipo].map((c) => new Option(c.nombre, c.id)));
  elegir.value = valor?.id ?? '';
  const nivel = document.createElement('select');
  nivel.setAttribute('aria-label', 'Nivel');
  nivel.append(...NIVELES[tipo].map(([v, t]) => new Option(t, v)));
  nivel.value = valor?.nivel ?? NIVELES[tipo][1][0];
  const quitar = document.createElement('button');
  quitar.type = 'button';
  quitar.className = 'competencia__quitar';
  quitar.setAttribute('aria-label', 'Quitar');
  quitar.textContent = '×';
  quitar.addEventListener('click', () => li.remove());
  li.append(elegir, nivel, quitar);
  return li;
}

async function cargarCompetencias() {
  const [sk, id, mias] = await Promise.all([
    api('GET', '/api/catalogo/skills'), api('GET', '/api/catalogo/idiomas'), api('GET', '/api/ficha/competencias'),
  ]);
  catalogo.skills = (sk.datos?.entradas as Entrada[]) ?? [];
  catalogo.idiomas = (id.datos?.entradas as Entrada[]) ?? [];
  for (const tipo of ['skills', 'idiomas'] as const) {
    const actuales = (mias.datos?.[tipo] as Competencia[]) ?? [];
    $(`lista-${tipo}`).replaceChildren(...actuales.map((c) => filaCompetencia(tipo, c)));
  }
}

function leerCompetencias(tipo: 'skills' | 'idiomas') {
  return [...$(`lista-${tipo}`).querySelectorAll('li')].map((li) => {
    const [elegir, nivel] = li.querySelectorAll('select');
    return { id: elegir.value, nivel: nivel.value };
  });
}

async function guardarCompetencias() {
  const zona = $('seccion-competencias');
  alertaEn(zona, null);
  for (const tipo of ['skills', 'idiomas'] as const) {
    const v = listaCompetencias(leerCompetencias(tipo), MAXIMOS[tipo]);
    if (!v.ok) return alertaEn(zona, `${tipo === 'skills' ? 'Tecnologías' : 'Idiomas'}: ${v.error}`);
    const r = await api('PUT', `/api/ficha/${tipo}`, v.datos);
    if (!r.ok) return alertaEn(zona, errorDe(r));
  }
  await cargarCompetencias();
  avisar('Competencias guardadas.');
}

// ---------- Borrar cuenta ----------
async function borrarCuenta(e: Event) {
  e.preventDefault();
  const formBorrar = $<HTMLFormElement>('form-borrar');
  alertaEn(formBorrar, null);
  const password = $<HTMLInputElement>('b-password').value;
  if (!$<HTMLInputElement>('b-confirmo').checked) return alertaEn(formBorrar, 'Marca la casilla para confirmar que entiendes que es definitivo.');
  if (!password) return alertaEn(formBorrar, 'Escribe tu contraseña.');
  const r = await api('DELETE', '/api/ficha', { password });
  if (r.ok) return location.assign('/');
  if (r.estado === 403) return alertaEn(formBorrar, 'La contraseña no es correcta.');
  if (r.estado === 429) return alertaEn(formBorrar, 'Demasiados intentos. Vuelve a intentarlo dentro de una hora.');
  alertaEn(formBorrar, errorDe(r));
}

// ---------- Arranque ----------
async function iniciar() {
  const me = await fetch('/api/me', { credentials: 'same-origin' });
  const usuario = me.ok ? ((await me.json()).usuario as { email: string; rol: string; email_verified: boolean }) : null;
  const decision = decidirAccesoAlumno(me.status, usuario);
  if (decision !== 'ok') return location.assign(decision);

  const r = await api('GET', '/api/ficha');
  if (!r.ok) { avisar('No se ha podido cargar tu ficha.'); return; }
  ficha = r.datos!.ficha as Ficha;
  $('saludo').textContent = `Hola, ${ficha.nombre}. Este es tu perfil profesional para las empresas de Xarxatec Activa.`;
  pintarEstado();
  pintarDatos();
  $('ficha').hidden = false;

  $('boton-salir').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    location.assign('/');
  });
  $('boton-estado').addEventListener('click', cambiarEstado);
  form().addEventListener('submit', guardarDatos);
  $('guardar-empleo').addEventListener('click', guardarEmpleo);
  formProyecto().addEventListener('submit', guardarProyecto);
  $('cancelar-proyecto').addEventListener('click', terminarEdicion);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-anadir]')) {
    const tipo = b.dataset.anadir as 'skills' | 'idiomas';
    b.addEventListener('click', () => $(`lista-${tipo}`).append(filaCompetencia(tipo)));
  }
  $('guardar-competencias').addEventListener('click', guardarCompetencias);
  $('form-borrar').addEventListener('submit', borrarCuenta);

  await Promise.all([cargarEmpleo(), cargarProyectos(), cargarCompetencias()]);
}

iniciar();
