// Datos de demostración, todos FICTICIOS (emails del dominio reservado de demo).
// Se cargan con las funciones reales del modelo (auditadas) y se borran con el
// derecho al olvido, así que la demo ejercita el mismo código que la app.
import type { Sql } from './db.js';
import { crearEdicion, cerrarEdicion } from './edicion.js';
import { altaAlumno } from './alumno.js';
import { altaEmpresa } from './empresa.js';
import { actualizarFicha } from './ficha.js';
import { activarPerfil } from './estado.js';
import { asignarEmpleo } from './empleo.js';
import { crearProyecto } from './proyecto.js';
import { listarCatalogo, reemplazarIdiomas, reemplazarSkills } from './competencias.js';
import { borrarAlumno } from './olvido.js';

export const DOMINIO_DEMO = 'demo.ejemplo.test';
const EDICIONES = [
  { nombre: 'Demo · Primavera 2026', anio: 2026, fecha_inicio: '2026-02-02', fecha_fin: '2026-06-26', cerrar: false },
  { nombre: 'Demo · Otoño 2025', anio: 2025, fecha_inicio: '2025-09-15', fecha_fin: '2026-01-30', cerrar: true },
];
const EMPRESA = { nombre: 'Empresa Demo Socia', email: `rrhh@${DOMINIO_DEMO}`, contacto: 'RRHH · 900 000 000' };

const ALUMNOS = [
  {
    usuario: 'laura.martin', nombre: 'Laura Martín', edicion: 0, activo: true, trabaja: false,
    ficha: { bio: 'Desarrolladora front-end. Antes, diseño gráfico.', ubicacion: 'Barcelona', modalidad: 'hibrido', estado_laboral: 'buscando', disponibilidad_traslado: true, github: 'https://github.com/demo-laura' },
    visibles: ['bio', 'ubicacion', 'modalidad', 'estado_laboral', 'github', 'disponibilidad_traslado'],
    skills: [['JavaScript', 'avanzado'], ['TypeScript', 'medio'], ['React', 'medio'], ['CSS', 'avanzado']],
    idiomas: [['Español', 'nativo'], ['Catalán', 'nativo'], ['Inglés', 'B2']],
    proyectos: [{ titulo: 'Portfolio accesible', url: 'https://github.com/demo-laura/portfolio', descripcion: 'Web personal con foco en accesibilidad.' }],
  },
  {
    usuario: 'marc.puig', nombre: 'Marc Puig', edicion: 0, activo: true, trabaja: true,
    ficha: { bio: 'Back-end con Node y SQL. Antes, logística.', ubicacion: 'Terrassa', modalidad: 'remoto', estado_laboral: 'trabajando', linkedin: 'https://www.linkedin.com/in/demo-marc' },
    visibles: ['bio', 'ubicacion', 'modalidad', 'estado_laboral', 'linkedin', 'current_company_id'],
    skills: [['Node.js', 'avanzado'], ['SQL', 'avanzado'], ['PostgreSQL', 'medio'], ['Docker', 'basico']],
    idiomas: [['Español', 'nativo'], ['Inglés', 'B1']],
    proyectos: [{ titulo: 'API de reservas', url: 'https://github.com/demo-marc/reservas-api', descripcion: 'API REST con Hono y PostgreSQL.' }],
  },
  {
    usuario: 'nadia.benali', nombre: 'Nadia Benali', edicion: 1, activo: true, trabaja: false,
    ficha: { bio: 'QA y testing automatizado. Antes, atención al cliente.', ubicacion: 'Badalona', modalidad: 'presencial', estado_laboral: 'buscando' },
    visibles: ['bio', 'ubicacion', 'modalidad', 'estado_laboral'],
    skills: [['Python', 'medio'], ['SQL', 'medio'], ['Git', 'avanzado']],
    idiomas: [['Español', 'nativo'], ['Francés', 'C1'], ['Inglés', 'B2']],
    proyectos: [{ titulo: 'Suite de tests E2E', url: 'https://github.com/demo-nadia/e2e', descripcion: 'Pruebas de extremo a extremo de una tienda online.' }],
  },
  {
    usuario: 'jordi.serra', nombre: 'Jordi Serra', edicion: 1, activo: false, trabaja: false,
    ficha: { bio: 'Datos y análisis. Antes, administración.', ubicacion: 'Girona' },
    visibles: [], skills: [['Python', 'basico']], idiomas: [['Catalán', 'nativo']], proyectos: [],
  },
] as const;

