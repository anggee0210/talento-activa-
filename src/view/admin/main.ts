// Panel de administración. Solo presentación: toda regla la aplica el backend.
// Los datos de la API se pintan con textContent (nunca innerHTML).
import {
  datosNuevaEdicion, datosNuevaEmpresa, datosNuevoAlumno, decidirAcceso, formatearFecha, mensajeErrorApi,
  mensajeReenvio, puedeReenviarInvitacion,
} from './logica.js';

interface Edicion { id: string; nombre: string; anio: number; fecha_inicio: string | null; fecha_fin: string | null; estado: string }
interface Alumno { id: string; nombre: string; email: string; estado: string; email_verified: boolean }
interface Empresa { id: string; nombre: string; es_socia: boolean; contacto: string | null; usuarios: { email: string }[] }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function api(metodo: string, ruta: string, cuerpo?: unknown) {
  const res = await fetch(ruta, {
    method: metodo,
    credentials: 'same-origin',
    headers: cuerpo === undefined ? {} : { 'content-type': 'application/json' },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  let datos: Record<string, unknown> | null = null;
  try { datos = await res.json(); } catch { /* respuesta sin cuerpo */ }
  if (res.status === 401) location.assign('/');
  return { ok: res.ok, estado: res.status, datos };
}

let temporizador: number | undefined;
function avisar(texto: string) {
  const aviso = $('aviso');
  aviso.textContent = texto;
  aviso.hidden = false;
  clearTimeout(temporizador);
  temporizador = window.setTimeout(() => { aviso.hidden = true; }, 4000);
}

function celda(texto: string, clase?: string) {
  const td = document.createElement('td');
  td.textContent = texto;
  if (clase) td.className = clase;
  return td;
}
function etiqueta(texto: string, tipo: string) {
  const span = document.createElement('span');
  span.className = `estado-chip estado-chip--${tipo}`;
  span.textContent = texto;
  return span;
}
function filaVacia(tbody: HTMLElement, columnas: number, texto: string) {
  const tr = document.createElement('tr');
  const td = celda(texto, 'tabla__vacia');
  td.colSpan = columnas;
  tr.append(td);
  tbody.replaceChildren(tr);
}

/** Conecta un formulario: valida, envía y muestra el error dentro del propio formulario. */
function conectarFormulario(form: HTMLFormElement, enviar: () => Promise<string | null>) {
  const alerta = form.querySelector('.alerta') as HTMLElement;
  const boton = form.querySelector('button[type="submit"]') as HTMLButtonElement;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    boton.disabled = true;
    try {
      const error = await enviar();
      if (error) { alerta.textContent = error; alerta.hidden = false; }
    } finally {
      boton.disabled = false;
    }
  });
}
const valor = (form: HTMLFormElement, nombre: string) => (form.elements.namedItem(nombre) as HTMLInputElement).value;

// ---------- Ediciones ----------
let ediciones: Edicion[] = [];

async function cargarEdiciones() {
  const r = await api('GET', '/api/ediciones');
  ediciones = (r.datos?.ediciones as Edicion[]) ?? [];
  const tbody = $('lista-ediciones');
  if (ediciones.length === 0) filaVacia(tbody, 5, 'Aún no hay ediciones.');
  else tbody.replaceChildren(...ediciones.map(filaEdicion));

  const select = $<HTMLSelectElement>('al-edicion');
  const elegida = select.value;
  select.replaceChildren(...ediciones.map((e) => new Option(`${e.nombre} (${e.anio})`, e.id)));
  if (elegida && ediciones.some((e) => e.id === elegida)) select.value = elegida;
  await cargarAlumnos();
}

function filaEdicion(e: Edicion) {
  const tr = document.createElement('tr');
  const estado = document.createElement('td');
  estado.append(e.estado === 'abierta' ? etiqueta('Abierta', 'ok') : etiqueta('Cerrada', 'neutro'));
  const acciones = document.createElement('td');
  acciones.className = 'tabla__acciones';
  if (e.estado === 'abierta') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'boton-texto';
    b.textContent = 'Cerrar';
    // Confirmación en dos pasos (sin diálogos del navegador): cerrar es irreversible.
    b.addEventListener('click', async () => {
      if (b.dataset.confirmar !== 'si') {
        b.dataset.confirmar = 'si';
        b.textContent = '¿Confirmar cierre?';
        setTimeout(() => { b.dataset.confirmar = ''; b.textContent = 'Cerrar'; }, 4000);
        return;
      }
      const r = await api('POST', `/api/ediciones/${e.id}/cerrar`, {});
      if (r.ok) { avisar(`Edición «${e.nombre}» cerrada.`); await cargarEdiciones(); }
      else avisar(mensajeErrorApi(r.estado, r.datos as { error?: string }));
    });
    acciones.append(b);
  }
  tr.append(
    celda(e.nombre, 'tabla__principal'), celda(String(e.anio)),
    celda(`${formatearFecha(e.fecha_inicio)} – ${formatearFecha(e.fecha_fin)}`), estado, acciones,
  );
  return tr;
}

