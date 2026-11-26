// Protección CSRF para /api. SameSite=Lax no basta: no frena el "login CSRF"
// (un formulario text/plain puede mandar JSON válido y el navegador acepta el
// Set-Cookie de la respuesta) ni a un subdominio hermano, que cuenta como same-site.
//  - Métodos que mutan: cuerpo solo como application/json (un formulario HTML no
//    puede enviarlo y un fetch de otro origen necesita preflight) → si no, 415.
//  - Si llega Origin, debe ser uno permitido → si no, 403.
import { createMiddleware } from 'hono/factory';

const SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** origenes() perezoso: por defecto ORIGENES_PERMITIDOS (coma) o el origen de la propia petición. */
export function proteccionCsrf(origenes: () => string[] | undefined) {
  return createMiddleware(async (c, next) => {
    if (SEGUROS.has(c.req.method)) return next();

    const origen = c.req.header('origin');
    if (origen !== undefined) {
      const permitidos = origenes() ?? [new URL(c.req.url).origin];
      if (!permitidos.includes(origen)) return c.json({ error: 'Origen no permitido' }, 403);
    }

    const tipo = c.req.header('content-type');
    const conCuerpo = Number(c.req.header('content-length') ?? 0) > 0 || c.req.header('transfer-encoding') !== undefined;
    const esJson = tipo?.split(';')[0].trim().toLowerCase() === 'application/json';
    if ((tipo !== undefined || conCuerpo) && !esJson) {
      return c.json({ error: 'El cuerpo debe enviarse como application/json' }, 415);
    }
    await next();
  });
}

export function origenesDelEntorno(): string[] | undefined {
  const lista = process.env.ORIGENES_PERMITIDOS?.split(',').map((o) => o.trim()).filter(Boolean);
  return lista?.length ? lista : undefined;
}
