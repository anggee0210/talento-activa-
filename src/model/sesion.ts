// Sesiones en servidor (no JWT). En "Session" solo vive el SHA-256 del token.
// Toda mutación se audita; sanitizarDatos quita token_sha256 de lo auditado.
import type { Sql } from './db.js';
import type { Rol } from './usuario.js';
import { registrarAuditoria } from './auditoria.js';
import { DatosNoValidosError } from './errores.js';
import { caducidadNueva, esTokenValido as tokenValido, generarToken, hashToken, renovacionNecesaria } from './sesion-token.js';

const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface Actor {
  id: string;
  rol: Rol;
}

export interface SesionResuelta {
  actor: Actor;
  expira: Date;
  renovada: boolean; // true → el controlador repone la cookie con la nueva caducidad
}

/** Crea una sesión nueva. El token en claro solo se devuelve aquí, para ponerlo en la cookie. */
export async function crearSesion(sql: Sql, userId: string, ahora = new Date()) {
  if (typeof userId !== 'string' || !FORMATO_UUID.test(userId)) throw new DatosNoValidosError('Usuario no válido');
  const token = generarToken();
  const expira = caducidadNueva(ahora);
  await sql.begin(async (tx) => {
    const [s] = await tx`
      insert into "Session" (user_id, token_sha256, expires_at)
      values (${userId}, ${hashToken(token)}, ${expira})
      returning id, user_id, expires_at, created_at`;
    await registrarAuditoria(tx as unknown as Sql, {
      idUsuario: userId, tabla: 'Session', idRegistro: s.id, operacion: 'INSERT', datosNuevos: s,
    });
  });
  return { token, expira };
}

/**
 * Devuelve el Actor de la sesión o null (borrando la fila) si no existe, caducó
 * o el usuario ya no existe. Si quedan <15 días, extiende la caducidad a 30.
 */
export async function resolverSesion(sql: Sql, token: string, ahora = new Date()): Promise<SesionResuelta | null> {
  if (!tokenValido(token)) return null;

  return sql.begin(async (tx) => {
    const [s] = await tx`
      select s.id, s.user_id, s.expires_at, u.id as usuario, u.rol
      from "Session" s left join "User" u on u.id = s.user_id
      where s.token_sha256 = ${hashToken(token)}
      for update of s`;
    if (!s) return null;

    if (!s.usuario || s.expires_at.getTime() <= ahora.getTime()) {
      await tx`delete from "Session" where id = ${s.id}`;
      await registrarAuditoria(tx as unknown as Sql, {
        idUsuario: null, // purga del sistema (el logout sí se atribuye al dueño)
        tabla: 'Session', idRegistro: s.id, operacion: 'DELETE',
        datosAnteriores: { user_id: s.user_id, expires_at: s.expires_at },
      });
      return null;
    }

    const actor: Actor = { id: s.usuario, rol: s.rol };
    if (!renovacionNecesaria(s.expires_at, ahora)) {
      return { actor, expira: s.expires_at, renovada: false };
    }

    const expira = caducidadNueva(ahora);
    await tx`update "Session" set expires_at = ${expira} where id = ${s.id}`;
    await registrarAuditoria(tx as unknown as Sql, {
      idUsuario: actor.id, tabla: 'Session', idRegistro: s.id, operacion: 'UPDATE',
      datosAnteriores: { user_id: s.user_id, expires_at: s.expires_at },
      datosNuevos: { user_id: s.user_id, expires_at: expira },
    });
    return { actor, expira, renovada: true };
  }) as Promise<SesionResuelta | null>;
}

/** Borra la sesión del token. Idempotente: si no existe, no hace nada. */
export async function borrarSesion(sql: Sql, token: string): Promise<void> {
  if (!tokenValido(token)) return;
  await sql.begin(async (tx) => {
    const [s] = await tx`
      delete from "Session" where token_sha256 = ${hashToken(token)}
      returning id, user_id, expires_at`;
    if (!s) return;
    await registrarAuditoria(tx as unknown as Sql, {
      idUsuario: s.user_id, tabla: 'Session', idRegistro: s.id, operacion: 'DELETE', datosAnteriores: s,
    });
  });
}
