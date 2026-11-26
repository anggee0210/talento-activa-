// Cliente de datos: conexión directa a Postgres/Supabase desde el backend.
// La seguridad (quién ve qué) se aplica en la capa de aplicación, no aquí.
import postgres from 'postgres';

export interface OpcionesConexion {
  url: string;
  ssl: 'require' | false;
  prepare: boolean;
}

export function opcionesConexion(url: string | undefined): OpcionesConexion {
  if (!url) throw new Error('Falta DATABASE_URL (añádela al fichero .env)');
  // Nunca incluir la URL en los errores: lleva la contraseña.
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') throw new Error();
    host = u.hostname;
  } catch {
    throw new Error('DATABASE_URL no es una URL de Postgres');
  }
  const marcador = decodeURIComponent(url).match(/\[YOUR-[A-Z-]*PASSWORD\]/);
  if (marcador) throw new Error(`En DATABASE_URL sustituye ${marcador[0]} por la contraseña real`);
  const local = host === 'localhost' || host === '127.0.0.1';
  return {
    url,
    ssl: local ? false : 'require',
    // El pooler de Supabase (modo transacción) no admite sentencias preparadas.
    prepare: false,
  };
}

export function crearConexion(url = process.env.DATABASE_URL) {
  const o = opcionesConexion(url);
  return postgres(o.url, { ssl: o.ssl, prepare: o.prepare, max: 5 });
}

export type Sql = ReturnType<typeof crearConexion>;
