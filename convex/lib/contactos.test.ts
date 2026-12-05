import { describe, expect, it } from "vitest";
import {
  normalizarEmail,
  normalizarTelefono,
  paresContacto,
  siguientePasoRelleno,
  valorContacto,
} from "./contactos";
import { LONGITUD_MAX_EMAIL, LONGITUD_MAX_TELEFONO, PAGINA_MAX_FILAS } from "./validacion";

describe("normalizarTelefono (JOS-81 test 1)", () => {
  it.each(["+34 600 12 31 23", "0034600123123", "34600123123", "600-12-31-23", "600123123"])(
    "%s → 600123123",
    (entrada) => {
      expect(normalizarTelefono(entrada)).toBe("600123123");
    },
  );

  it.each(["12345", "abc"])("%s → undefined (menos de 6 dígitos)", (entrada) => {
    expect(normalizarTelefono(entrada)).toBeUndefined();
  });

  it("conserva los prefijos que no son de España", () => {
    expect(normalizarTelefono("+44 20 7946 0958")).toBe("442079460958");
  });

  it("undefined → undefined", () => {
    expect(normalizarTelefono(undefined)).toBeUndefined();
  });
});

describe("normalizarEmail (JOS-81 test 2)", () => {
  it("recorta y pasa a minúsculas", () => {
    expect(normalizarEmail("  Ana@Ejemplo.COM ")).toBe("ana@ejemplo.com");
  });

  it.each(["", undefined])("%o → undefined", (entrada) => {
    expect(normalizarEmail(entrada)).toBeUndefined();
  });
});

describe("valorContacto: política común de tope (JOS-81 test 2c)", () => {
  const telefonoMax = "9".repeat(LONGITUD_MAX_TELEFONO);
  const emailMax = `${"A".repeat(LONGITUD_MAX_EMAIL - "@ejemplo.com".length)}@Ejemplo.com`;

  it("teléfono de exactamente el tope, con o sin espacios exteriores → su normalización", () => {
    expect(valorContacto("telefono", telefonoMax)).toBe(telefonoMax);
    expect(valorContacto("telefono", `  ${telefonoMax}  `)).toBe(telefonoMax);
  });

  it("teléfono de tope + 1 tras el recorte → undefined", () => {
    expect(valorContacto("telefono", "9".repeat(LONGITUD_MAX_TELEFONO + 1))).toBeUndefined();
    expect(valorContacto("telefono", ` ${"9".repeat(LONGITUD_MAX_TELEFONO + 1)} `)).toBeUndefined();
  });

  it("email válido de exactamente el tope rodeado de espacios → su normalización", () => {
    expect(emailMax).toHaveLength(LONGITUD_MAX_EMAIL);
    expect(valorContacto("email", ` ${emailMax} `)).toBe(emailMax.toLowerCase());
  });

  it("email de tope + 1 tras el recorte → undefined", () => {
    expect(valorContacto("email", ` a${emailMax} `)).toBeUndefined();
  });

  it.each([undefined, "  "])("%o → undefined en los dos tipos", (entrada) => {
    expect(valorContacto("telefono", entrada)).toBeUndefined();
    expect(valorContacto("email", entrada)).toBeUndefined();
  });

  it("paresContacto cuenta los omitidos por tope, no los vacíos ni los cortos", () => {
    expect(paresContacto({ telefono: "9".repeat(26), email: "  " })).toEqual({ pares: [], omitidos: 1 });
    expect(paresContacto({ telefono: "123", email: `a${emailMax}` })).toEqual({ pares: [], omitidos: 1 });
    expect(paresContacto({ telefono: "+34 600 12 31 23", email: "Ana@B.co" })).toEqual({
      pares: [
        { tipo: "telefono", valor: "600123123" },
        { tipo: "email", valor: "ana@b.co" },
      ],
      omitidos: 0,
    });
  });
});

describe("siguientePasoRelleno (JOS-81 test 2b)", () => {
  const actual = { cursor: "c-entrada", numItems: 100, ejecucionId: "T-abc" };

  it("SplitRequired con isDone → reintentar desde el MISMO cursor con la mitad, nunca terminar", () => {
    const paso = siguientePasoRelleno({ pageStatus: "SplitRequired", isDone: true, continueCursor: "c-sale" }, actual);
    expect(paso).toEqual({
      accion: "reintentar",
      procesar: false,
      siguiente: { cursor: "c-entrada", numItems: 50, ejecucionId: "T-abc" },
    });
  });

  it("SplitRequired con cursor nulo conserva el null", () => {
    const paso = siguientePasoRelleno(
      { pageStatus: "SplitRequired", isDone: false, continueCursor: "c-sale" },
      { ...actual, cursor: null, numItems: 7 },
    );
    expect(paso).toMatchObject({ accion: "reintentar", siguiente: { cursor: null, numItems: 3 } });
  });

  it("SplitRequired con numItems 1 → lanza", () => {
    expect(() =>
      siguientePasoRelleno(
        { pageStatus: "SplitRequired", isDone: false, continueCursor: "c" },
        { ...actual, numItems: 1 },
      ),
    ).toThrow(/numItems = 1/);
  });

  it.each(["SplitRecommended", null, undefined])(
    "página completa (%o) sin terminar → seguir con continueCursor y PAGINA_MAX_FILAS",
    (pageStatus) => {
      const paso = siguientePasoRelleno(
        { pageStatus, isDone: false, continueCursor: "c-sale" },
        { ...actual, numItems: 25 },
      );
      expect(paso).toEqual({
        accion: "seguir",
        procesar: true,
        siguiente: { cursor: "c-sale", numItems: PAGINA_MAX_FILAS, ejecucionId: "T-abc" },
      });
    },
  );

  it.each(["SplitRecommended", null])("página completa (%o) con isDone → terminar", (pageStatus) => {
    expect(siguientePasoRelleno({ pageStatus, isDone: true, continueCursor: "c" }, actual)).toEqual({
      accion: "terminar",
      procesar: true,
    });
  });
});