const emailDe = (usuario: string) => `${usuario}@${DOMINIO_DEMO}`;

export async function cargarDemo(sql: Sql): Promise<{ ediciones: number; alumnos: number; empresas: number }> {
  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const creados = { ediciones: 0, alumnos: 0, empresas: 0 };

    const idsEdicion: string[] = [];
    for (const e of EDICIONES) {
      const [existe] = await tx`select id from "Edition" where nombre = ${e.nombre}`;
      if (existe) { idsEdicion.push(existe.id); continue; }
      const ed = await crearEdicion(tx, null, e);
      if (e.cerrar) await cerrarEdicion(tx, null, ed.id);
      idsEdicion.push(ed.id);
      creados.ediciones++;
    }

    let empresaId: string;
    const [empresa] = await tx`select id from "Company" where nombre = ${EMPRESA.nombre}`;
    if (empresa) empresaId = empresa.id;
    else {
      empresaId = (await altaEmpresa(tx, null, { ...EMPRESA, es_socia: true })).empresa.id;
      creados.empresas++;
    }

    const catalogo = {
      skills: new Map((await listarCatalogo(tx, 'skills')).map((e) => [e.nombre, e.id])),
      idiomas: new Map((await listarCatalogo(tx, 'idiomas')).map((e) => [e.nombre, e.id])),
    };
    const elegir = (tipo: 'skills' | 'idiomas', lista: readonly (readonly [string, string])[]) =>
      lista.filter(([n]) => catalogo[tipo].has(n)).map(([n, nivel]) => ({ id: catalogo[tipo].get(n)!, nivel }));

    for (const a of ALUMNOS) {
      const [existe] = await tx`select 1 from "User" where lower(email) = ${emailDe(a.usuario)}`;
      if (existe) continue;
      const { usuario } = await altaAlumno(tx, null, { email: emailDe(a.usuario), nombre: a.nombre, edition_id: idsEdicion[a.edicion] });
      const u = usuario.id;
      await actualizarFicha(tx, u, u, { ...a.ficha, privacy: Object.fromEntries(a.visibles.map((c) => [c, true])) });
      if (a.trabaja) await asignarEmpleo(tx, u, { userId: u }, empresaId);
      for (const p of a.proyectos) await crearProyecto(tx, u, u, { ...p });
      await reemplazarSkills(tx, u, u, elegir('skills', a.skills));
      await reemplazarIdiomas(tx, u, u, elegir('idiomas', a.idiomas));
      if (a.activo) await activarPerfil(tx, u, true);
      creados.alumnos++;
    }
    return creados;
  }) as { ediciones: number; alumnos: number; empresas: number };
}

export async function borrarDemo(sql: Sql): Promise<{ alumnos: number; empresas: number; ediciones: number }> {
  return await sql.begin(async (tx0) => {
    const tx = tx0 as unknown as Sql;
    const borrados = { alumnos: 0, empresas: 0, ediciones: 0 };
    const alumnos = await tx`
      select s.id from "Student" s join "User" u on u.id = s.user_id where lower(u.email) like ${'%@' + DOMINIO_DEMO}`;
    for (const a of alumnos) if (await borrarAlumno(tx, null, { studentId: a.id })) borrados.alumnos++;
    // Usuarios de empresa de demo (y cualquier otra cuenta del dominio de demo).
    await tx`delete from "User" where lower(email) like ${'%@' + DOMINIO_DEMO}`;
    borrados.empresas = (await tx`delete from "Company" where nombre = ${EMPRESA.nombre} returning id`).length;
    borrados.ediciones = (await tx`
      delete from "Edition" e where e.nombre in ${tx(EDICIONES.map((x) => x.nombre))}
        and not exists (select 1 from "Student" s where s.edition_id = e.id) returning id`).length;
    return borrados;
  }) as { alumnos: number; empresas: number; ediciones: number };
}
