import { describe, expect, it } from "vitest";
import { LONGITUD_MAX_NOTAS as MAX_SERVIDOR } from "../../convex/lib/validacion";
import {
  ERROR_NOTAS_LARGAS,
  LONGITUD_MAX_NOTAS,
  UMBRAL_AVISO_NOTAS,
  formatearMiles,
  textoContadorNotas,
  textoErrorNotasLargas,
} from "./notas";

describe("tope de notas en la UI (JOS-74)", () => {
  it("contador: oculto por debajo del umbral y con miles agrupados a partir de él", () => {
    expect(textoContadorNotas(0)).toBeUndefined();
    expect(textoContadorNotas(1799)).toBeUndefined();
    expect(textoContadorNotas(1800)).toBe("1.800 / 2.000 caracteres");
    expect(textoContadorNotas(2000)).toBe("2.000 / 2.000 caracteres");
    expect(textoContadorNotas(2500)).toBe("2.500 / 2.000 caracteres");
  });

  it("fuente única: el tope es el del servidor y el umbral es el 90 %", () => {
    expect(LONGITUD_MAX_NOTAS).toBe(MAX_SERVIDOR);
    expect(UMBRAL_AVISO_NOTAS).toBe(Math.floor(LONGITUD_MAX_NOTAS * 0.9));
  });

  it("textos de error", () => {
    expect(ERROR_NOTAS_LARGAS).toBe("Las notas no pueden superar 2.000 caracteres");
    expect(textoErrorNotasLargas(2500)).toBe("Las notas no pueden superar 2.000 caracteres (ahora 2.500)");
  });

  it("formatearMiles agrupa con punto cada tres cifras", () => {
    expect(formatearMiles(0)).toBe("0");
    expect(formatearMiles(999)).toBe("999");
    expect(formatearMiles(1000)).toBe("1.000");
    expect(formatearMiles(1234567)).toBe("1.234.567");
  });
});
