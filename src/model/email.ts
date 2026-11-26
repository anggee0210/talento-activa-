// Envío de emails transaccionales. Interfaz única con varias implementaciones:
// Resend (real), consola (desarrollo), nulo (tests) y en memoria (tests que leen el buzón).
import { CADUCIDAD_INVITACION_MS } from './verificacion-config.js';

export interface MensajeEmail {
  para: string;
  asunto: string;
  texto: string;
  html: string;
}

export interface EnviadorEmail {
  nombre: string;
  enviar(m: MensajeEmail): Promise<void>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function enviadorResend(o: { apiKey: string; remitente: string; fetch?: Fetch }): EnviadorEmail {
  const f: Fetch = o.fetch ?? ((url, init) => fetch(url, init));
  return {
    nombre: 'resend',
    async enviar(m) {
      const res = await f('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${o.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: o.remitente, to: [m.para], subject: m.asunto, text: m.texto, html: m.html }),
      });
      // Nunca incluir la API key en el error.
      if (!res.ok) throw new Error(`Resend respondió ${res.status}`);
    },
  };
}

export function enviadorEnMemoria(): EnviadorEmail & { enviados: MensajeEmail[] } {
  const enviados: MensajeEmail[] = [];
  return { nombre: 'memoria', enviados, async enviar(m) { enviados.push(m); } };
}

const enviadorNulo: EnviadorEmail = { nombre: 'nulo', async enviar() {} };

// Solo en desarrollo: muestra el email (con el enlace) en la consola del servidor.
const enviadorConsola: EnviadorEmail = {
  nombre: 'consola',
  async enviar(m) { console.log(`\n[email de desarrollo] Para: ${m.para}\nAsunto: ${m.asunto}\n\n${m.texto}\n`); },
};

/** Resend si hay key; si no: nulo en test, consola en development y fallo en cerrado en el resto. */
export function enviadorPorDefecto(): EnviadorEmail {
  const { RESEND_API_KEY, EMAIL_REMITENTE, NODE_ENV } = process.env;
  if (RESEND_API_KEY) {
    if (!EMAIL_REMITENTE) throw new Error('Falta EMAIL_REMITENTE (p. ej. "Talento Activa <no-reply@tu-dominio>")');
    return enviadorResend({ apiKey: RESEND_API_KEY, remitente: EMAIL_REMITENTE });
  }
  if (NODE_ENV === 'test') return enviadorNulo;
  if (NODE_ENV === 'development') return enviadorConsola;
  return {
    nombre: 'sin-configurar',
    async enviar() { throw new Error('Falta RESEND_API_KEY: no se pueden enviar emails en producción'); },
  };
}

/**
 * Base de los enlaces de los emails. Fallo en cerrado: fuera de development/test
 * exige APP_URL y que sea https (el token y la contraseña elegida no viajan sin TLS).
 */
export function urlBasePorDefecto(env: Record<string, string | undefined> = process.env): string {
  const local = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  if (!env.APP_URL) {
    if (local) return 'http://localhost:3000';
    throw new Error('Falta APP_URL: no se pueden generar enlaces en los emails');
  }
  if (!local && new URL(env.APP_URL).protocol !== 'https:') throw new Error('APP_URL debe usar https en producción');
  return env.APP_URL;
}

const escaparHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Email de invitación. El token va en el fragmento (#token=…): el navegador no lo
 * envía al servidor ni en la cabecera Referer, así que no acaba en logs de acceso.
 */
export function emailInvitacion(para: string, token: string, urlBase: string, expira: Date): MensajeEmail {
  const base = new URL(urlBase);
  if (base.protocol !== 'https:' && base.protocol !== 'http:') throw new Error('URL base no válida');
  const enlace = `${base.origin}${base.pathname.replace(/\/+$/, '')}/activar.html#token=${token}`;
  const dias = Math.round(CADUCIDAD_INVITACION_MS / (24 * 60 * 60 * 1000));
  const fecha = expira.toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Madrid' });

  const texto = [
    'Hola:',
    '',
    'Te han dado de alta en Talento Activa (Xarxatec Activa).',
    'Para activar tu cuenta y elegir tu contraseña, abre este enlace:',
    '',
    enlace,
    '',
    `El enlace sirve una sola vez y caduca en ${dias} días (el ${fecha}).`,
    'Si no esperabas este correo, puedes ignorarlo.',
  ].join('\n');

  const html = `<p>Hola:</p>
<p>Te han dado de alta en <strong>Talento Activa</strong> (Xarxatec Activa).</p>
<p><a href="${escaparHtml(enlace)}">Activa tu cuenta y elige tu contraseña</a></p>
<p>El enlace sirve una sola vez y caduca en ${dias} días (el ${escaparHtml(fecha)}).</p>
<p>Si no esperabas este correo, puedes ignorarlo.</p>`;

  return { para, asunto: 'Activa tu cuenta en Talento Activa', texto, html };
}
