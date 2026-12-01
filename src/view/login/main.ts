// Página de acceso: POST /api/auth/login y redirección según el rol.
// El token de sesión viaja solo en la cookie HttpOnly: aquí nunca se ve ni se guarda.
import { destinoPorRol, mensajeErrorLogin, pestanaInicial, validarFormularioLogin, type Pestana } from './logica.js';

const pestanas = {
  entrar: { tab: document.getElementById('tab-entrar') as HTMLButtonElement, panel: document.getElementById('panel-entrar') as HTMLElement },
  crear: { tab: document.getElementById('tab-crear') as HTMLButtonElement, panel: document.getElementById('panel-crear') as HTMLElement },
};
function mostrarPestana(activa: Pestana, foco = false) {
  for (const [nombre, { tab, panel }] of Object.entries(pestanas)) {
    const sel = nombre === activa;
    tab.setAttribute('aria-selected', String(sel));
    tab.tabIndex = sel ? 0 : -1;
    panel.hidden = !sel;
  }
  if (foco) pestanas[activa].tab.focus();
  history.replaceState(null, '', activa === 'crear' ? '#obtener-acceso' : location.pathname);
}
pestanas.entrar.tab.addEventListener('click', () => mostrarPestana('entrar'));
pestanas.crear.tab.addEventListener('click', () => mostrarPestana('crear'));
for (const { tab } of Object.values(pestanas)) {
  tab.addEventListener('keydown', (e) => {
    const actual: Pestana = tab === pestanas.entrar.tab ? 'entrar' : 'crear';
    const otra: Pestana = actual === 'entrar' ? 'crear' : 'entrar';
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') mostrarPestana(otra, true);
    else if (e.key === 'Home') mostrarPestana('entrar', true);
    else if (e.key === 'End') mostrarPestana('crear', true);
    else return;
    e.preventDefault();
  });
}
mostrarPestana(pestanaInicial(location.hash));

const form = document.getElementById('form-login') as HTMLFormElement;
const alerta = document.getElementById('alerta') as HTMLParagraphElement;
const boton = form.querySelector('button') as HTMLButtonElement;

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
