// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Input, type InputProps } from "./Input";

afterEach(cleanup);

/** Ids de aria-describedby como lista. */
function ids(el: HTMLElement): string[] {
  return (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean);
}

/** El id del mensaje: el que no es externo y apunta a un elemento con ese texto. */
function idDelMensaje(el: HTMLElement, texto: string): string {
  const id = ids(el).find((i) => document.getElementById(i)?.textContent === texto);
  expect(id, `aria-describedby debe apuntar a un elemento con texto «${texto}»`).toBeTruthy();
  return id as string;
}

// Test 5: todo se ejecuta con <input> y con <textarea> (multiline).
describe.each([
  { variante: "input", multiline: false, tag: "INPUT" },
  { variante: "textarea", multiline: true, tag: "TEXTAREA" },
])("Input ($variante): asociación accesible del mensaje (JOS-203)", ({ multiline, tag }) => {
  function Campo(props: Partial<InputProps>) {
    return <Input label="Campo" multiline={multiline} {...props} />;
  }
  const campo = () => {
    const el = screen.getByLabelText("Campo");
    expect(el.tagName).toBe(tag);
    return el;
  };

  it("1. con helper: aria-describedby apunta a la ayuda y no hay aria-invalid", () => {
    render(<Campo helper="Mínimo 8 caracteres." />);
    const el = campo();
    expect(ids(el)).toHaveLength(1);
    idDelMensaje(el, "Mínimo 8 caracteres.");
    expect(el.hasAttribute("aria-invalid")).toBe(false);
  });

  it("2. con error: aria-describedby apunta al error y aria-invalid=true; con error y helper solo se ve el error", () => {
    render(<Campo error="Email no válido" helper="Ayuda" />);
    const el = campo();
    expect(ids(el)).toHaveLength(1);
    idDelMensaje(el, "Email no válido");
    expect(el.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("Ayuda")).toBeNull();
  });

  it("3. sin mensaje: ni aria-describedby ni aria-invalid", () => {
    render(<Campo />);
    const el = campo();
    expect(el.hasAttribute("aria-describedby")).toBe(false);
    expect(el.hasAttribute("aria-invalid")).toBe(false);
  });

  it("4. aria-describedby externo: se combina con el mensaje y se conserva sin mensaje", () => {
    const { rerender } = render(<Campo aria-describedby="externo" helper="Ayuda" />);
    let el = campo();
    expect(ids(el)).toContain("externo");
    idDelMensaje(el, "Ayuda");
    expect(ids(el)).toHaveLength(2);

    rerender(<Campo aria-describedby="externo" />);
    el = campo();
    expect(el.getAttribute("aria-describedby")).toBe("externo");
  });

  it("4b. aria-invalid externo: se respeta sin error y cede ante un error local", () => {
    const { rerender } = render(<Campo aria-invalid="true" />);
    expect(campo().getAttribute("aria-invalid")).toBe("true");

    rerender(<Campo aria-invalid={false} error="Obligatorio" />);
    expect(campo().getAttribute("aria-invalid")).toBe("true");
  });

  it("4c. transiciones con rerender y aria-describedby externo fijo", () => {
    const { rerender } = render(<Campo aria-describedby="externo" helper="Ayuda" />);
    let el = campo();
    const idAyuda = idDelMensaje(el, "Ayuda");
    expect(el.hasAttribute("aria-invalid")).toBe(false);

    // De ayuda a error.
    rerender(<Campo aria-describedby="externo" helper="Ayuda" error="Obligatorio" />);
    el = campo();
    expect(ids(el)).toContain("externo");
    idDelMensaje(el, "Obligatorio");
    expect(ids(el)).toHaveLength(2);
    expect(el.getAttribute("aria-invalid")).toBe("true");

    // De error a sin mensaje.
    rerender(<Campo aria-describedby="externo" />);
    el = campo();
    expect(el.getAttribute("aria-describedby")).toBe("externo");
    expect(ids(el)).not.toContain(idAyuda);
    expect(el.hasAttribute("aria-invalid")).toBe(false);
  });

  it("4d. con id público, el id del mensaje no deriva de él", () => {
    render(<Campo id="campo" helper="Ayuda" />);
    const el = campo();
    expect(el.id).toBe("campo");
    expect(ids(el)).not.toContain("campo-msg");
    const id = idDelMensaje(el, "Ayuda");
    expect(document.getElementById(id)).not.toBeNull();
  });

  it("6. colores: la ayuda en neutral-600 y el error en error-text-strong", () => {
    const { rerender } = render(<Campo helper="Ayuda" />);
    expect(screen.getByText("Ayuda").getAttribute("style")).toContain("var(--color-neutral-600)");

    rerender(<Campo error="Obligatorio" />);
    expect(screen.getByText("Obligatorio").getAttribute("style")).toContain("var(--color-error-text-strong)");
  });
});
