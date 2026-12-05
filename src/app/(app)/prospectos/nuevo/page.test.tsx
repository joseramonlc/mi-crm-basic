// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConvexError } from "convex/values";
import {
  BANNER_ERROR_RED,
  ERROR_EMAIL_FORMATO,
  ERROR_NOMBRE_OBLIGATORIO,
} from "./textos";
import { ERROR_NOTAS_LARGAS } from "@/lib/notas";
import NuevoProspectoPage from "./page";

// Sin proveedor Convex real (estrategia de JOS-22): se mockean useMutation y
// el router, y se inspeccionan el payload y las navegaciones.
const { mutateMock, pushMock, replaceMock } = vi.hoisted(() => ({
  mutateMock: vi.fn(),
  pushMock: vi.fn(),
  replaceMock: vi.fn(),
}));

vi.mock("convex/react", () => ({ useMutation: () => mutateMock }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock, replace: replaceMock }) }));

beforeEach(() => {
  mutateMock.mockReset();
  pushMock.mockReset();
  replaceMock.mockReset();
});

afterEach(cleanup);

function boton(): HTMLButtonElement {
  return screen.getByRole("button", { name: /Guardar prospecto|Guardando/ }) as HTMLButtonElement;
}

/** Rellena los 3 obligatorios con valores válidos. */
function rellenarObligatorios() {
  fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Ana Pérez" } });
  fireEvent.change(screen.getByLabelText("Canal de contacto preferido"), { target: { value: "whatsapp" } });
  fireEvent.change(screen.getByLabelText("Cómo se le conoció"), { target: { value: "Evento" } });
}

describe("estados y validación en cliente (JOS-15)", () => {
  it("el campo Nombre recibe el foco automáticamente al abrir", () => {
    render(<NuevoProspectoPage />);
    expect(document.activeElement).toBe(screen.getByLabelText("Nombre"));
  });

  it("los dos selects son elementos <select> NATIVOS (rev. 2, bloqueo 1)", () => {
    render(<NuevoProspectoPage />);
    expect((screen.getByLabelText("Canal de contacto preferido") as HTMLElement).tagName).toBe("SELECT");
    expect((screen.getByLabelText("Cómo se le conoció") as HTMLElement).tagName).toBe("SELECT");
  });

  it("Guardar está deshabilitado hasta completar los 3 obligatorios (estados de JOS-60)", () => {
    render(<NuevoProspectoPage />);
    expect(boton().disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Ana Pérez" } });
    expect(boton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Canal de contacto preferido"), { target: { value: "whatsapp" } });
    expect(boton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Cómo se le conoció"), { target: { value: "Evento" } });
    expect(boton().disabled).toBe(false);
  });

  it("nombre vacío al perder el foco muestra el error inline (letra de JOS-15)", () => {
    render(<NuevoProspectoPage />);
    fireEvent.blur(screen.getByLabelText("Nombre"));
    expect(screen.getByText(ERROR_NOMBRE_OBLIGATORIO)).toBeDefined();

    // Escribir limpia el error.
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Ana" } });
    expect(screen.queryByText(ERROR_NOMBRE_OBLIGATORIO)).toBeNull();
  });

  it("email con formato inválido bloquea el envío con error inline y no llama a la API", () => {
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "no-es-email" } });
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    expect(screen.getByText(ERROR_EMAIL_FORMATO)).toBeDefined();
    expect(mutateMock).not.toHaveBeenCalled();
  });
});

describe("guardado (JOS-15)", () => {
  it("envía el payload exacto (trims, opcionales vacíos OMITIDOS) y navega a la ficha con push", async () => {
    mutateMock.mockResolvedValue({ id: "p42", nombre: "Ana Pérez" });
    render(<NuevoProspectoPage />);

    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "  Ana Pérez  " } });
    fireEvent.change(screen.getByLabelText("Canal de contacto preferido"), { target: { value: "phone" } });
    fireEvent.change(screen.getByLabelText("Cómo se le conoció"), { target: { value: "Referido" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: " ana@ejemplo.com " } });
    fireEvent.change(screen.getByLabelText("Teléfono"), { target: { value: "   " } });
    fireEvent.change(screen.getByLabelText("Nota inicial"), { target: { value: "  " } });
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/prospectos/p42"));
    expect(mutateMock).toHaveBeenCalledTimes(1);
    // Igualdad estricta del payload: los opcionales vacíos NO viajan, pero
    // `prioridad` SÍ viaja siempre (B1 de JOS-51), con el defecto "medium".
    expect(mutateMock.mock.calls[0][0]).toEqual({
      nombre: "Ana Pérez",
      comoSeConocio: "Referido",
      canalContactoPreferido: "phone",
      prioridad: "medium",
      email: "ana@ejemplo.com",
    });
  });

  it("VALIDATION_ERROR del servidor con field se mapea inline y conserva los datos", async () => {
    mutateMock.mockRejectedValue(new ConvexError({ code: "VALIDATION_ERROR", field: "email", message: "Email no válido" }));
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@ejemplo.com" } });
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    await waitFor(() => expect(screen.getByText(ERROR_EMAIL_FORMATO)).toBeDefined());
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("Ana Pérez");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("ana@ejemplo.com");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("error de red: banner claro, datos intactos y botón re-habilitado", async () => {
    mutateMock.mockRejectedValue(new Error("fetch failed"));
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(BANNER_ERROR_RED));
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("Ana Pérez");
    expect(boton().disabled).toBe(false);
    expect(boton().textContent).toContain("Guardar prospecto");
  });

  it("sin doble envío: durante el guardado el botón queda deshabilitado con 'Guardando…'", async () => {
    let resolver: (v: { id: string }) => void = () => {};
    mutateMock.mockImplementation(() => new Promise((r) => (resolver = r)));
    render(<NuevoProspectoPage />);
    rellenarObligatorios();

    const form = boton().closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    await waitFor(() => expect(boton().disabled).toBe(true));
    expect(boton().textContent).toContain("Guardando…");

    fireEvent.submit(form);
    expect(mutateMock).toHaveBeenCalledTimes(1);

    resolver({ id: "p1" });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/prospectos/p1"));
  });

  it("dos submits SÍNCRONOS en la misma tarea ejecutan UNA sola mutación (guarda useRef)", async () => {
    // Reproduce el bloqueo 2 del NO-GO: sin flush entre eventos, el estado
    // `guardando` aún es false en el segundo submit; solo el ref lo corta.
    let resolver: (v: { id: string }) => void = () => {};
    mutateMock.mockImplementation(() => new Promise((r) => (resolver = r)));
    render(<NuevoProspectoPage />);
    rellenarObligatorios();

    const form = boton().closest("form") as HTMLFormElement;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(mutateMock).toHaveBeenCalledTimes(1);

    resolver({ id: "p9" });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/prospectos/p9"));
  });
});

