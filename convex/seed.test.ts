// @vitest-environment edge-runtime
import { convexTest, type TestConvex } from "convex-test";
import { beforeEach, describe, expect, it } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { calcularFechaProximoSeguimiento } from "./lib/seguimiento";
import { LONGITUD_MAX_EMAIL, LONGITUD_MAX_TELEFONO } from "./lib/validacion";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.{js,ts}", "!./**/*.test.ts", "!./**/*.d.ts"]);

const DAY_KEY = "2026-07-12";

/** Tenant sembrado por defecto: forma real de un tokenIdentifier (emisor|sujeto). */
const TENANT_A = "https://test.clerk|user_a";
const TENANT_B = "https://test.clerk|user_b";

function nuevoTest(): TestConvex<typeof schema> {
  return convexTest(schema, modules);
}

function sembrar(
  t: TestConvex<typeof schema>,
  scenario: "populated" | "empty" | "alDia",
  usuarioId = TENANT_A,
) {
  return t.mutation(internal.seed.seed, { scenario, usuarioId, dayKey: DAY_KEY });
}

beforeEach(() => {
  process.env.APP_ENV = "development";
  process.env.ALLOW_SEED = "true";
});

describe("seed · guardas", () => {
  it("aborta fuera de APP_ENV=development", async () => {
    process.env.APP_ENV = "production";
    await expect(sembrar(nuevoTest(), "empty")).rejects.toThrow(/APP_ENV no es 'development'/);
  });

  it("aborta sin ALLOW_SEED", async () => {
    delete process.env.ALLOW_SEED;
    await expect(sembrar(nuevoTest(), "empty")).rejects.toThrow(/falta ALLOW_SEED/);
  });

  it("exige usuarioId con contenido", async () => {
    await expect(sembrar(nuevoTest(), "populated", "   ")).rejects.toThrow(/usuarioId es obligatorio/);
  });
});

describe("seed · invariantes fixture ↔ campos derivados (rev. 4 §10)", () => {
  it("populated: último contacto = máxima fecha de interacciones; seguimiento del motor; histórica estrictamente anterior", async () => {
    const t = nuevoTest();
    const r = await sembrar(t, "populated");
    expect(r.insertados).toBe(7);

    const prospectos = await t.run((ctx) => ctx.db.query("prospectos").collect());
    const interacciones = await t.run((ctx) => ctx.db.query("interacciones").collect());
    expect(interacciones.length).toBeGreaterThanOrEqual(3);

    let conHistorial = 0;
    let conTresOMas = 0;
    for (const p of prospectos) {
      const suyas = interacciones.filter((i) => i.prospectoId === p._id);
      if (suyas.length === 0) {
        expect(p.fechaUltimoContacto).toBeUndefined();
        continue;
      }
      conHistorial++;
      if (suyas.length >= 3) conTresOMas++;

      // (a) fechaUltimoContacto = máxima fecha del historial sembrado.
      const maxima = Math.max(...suyas.map((i) => i.fecha));
      expect(p.fechaUltimoContacto).toBe(maxima);

      // (b) fechaProximoSeguimiento derivado de esa misma referencia y la etapa.
      expect(p.fechaProximoSeguimiento).toBe(calcularFechaProximoSeguimiento(p.etapaActual, maxima));

      // (c) la más reciente es única: ninguna histórica puede convertirse
      // accidentalmente en el último contacto.
      expect(suyas.filter((i) => i.fecha === maxima)).toHaveLength(1);
    }
    expect(conHistorial).toBeGreaterThan(0);
    // Al menos un prospecto de etapa avanzada con 3+ interacciones (JOS-9).
    expect(conTresOMas).toBeGreaterThanOrEqual(3);
  });

  it("alDia cumple las mismas invariantes", async () => {
    const t = nuevoTest();
    await sembrar(t, "alDia");
    const prospectos = await t.run((ctx) => ctx.db.query("prospectos").collect());
    const interacciones = await t.run((ctx) => ctx.db.query("interacciones").collect());
    for (const p of prospectos) {
      const suyas = interacciones.filter((i) => i.prospectoId === p._id);
      const esperado = suyas.length > 0 ? Math.max(...suyas.map((i) => i.fecha)) : undefined;
      expect(p.fechaUltimoContacto).toBe(esperado);
      expect(p.fechaProximoSeguimiento).toBe(
        calcularFechaProximoSeguimiento(p.etapaActual, esperado ?? p.fechaAlta),
      );
    }
  });
});

