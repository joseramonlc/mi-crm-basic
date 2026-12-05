// @vitest-environment edge-runtime
import { convexTest, type TestConvex } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { LONGITUD_MAX_EMAIL, LONGITUD_MAX_TELEFONO } from "./lib/validacion";
import schema from "./schema";

/**
 * JOS-81 (parte A): mantenimiento de `contactosProspecto`, búsqueda `posiblesDuplicados` y
 * relleno `rellenarContactos` (tests 3, 4, 5, 6, 7, 7b y 7c del plan).
 */

const modules = import.meta.glob(["./**/*.{js,ts}", "!./**/*.test.ts", "!./**/*.d.ts"]);

// Los tests del relleno y los de 50+ prospectos hacen cientos de transacciones: con la suite
// completa en paralelo superan los 5 s por defecto.
vi.setConfig({ testTimeout: 60_000 });

const AHORA = Date.UTC(2026, 6, 12, 10, 0, 0);

const TENANT_A = "https://test.clerk|user_a";
const TENANT_B = "https://test.clerk|user_b";
const IDENT_A = { subject: "user_a", issuer: "https://test.clerk", tokenIdentifier: TENANT_A };
const IDENT_B = { subject: "user_b", issuer: "https://test.clerk", tokenIdentifier: TENANT_B };

type Base = TestConvex<typeof schema>;
type TestSesion = ReturnType<Base["withIdentity"]>;

function nuevaBase(opciones: { documentsRead?: number } = {}): Base {
  return opciones.documentsRead !== undefined
    ? convexTest({ schema, modules, transactionLimits: { documentsRead: opciones.documentsRead } })
    : convexTest(schema, modules);
}

function crear(t: TestSesion, extra: Record<string, unknown> = {}) {
  return t.mutation(api.prospectos.crear, {
    nombre: "Ana Test",
    comoSeConocio: "Referido",
    canalContactoPreferido: "phone",
    ...extra,
  } as never);
}

async function filas(t: Base | TestSesion, prospectoId?: Id<"prospectos">) {
  const todas = await t.run((ctx) => ctx.db.query("contactosProspecto").collect());
  return todas
    .filter((f) => prospectoId === undefined || f.prospectoId === prospectoId)
    .map((f) => ({ usuarioId: f.usuarioId, prospectoId: f.prospectoId, tipo: f.tipo, valor: f.valor }))
    .sort((a, b) => (a.tipo + a.valor).localeCompare(b.tipo + b.valor));
}

function buscar(t: TestSesion, args: { telefono?: string; email?: string }) {
  return t.query(api.prospectos.posiblesDuplicados, args);
}

