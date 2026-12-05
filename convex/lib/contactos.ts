import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { LONGITUD_MAX_EMAIL, LONGITUD_MAX_TELEFONO, PAGINA_MAX_FILAS } from "./validacion";

/**
 * Detección de posibles duplicados (JOS-81, parte A): normalización de teléfono y email y
 * mantenimiento de la tabla derivada `contactosProspecto`.
 *
 * La tabla es DERIVADA de `prospectos.telefono` / `prospectos.email`: el documento del
 * prospecto es la fuente de verdad y la tabla solo sirve para encontrar candidatos por índice
 * sin leer la base entera. Por eso TODA vía que escriba `telefono` o `email` de un prospecto
 * debe llamar a `insertarContactos` (prospecto recién insertado) o a `sincronizarContactos`
 * (prospecto que ya existía), y toda vía que borre un prospecto debe llamar a
 * `borrarContactos`. Hoy son: `prospectos.crear`, `prospectos.actualizar`,
 * `prospectos.rellenarContactos`, `lib/borrado.ts` (eliminar y gate de borrado), `seed.ts` y
 * `gateBorrado.sembrarPeorCaso` (este último inserta las filas a mano, ver allí).
 */

export type TipoContacto = "telefono" | "email";

/** Por debajo de esta cantidad de dígitos un teléfono no se indexa ni se compara. */
export const MIN_DIGITOS_TELEFONO = 6;

/** Email normalizado: trim y minúsculas; vacío → `undefined`. Se aplica sobre un valor ya validado. */
export function normalizarEmail(email: string | undefined): string | undefined {
  if (email === undefined) return undefined;
  const limpio = email.trim().toLowerCase();
  return limpio === "" ? undefined : limpio;
}

/**
 * Teléfono normalizado: solo dígitos, sin el prefijo de España (`0034` con 13 dígitos o `34`
 * con 11). ⚠ Con menos de MIN_DIGITOS_TELEFONO dígitos → `undefined` (evita falsos positivos
 * con valores basura). Los prefijos de otros países se conservan tal cual.
 */
export function normalizarTelefono(tel: string | undefined): string | undefined {
  if (tel === undefined) return undefined;
  let digitos = tel.replace(/\D/g, "");
  if (digitos.startsWith("0034") && digitos.length === 13) digitos = digitos.slice(4);
  else if (digitos.startsWith("34") && digitos.length === 11) digitos = digitos.slice(2);
  return digitos.length < MIN_DIGITOS_TELEFONO ? undefined : digitos;
}

const TOPE: Record<TipoContacto, number> = {
  telefono: LONGITUD_MAX_TELEFONO,
  email: LONGITUD_MAX_EMAIL,
};

/** Resultado detallado de aplicar la política de tope: si el valor se omitió POR TOPE. */
function evaluarContacto(tipo: TipoContacto, crudo: string | undefined): { valor?: string; omitido: boolean } {
  if (crudo === undefined) return { omitido: false };
  const limpio = crudo.trim();
  if (limpio === "") return { omitido: false };
  // Mismo orden que `textoOpcionalAcotado` / `emailOpcional`: recortar y LUEGO medir. Así
  // ningún valor que admita la validación actual queda fuera.
  if (limpio.length > TOPE[tipo]) return { omitido: true };
  const valor = tipo === "telefono" ? normalizarTelefono(limpio) : normalizarEmail(limpio);
  return { valor, omitido: false };
}

/**
 * ⚠ Política común de tope (JOS-81 §2.1). La usan búsqueda, mantenimiento y relleno, así que
 * los tres coinciden por construcción. Un valor que, ya recortado, supera el tope de su campo
 * (posible en prospectos anteriores a JOS-24) NO se indexa, NO se busca y NO cuenta como
 * coincidencia: devuelve `undefined`, sin lanzar.
 */
export function valorContacto(tipo: TipoContacto, crudo: string | undefined): string | undefined {
  return evaluarContacto(tipo, crudo).valor;
}

export interface Contacto {
  telefono?: string;
  email?: string;
}

export interface ParContacto {
  tipo: TipoContacto;
  valor: string;
}

/** Pares (tipo, valor) que deben existir para un contacto, y cuántos se omitieron por tope. */
export function paresContacto(contacto: Contacto): { pares: ParContacto[]; omitidos: number } {
  const pares: ParContacto[] = [];
  let omitidos = 0;
  for (const tipo of ["telefono", "email"] as const) {
    const r = evaluarContacto(tipo, contacto[tipo]);
    if (r.omitido) omitidos++;
    if (r.valor !== undefined) pares.push({ tipo, valor: r.valor });
  }
  return { pares, omitidos };
}

type CtxDb = Pick<MutationCtx, "db">;