describe("seed · limpieza con cascada", () => {
  it("re-sembrar no duplica: borra prospectos e interacciones del tenant", async () => {
    const t = nuevoTest();
    const r1 = await sembrar(t, "populated");
    const interacciones1 = (await t.run((ctx) => ctx.db.query("interacciones").collect())).length;
    const r2 = await sembrar(t, "populated");
    expect(r2).toEqual(r1);
    const prospectos = await t.run((ctx) => ctx.db.query("prospectos").collect());
    const interacciones = await t.run((ctx) => ctx.db.query("interacciones").collect());
    expect(prospectos).toHaveLength(r1.insertados);
    expect(interacciones).toHaveLength(interacciones1);
  });

  it("empty tras populated deja ambas tablas vacías (sin huérfanas)", async () => {
    const t = nuevoTest();
    await sembrar(t, "populated");
    await sembrar(t, "empty");
    expect(await t.run((ctx) => ctx.db.query("prospectos").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("interacciones").collect())).toEqual([]);
  });

  it("empty tras populated tampoco deja filas de contacto (JOS-81)", async () => {
    const t = nuevoTest();
    await sembrar(t, "populated");
    await sembrar(t, "empty");
    expect(await t.run((ctx) => ctx.db.query("contactosProspecto").collect())).toEqual([]);
  });

  it("la limpieza es del tenant sembrado: no toca los datos de otro usuario", async () => {
    const t = nuevoTest();
    await sembrar(t, "populated", TENANT_B);
    const ajenos = await t.run((ctx) => ctx.db.query("prospectos").collect());

    // Sembrar y vaciar A no puede alterar nada de B.
    await sembrar(t, "populated", TENANT_A);
    await sembrar(t, "empty", TENANT_A);

    const finales = await t.run((ctx) => ctx.db.query("prospectos").collect());
    expect(finales.map((p) => p._id).sort()).toEqual(ajenos.map((p) => p._id).sort());
    expect(finales.every((p) => p.usuarioId === TENANT_B)).toBe(true);
    const interacciones = await t.run((ctx) => ctx.db.query("interacciones").collect());
    expect(interacciones.every((i) => i.usuarioId === TENANT_B)).toBe(true);
  });
});

/* ── JOS-81 (test 9): filas de contacto y guarda de la resiembra ─────────────── */

const MENSAJE_GUARDA = "seed: el tenant tiene demasiados datos para resembrar en una transacción; usa un tenant nuevo";

/** Con los límites por defecto de Convex activados: sin esta opción convex-test no los aplica. */
function conLimitesConvex(): TestConvex<typeof schema> {
  return convexTest({ schema, modules, transactionLimits: true });
}

function contactosDe(t: TestConvex<typeof schema>, usuarioId: string) {
  return t.run((ctx) =>
    ctx.db
      .query("contactosProspecto")
      .withIndex("by_usuario_tipo_valor", (q) => q.eq("usuarioId", usuarioId))
      .collect(),
  );
}

describe("seed · filas de contacto (JOS-81)", () => {
  it("populated deja exactamente las 2 filas de Carlos Vega, normalizadas; resembrar no deja huérfanas", async () => {
    const t = nuevoTest();
    const comprobar = async () => {
      const prospectos = await t.run((ctx) => ctx.db.query("prospectos").collect());
      const carlos = prospectos.find((p) => p.nombre === "Carlos Vega");
      expect(carlos).toBeDefined();
      const filas = await t.run((ctx) => ctx.db.query("contactosProspecto").collect());
      expect(
        filas
          .map((f) => ({ usuarioId: f.usuarioId, prospectoId: f.prospectoId, tipo: f.tipo, valor: f.valor }))
          .sort((a, b) => a.tipo.localeCompare(b.tipo)),
      ).toEqual([
        { usuarioId: TENANT_A, prospectoId: carlos!._id, tipo: "email", valor: "carlos.vega@ejemplo.com" },
        { usuarioId: TENANT_A, prospectoId: carlos!._id, tipo: "telefono", valor: "600123123" },
      ]);
    };
    const r = await sembrar(t, "populated");
    expect(r.insertados).toBe(7);
    await comprobar();
    await sembrar(t, "populated");
    await comprobar();
    await sembrar(t, "empty");
    expect(await t.run((ctx) => ctx.db.query("contactosProspecto").collect())).toEqual([]);
  });

  it(
    "resembrar resumen sobre sí mismo cabe con los límites de Convex: 2.402 filas, sin huérfanas, y respeta a otro tenant",
    async () => {
      const t = conLimitesConvex();
      await sembrar(t, "populated", TENANT_B);
      const deB = await contactosDe(t, TENANT_B);
      expect(deB).toHaveLength(2);

      const resumen = () =>
        t.mutation(internal.seed.seed, { scenario: "resumen", usuarioId: TENANT_A, dayKey: DAY_KEY });
      await resumen();
      await resumen();

      const filas = await contactosDe(t, TENANT_A);
      expect(filas).toHaveLength(2402);
      const emailEsperado = `${"x".repeat(LONGITUD_MAX_EMAIL - "@ejemplo.com".length)}@ejemplo.com`;
      const telefonos = filas.filter((f) => f.tipo === "telefono");
      const emails = filas.filter((f) => f.tipo === "email");
      expect(telefonos).toHaveLength(1201);
      expect(emails).toHaveLength(1201);
      expect(telefonos.every((f) => f.valor === "9".repeat(LONGITUD_MAX_TELEFONO))).toBe(true);
      expect(emails.every((f) => f.valor === emailEsperado)).toBe(true);

      // Ninguna huérfana: cada fila apunta a un prospecto vivo del tenant, uno por prospecto y tipo.
      const vivos = new Set(
        (
          await t.run((ctx) =>
            ctx.db
              .query("prospectos")
              .withIndex("by_usuario", (q) => q.eq("usuarioId", TENANT_A))
              .collect(),
          )
        ).map((p) => p._id),
      );
      expect(vivos.size).toBe(1201);
      expect(filas.every((f) => vivos.has(f.prospectoId))).toBe(true);
      expect(new Set(telefonos.map((f) => f.prospectoId)).size).toBe(1201);
      expect(new Set(emails.map((f) => f.prospectoId)).size).toBe(1201);

      // El otro tenant conserva las suyas (limpieza por prefijo usuarioId).
      expect(await contactosDe(t, TENANT_B)).toEqual(deB);
    },
    120_000,
  );
});

