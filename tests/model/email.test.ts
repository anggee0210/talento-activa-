import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  enviadorResend,
  enviadorEnMemoria,
  enviadorPorDefecto,
  emailInvitacion,
} from '../../src/model/email.js';

const MENSAJE = { para: 'invitado@ejemplo.test', asunto: 'Hola', texto: 'texto', html: '<p>html</p>' };

describe('enviadorResend', () => {
  it('llama a la API de Resend con la key en Authorization y el mensaje en JSON', async () => {
    const fetchFalso = vi.fn(async () => new Response('{"id":"x"}', { status: 200 }));
    await enviadorResend({ apiKey: 're_test', remitente: 'Talento <no-reply@ejemplo.test>', fetch: fetchFalso }).enviar(MENSAJE);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_test');
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'Talento <no-reply@ejemplo.test>', to: ['invitado@ejemplo.test'], subject: 'Hola', text: 'texto', html: '<p>html</p>',
    });
  });

  it('si Resend responde con error, lanza (sin incluir la API key en el mensaje)', async () => {
    const fetchFalso = vi.fn(async () => new Response('{"message":"bad"}', { status: 422 }));
    const enviar = enviadorResend({ apiKey: 're_secreta', remitente: 'a@b.cd', fetch: fetchFalso }).enviar(MENSAJE);
    await expect(enviar).rejects.toThrow('422');
    await expect(enviar).rejects.not.toThrow('re_secreta');
  });
});

describe('enviadorPorDefecto', () => {
  const original = { ...process.env };
  afterEach(() => { process.env = { ...original }; });

  it('con RESEND_API_KEY y EMAIL_REMITENTE usa Resend', () => {
    process.env.RESEND_API_KEY = 're_x';
    process.env.EMAIL_REMITENTE = 'a@b.cd';
    expect(enviadorPorDefecto().nombre).toBe('resend');
  });

  it('sin key: en test no envía nada, en development lo muestra por consola', () => {
    delete process.env.RESEND_API_KEY;
    process.env.NODE_ENV = 'test';
    expect(enviadorPorDefecto().nombre).toBe('nulo');
    process.env.NODE_ENV = 'development';
    expect(enviadorPorDefecto().nombre).toBe('consola');
  });

  it('sin key en producción (o sin NODE_ENV) falla en cerrado al enviar', async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.NODE_ENV;
    await expect(enviadorPorDefecto().enviar(MENSAJE)).rejects.toThrow('RESEND_API_KEY');
  });
});

describe('enviadorEnMemoria (para tests)', () => {
  it('guarda los mensajes enviados', async () => {
    const e = enviadorEnMemoria();
    await e.enviar(MENSAJE);
    expect(e.enviados).toEqual([MENSAJE]);
  });
});

describe('emailInvitacion', () => {
  const TOKEN = 'A'.repeat(43);

  it('el enlace lleva el token en el fragmento (#), que el navegador no envía al servidor ni en Referer', () => {
    const m = emailInvitacion('invitado@ejemplo.test', TOKEN, 'https://talento.ejemplo.org', new Date('2026-12-03T10:00:00Z'));
    expect(m.para).toBe('invitado@ejemplo.test');
    expect(m.texto).toContain(`https://talento.ejemplo.org/activar.html#token=${TOKEN}`);
    expect(m.html).toContain(`https://talento.ejemplo.org/activar.html#token=${TOKEN}`);
    expect(m.texto).not.toMatch(/\?token=/);
  });

  it('explica la caducidad del enlace', () => {
    const m = emailInvitacion('i@e.test', TOKEN, 'https://t.org', new Date('2026-12-03T10:00:00Z'));
    expect(m.texto).toContain('7 días');
  });

  it('no admite una URL base con barra final duplicada ni que no sea http(s)', () => {
    expect(emailInvitacion('i@e.test', TOKEN, 'https://t.org/', new Date()).texto).toContain('https://t.org/activar.html#');
    expect(() => emailInvitacion('i@e.test', TOKEN, 'javascript:alert(1)', new Date())).toThrow();
  });
});