/**
 * Inserta las filas de un prospecto RECIÉN INSERTADO en esta misma transacción.
 *
 * PRECONDICIÓN: el prospecto no tiene filas (por construcción, acaba de nacer). Por eso esta
 * función NO HACE NINGUNA LECTURA (ni `get` ni consulta de índice): la guarda de lectura de la
 * resiembra de `seed.ts` depende de ello. Para un prospecto que ya existía, usar
 * `sincronizarContactos`. Devuelve cuántos valores se omitieron por tope.
 */
export async function insertarContactos(
  ctx: CtxDb,
  usuarioId: string,
  prospectoId: Id<"prospectos">,
  contacto: Contacto,
): Promise<number> {
  const { pares, omitidos } = paresContacto(contacto);
  for (const { tipo, valor } of pares) {
    await ctx.db.insert("contactosProspecto", { usuarioId, prospectoId, tipo, valor });
  }
  return omitidos;
}

/**
 * Deja las filas de un prospecto que YA EXISTÍA iguales a las que corresponden a `contacto`
 * (valores finales, en memoria). Lee las actuales por `by_prospecto` —como mucho 2 por
 * construcción—, borra las que sobran e inserta las que faltan. Idempotente. Devuelve cuántos
 * valores se omitieron por tope.
 */
export async function sincronizarContactos(
  ctx: CtxDb,
  usuarioId: string,
  prospectoId: Id<"prospectos">,
  contacto: Contacto,
): Promise<number> {
  const { pares, omitidos } = paresContacto(contacto);
  const clave = (tipo: string, valor: string) => `${tipo}\u0000${valor}`;
  const pendientes = new Map(pares.map((p) => [clave(p.tipo, p.valor), p]));
  const actuales = await ctx.db
    .query("contactosProspecto")
    .withIndex("by_prospecto", (q) => q.eq("prospectoId", prospectoId))
    .collect();
  for (const fila of actuales) {
    const k = clave(fila.tipo, fila.valor);
    if (fila.usuarioId === usuarioId && pendientes.has(k)) {
      pendientes.delete(k); // ya está; una segunda fila igual cae en la rama de borrado
    } else {
      await ctx.db.delete(fila._id);
    }
  }
  for (const { tipo, valor } of pendientes.values()) {
    await ctx.db.insert("contactosProspecto", { usuarioId, prospectoId, tipo, valor });
  }
  return omitidos;
}

/** Borra las filas de un prospecto (como mucho 2). Se llama antes de borrar el prospecto. */
export async function borrarContactos(ctx: CtxDb, prospectoId: Id<"prospectos">): Promise<void> {
  const filas = await ctx.db
    .query("contactosProspecto")
    .withIndex("by_prospecto", (q) => q.eq("prospectoId", prospectoId))
    .collect();
  for (const fila of filas) {
    await ctx.db.delete(fila._id);
  }
}

/* ── Relleno de los existentes (JOS-81 §2.5) ─────────────────────────────────── */

export type AccionRelleno = "reintentar" | "seguir" | "terminar";

export interface ArgsLoteRelleno {
  cursor: string | null;
  numItems: number;
  ejecucionId: string;
}

export type PasoRelleno =
  | { accion: "reintentar"; procesar: false; siguiente: ArgsLoteRelleno }
  | { accion: "seguir"; procesar: true; siguiente: ArgsLoteRelleno }
  | { accion: "terminar"; procesar: true };

/**
 * Decide qué hace un lote del relleno con la página que ha leído. Pura, para probar la cota sin
 * depender de que convex-test la reproduzca.
 *
 * - `SplitRequired` (página posiblemente INCOMPLETA): no se procesa ni se avanza; se repite
 *   desde el MISMO cursor con la mitad de filas. Con `numItems` 1 lanza: el lote se revierte y
 *   no sale TERMINADO. `TERMINADO` nunca sale de una página con `SplitRequired`.
 * - Página completa (`null` o `SplitRecommended`) sin terminar: se procesa y se sigue desde
 *   `continueCursor` con `PAGINA_MAX_FILAS`.
 * - Página completa e `isDone`: se procesa y se termina.
 *
 * El `ejecucionId` se propaga sin cambiarlo en los argumentos del siguiente lote.
 */
export function siguientePasoRelleno(
  resultado: { pageStatus?: string | null; isDone: boolean; continueCursor: string },
  actual: ArgsLoteRelleno,
): PasoRelleno {
  if (resultado.pageStatus === "SplitRequired") {
    if (actual.numItems <= 1) {
      throw new Error("rellenarContactos: la página sigue pidiendo partirse con numItems = 1");
    }
    return {
      accion: "reintentar",
      procesar: false,
      siguiente: { cursor: actual.cursor, numItems: Math.floor(actual.numItems / 2), ejecucionId: actual.ejecucionId },
    };
  }
  if (!resultado.isDone) {
    return {
      accion: "seguir",
      procesar: true,
      siguiente: { cursor: resultado.continueCursor, numItems: PAGINA_MAX_FILAS, ejecucionId: actual.ejecucionId },
    };
  }
  return { accion: "terminar", procesar: true };
}
