import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Esquema del CRM (JOS-7 vía JOS-10/JOS-11). La entidad Usuario queda cubierta
 * por Clerk según el ADR 0001 — sin tabla propia; el tenant es `usuarioId`.
 *
 * Convenciones fijadas por los componentes UI existentes:
 * - `etapaActual` usa las claves de StageBadge/PipelineStage.
 * - `canalContactoPreferido` usa las claves de ProspectCard.channel + "otro".
 * - Los enums de interacción usan claves inglesas homólogas. Mapeo de producto:
 *   Llamada=call, Mensaje=message, Reunión=meeting; Interesado=interested,
 *   Necesita pensar=thinking, No interesado=not_interested, Otro=other.
 * - Nulos por AUSENCIA (v.optional), nunca `null`, para rangos de índice limpios.
 * - Fechas en ms epoch; `fechaProximoSeguimiento` siempre es una medianoche
 *   APP_TZ. Por defecto la calcula el motor (convex/lib/seguimiento.ts), pero
 *   desde JOS-67 el usuario puede FIJARLA cuando ha acordado una cita con el
 *   prospecto; en ese caso `seguimientoManual` queda a true y el motor deja de
 *   sobrescribirla hasta que el acuerdo se consuma. La medianoche es invariante
 *   en los dos casos: la fecha acordada se normaliza al validarla.
 *   `fechaUltimoContacto` lo actualiza el sistema al registrar interacciones
 *   (JOS-11/JOS-14).
 * - `usuarioId` es el `identity.tokenIdentifier` de la sesión (ADR 0001, JOS-66);
 *   lo deriva en servidor `convex/lib/usuario.ts` y ninguna función lo acepta
 *   del cliente. Es la clave de aislamiento: prefijo de todos los índices.
 */

/** Validadores compartidos entre el schema y las proyecciones/APIs (una sola fuente). */
export const canalContacto = v.union(
  v.literal("phone"),
  v.literal("whatsapp"),
  v.literal("mail"),
  v.literal("instagram"),
  v.literal("otro"),
);

export const etapaProspecto = v.union(
  v.literal("new"),
  v.literal("contacted"),
  v.literal("presented"),
  v.literal("evaluating"),
  v.literal("joined"),
  v.literal("discarded"),
);

/**
 * Prioridad del prospecto (JOS-50). Las claves son las de `PriorityLevel` en
 * src/components/ui/PriorityBadge.tsx, que ya existía en el kit anticipando este
 * campo ("matches Convex prospectos.prioridad") con sus etiquetas Alta/Media/Baja.
 */
export const prioridadProspecto = v.union(v.literal("high"), v.literal("medium"), v.literal("low"));

export const tipoInteraccion = v.union(v.literal("call"), v.literal("message"), v.literal("meeting"));

export const resultadoInteraccion = v.union(
  v.literal("interested"),
  v.literal("thinking"),
  v.literal("not_interested"),
  v.literal("other"),
);

