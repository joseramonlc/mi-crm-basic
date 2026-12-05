import { LONGITUD_MAX_NOTAS } from "../../convex/lib/validacion";

/*
 * Tope de `notas` en la UI (JOS-74). La cifra vive en el servidor
 * (convex/lib/validacion.ts, JOS-21) y aquí solo se reexporta: la UI no la
 * duplica. Alta y edición del prospecto usan `maxLength` con este valor.
 */
export { LONGITUD_MAX_NOTAS };

/** A partir de aquí (90 % del tope) se muestra el contador bajo el campo. */
export const UMBRAL_AVISO_NOTAS = Math.floor(LONGITUD_MAX_NOTAS * 0.9);

/**
 * Punto cada tres cifras, a mano: `toLocaleString("es-ES")` no agrupa los
 * números de 4 cifras (`(1850).toLocaleString("es-ES")` → "1850").
 */
export function formatearMiles(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * Contador «1.850 / 2.000 caracteres», o `undefined` por debajo del umbral.
 * Recibe la longitud BRUTA (`notas.length`): es lo que mide `maxLength`, así
 * que el contador llega a «2.000 / 2.000» justo cuando el navegador para.
 */
export function textoContadorNotas(n: number): string | undefined {
  if (n < UMBRAL_AVISO_NOTAS) return undefined;
  return `${formatearMiles(n)} / ${formatearMiles(LONGITUD_MAX_NOTAS)} caracteres`;
}

/** Error inline cuando el servidor rechaza `notas` (VALIDATION_ERROR, field "notas"). */
export const ERROR_NOTAS_LARGAS = `Las notas no pueden superar ${formatearMiles(LONGITUD_MAX_NOTAS)} caracteres`;

/**
 * Error con el recuento, para notas antiguas por encima del tope en la edición:
 * sustituye al contador en `Input`, así que tiene que decir cuánto sobra.
 */
export function textoErrorNotasLargas(n: number): string {
  return `${ERROR_NOTAS_LARGAS} (ahora ${formatearMiles(n)})`;
}
