// Límite de intentos de login (decisión de la responsable): 3 fallos por email+IP
// bloquean 1 hora. Topes más altos por email (10) y por IP (30) frenan ataques
// repartidos entre muchas IPs o contra muchas cuentas.
// - Se cuenta igual exista o no el email (anti-enumeración).
// - Email+IP como clave principal: un atacante desde otro sitio no puede dejar
//   sin acceso a la persona real con solo 3 fallos.
// Los contadores viven en memoria del proceso: se reinician al reiniciar el
// servidor y no se comparten entre instancias (para varias, pasar a la BD o Redis).

const HORA_MS = 60 * 60 * 1000;

export const LIMITES_LOGIN = { emailIp: 3, email: 10, ip: 30, bloqueoMs: HORA_MS } as const;

interface Entrada {
  fallos: number[];
  hasta?: number;
}

export class LimitadorIntentos {
  private readonly entradas = new Map<string, Entrada>();
  private ultimaPurga: number | undefined;

  constructor(private readonly o: { max: number; bloqueoMs: number }) {}

  /** Instante (ms) hasta el que la clave está bloqueada, o null si no lo está. */
  bloqueadoHasta(clave: string, ahora = Date.now()): number | null {
    const e = this.entradas.get(clave);
    if (!e?.hasta) return null;
    if (e.hasta > ahora) return e.hasta;
    this.entradas.delete(clave); // bloqueo cumplido: se empieza de cero
    return null;
  }

  registrarFallo(clave: string, ahora = Date.now()): void {
    this.purgar(ahora);
    let e = this.entradas.get(clave);
    if (!e || (e.hasta !== undefined && e.hasta <= ahora)) {
      e = { fallos: [] };
      this.entradas.set(clave, e);
    }
    if (e.hasta !== undefined) return; // ya bloqueada
    e.fallos = e.fallos.filter((t) => t > ahora - this.o.bloqueoMs);
    e.fallos.push(ahora);
    if (e.fallos.length >= this.o.max) {
      e.hasta = ahora + this.o.bloqueoMs;
      e.fallos = [];
    }
  }

  reiniciar(clave: string): void {
    this.entradas.delete(clave);
  }

  tamano(): number {
    return this.entradas.size;
  }

  /** Como mucho una vez por periodo de bloqueo, borra las claves que ya no cuentan. */
  private purgar(ahora: number) {
    if (this.ultimaPurga === undefined) { this.ultimaPurga = ahora; return; }
    if (ahora - this.ultimaPurga < this.o.bloqueoMs) return;
    this.ultimaPurga = ahora;
    for (const [clave, e] of this.entradas) {
      const caduca = e.hasta ?? Math.max(...e.fallos) + this.o.bloqueoMs;
      if (caduca <= ahora) this.entradas.delete(clave);
    }
  }
}

export interface LimitesLogin {
  bloqueadoHasta(email: string, ip: string, ahora?: number): number | null;
  registrarFallo(email: string, ip: string, ahora?: number): void;
  registrarAcierto(email: string, ip: string): void;
}

export function crearLimitesLogin(): LimitesLogin {
  const { emailIp, email, ip, bloqueoMs } = LIMITES_LOGIN;
  const porEmailIp = new LimitadorIntentos({ max: emailIp, bloqueoMs });
  const porEmail = new LimitadorIntentos({ max: email, bloqueoMs });
  const porIp = new LimitadorIntentos({ max: ip, bloqueoMs });
  const norm = (e: string) => e.trim().toLowerCase();

  return {
    bloqueadoHasta(e, i, ahora = Date.now()) {
      const hastas = [
        porEmailIp.bloqueadoHasta(`${norm(e)}|${i}`, ahora),
        porEmail.bloqueadoHasta(norm(e), ahora),
        porIp.bloqueadoHasta(i, ahora),
      ].filter((h): h is number => h !== null);
      return hastas.length ? Math.max(...hastas) : null;
    },
    registrarFallo(e, i, ahora = Date.now()) {
      porEmailIp.registrarFallo(`${norm(e)}|${i}`, ahora);
      porEmail.registrarFallo(norm(e), ahora);
      porIp.registrarFallo(i, ahora);
    },
    registrarAcierto(e, i) {
      porEmailIp.reiniciar(`${norm(e)}|${i}`);
    },
  };
}
