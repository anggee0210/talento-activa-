// Cliente de datos: conexión directa a Postgres/Supabase desde el backend.
// La seguridad (quién ve qué) se aplica en la capa de aplicación, no aquí.
import { readFileSync } from 'node:fs';
import postgres from 'postgres';

export interface OpcionesConexion {
  url: string;
  ssl: 'require' | false; // 'require' = TLS obligatorio (con verificación, ver opcionesTls)
  prepare: boolean;
}

const HOSTS_LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);
const PARAMETROS_PROHIBIDOS = new Set(['host', 'hostaddr', 'sslmode', 'ssl', 'sslrootcert', 'sslcert', 'sslkey']);

export function opcionesConexion(url: string | undefined): OpcionesConexion {
  if (!url) throw new Error('Falta DATABASE_URL (añádela al fichero .env)');
  // Nunca incluir la URL en los errores: lleva la contraseña.
  let u: URL;
  try {
    u = new URL(url);
    if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') throw new Error();
  } catch {
    throw new Error('DATABASE_URL no es una URL de Postgres');
  }
  // postgres.js usaría ?host= por encima del host de la URL (y ?ssl* tocaría el TLS):
  // se prohíben para que "local" se decida siempre sobre el destino real.
  for (const clave of u.searchParams.keys()) {
    const p = clave.toLowerCase();
    if (PARAMETROS_PROHIBIDOS.has(p)) throw new Error(`DATABASE_URL no puede llevar el parámetro "${p}"`);
  }
  const host = u.hostname;
  let decodificada: string;
  try {
    decodificada = decodeURIComponent(url);
  } catch {
    throw new Error('DATABASE_URL tiene caracteres mal codificados (codifica los % de la contraseña como %25)');
  }
  const marcador = decodificada.match(/\[YOUR-[A-Z-]*PASSWORD\]/);
  if (marcador) throw new Error(`En DATABASE_URL sustituye ${marcador[0]} por la contraseña real`);
  return {
    url,
    ssl: HOSTS_LOCALES.has(host) ? false : 'require',
    // El pooler de Supabase (modo transacción) no admite sentencias preparadas.
    prepare: false,
  };
}

export interface OpcionesTls {
  ca: string;
  rejectUnauthorized: true;
}

/**
 * TLS con verificación completa del certificado (cadena + nombre de host).
 * Supabase firma con su propia CA raíz, que hay que aportar: sin ella no se conecta.
 */
export function opcionesTls(ssl: OpcionesConexion['ssl'], ca: string | undefined): OpcionesTls | false {
  if (ssl === false) return false;
  if (!ca) {
    throw new Error(
      'Falta DATABASE_CA_CERT: ruta al certificado CA de Supabase ' +
        '(Dashboard → Project Settings → Database → SSL Configuration → Download certificate)',
    );
  }
  return { ca, rejectUnauthorized: true };
}

/** DATABASE_CA_CERT puede ser el PEM en línea o la ruta a un fichero .crt/.pem. */
function leerCa(valor: string | undefined): string | undefined {
  if (!valor) return undefined;
  if (valor.includes('-----BEGIN CERTIFICATE-----')) return valor;
  try {
    return readFileSync(valor, 'utf8');
  } catch {
    throw new Error('No se puede leer el fichero indicado en DATABASE_CA_CERT');
  }
}

export function crearConexion(url = process.env.DATABASE_URL, ca = process.env.DATABASE_CA_CERT) {
  const o = opcionesConexion(url);
  const tls = opcionesTls(o.ssl, o.ssl === false ? undefined : leerCa(ca));
  return postgres(o.url, { ssl: tls, prepare: o.prepare, max: 5 });
}

export type Sql = ReturnType<typeof crearConexion>;
