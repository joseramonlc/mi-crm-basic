/**
 * Bytes aproximados de un documento (serialización JSON en UTF-8). Basta para DIMENSIONAR
 * un peor caso o un presupuesto; la cifra AUTORITATIVA la da `getTransactionMetrics()`.
 *
 * Vivía en `gateBorrado.ts` (JOS-80); se movió aquí en JOS-81 para reutilizarlo en la guarda
 * de la resiembra de `seed.ts` (estimación de los bytes que escribirá la fixture).
 */
export function bytesDoc(doc: unknown): number {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}