describe("selector de prioridad (JOS-51)", () => {
  it("es un radiogroup de 3 botones (no un <select>), con 'Media' preseleccionada", () => {
    render(<NuevoProspectoPage />);
    const grupo = screen.getByRole("radiogroup", { name: "Prioridad" });
    expect(grupo.tagName).not.toBe("SELECT");
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual(["Alta", "Media", "Baja"]);
    expect(screen.getByRole("radio", { name: "Media" }).getAttribute("aria-checked")).toBe("true");
  });

  it("aparece ANTES del campo 'Nota inicial' (posición de la issue)", () => {
    render(<NuevoProspectoPage />);
    const grupo = screen.getByRole("radiogroup", { name: "Prioridad" });
    const nota = screen.getByLabelText("Nota inicial");
    // Node.DOCUMENT_POSITION_FOLLOWING: `nota` va DESPUÉS de `grupo` en el DOM.
    expect(grupo.compareDocumentPosition(nota) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("no es obligatoria: sin tocarla, Guardar se habilita solo con los 3 obligatorios", () => {
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    expect(boton().disabled).toBe(false);
  });

  it("elegir 'Alta' envía prioridad 'high'", async () => {
    mutateMock.mockResolvedValue({ id: "pA", nombre: "Ana Pérez" });
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    fireEvent.click(screen.getByRole("radio", { name: "Alta" }));
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/prospectos/pA"));
    expect(mutateMock.mock.calls[0][0]).toMatchObject({ prioridad: "high" });
  });

  it("elegir 'Baja' envía prioridad 'low'", async () => {
    mutateMock.mockResolvedValue({ id: "pB", nombre: "Ana Pérez" });
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    fireEvent.click(screen.getByRole("radio", { name: "Baja" }));
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/prospectos/pB"));
    expect(mutateMock.mock.calls[0][0]).toMatchObject({ prioridad: "low" });
  });
});

describe("tope de notas (JOS-74)", () => {
  it("el textarea «Nota inicial» tiene maxlength=2000", () => {
    render(<NuevoProspectoPage />);
    expect(screen.getByLabelText("Nota inicial").getAttribute("maxlength")).toBe("2000");
  });

  it("sin contador con texto corto; con 1.800 caracteres aparece el contador", () => {
    render(<NuevoProspectoPage />);
    const nota = screen.getByLabelText("Nota inicial");
    fireEvent.change(nota, { target: { value: "Nota corta" } });
    expect(screen.queryByText(/caracteres$/)).toBeNull();
    fireEvent.change(nota, { target: { value: "a".repeat(1800) } });
    expect(screen.getByText("1.800 / 2.000 caracteres")).toBeDefined();
  });

  it("VALIDATION_ERROR del servidor en notas → error inline bajo el campo, sin banner de red", async () => {
    mutateMock.mockRejectedValue(new ConvexError({ code: "VALIDATION_ERROR", field: "notas", message: "notas demasiado largas" }));
    render(<NuevoProspectoPage />);
    rellenarObligatorios();
    fireEvent.change(screen.getByLabelText("Nota inicial"), { target: { value: "Una nota" } });
    fireEvent.submit(boton().closest("form") as HTMLFormElement);

    await waitFor(() => expect(screen.getByText(ERROR_NOTAS_LARGAS)).toBeDefined());
    expect(screen.queryByText(BANNER_ERROR_RED)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pushMock).not.toHaveBeenCalled();
  });
});

describe("cancelar determinista (rev. 2, bloqueo 2)", () => {
  it("URL directa (montaje limpio): cancelar hace replace a /actividad", () => {
    render(<NuevoProspectoPage />);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar y volver" }));
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledWith("/actividad");
  });

  it("entrada interna (historial previo): mismo destino, sin consultar el historial", () => {
    window.history.pushState({}, "", "/actividad");
    window.history.pushState({}, "", "/prospectos/nuevo");
    render(<NuevoProspectoPage />);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar y volver" }));
    expect(replaceMock).toHaveBeenCalledWith("/actividad");
    expect(pushMock).not.toHaveBeenCalled();
  });
});
