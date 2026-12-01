import type { Context } from 'hono';

/** Cuerpo JSON como objeto, o null si no es JSON válido o no es un objeto. */
export async function leerObjeto(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await c.req.json();
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
