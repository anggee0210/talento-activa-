// Modelo User. Las cuentas se crean por invitación (nunca registro público)
// y nacen con email_verified=false. Email único sobre lower(email).
import { randomBytes } from 'node:crypto';
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { hashPassword } from './password.js';
import { registrarAuditoria } from './auditoria.js';

export type Rol = 'ADMIN' | 'SOCIO' | 'ALUMNO';
const ROLES: readonly string[] = ['ADMIN', 'SOCIO', 'ALUMNO'];

/** Proyección pública: lo único que sale del modelo hacia fuera (sin hash). */
export interface UsuarioPublico {
  id: string;
  email: string;
  rol: Rol;
  email_verified: boolean;
  created_at: Date;
}

/** Solo para el login: incluye el hash. No devolver nunca en una respuesta. */
export interface UsuarioConHash extends UsuarioPublico {
  password_hash: string;
}

/** Anti-enumeración: mensaje genérico, el controlador lo traduce a 409. */
export class EmailYaRegistradoError extends Error {
  constructor() {
    super('No se ha podido completar el registro');
    this.name = 'EmailYaRegistradoError';
  }
}

const FORMATO_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizarEmail(email: unknown): string {
  if (typeof email !== 'string') throw new DatosNoValidosError('Email no válido');
  const limpio = email.trim();
  if (limpio.length > 254 || !FORMATO_EMAIL.test(limpio)) throw new DatosNoValidosError('Email no válido');
  return limpio;
}

export interface DatosNuevoUsuario {
  email: string;
  password: string;
  rol: Rol;
}

/**
 * Crea la cuenta y audita el INSERT en la misma transacción. actorId = admin que invita (o null).
 * USO INTERNO (tests, scripts de staff): en la app el alta es por invitación (invitarUsuario).
 * Una cuenta creada aquí con contraseña conocida nace sin verificar y requiereVerificado
 * la bloquea en las rutas de negocio hasta que se verifique.
 */
export async function crearUsuario(sql: Sql, actorId: string | null, datos: DatosNuevoUsuario): Promise<UsuarioPublico> {
  const email = normalizarEmail(datos.email);
  if (!ROLES.includes(datos.rol)) throw new DatosNoValidosError('Rol no válido');
  const passwordHash = await hashPassword(datos.password);

  try {
    // Dentro de otra transacción, begin abre un savepoint: sigue siendo atómico.
    return await sql.begin(async (tx) => {
      const [u] = await tx<UsuarioPublico[]>`
        insert into "User" (email, password_hash, rol, email_verified)
        values (${email}, ${passwordHash}, ${datos.rol}, false)
        returning id, email, rol, email_verified, created_at`;
      await registrarAuditoria(tx as unknown as Sql, {
        idUsuario: actorId,
        tabla: 'User',
        idRegistro: u.id,
        operacion: 'INSERT',
        datosNuevos: u,
      });
      return u;
    }) as UsuarioPublico;
  } catch (e) {
    const err = e as { code?: string; constraint_name?: string };
    if (err.code === '23505' && err.constraint_name === 'user_email_lower_uk') throw new EmailYaRegistradoError();
    throw e;
  }
}

// Por invitación solo se dan de alta empresas y alumnos; el staff (ADMIN) va aparte.
const ROLES_INVITABLES: readonly string[] = ['SOCIO', 'ALUMNO'];

/**
 * Alta por invitación: el invitado elegirá su contraseña con el enlace de un
 * solo uso, así que la cuenta nace con una aleatoria (256 bits) que nadie conoce.
 */
export async function invitarUsuario(
  sql: Sql,
  actorId: string | null,
  datos: { email: string; rol: Rol },
): Promise<UsuarioPublico> {
  if (!ROLES_INVITABLES.includes(datos.rol)) throw new DatosNoValidosError('Rol no válido para una invitación');
  const passwordAleatoria = randomBytes(32).toString('base64url');
  return crearUsuario(sql, actorId, { email: datos.email, password: passwordAleatoria, rol: datos.rol });
}

export async function buscarUsuarioPorEmail(sql: Sql, email: string): Promise<UsuarioConHash | null> {
  if (typeof email !== 'string') return null;
  const [u] = await sql<UsuarioConHash[]>`
    select id, email, rol, email_verified, created_at, password_hash
    from "User" where lower(email) = lower(${email.trim()})`;
  return u ?? null;
}

export async function buscarUsuarioPorId(sql: Sql, id: string): Promise<UsuarioPublico | null> {
  if (typeof id !== 'string' || !FORMATO_UUID.test(id)) return null;
  const [u] = await sql<UsuarioPublico[]>`
    select id, email, rol, email_verified, created_at from "User" where id = ${id}`;
  return u ?? null;
}