export default defineSchema({
  prospectos: defineTable({
    usuarioId: v.string(),
    nombre: v.string(),
    telefono: v.optional(v.string()),
    email: v.optional(v.string()),
    comoSeConocio: v.string(),
    canalContactoPreferido: canalContacto,
    etapaActual: etapaProspecto,
    notas: v.optional(v.string()),
    fechaAlta: v.number(),
    fechaUltimoContacto: v.optional(v.number()),
    fechaProximoSeguimiento: v.optional(v.number()),
    // JOS-67: la fecha de arriba la fijó el usuario (cita acordada), no el motor.
    // Ausente = false, así que los prospectos anteriores no necesitan migración.
    // NO se indexa: solo se consulta tras leer el documento, nunca por rango.
    seguimientoManual: v.optional(v.boolean()),
    // JOS-50: prioridad del prospecto. AUSENTE = "medium", y las mutations omiten
    // ese valor en vez de escribirlo, así que la ausencia es la representación
    // canónica del defecto: los prospectos anteriores ya cumplen el esquema y no
    // hace falta migración (mismo patrón que seguimientoManual). Hacia el cliente
    // NO se ve la ausencia: la proyección pública siempre resuelve el valor.
    // NO se indexa: ordenar por prioridad se hace en memoria sobre lecturas ya
    // acotadas; un índice sobre un campo con ausencias complicaría los rangos.
    prioridad: v.optional(prioridadProspecto),
    // ── OJO al QUITAR un campo opcional (vale para los DOS de arriba) ──
    // Que la IDA no necesite migración NO implica que la vuelta tampoco. Convex
    // valida los documentos EXISTENTES contra el esquema, y un documento que
    // conserve el campo deja de ser válido si el esquema ya no lo declara: el
    // despliegue se RECHAZA. El orden correcto es (1) dejar de escribirlo y
    // desplegar, (2) vaciarlo de los documentos con patch({ campo: undefined }),
    // (3) y solo entonces quitarlo de aquí. Lo señaló el review de CodeRabbit en
    // el PR #12 sobre una afirmación equivocada del plan de JOS-50.
  })
    .index("by_usuario", ["usuarioId"])
    .index("by_usuario_seguimiento", ["usuarioId", "fechaProximoSeguimiento"])
    .index("by_usuario_ultimo_contacto", ["usuarioId", "fechaUltimoContacto"])
    .index("by_usuario_etapa", ["usuarioId", "etapaActual"])
    // Pipeline (JOS-21): con usuarioId y etapaActual fijados por igualdad, el
    // índice queda ordenado por fechaProximoSeguimiento, de modo que el `.take()`
    // de la query ya devuelve los MÁS URGENTES. Es lo que impide que el corte de
    // lectura oculte un vencido — ordenar después del corte solo reordena lo que
    // el corte ya decidió (bloqueante de la 1ª auditoría del plan). No sustituye a
    // by_usuario_etapa, que sigue sirviendo a `listar`.
    .index("by_usuario_etapa_seguimiento", ["usuarioId", "etapaActual", "fechaProximoSeguimiento"]),

  interacciones: defineTable({
    // Denormalizado del prospecto (siempre en servidor): defensa en profundidad
    // y limpieza por tenant vía prefijo del índice.
    usuarioId: v.string(),
    prospectoId: v.id("prospectos"),
    fecha: v.number(),
    tipo: tipoInteraccion,
    queOcurrio: v.string(),
    resultado: resultadoInteraccion,
    siguientePasoAcordado: v.optional(v.string()),
  })
    .index("by_usuario_prospecto_fecha", ["usuarioId", "prospectoId", "fecha"])
    // Resumen (JOS-24): con `prospectoId` en medio, by_usuario_prospecto_fecha NO
    // permite consultar por rango de fechas todas las interacciones del tenant —
    // habría que iterar prospecto a prospecto. Este índice es lo que hace posible
    // la actividad del período y la serie del gráfico con UNA lectura acotada.
    .index("by_usuario_fecha", ["usuarioId", "fecha"]),

  // JOS-81 (parte A): contactos NORMALIZADOS de cada prospecto, para detectar posibles
  // duplicados por índice sin leer la base entera. Tabla aparte y no dos campos en
  // `prospectos` (decisión del CEO, «APRUEBO I6NA opción 1»): el test de presupuesto del
  // Resumen (resumen.test.ts) deja unos 45 B de holgura por documento y un email normalizado
  // ocupa hasta ~760 B; ninguna lectura agregada (Resumen, Pipeline, Actividad) toca esta tabla.
  // Es DERIVADA de prospectos.telefono/email (la fuente de verdad sigue siendo el prospecto):
  // toda vía que escriba esos campos o borre un prospecto debe mantenerla con los helpers de
  // convex/lib/contactos.ts. `usuarioId` está denormalizado, como en `interacciones`, para que
  // la búsqueda quede aislada por tenant desde el prefijo del índice.
  contactosProspecto: defineTable({
    usuarioId: v.string(),
    prospectoId: v.id("prospectos"),
    tipo: v.union(v.literal("telefono"), v.literal("email")),
    valor: v.string(), // normalizado (convex/lib/contactos.ts, valorContacto)
  })
    .index("by_usuario_tipo_valor", ["usuarioId", "tipo", "valor"])
    .index("by_prospecto", ["prospectoId"]),
});