describe("seed · guarda de la resiembra por documentos y bytes (JOS-81 §2.3)", () => {
  it("(i) por escrituras: lanza el mensaje de la guarda y el tenant queda intacto", async () => {
    const t = conLimitesConvex();
    const N = 12_000;
    await t.run(async (ctx) => {
      const pid = await ctx.db.insert("prospectos", {
        usuarioId: TENANT_A,
        nombre: "Grande",
        comoSeConocio: "t",
        canalContactoPreferido: "phone",
        etapaActual: "contacted",
        fechaAlta: 1,
      });
      for (let i = 0; i < N; i++) {
        await ctx.db.insert("interacciones", {
          usuarioId: TENANT_A, prospectoId: pid, fecha: i, tipo: "message", resultado: "thinking", queOcurrio: "x",
        });
      }
    });
    await expect(sembrar(t, "populated")).rejects.toThrow(MENSAJE_GUARDA);
    const quedan = await t.run(async (ctx) => ({
      p: (await ctx.db.query("prospectos").collect()).length,
      i: (await ctx.db.query("interacciones").collect()).length,
    }));
    expect(quedan).toEqual({ p: 1, i: N });
  }, 120_000);

  /** Texto de 2.000 caracteres de 3 bytes: dos por interacción ≈ 12.000 B, dentro del tope de longitud. */
  const TEXTO_3B = "一".repeat(2000);

  async function sembrarPesado(t: TestConvex<typeof schema>, prospectos: number, porProspecto: number) {
    const ids: Id<"prospectos">[] = [];
    // Un `t.run` por prospecto: con límites activos el propio `t.run` también los aplica.
    for (let p = 0; p < prospectos; p++) {
      ids.push(
        await t.run(async (ctx) => {
          const pid = await ctx.db.insert("prospectos", {
            usuarioId: TENANT_A,
            nombre: `Pesado ${p}`,
            comoSeConocio: "t",
            canalContactoPreferido: "phone",
            etapaActual: "contacted",
            fechaAlta: 1,
          });
          for (let i = 0; i < porProspecto; i++) {
            await ctx.db.insert("interacciones", {
              usuarioId: TENANT_A, prospectoId: pid, fecha: i, tipo: "message", resultado: "thinking",
              queOcurrio: TEXTO_3B, siguientePasoAcordado: TEXTO_3B,
            });
          }
          return pid;
        }),
      );
    }
    return ids;
  }

  /** Lecturas separadas, un `t.run` por prospecto: leerlo todo de una vez superaría el límite. */
  async function comprobarIntacto(t: TestConvex<typeof schema>, ids: Id<"prospectos">[], porProspecto: number) {
    for (const id of ids) {
      const r = await t.run(async (ctx) => ({
        existe: (await ctx.db.get(id)) !== null,
        interacciones: (
          await ctx.db
            .query("interacciones")
            .withIndex("by_usuario_prospecto_fecha", (q) => q.eq("usuarioId", TENANT_A).eq("prospectoId", id))
            .collect()
        ).length,
      }));
      expect(r).toEqual({ existe: true, interacciones: porProspecto });
    }
  }

  it("(ii) por bytes con menos de 12.000 escrituras (~8 MiB): mismo mensaje y tenant intacto", async () => {
    const t = conLimitesConvex();
    const ids = await sembrarPesado(t, 5, 140);
    await expect(sembrar(t, "populated")).rejects.toThrow(MENSAJE_GUARDA);
    await comprobarIntacto(t, ids, 140);
  }, 120_000);

  it("(ii-b) por encima de 16 MiB de contenido con menos de 12.000 escrituras: mismo mensaje, no el de Convex", async () => {
    const t = conLimitesConvex();
    const ids = await sembrarPesado(t, 12, 130);
    await expect(sembrar(t, "populated")).rejects.toThrow(MENSAJE_GUARDA);
    await comprobarIntacto(t, ids, 130);
  }, 120_000);
});