/** Inserción DIRECTA (sin `crear` ni filas de contacto): como los datos anteriores a JOS-81. */
function insertarDirecto(
  t: Base,
  usuarioId: string,
  campos: { nombre?: string; telefono?: string; email?: string; notas?: string } = {},
) {
  return t.run((ctx) =>
    ctx.db.insert("prospectos", {
      usuarioId,
      nombre: campos.nombre ?? "Directo",
      comoSeConocio: "t",
      canalContactoPreferido: "phone",
      etapaActual: "new",
      fechaAlta: AHORA,
      ...(campos.telefono !== undefined ? { telefono: campos.telefono } : {}),
      ...(campos.email !== undefined ? { email: campos.email } : {}),
      ...(campos.notas !== undefined ? { notas: campos.notas } : {}),
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AHORA);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* ── Mantenimiento (tests 3, 4 y 5) ───────────────────────────────────────── */

describe("contactosProspecto · crear (test 3)", () => {
  it("con teléfono y email crea 2 filas normalizadas del tenant", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const p = await crear(t, { telefono: " +34 600 12 31 23 ", email: " Ana@Ejemplo.COM " });
    expect(await filas(t, p.id)).toEqual([
      { usuarioId: TENANT_A, prospectoId: p.id, tipo: "email", valor: "ana@ejemplo.com" },
      { usuarioId: TENANT_A, prospectoId: p.id, tipo: "telefono", valor: "600123123" },
    ]);
  });

  it("sin teléfono ni email, 0 filas", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    await crear(t);
    expect(await filas(t)).toEqual([]);
  });
});

describe("contactosProspecto · actualizar (test 4)", () => {
  it("cambiar el teléfono sustituye su fila; vaciar el email borra la suya; el nombre no toca nada", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const p = await crear(t, { telefono: "600123123", email: "ana@ejemplo.com" });

    await t.mutation(api.prospectos.actualizar, { id: p.id, telefono: "611 22 33 44" });
    expect(await filas(t, p.id)).toEqual([
      { usuarioId: TENANT_A, prospectoId: p.id, tipo: "email", valor: "ana@ejemplo.com" },
      { usuarioId: TENANT_A, prospectoId: p.id, tipo: "telefono", valor: "611223344" },
    ]);

    await t.mutation(api.prospectos.actualizar, { id: p.id, email: "" });
    expect(await filas(t, p.id)).toEqual([
      { usuarioId: TENANT_A, prospectoId: p.id, tipo: "telefono", valor: "611223344" },
    ]);

    const antes = await t.run((ctx) => ctx.db.query("contactosProspecto").collect());
    await t.mutation(api.prospectos.actualizar, { id: p.id, nombre: "Otro nombre" });
    const despues = await t.run((ctx) => ctx.db.query("contactosProspecto").collect());
    expect(despues).toEqual(antes); // mismos documentos, mismos _id: no se tocaron
  });
});

describe("contactosProspecto · eliminar (test 5)", () => {
  it("borra el prospecto, sus interacciones y sus filas de contacto (y no las de otro)", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const p = await crear(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    const otro = await crear(t, { telefono: "600123123" });
    await t.mutation(api.interacciones.crear, {
      prospectoId: p.id,
      fecha: AHORA - 1000,
      tipo: "call",
      resultado: "interested",
      queOcurrio: "Llamada",
    } as never);

    await t.mutation(api.prospectos.eliminar, { id: p.id });

    const quedan = await t.run(async (ctx) => ({
      prospecto: await ctx.db.get(p.id),
      interacciones: (await ctx.db.query("interacciones").collect()).length,
    }));
    expect(quedan).toEqual({ prospecto: null, interacciones: 0 });
    expect(await filas(t)).toEqual([
      { usuarioId: TENANT_A, prospectoId: otro.id, tipo: "telefono", valor: "600123123" },
    ]);
  });
});

/* ── Búsqueda (test 6) ────────────────────────────────────────────────────── */

