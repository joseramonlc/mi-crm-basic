# Plan · JOS-74 — Tope de `notas` en la UI (alta y edición del prospecto)

**Proyecto:** CRM-MVP · **Prioridad:** High
**Alcance:** SOLO frontend: formulario «Nuevo prospecto» y formulario de edición de la Ficha. **Sin cambios en `convex/` (ni esquema, ni índices, ni mutaciones) ni en componentes compartidos (`src/components/ui/`).**
**Rama:** `fix/jos-74-tope-notas-ui` (validada con `validar-rama-pr.sh`)
**Base:** `main` `8358c95`

## 0. Decisiones del CEO (2026-12-05), tras el escalado de la 1ª auditoría del plan

La primera auditoría del plan agotó las 3 rondas y se escaló. Copia de esa versión: `mini-fabrica/salidas/JOS-74-plan-escalado-20261205.md`. El CEO decidió:

1. **Se usa `maxLength`, como dice la issue.** Se descarta la validación en vivo sin truncado que se propuso en la ronda 2. Se acepta como caso marginal conocido que `maxLength` mide el valor bruto y el servidor mide tras el trim. Así, un pegado con blancos en los bordes puede perder unos caracteres de la cola, aunque recortado cupiera. La UI nunca deja pasar algo que el servidor rechace. **Este punto está decidido. No es un hallazgo a reabrir.**
2. **La accesibilidad de los mensajes de `Input` va en una issue aparte: [JOS-203](https://linear.app/jose-lumbreras/issue/JOS-203).** Cubre el contraste del texto de ayuda (2,34:1) y del error (4,41:1), que no llega a 4,5:1 en ningún formulario del CRM, y también la asociación `aria-describedby`/`aria-invalid` y un posible `aria-live`. JOS-74 usa `Input` tal como está. Es un problema que ya existe, no lo introduce esta issue. **No es un hallazgo a reabrir en JOS-74.**

Se conservan las correcciones válidas de la 1ª auditoría: la comparación normalizada de notas antiguas y la validación de longitud solo cuando el patch lleva `notas`.

## 1. Punto de partida (verificado en el código)

Por decisión del usuario del 2026-07-27, los puntos 1, 2 y 4 de la issue (servidor) se hicieron dentro de JOS-21 y **ya están en `main`**:
- `LONGITUD_MAX_NOTAS = 2000` y `notasOpcional()` en `convex/lib/validacion.ts:45-54`: hace trim, mide después y lanza `VALIDATION_ERROR` con `field: "notas"`.
- Se aplica en `crear` (`convex/prospectos.ts:292`) y en `actualizar` (`convex/prospectos.ts:382`).
- Tests de servidor en `convex/prospectos.test.ts:778-795`.
- `MAX_PIPELINE` ya está en 200.

**Queda el punto 3 (UI):**
- `src/app/(app)/prospectos/nuevo/page.tsx:204-211`: textarea «Nota inicial», sin `maxLength`.
- `src/app/(app)/prospectos/[id]/EdicionDatos.tsx:215`: textarea «Notas», sin `maxLength`.
- En ambos, `ERROR_SERVIDOR` (`nuevo/page.tsx:38`, `EdicionDatos.tsx:51`) no mapea `notas`. Si el servidor rechaza las notas, se ve `BANNER_ERROR_RED`, el banner de error de red, que es engañoso.

Precedente: «Qué ocurrió» usa `maxLength` en `interacciones/nueva/page.tsx:284` y `.../editar/page.tsx:234`, con test del atributo en `interacciones/nueva/page.test.tsx:109`. El frontend ya importa de `convex/lib` (`src/app/(app)/prospectos/textos.ts:1`; `EdicionDatos.tsx:3` importa `EMAIL_RE` de `convex/lib/validacion`).

## 2. Cambios

### 2.1 `src/lib/notas.ts` (nuevo)
- Reexporta `LONGITUD_MAX_NOTAS` desde `convex/lib/validacion`. Es la fuente única: la UI no duplica la cifra.
- `UMBRAL_AVISO_NOTAS = Math.floor(LONGITUD_MAX_NOTAS * 0.9)` (hoy 1.800).
- `formatearMiles(n)`: pone un punto cada tres cifras, a mano. No se usa `toLocaleString("es-ES")` porque no agrupa los números de 4 cifras (comprobado: `(1850).toLocaleString("es-ES")` → `"1850"`).
- `textoContadorNotas(n): string | undefined` → `undefined` si `n < UMBRAL_AVISO_NOTAS`; si no, `"1.850 / 2.000 caracteres"`. Quien la llama le pasa `notas.length`, el valor bruto. Es lo mismo que mide `maxLength`, así que el contador llega exactamente a «2.000 / 2.000» cuando el navegador deja de admitir texto.
- `ERROR_NOTAS_LARGAS = "Las notas no pueden superar 2.000 caracteres"`, para el mapeo del error de servidor.
- `textoErrorNotasLargas(n)` → `"Las notas no pueden superar 2.000 caracteres (ahora 2.500)"`. Solo se usa para las notas antiguas de la edición (2.3): el error sustituye al helper en `Input` (`Input.tsx:104-108`), y quien recorta necesita saber cuánto le sobra.

### 2.2 `src/app/(app)/prospectos/nuevo/page.tsx`
- Textarea de notas: `maxLength={LONGITUD_MAX_NOTAS}`, `helper={textoContadorNotas(notas.length)}` y `error={errores.notas}`.
- `Campo` admite `"notas"`. En `ERROR_SERVIDOR`: `notas: { campo: "notas", texto: ERROR_NOTAS_LARGAS }`.
- `onChange` de notas llama a `limpiarError("notas")`.
- No hay validación de longitud en cliente: con `maxLength`, `notas.trim().length ≤ notas.length ≤ 2.000`, así que el alta no puede superar el tope del servidor. El mapeo del error de servidor queda como última defensa.

### 2.3 `src/app/(app)/prospectos/[id]/EdicionDatos.tsx`
- Los mismos cambios que en 2.2: `maxLength`, `helper`, `error`, `Campo`, `ERROR_SERVIDOR` y `limpiarError`.
- **Notas antiguas por encima del tope.** `maxLength` no recorta un valor inicial más largo, solo impide que crezca. El usuario puede borrar, pero si no recorta lo suficiente, el servidor lo rechazaría. Por eso:
  - **Comparación normalizada (corrección de la 1ª auditoría).** Hoy `calcularPatch` compara `notas.trim() !== inicial.notas` (`EdicionDatos.tsx:134`), con `inicial.notas` sin trim (`:77`). Una nota antigua con blancos en los bordes entraría siempre en el patch aunque no se toque. Pasa a ser `notas.trim() !== inicial.notas.trim()`.
  - **Validación solo si el patch lleva `notas` (corrección de la 1ª auditoría).** Hoy `validar()` va antes de `calcularPatch()` (`:145-146`). `manejarEnvio` pasa a calcular el patch primero y llama a `validar(patch)`. `validar` añade `errores.notas = textoErrorNotasLargas(patch.notas.length)` solo si `patch.notas !== undefined && patch.notas.length > LONGITUD_MAX_NOTAS`. `patch.notas` ya va con trim, así que mide lo mismo que el servidor. Si hay error, no se llama a `onGuardar`. Nombre y email se validan igual que hoy. El corte por patch vacío (D2) sigue como hasta ahora.
  - Resultado: si se edita otro campo y la nota antigua no se toca, se guarda. Si se toca y sigue por encima del tope, aparece el error con el recuento y no se envía. Si se recorta hasta el tope, se guarda.
  - ⚠ No se recorta automáticamente: borrar texto del usuario sin que lo pida es peor que pedirle que lo recorte él.

### 2.4 Lo que NO cambia
- Ni `convex/` ni el esquema. No se migran los datos existentes; la deuda ya consta en la issue.
- `src/components/ui/Input.tsx` no cambia: contraste y ARIA van en JOS-203.
- No se acotan en la UI otros campos (nombre, teléfono, email, cómo se conoció): están fuera del alcance de la issue.
- La vista de lectura (`SeccionNotas`) no cambia.

## 3. Tests

`src/lib/notas.test.ts` (nuevo):
1. `textoContadorNotas(1799)` → `undefined`; `1800` → `"1.800 / 2.000 caracteres"`; `2000` → `"2.000 / 2.000 caracteres"`; `2500` → `"2.500 / 2.000 caracteres"`.
2. `LONGITUD_MAX_NOTAS` de `src/lib/notas` es el mismo valor que el de `convex/lib/validacion`, y `UMBRAL_AVISO_NOTAS === Math.floor(LONGITUD_MAX_NOTAS * 0.9)`.
3. `textoErrorNotasLargas(2500)` → `"Las notas no pueden superar 2.000 caracteres (ahora 2.500)"`; `ERROR_NOTAS_LARGAS` como en 2.1.

`src/app/(app)/prospectos/nuevo/page.test.tsx`:
4. El textarea «Nota inicial» tiene `maxlength="2000"`.
5. Sin contador con texto corto; con 1.800 caracteres aparece «1.800 / 2.000 caracteres».
6. Si `crear` rechaza con `ConvexError({ code: "VALIDATION_ERROR", field: "notas" })`, se ve `ERROR_NOTAS_LARGAS` bajo el campo y NO el banner de red.

`src/app/(app)/prospectos/[id]/EdicionDatos.test.tsx`:
7. El textarea «Notas» tiene `maxlength="2000"`.
8. Contador: igual que el 5.
9. Error de servidor `field: "notas"` → inline, no banner (igual que el 6).
10. **Nota antigua de 2.500 caracteres, notas sin tocar y nombre cambiado:** `onGuardar` se llama una vez con un patch solo de `nombre`, sin `notas`, y no aparece error de notas.
11. **Igual que el 10, con la nota antigua `" " + "a".repeat(2500) + " "`:** el patch sigue sin `notas`. Falla si se compara sin trim.
12. **Nota antigua de 2.500 caracteres, modificada pero aún > 2.000:** se ve `textoErrorNotasLargas(n)` con la longitud enviada y `onGuardar` NO se llama.
13. **Nota antigua de 2.500 caracteres recortada a 2.000:** `onGuardar` se llama una vez con `notas` de 2.000 caracteres, sin error.

Los tests existentes deben seguir pasando. Si alguno depende del orden validar/patch o cuenta los mensajes de ayuda, se ajusta lo mínimo.

## 4. Gates y criterio de cierre
`gates.sh JOS-74`: lint, unit y build en PASS.

Criterio del punto 3 de la issue:
- El usuario no descubre el tope por un error del servidor: hay `maxLength` y un contador desde 1.800 (tests 4, 5, 7 y 8).
- Si el servidor lo rechaza igualmente, el mensaje es claro y aparece junto al campo (tests 6 y 9).
- Una nota antigua por encima del tope no impide editar otros campos, y si se toca se explica cuánto sobra (tests 10 a 13).

## 5. Riesgos y preguntas para el auditor
1. **`maxLength` frente al trim del servidor:** decidido por el CEO (§0.1). Es conservador: el cliente nunca envía más de lo que el servidor admite.
2. **Saltos de línea y unidades:** el `maxlength` del textarea y el `.length` de React y del servidor cuentan unidades UTF-16 sobre el valor con `\n`. Si un navegador divergiera, la defensa es el mapeo del error de servidor (tests 6 y 9).
3. **Umbral del aviso** (90 %): ⚠ es una decisión de lo que ve el usuario. Descartadas: contador siempre visible (ruido en un campo opcional) y sin aviso (el navegador dejaría de admitir texto sin explicación).
4. **Importar `convex/lib/validacion` en cliente:** ya se hace hoy (`EdicionDatos.tsx:3`). El build lo confirma.
