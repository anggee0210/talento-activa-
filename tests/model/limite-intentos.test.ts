import { describe, it, expect } from 'vitest';
import { LimitadorIntentos, crearLimitesLogin, LIMITES_LOGIN } from '../../src/model/limite-intentos.js';

const HORA = 60 * 60 * 1000;
const T0 = 1_700_000_000_000;

describe('LimitadorIntentos', () => {
  it('bloquea al llegar al máximo de fallos y dice cuánto falta', () => {
    const l = new LimitadorIntentos({ max: 3, bloqueoMs: HORA });
    expect(l.bloqueadoHasta('k', T0)).toBeNull();
    l.registrarFallo('k', T0);
    l.registrarFallo('k', T0 + 1000);
    expect(l.bloqueadoHasta('k', T0 + 2000)).toBeNull();
    l.registrarFallo('k', T0 + 2000);
    expect(l.bloqueadoHasta('k', T0 + 2000)).toBe(T0 + 2000 + HORA);
  });

  it('el bloqueo dura exactamente 1 hora desde el tercer fallo', () => {
    const l = new LimitadorIntentos({ max: 3, bloqueoMs: HORA });
    for (let i = 0; i < 3; i++) l.registrarFallo('k', T0);
    expect(l.bloqueadoHasta('k', T0 + HORA - 1)).toBe(T0 + HORA);
    expect(l.bloqueadoHasta('k', T0 + HORA)).toBeNull();
  });

  it('tras el bloqueo se empieza de cero (no basta un fallo para volver a bloquear)', () => {
    const l = new LimitadorIntentos({ max: 3, bloqueoMs: HORA });
    for (let i = 0; i < 3; i++) l.registrarFallo('k', T0);
    l.registrarFallo('k', T0 + HORA);
    expect(l.bloqueadoHasta('k', T0 + HORA)).toBeNull();
  });

  it('los fallos de hace más de 1 hora ya no cuentan', () => {
    const l = new LimitadorIntentos({ max: 3, bloqueoMs: HORA });
    l.registrarFallo('k', T0);
    l.registrarFallo('k', T0 + 1);
    l.registrarFallo('k', T0 + HORA + 10);
    expect(l.bloqueadoHasta('k', T0 + HORA + 10)).toBeNull();
  });

  it('reiniciar borra los fallos de esa clave y no los de otras', () => {
    const l = new LimitadorIntentos({ max: 3, bloqueoMs: HORA });
    for (const k of ['a', 'b']) { l.registrarFallo(k, T0); l.registrarFallo(k, T0); }
    l.reiniciar('a');
    l.registrarFallo('a', T0);
    l.registrarFallo('b', T0);
    expect(l.bloqueadoHasta('a', T0)).toBeNull();
    expect(l.bloqueadoHasta('b', T0)).not.toBeNull();
  });

  it('no crece sin límite: purga las claves caducadas', () => {
    const l = new LimitadorIntentos({ max: 3, bloqueoMs: HORA });
    for (let i = 0; i < 5000; i++) l.registrarFallo(`k${i}`, T0);
    l.registrarFallo('nueva', T0 + 2 * HORA);
    expect(l.tamano()).toBeLessThan(10);
  });
});

describe('límites del login (decisión de la responsable)', () => {
  it('3 fallos por email+IP, con topes de 10 por email y 30 por IP; bloqueo de 1 hora', () => {
    expect(LIMITES_LOGIN).toEqual({ emailIp: 3, email: 10, ip: 30, bloqueoMs: HORA });
  });

  it('el email se normaliza (mayúsculas y espacios cuentan como el mismo)', () => {
    const limites = crearLimitesLogin();
    for (let i = 0; i < 3; i++) limites.registrarFallo(' Ana@Ejemplo.test ', '1.2.3.4', T0);
    expect(limites.bloqueadoHasta('ana@ejemplo.test', '1.2.3.4', T0)).toBe(T0 + HORA);
  });

  it('el mismo email desde otra IP no queda bloqueado por 3 fallos', () => {
    const limites = crearLimitesLogin();
    for (let i = 0; i < 3; i++) limites.registrarFallo('ana@ejemplo.test', '1.1.1.1', T0);
    expect(limites.bloqueadoHasta('ana@ejemplo.test', '2.2.2.2', T0)).toBeNull();
  });

  it('tope por email: 10 fallos desde IPs distintas bloquean ese email en todas', () => {
    const limites = crearLimitesLogin();
    for (let i = 0; i < 10; i++) limites.registrarFallo('ana@ejemplo.test', `10.0.0.${i}`, T0);
    expect(limites.bloqueadoHasta('ana@ejemplo.test', '9.9.9.9', T0)).toBe(T0 + HORA);
  });

  it('tope por IP: 30 fallos contra emails distintos bloquean esa IP', () => {
    const limites = crearLimitesLogin();
    for (let i = 0; i < 30; i++) limites.registrarFallo(`u${i}@ejemplo.test`, '6.6.6.6', T0);
    expect(limites.bloqueadoHasta('otra@ejemplo.test', '6.6.6.6', T0)).toBe(T0 + HORA);
  });

  it('un acierto reinicia solo el contador email+IP', () => {
    const limites = crearLimitesLogin();
    for (let i = 0; i < 2; i++) limites.registrarFallo('ana@ejemplo.test', '1.1.1.1', T0);
    limites.registrarAcierto('ana@ejemplo.test', '1.1.1.1');
    limites.registrarFallo('ana@ejemplo.test', '1.1.1.1', T0);
    limites.registrarFallo('ana@ejemplo.test', '1.1.1.1', T0);
    expect(limites.bloqueadoHasta('ana@ejemplo.test', '1.1.1.1', T0)).toBeNull();
  });
});