// ---------- Alumnos ----------
async function cargarAlumnos() {
  const tbody = $('lista-alumnos');
  const edicion = $<HTMLSelectElement>('al-edicion').value;
  if (!edicion) return filaVacia(tbody, 5, 'Crea primero una edición.');
  const r = await api('GET', `/api/alumnos?edicion=${encodeURIComponent(edicion)}`);
  const alumnos = (r.datos?.alumnos as Alumno[]) ?? [];
  if (alumnos.length === 0) return filaVacia(tbody, 5, 'Esta edición aún no tiene alumnos.');
  tbody.replaceChildren(...alumnos.map((a) => {
    const tr = document.createElement('tr');
    const cuenta = document.createElement('td');
    cuenta.append(a.email_verified ? etiqueta('Activada', 'ok') : etiqueta('Invitación enviada', 'aviso'));
    const perfil = document.createElement('td');
    perfil.append(a.estado === 'activo' ? etiqueta('Visible', 'ok') : etiqueta('Oculto', 'neutro'));
    const acciones = document.createElement('td');
    acciones.className = 'tabla__acciones';
    if (puedeReenviarInvitacion(a)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'boton-texto';
      b.textContent = 'Reenviar invitación';
      b.addEventListener('click', async () => {
        b.disabled = true;
        const r = await api('POST', '/api/auth/invitaciones/reenviar', { email: a.email });
        avisar(mensajeReenvio(r.estado, r.datos as { error?: string } | null, a.email));
        b.disabled = false;
        if (r.estado === 409) await cargarAlumnos();
      });
      acciones.append(b);
    }
    tr.append(celda(a.nombre, 'tabla__principal'), celda(a.email, 'tabla__secundaria'), cuenta, perfil, acciones);
    return tr;
  }));
}

// ---------- Empresas ----------
async function cargarEmpresas() {
  const r = await api('GET', '/api/empresas');
  const empresas = (r.datos?.empresas as Empresa[]) ?? [];
  const tbody = $('lista-empresas');
  if (empresas.length === 0) return filaVacia(tbody, 4, 'Aún no hay empresas.');
  tbody.replaceChildren(...empresas.map((em) => {
    const tr = document.createElement('tr');
    const socia = document.createElement('td');
    const interruptor = document.createElement('input');
    interruptor.type = 'checkbox';
    interruptor.className = 'interruptor';
    interruptor.checked = em.es_socia;
    interruptor.setAttribute('aria-label', `${em.nombre} es socia`);
    interruptor.addEventListener('change', async () => {
      const r2 = await api('PATCH', `/api/empresas/${em.id}`, { es_socia: interruptor.checked });
      if (r2.ok) avisar(interruptor.checked ? `${em.nombre} marcada como socia.` : `${em.nombre} ya no es socia.`);
      else { interruptor.checked = !interruptor.checked; avisar(mensajeErrorApi(r2.estado, r2.datos as { error?: string })); }
    });
    socia.append(interruptor);
    tr.append(
      celda(em.nombre, 'tabla__principal'), celda(em.contacto ?? '—', 'tabla__secundaria'),
      celda(em.usuarios.map((u) => u.email).join(', ') || '—', 'tabla__secundaria'), socia,
    );
    return tr;
  }));
}

// ---------- Arranque ----------
async function iniciar() {
  const me = await fetch('/api/me', { credentials: 'same-origin' });
  const usuario = me.ok ? ((await me.json()).usuario as { email: string; rol: string; email_verified: boolean }) : null;
  const decision = decidirAcceso(me.status, usuario);
  if (decision !== 'ok') return location.assign(decision);

  $('saludo').textContent = `Sesión iniciada como ${usuario!.email}. Gestiona ediciones, alumnos y empresas.`;
  $('panel').hidden = false;

  $('boton-salir').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    location.assign('/');
  });
  $<HTMLSelectElement>('al-edicion').addEventListener('change', cargarAlumnos);

  const formEdicion = $<HTMLFormElement>('form-edicion');
  conectarFormulario(formEdicion, async () => {
    const d = datosNuevaEdicion({
      nombre: valor(formEdicion, 'nombre'), anio: valor(formEdicion, 'anio'),
      fecha_inicio: valor(formEdicion, 'fecha_inicio'), fecha_fin: valor(formEdicion, 'fecha_fin'),
    });
    if (!d.ok) return d.error;
    const r = await api('POST', '/api/ediciones', d.datos);
    if (!r.ok) return mensajeErrorApi(r.estado, r.datos as { error?: string });
    formEdicion.reset();
    avisar(`Edición «${d.datos.nombre}» creada.`);
    await cargarEdiciones();
    return null;
  });

  const formAlumno = $<HTMLFormElement>('form-alumno');
  conectarFormulario(formAlumno, async () => {
    const d = datosNuevoAlumno({ nombre: valor(formAlumno, 'nombre'), email: valor(formAlumno, 'email') }, valor(formAlumno, 'edicion'));
    if (!d.ok) return d.error;
    const r = await api('POST', '/api/alumnos', d.datos);
    if (!r.ok && r.estado !== 502) return mensajeErrorApi(r.estado, r.datos as { error?: string });
    (formAlumno.elements.namedItem('nombre') as HTMLInputElement).value = '';
    (formAlumno.elements.namedItem('email') as HTMLInputElement).value = '';
    avisar(r.ok ? `Invitación enviada a ${d.datos.email}.` : mensajeErrorApi(502, null));
    await cargarAlumnos();
    return null;
  });

  const formEmpresa = $<HTMLFormElement>('form-empresa');
  conectarFormulario(formEmpresa, async () => {
    const d = datosNuevaEmpresa({
      nombre: valor(formEmpresa, 'nombre'), email: valor(formEmpresa, 'email'), contacto: valor(formEmpresa, 'contacto'),
      es_socia: (formEmpresa.elements.namedItem('es_socia') as HTMLInputElement).checked,
    });
    if (!d.ok) return d.error;
    const r = await api('POST', '/api/empresas', d.datos);
    if (!r.ok && r.estado !== 502) return mensajeErrorApi(r.estado, r.datos as { error?: string });
    formEmpresa.reset();
    avisar(r.ok ? `Invitación enviada a ${d.datos.email}.` : mensajeErrorApi(502, null));
    await cargarEmpresas();
    return null;
  });

  await Promise.all([cargarEdiciones(), cargarEmpresas()]);
}

iniciar();
