// Alta de alumnos finalizados: el admin crea la cuenta ALUMNO (por invitación) y su
// ficha Student asociada a una edición, todo en una transacción. La ficha nace
// 'inactivo': no es visible para empresas hasta que el alumno la rellene y active.
import type { Sql } from './db.js';
import { DatosNoValidosError } from './errores.js';
import { esUuid, validarNombre } from './validacion.js';
import { registrarAuditoria } from './auditoria.js';
import { crearInvitacion } from './verificacion.js';
import type { UsuarioPublico } from './usuario.js';

export interface Alumno {
  id: string;
  user_id: string;
  edition_id: string;
  nombre: string;
  estado: 'activo' | 'inactivo';
  created_at: Date;
}

/** Vista de administración: ficha + email y verificación de la cuenta (nunca el hash). */
export interface AlumnoAdmin extends Alumno {
  email: string;
  email_verified: boolean;
}

export class EdicionNoEncontradaError extends Error {
  constructor() {
    super('Edición no encontrada');
    this.name = 'EdicionNoEncontradaError';
  }
}

export async function altaAlumno(
  sql: Sql,
  actorId: string | null,
  datos: { email: string; nombre: string; edition_id: string },
  ahora = new Date(),
): Promise<{ alumno: Alumno; usuario: UsuarioPublico; token: string; expira: Date }> {
  const nombre = validarNombre(datos.nombre);
  if (!esUuid(datos.edition_id)) {
    throw new DatosNoValidosError('Edición no válida');
  }

  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    // for share: la edición no puede desaparecer mientras se da de alta al alumno.
    const [ed] = await tx`select id from "Edition" where id = ${datos.edition_id} for share`;
    if (!ed) throw new EdicionNoEncontradaError();

    const { usuario, token, expira } = await crearInvitacion(tx, actorId, { email: datos.email, rol: 'ALUMNO' }, ahora);
    const [alumno] = await tx<Alumno[]>`
      insert into "Student" (user_id, edition_id, nombre)
      values (${usuario.id}, ${datos.edition_id}, ${nombre})
      returning id, user_id, edition_id, nombre, estado, created_at`;
    await registrarAuditoria(tx, {
      idUsuario: actorId, tabla: 'Student', idRegistro: alumno.id, operacion: 'INSERT', datosNuevos: alumno,
    });
    return { alumno, usuario, token, expira };
  }) as { alumno: Alumno; usuario: UsuarioPublico; token: string; expira: Date };
}

export async function listarAlumnosDeEdicion(sql: Sql, editionId: string): Promise<AlumnoAdmin[]> {
  if (!esUuid(editionId)) return [];
  return await sql<AlumnoAdmin[]>`
    select s.id, s.user_id, s.edition_id, s.nombre, s.estado, s.created_at, u.email, u.email_verified
    from "Student" s join "User" u on u.id = s.user_id
    where s.edition_id = ${editionId}
    order by s.nombre asc, s.id asc`;
}