describe("prospectos.posiblesDuplicados (test 6)", () => {
  it("mismo teléfono escrito de otra forma → la ficha con coincide ['telefono']", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const p = await crear(t, { telefono: "600123123" });
    expect(await buscar(t, { telefono: "+34 600-12-31-23" })).toEqual([
      { id: p.id, nombre: "Ana Test", coincide: ["telefono"] },
    ]);
  });

  it("solo por teléfono contra una ficha sin email → exactamente ['telefono'] (y al revés)", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const soloTel = await crear(t, { nombre: "Solo Tel", telefono: "600123123" });
    const soloMail = await crear(t, { nombre: "Solo Mail", email: "ana@ejemplo.com" });
    expect(await buscar(t, { telefono: "600123123" })).toEqual([
      { id: soloTel.id, nombre: "Solo Tel", coincide: ["telefono"] },
    ]);
    expect(await buscar(t, { email: "ANA@ejemplo.com" })).toEqual([
      { id: soloMail.id, nombre: "Solo Mail", coincide: ["email"] },
    ]);
  });

  it("mezcla: la ficha sin email va detrás de la que coincide de verdad por los dos", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const sinEmail = await crear(t, { nombre: "Aaa", telefono: "600123123" });
    const ambos = await crear(t, { nombre: "Zzz", telefono: "600123123", email: "zzz@ejemplo.com" });
    expect(await buscar(t, { telefono: "600123123", email: "zzz@ejemplo.com" })).toEqual([
      { id: ambos.id, nombre: "Zzz", coincide: ["telefono", "email"] },
      { id: sinEmail.id, nombre: "Aaa", coincide: ["telefono"] },
    ]);
  });

  it("teléfono y email del mismo prospecto → una sola entrada con los dos motivos", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const p = await crear(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(await buscar(t, { telefono: "600123123", email: "Ana@Ejemplo.com" })).toEqual([
      { id: p.id, nombre: "Ana Test", coincide: ["telefono", "email"] },
    ]);
  });

  it("sin coincidencias → []; sin argumentos → []", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    await crear(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(await buscar(t, { telefono: "699999999", email: "otro@ejemplo.com" })).toEqual([]);
    expect(await buscar(t, {})).toEqual([]);
  });

  it("aislamiento por tenant: el mismo teléfono de otro usuario no aparece", async () => {
    const base = nuevaBase();
    const a = base.withIdentity(IDENT_A);
    const b = base.withIdentity(IDENT_B);
    await crear(b, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(await buscar(a, { telefono: "600123123", email: "ana@ejemplo.com" })).toEqual([]);
    const propio = await crear(a, { telefono: "600123123" });
    expect((await buscar(a, { telefono: "600123123" })).map((r) => r.id)).toEqual([propio.id]);
  });

  it("con 7 prospectos del mismo teléfono devuelve como mucho 5", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    for (let i = 0; i < 7; i++) await crear(t, { nombre: `P${i}`, telefono: "600123123" });
    expect(await buscar(t, { telefono: "600123123" })).toHaveLength(5);
  });

  it("coincidencias disjuntas: el de los dos va primero y el resto por nombre", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    for (const n of ["Tel C", "Tel A", "Tel B"]) await crear(t, { nombre: n, telefono: "600123123" });
    for (const n of ["Mail B", "Mail C", "Mail A"]) await crear(t, { nombre: n, email: "ana@ejemplo.com" });
    await crear(t, { nombre: "Zeta Ambos", telefono: "600123123", email: "ana@ejemplo.com" });

    const r = await buscar(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(r.map((x) => [x.nombre, x.coincide])).toEqual([
      ["Zeta Ambos", ["telefono", "email"]],
      ["Mail A", ["email"]],
      ["Mail B", ["email"]],
      ["Mail C", ["email"]],
      ["Tel A", ["telefono"]],
    ]);
  });

  it("sexto en los dos índices: el que coincide por los dos sale primero", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    for (let i = 0; i < 5; i++) await crear(t, { nombre: `A Tel ${i}`, telefono: "600123123" });
    for (let i = 0; i < 5; i++) await crear(t, { nombre: `A Mail ${i}`, email: "ana@ejemplo.com" });
    const ambos = await crear(t, { nombre: "Z Ambos", telefono: "600123123", email: "ana@ejemplo.com" });

    const r = await buscar(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(r).toHaveLength(5);
    expect(r[0]).toEqual({ id: ambos.id, nombre: "Z Ambos", coincide: ["telefono", "email"] });
  });

  it("sexto en un solo índice: sale primero y con los dos motivos, no como coincidencia simple", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    for (let i = 0; i < 5; i++) await crear(t, { nombre: `A Tel ${i}`, telefono: "600123123" });
    const ambos = await crear(t, { nombre: "Z Ambos", telefono: "600123123", email: "ana@ejemplo.com" });

    const r = await buscar(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(r[0]).toEqual({ id: ambos.id, nombre: "Z Ambos", coincide: ["telefono", "email"] });
  });

  it("límite documentado: con 51 del mismo teléfono no lee más de 50 filas del índice y devuelve 5", async () => {
    // documentsRead: 100 = 50 filas de índice + 50 `get`. Leer la fila 51 (y su `get`) daría
    // 102 y convex-test lanzaría su error de límite.
    const t = nuevaBase({ documentsRead: 100 }).withIdentity(IDENT_A);
    for (let i = 0; i < 51; i++) await crear(t, { nombre: `P${String(i).padStart(2, "0")}`, telefono: "600123123" });
    const r = await buscar(t, { telefono: "600123123" });
    expect(r).toHaveLength(5);
    expect(r.every((x) => x.coincide.length === 1 && x.coincide[0] === "telefono")).toBe(true);
  });

  it("posición 51 en un solo índice: sale primero con los dos motivos, no como «mismo email»", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    for (let i = 0; i < 50; i++) await crear(t, { nombre: `A Tel ${i}`, telefono: "600123123" });
    const ambos = await crear(t, { nombre: "Z Ambos", telefono: "600123123", email: "ana@ejemplo.com" });

    const r = await buscar(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(r).toHaveLength(5);
    expect(r[0]).toEqual({ id: ambos.id, nombre: "Z Ambos", coincide: ["telefono", "email"] });
  });

  it("un teléfono o un email por encima del tope, solos, devuelven [] sin lanzar", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    await crear(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(await buscar(t, { telefono: "9".repeat(LONGITUD_MAX_TELEFONO + 1) })).toEqual([]);
    expect(await buscar(t, { email: `${"a".repeat(LONGITUD_MAX_EMAIL)}@b.co` })).toEqual([]);
  });

  it("tope tras el recorte: el valor al tope con espacios exteriores se encuentra; tope + 1 se ignora", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const email = `${"a".repeat(LONGITUD_MAX_EMAIL - "@ejemplo.com".length)}@ejemplo.com`;
    const telefono = "9".repeat(LONGITUD_MAX_TELEFONO);
    expect(email).toHaveLength(LONGITUD_MAX_EMAIL);
    const conEmail = await crear(t, { nombre: "Con email", email });
    const conTel = await crear(t, { nombre: "Con tel", telefono });

    expect(await buscar(t, { email: ` ${email} ` })).toEqual([
      { id: conEmail.id, nombre: "Con email", coincide: ["email"] },
    ]);
    expect(await buscar(t, { telefono: `  ${telefono}  ` })).toEqual([
      { id: conTel.id, nombre: "Con tel", coincide: ["telefono"] },
    ]);
    expect(await buscar(t, { email: ` a${email} ` })).toEqual([]);
  });

  it("tope por campo: el campo sobredimensionado se ignora y el otro se busca igual", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const p = await crear(t, { telefono: "600123123", email: "ana@ejemplo.com" });
    expect(
      await buscar(t, { telefono: "600123123", email: `${"a".repeat(LONGITUD_MAX_EMAIL)}@b.co` }),
    ).toEqual([{ id: p.id, nombre: "Ana Test", coincide: ["telefono"] }]);
    expect(
      await buscar(t, { telefono: "6".repeat(LONGITUD_MAX_TELEFONO + 1), email: "ana@ejemplo.com" }),
    ).toEqual([{ id: p.id, nombre: "Ana Test", coincide: ["email"] }]);
  });

  it("desempate estable: mismo teléfono y nombre → los 5 más antiguos, en orden de creación", async () => {
    const t = nuevaBase().withIdentity(IDENT_A);
    const ids: Id<"prospectos">[] = [];
    for (let i = 0; i < 6; i++) ids.push((await crear(t, { nombre: "Igual", telefono: "600123123" })).id);
    const r = await buscar(t, { telefono: "600123123" });
    expect(r.map((x) => x.id)).toEqual(ids.slice(0, 5));
  });

  it("sin sesión → UNAUTHENTICATED", async () => {
    try {
      await nuevaBase().query(api.prospectos.posiblesDuplicados, { telefono: "600123123" });
    } catch (e) {
      expect(e).toBeInstanceOf(ConvexError);
      expect((e as ConvexError<{ code: string }>).data.code).toBe("UNAUTHENTICATED");
      return;
    }
    throw new Error("se esperaba UNAUTHENTICATED");
  });
});

