// Página de activación: el invitado elige su contraseña con el enlace del email.
import { leerTokenDelFragmento, mensajeDeError, validarNuevaPassword } from './logica.js';

const token = leerTokenDelFragmento(location.hash);
// Quita el token de la barra de direcciones y del historial en cuanto se lee.
history.replaceState(null, '', location.pathname);

const form = document.getElementById('form-activar') as HTMLFormElement;
const alerta = document.getElementById('alerta') as HTMLParagraphElement;
const exito = document.getElementById('exito') as HTMLElement;
const boton = form.querySelector('button') as HTMLButtonElement;

function mostrar(mensaje: string) {
  alerta.textContent = mensaje;
  alerta.hidden = false;
}

if (!token) {
  mostrar('El enlace no es válido. Ábrelo directamente desde el email de invitación.');
  boton.disabled = true;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alerta.hidden = true;
  const password = (form.elements.namedItem('password') as HTMLInputElement).value;
  const confirmacion = (form.elements.namedItem('confirmacion') as HTMLInputElement).value;
  const error = validarNuevaPassword(password, confirmacion);
  if (error) return mostrar(error);

  boton.disabled = true;
  try {
    const res = await fetch('/api/auth/activar', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, password }),
    });
    if (res.ok) {
      form.hidden = true;
      exito.hidden = false;
      return;
    }
    mostrar(mensajeDeError(res.status, await res.json().catch(() => null)));
  } catch {
    mostrar(mensajeDeError(0, null));
  }
  boton.disabled = false;
});
