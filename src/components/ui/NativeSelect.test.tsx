// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NativeSelect } from "./NativeSelect";

afterEach(cleanup);

const OPCIONES = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "phone", label: "Llamada" },
];

function Arnes({ onChange }: { onChange?: (v: string) => void }) {
  const [valor, setValor] = React.useState<string>("");
  return (
    <NativeSelect
      label="Canal de contacto preferido"
      options={OPCIONES}
      value={valor}
      placeholder="Selecciona un canal"
      onChange={(v) => {
        setValor(v);
        onChange?.(v);
      }}
    />
  );
}

describe("NativeSelect (select nativo, JOS-15)", () => {
  it("renderiza un <select> NATIVO con placeholder deshabilitado seleccionado por defecto", () => {
    render(<Arnes />);
    const select = screen.getByRole("combobox", { name: "Canal de contacto preferido" }) as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("");
    const placeholder = screen.getByRole("option", { name: "Selecciona un canal" }) as HTMLOptionElement;
    expect(placeholder.disabled).toBe(true);
  });

  it("cambiar la opción notifica el value de la API, no la etiqueta", () => {
    const onChange = vi.fn();
    render(<Arnes onChange={onChange} />);
    const select = screen.getByRole("combobox") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "phone" } });
    expect(onChange).toHaveBeenCalledWith("phone");
    expect(select.value).toBe("phone");
  });

  it("error inline visible bajo el campo", () => {
    render(<NativeSelect label="Canal" options={OPCIONES} value="" error="Elige un canal de contacto" />);
    expect(screen.getByText("Elige un canal de contacto")).toBeDefined();
  });
});

describe("NativeSelect: asociación accesible del error (JOS-203)", () => {
  const ids = (el: HTMLElement) => (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
  const select = () => screen.getByRole("combobox", { name: "Canal" });

  it("7. con error: aria-describedby hacia el error y aria-invalid=true; sin error, ninguno", () => {
    const { rerender } = render(<NativeSelect label="Canal" options={OPCIONES} value="" error="Elige un canal" />);
    const id = ids(select()).find((i) => document.getElementById(i)?.textContent === "Elige un canal");
    expect(id).toBeTruthy();
    expect(select().getAttribute("aria-invalid")).toBe("true");

    rerender(<NativeSelect label="Canal" options={OPCIONES} value="" />);
    expect(select().hasAttribute("aria-describedby")).toBe(false);
    expect(select().hasAttribute("aria-invalid")).toBe(false);
  });

  it("7. aria-describedby externo se conserva, con error y tras quitarlo (rerender)", () => {
    const { rerender } = render(
      <NativeSelect label="Canal" options={OPCIONES} value="" aria-describedby="externo" error="Elige un canal" />,
    );
    expect(ids(select())).toContain("externo");
    expect(ids(select())).toHaveLength(2);
    expect(ids(select()).some((i) => document.getElementById(i)?.textContent === "Elige un canal")).toBe(true);
    expect(select().getAttribute("aria-invalid")).toBe("true");

    rerender(<NativeSelect label="Canal" options={OPCIONES} value="" aria-describedby="externo" />);
    expect(select().getAttribute("aria-describedby")).toBe("externo");
    expect(select().hasAttribute("aria-invalid")).toBe(false);
  });

  it("7. aria-invalid externo: se respeta sin error y cede ante un error local", () => {
    const { rerender } = render(<NativeSelect label="Canal" options={OPCIONES} value="" aria-invalid="true" />);
    expect(select().getAttribute("aria-invalid")).toBe("true");

    rerender(<NativeSelect label="Canal" options={OPCIONES} value="" aria-invalid={false} error="Elige un canal" />);
    expect(select().getAttribute("aria-invalid")).toBe("true");
  });

  it("7. con id público, el id del error no deriva de él", () => {
    render(<NativeSelect id="canal" label="Canal" options={OPCIONES} value="" error="Elige un canal" />);
    expect(ids(select())).not.toContain("canal-msg");
  });

  it("8. el error usa --color-error-text-strong", () => {
    render(<NativeSelect label="Canal" options={OPCIONES} value="" error="Elige un canal" />);
    expect(screen.getByText("Elige un canal").getAttribute("style")).toContain("var(--color-error-text-strong)");
  });
});