/* ── Relleno (tests 7, 7b y 7c) ───────────────────────────────────────────── */

type ArgsLote = {
  cursor?: string | null;
  numItems?: number;
  procesadosAntes?: number;
  omitidosAntes?: number;
  ejecucionId?: string;
};

async function trabajosRelleno(t: Base) {
  const trabajos = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  return trabajos
    .filter((j) => j.name.includes("rellenarContactos"))
    .map((j) => ({ estado: j.state.kind, args: j.args[0] as ArgsLote }));
}

function lineasLog(espia: { mock: { calls: unknown[][] } }): string[] {
  return espia.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("rellenarContactos:"));
}

const telefonoDe = (i: number) => `600${String(i).padStart(6, "0")}`;
const emailDe = (i: number) => `p${i}@ejemplo.com`;

/** Fakes del planificador del test 7: UNA sola llamada a useFakeTimers en todo el test. */
function relojDelPlanificador(T: number) {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(T);
  let n = 0;
  // Secuencia creciente y conocida: cada llamada, un valor distinto, la haga quien la haga.
  return vi.spyOn(Math, "random").mockImplementation(() => {
    n += 1;
    return n / 1000 + 0.000123;
  });
}

describe("prospectos.rellenarContactos (test 7)", () => {
  it("rellena 250 prospectos de 2 usuarios, es idempotente, reanudable y propaga su ejecucionId", async () => {
    const T = Date.UTC(2026, 11, 5, 12, 0, 0);
    const random = relojDelPlanificador(T);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const t = nuevaBase();

    const ids: Id<"prospectos">[] = [];
    await t.run(async (ctx) => {
      for (let i = 0; i < 250; i++) {
        ids.push(
          await ctx.db.insert("prospectos", {
            usuarioId: i % 2 === 0 ? TENANT_A : TENANT_B,
            nombre: `P${i}`,
            telefono: telefonoDe(i),
            email: emailDe(i),
            comoSeConocio: "t",
            canalContactoPreferido: "phone",
            etapaActual: "new",
            fechaAlta: T,
          }),
        );
      }
    });
    expect(await filas(t)).toEqual([]);

    // Primera cadena, lanzada en T sin cursor ni ejecucionId.
    const r1 = await t.mutation(internal.prospectos.rellenarContactos, {});
    expect(r1.ejecucionId.startsWith(`${T}-`)).toBe(true);
    vi.setSystemTime(T + 1000);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const trabajos1 = await trabajosRelleno(t);
    expect(trabajos1.length).toBeGreaterThan(0);
    expect(trabajos1.every((j) => j.args.ejecucionId === r1.ejecucionId)).toBe(true);
    expect(trabajos1.some((j) => j.estado === "pending")).toBe(false);
    expect(lineasLog(log)).toContain(`rellenarContactos: ejecucion ${r1.ejecucionId}, TERMINADO, total 250, omitidos 0`);

    const todas = await filas(t);
    expect(todas).toHaveLength(500);
    for (let i = 0; i < 250; i++) {
      expect(await filas(t, ids[i])).toEqual([
        { usuarioId: i % 2 === 0 ? TENANT_A : TENANT_B, prospectoId: ids[i], tipo: "email", valor: emailDe(i) },
        { usuarioId: i % 2 === 0 ? TENANT_A : TENANT_B, prospectoId: ids[i], tipo: "telefono", valor: telefonoDe(i) },
      ]);
    }

    // Segunda cadena, en el MISMO instante T: idempotente y con un id distinto.
    vi.setSystemTime(T);
    const filasAntes = await t.run((ctx) => ctx.db.query("contactosProspecto").collect());
    const r2 = await t.mutation(internal.prospectos.rellenarContactos, {});
    expect(r2.ejecucionId.startsWith(`${T}-`)).toBe(true);
    expect(r2.ejecucionId).not.toBe(r1.ejecucionId);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const trabajos2 = (await trabajosRelleno(t)).slice(trabajos1.length);
    expect(trabajos2.length).toBeGreaterThan(0);
    expect(trabajos2.every((j) => j.args.ejecucionId === r2.ejecucionId)).toBe(true);
    expect(await t.run((ctx) => ctx.db.query("contactosProspecto").collect())).toEqual(filasAntes);

    // Reanudación desde un cursor intermedio: se borran las filas de lo que queda por delante
    // del cursor y el relleno las repone sin duplicar las demás.
    const { continueCursor, page } = await t.run((ctx) =>
      ctx.db.query("prospectos").paginate({ cursor: null, numItems: 100 }),
    );
    const restantes = ids.filter((id) => !page.some((p) => p._id === id));
    expect(restantes).toHaveLength(150);
    await t.run(async (ctx) => {
      for (const fila of await ctx.db.query("contactosProspecto").collect()) {
        if (restantes.includes(fila.prospectoId)) await ctx.db.delete(fila._id);
      }
    });
    expect(await filas(t)).toHaveLength(200);
    const r3 = await t.mutation(internal.prospectos.rellenarContactos, {
      cursor: continueCursor,
      procesadosAntes: 100,
      omitidosAntes: 0,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await filas(t)).toHaveLength(500);
    expect(lineasLog(log)).toContain(`rellenarContactos: ejecucion ${r3.ejecucionId}, TERMINADO, total 250, omitidos 0`);
    expect((await trabajosRelleno(t)).some((j) => j.estado === "pending")).toBe(false);

    random.mockRestore();
  });

  it.each([{ numItems: 0 }, { numItems: 1.5 }, { numItems: 101 }, { procesadosAntes: -1 }, { omitidosAntes: -1 }])(
    "argumentos operativos inválidos (%o) → lanza antes de leer",
    async (args) => {
      const t = nuevaBase();
      await expect(t.mutation(internal.prospectos.rellenarContactos, args)).rejects.toThrow(/rellenarContactos/);
    },
  );
});

describe("prospectos.rellenarContactos · SplitRequired a través de la mutación (test 7b)", () => {
  it("una página SplitRequired no escribe ni avanza: reprograma desde el mismo cursor con la mitad", async () => {
    const T = Date.UTC(2026, 11, 5, 12, 0, 0);
    const random = relojDelPlanificador(T);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const t = nuevaBase();
    await t.run(async (ctx) => {
      for (let i = 0; i < 150; i++) {
        await ctx.db.insert("prospectos", {
          usuarioId: TENANT_A,
          nombre: `P${i}`,
          telefono: telefonoDe(i),
          email: emailDe(i),
          comoSeConocio: "t",
          canalContactoPreferido: "phone",
          etapaActual: "new",
          fechaAlta: T,
        });
      }
    });

    const r = await t.mutation(internal.prospectos.rellenarContactos, {});
    // (a) sin filas escritas (si convex-test dejara de partir aquí, este es el aviso: ver plan §3 7b)
    expect(await filas(t)).toEqual([]);
    // (b) exactamente un trabajo pendiente, mismo cursor, mitad de filas, mismo id
    const trabajos = await trabajosRelleno(t);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0].estado).toBe("pending");
    expect(trabajos[0].args).toMatchObject({ cursor: null, numItems: 50, procesadosAntes: 0 });
    expect(trabajos[0].args.ejecucionId).toBeDefined();
    // (c) sin TERMINADO
    expect(lineasLog(log).some((l) => l.includes("TERMINADO"))).toBe(false);
    // (d) resultado del lote
    expect(r).toEqual({ ejecucionId: trabajos[0].args.ejecucionId, accion: "reintentar", total: 0, omitidos: 0 });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await filas(t)).toHaveLength(300);
    const todos = await trabajosRelleno(t);
    expect(todos.every((j) => j.args.ejecucionId === r.ejecucionId)).toBe(true);
    expect(todos.some((j) => j.estado === "pending")).toBe(false);
    expect(lineasLog(log)).toContain(`rellenarContactos: ejecucion ${r.ejecucionId}, TERMINADO, total 150, omitidos 0`);

    random.mockRestore();
  });
});

