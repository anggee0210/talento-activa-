// Página de acceso: POST /api/auth/login y redirección según el rol.
// El token de sesión viaja solo en la cookie HttpOnly: aquí nunca se ve ni se guarda.
import { destinoPorRol, mensajeErrorLogin, validarFormularioLogin } from './logica.js';

// Mostrar u ocultar la contraseña (el botón anuncia su estado con aria-pressed).
const verPassword = document.getElementById('ver-password') as HTMLButtonElement;
const campoPassword = document.getElementById('password') as HTMLInputElement;
verPassword.addEventListener('click', () => {
  const mostrar = campoPassword.type === 'password';
  campoPassword.type = mostrar ? 'text' : 'password';
  verPassword.setAttribute('aria-pressed', String(mostrar));
  verPassword.setAttribute('aria-label', mostrar ? 'Ocultar contraseña' : 'Mostrar contraseña');
});

const form = document.getElementById('form-login') as HTMLFormElement;
const alerta = document.getElementById('alerta') as HTMLParagraphElement;
const boton = form.querySelector('button[type="submit"]') as HTMLButtonElement;

function mostrar(mensaje: string) {
  alerta.textContent = mensaje;
  alerta.hidden = false;
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alerta.hidden = true;
  const email = (form.elements.namedItem('email') as HTMLInputElement).value;
  const password = (form.elements.namedItem('password') as HTMLInputElement).value;
  const error = validarFormularioLogin(email, password);
  if (error) return mostrar(error);

  boton.disabled = true;
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password }),
      credentials: 'same-origin',
    });
    if (!res.ok) return mostrar(mensajeErrorLogin(res.status, res.headers.get('retry-after')));
    const { usuario } = (await res.json()) as { usuario: { rol: string; email_verified: boolean } };
    if (!usuario.email_verified) {
      return mostrar('Tu cuenta aún no está activada. Usa el enlace del email de invitación.');
    }
    location.assign(destinoPorRol(usuario.rol));
  } catch {
    mostrar(mensajeErrorLogin(0, null));
  } finally {
    boton.disabled = false;
  }
});
