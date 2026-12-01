// Empresas (Company). El admin da de alta la empresa y, por invitación, a su primer
// usuario SOCIO, enlazados en Company_user_rel; todo en una transacción auditada.
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { registrarAuditoria } from './auditoria.js';
import { crearInvitacion } from './verificacion.js';
import type { UsuarioPublico } from './usuario.js';

export interface Empresa {
  id: string;
  nombre: string;
  es_socia: boolean;
  contacto: string | null;
  created_by: string | null;
}

export interface EmpresaConUsuarios extends Empresa {
  usuarios: { id: string; email: string; email_verified: boolean }[];
}

export interface DatosNuevaEmpresa {
  nombre: string;
  email: string; // primer usuario SOCIO de la empresa
  es_socia?: boolean;
  contacto?: string;
}

const NOMBRE_MAX = 120;
const CONTACTO_MAX = 200;
const FORMATO_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNAS = 'id, nombre, es_socia, contacto, created_by';

function validarNombre(nombre: unknown): string {
  if (typeof nombre !== 'string') throw new DatosNoValidosError('Nombre no válido');
  const limpio = nombre.trim();
  if (limpio.length === 0 || limpio.length > NOMBRE_MAX) throw new DatosNoValidosError('Nombre no válido');
  return limpio;
}

function validarContacto(contacto: unknown): string | null {
  if (contacto === undefined) return null;
  if (typeof contacto !== 'string') throw new DatosNoValidosError('Contacto no válido');
  const limpio = contacto.trim();
  if (limpio.length > CONTACTO_MAX) throw new DatosNoValidosError('Contacto no válido');
  return limpio || null;
}

function validarSocia(valor: unknown, porDefecto?: boolean): boolean {
  if (valor === undefined && porDefecto !== undefined) return porDefecto;
  if (typeof valor !== 'boolean') throw new DatosNoValidosError('es_socia no válido');
  return valor;
}

export async function altaEmpresa(
  sql: Sql,
  actorId: string | null,
  datos: DatosNuevaEmpresa,
  ahora = new Date(),
): Promise<{ empresa: Empresa; usuario: UsuarioPublico; token: string; expira: Date }> {
  const nombre = validarNombre(datos.nombre);
  const esSocia = validarSocia(datos.es_socia, false);
  const contacto = validarContacto(datos.contacto);

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [empresa] = await tx<Empresa[]>`
      insert into "Company" (nombre, es_socia, contacto, created_by)
      values (${nombre}, ${esSocia}, ${contacto}, ${actorId})
      returning ${tx.unsafe(COLUMNAS)}`;
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Company', idRegistro: empresa.id, operacion: 'INSERT', datosNuevos: empresa,
    });

    const { usuario, token, expira } = await crearInvitacion(tx, actorId, { email: datos.email, rol: 'SOCIO' }, ahora);
    const [rel] = await tx`
      insert into "Company_user_rel" (company_id, user_id) values (${empresa.id}, ${usuario.id})
      returning company_id, user_id`;
    // PK compuesta: se audita con la empresa como registro y la pareja en los datos.
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Company_user_rel', idRegistro: empresa.id, operacion: 'INSERT', datosNuevos: rel,
    });
    return { empresa, usuario, token, expira };
  }) as { empresa: Empresa; usuario: UsuarioPublico; token: string; expira: Date };
}

/** Marca o desmarca la empresa como socia. null si no existe. */
export async function marcarSocia(sql: Sql, actorId: string | null, id: string, esSocia: boolean): Promise<Empresa | null> {
  if (typeof id !== 'string' || !FORMATO_UUID.test(id)) return null;
  const valor = validarSocia(esSocia);
  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const [antes] = await tx<Empresa[]>`select ${tx.unsafe(COLUMNAS)} from "Company" where id = ${id} for update`;
    if (!antes) return null;
    const [despues] = await tx<Empresa[]>`
      update "Company" set es_socia = ${valor} where id = ${id} returning ${tx.unsafe(COLUMNAS)}`;
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Company', idRegistro: id, operacion: 'UPDATE',
      datosAnteriores: antes, datosNuevos: despues,
    });
    return despues;
  }) as Empresa | null;
}

export async function listarEmpresas(sql: Sql): Promise<EmpresaConUsuarios[]> {
  return await sql<EmpresaConUsuarios[]>`
    select c.id, c.nombre, c.es_socia, c.contacto, c.created_by,
      coalesce(
        json_agg(json_build_object('id', u.id, 'email', u.email, 'email_verified', u.email_verified) order by u.email)
          filter (where u.id is not null),
        '[]'::json
      ) as usuarios
    from "Company" c
    left join "Company_user_rel" r on r.company_id = c.id
    left join "User" u on u.id = r.user_id
    group by c.id
    order by c.nombre asc, c.id asc`;
}