describe("prospectos.rellenarContactos · valores históricos fuera de tope (test 7c)", () => {
  it("no los indexa, los cuenta en omitidos y la búsqueda los ignora sin lanzar", async () => {
    const T = Date.UTC(2026, 11, 5, 12, 0, 0);
    const random = relojDelPlanificador(T);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const base = nuevaBase();
    const t = base.withIdentity(IDENT_A);

    const telefonoLargo = "6".repeat(LONGITUD_MAX_TELEFONO + 1); // 26 dígitos
    const emailLargo = `${"b".repeat(LONGITUD_MAX_EMAIL + 10 - "@ejemplo.com".length)}@ejemplo.com`;
    const telefonoC = "+34 600 12 31 23" + " ".repeat(10) + "x".repeat(10);
    expect(emailLargo).toHaveLength(LONGITUD_MAX_EMAIL + 10);

    const a = await insertarDirecto(base, TENANT_A, { nombre: "A", telefono: telefonoLargo, email: "a@ejemplo.com" });
    const b = await insertarDirecto(base, TENANT_A, { nombre: "B", telefono: "611223344", email: emailLargo });
    const c = await insertarDirecto(base, TENANT_A, { nombre: "C", telefono: telefonoC });

    const r = await base.mutation(internal.prospectos.rellenarContactos, {});
    await base.finishAllScheduledFunctions(vi.runAllTimers);

    // (1)
    expect(await filas(base, a)).toEqual([{ usuarioId: TENANT_A, prospectoId: a, tipo: "email", valor: "a@ejemplo.com" }]);
    expect(await filas(base, b)).toEqual([{ usuarioId: TENANT_A, prospectoId: b, tipo: "telefono", valor: "611223344" }]);
    expect(await filas(base, c)).toEqual([]);
    // (2)
    expect(r).toMatchObject({ accion: "terminar", total: 3, omitidos: 3 });
    expect(lineasLog(log)).toContain(`rellenarContactos: ejecucion ${r.ejecucionId}, TERMINADO, total 3, omitidos 3`);
    // (3)
    expect(await buscar(t, { telefono: telefonoLargo })).toEqual([]);
    expect(await buscar(t, { email: "a@ejemplo.com" })).toEqual([{ id: a, nombre: "A", coincide: ["email"] }]);
    // (4)
    expect(await buscar(t, { email: emailLargo })).toEqual([]);
    expect(await buscar(t, { telefono: "611223344" })).toEqual([{ id: b, nombre: "B", coincide: ["telefono"] }]);
    // (5)
    expect(await buscar(t, { telefono: "600123123" })).toEqual([]);
    // (6)
    await t.mutation(api.prospectos.actualizar, { id: a, nombre: "A bis" });
    expect(await filas(base, a)).toEqual([{ usuarioId: TENANT_A, prospectoId: a, tipo: "email", valor: "a@ejemplo.com" }]);
    await t.mutation(api.prospectos.actualizar, { id: a, email: "nuevo@ejemplo.com" });
    expect(await filas(base, a)).toEqual([
      { usuarioId: TENANT_A, prospectoId: a, tipo: "email", valor: "nuevo@ejemplo.com" },
    ]);

    random.mockRestore();
  });
});
