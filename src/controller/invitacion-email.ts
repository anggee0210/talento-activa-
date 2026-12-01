// Envío del email de invitación desde los controladores de alta (alumnos, empresas).
import { emailInvitacion, enviadorPorDefecto, urlBasePorDefecto, type EnviadorEmail } from '../model/email.js';

export interface DepsInvitacionEmail {
  email?: EnviadorEmail; // por defecto Resend / consola / nulo según el entorno
  urlBase?: string; // base de los enlaces (por defecto APP_URL)
}

/** Devuelve true si se envió; si falla lo registra (sin el token) y devuelve false. */
export function enviadorInvitacion(deps: DepsInvitacionEmail) {
  // Perezoso: el .env se carga después de importar la app.
  return async (para: string, token: string, expira: Date): Promise<boolean> => {
    try {
      await (deps.email ?? enviadorPorDefecto()).enviar(emailInvitacion(para, token, deps.urlBase ?? urlBasePorDefecto(), expira));
      return true;
    } catch (e) {
      console.error('No se pudo enviar la invitación:', (e as Error).message);
      return false;
    }
  };
}
