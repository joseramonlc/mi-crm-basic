# Plan · JOS-203 — Accesibilidad de los mensajes de campo: contraste y asociación con el campo

**Proyecto:** CRM-MVP · **Prioridad:** Medium
**Alcance:** SOLO frontend, en los componentes de formulario `src/components/ui/Input.tsx` y `src/components/ui/NativeSelect.tsx` (color y ARIA), `src/components/ui/PillSelect.tsx` (solo el color del error), más un token nuevo en `src/styles/tokens/colors.css`. **Sin cambios en `convex/`, ni en la lógica de auth/Clerk, ni en dependencias.** Ningún fichero de `src/app/(auth)/` se edita, pero sus pantallas usan `Input` y heredan el cambio (ver 2.6).
**Rama:** `fix/jos-203-accesibilidad-mensajes-input` (validada con `validar-rama-pr.sh`)
**Base:** `main` `8358c95`
**Origen:** auditoría del plan de JOS-74, que el CEO sacó a esta issue el 2026-12-05. JOS-74 (PR #29, sin fusionar) añade a las notas un `helper` con contador que usará estos mismos estilos. Esta rama no toca ningún fichero de JOS-74.

## 1. Punto de partida (verificado en el código)

**Contraste**, calculado con la fórmula WCAG 2.x. Los mensajes van a 12 px, texto normal, así que hacen falta 4,5:1:

| Texto | Color hoy | Blanco `#FFF` (card) | `#F8FAFC` (sunken) | `#F1F5F9` (app) |
|---|---|---|---|---|
| Ayuda de `Input` (`Input.tsx:107`) | `--color-neutral-400` `#94A3B8` | 2,56 ✗ | 2,45 ✗ | 2,34 ✗ |
| Error de `Input` (`:105`), `NativeSelect` (`:119`) y `PillSelect` (`:135`) | `--color-error-text` `#DC2626` | 4,83 ✓ | 4,62 ✓ | **4,41 ✗** |

Las superficies son `--surface-app` (`colors.css:62`), que es el fondo del body (`globals.css:21`) y el de los formularios de alta e interacción, y `--surface-card`/`--surface-sunken` (`:63-64`).

**Asociación con el campo:**
- `Input` (`Input.tsx:104-108`): el `<span>` del mensaje no tiene `id`. Ni el `<input>` ni el `<textarea>` tienen `aria-describedby` ni `aria-invalid` propios. `{...rest}` se aplica después de los props propios (`:78` en textarea, `:95` en input), así que lo que llegue en `rest` pisa lo nuestro.
- Los tipos públicos de `Input` (`Input.tsx:3`) y `NativeSelect` (`NativeSelect.tsx:8`) heredan los atributos HTML, así que **hoy aceptan `aria-invalid` y `aria-describedby` del consumidor y los propagan al DOM** vía `rest`. Hoy ningún consumidor de `src` los pasa (grep), pero el contrato existe y hay que respetarlo.
- `NativeSelect` (`NativeSelect.tsx:119`): el mismo problema. El error no tiene `id` y el `<select>` (`:57`) no tiene `aria-describedby`/`aria-invalid`. `{...rest}` está en `:86`.
- `PillSelect` ya lo resuelve (`PillSelect.tsx:84`: `aria-describedby={error ? `${groupId}-error` : undefined}`). Es el patrón de referencia y no se toca, salvo el color (2.1).

## 2. Cambios

### 2.1 Colores (`src/styles/tokens/colors.css`)
- Token nuevo: `--color-error-text-strong: #B91C1C` (rojo 700 de la misma escala que `#DC2626`). Contraste: 6,47 sobre blanco, 6,18 sobre sunken y **5,91 sobre app**.
- Se usa en los mensajes de error **de campo** de los tres componentes de formulario: `Input.tsx:105`, `NativeSelect.tsx:119` y `PillSelect.tsx:135`. Así los errores bajo un campo se ven igual en todos. El icono «!» de `Input` (`:99`, `aria-hidden`) se queda con `--color-error-text`: es un elemento gráfico (umbral 3:1) y lo cumple.
- ⚠ **No se cambia `--color-error-text`.** Lo usan además iconos de las páginas de error, botones de borrar, banners y mensajes de las páginas de auth (`(auth)/registro/page.tsx:96,132`). Cambiarlo alteraría muchas pantallas que no son mensajes de campo y que la issue no pide revisar. Descartado: oscurecer el token global.
- **Ayuda de `Input`**: pasa de `--color-neutral-400` a `--color-neutral-600` (`#475569`). Contraste: 7,58 / 7,24 / **6,92**. ⚠ Es un cambio de lo que ve el usuario: la ayuda se verá más oscura en todos los formularios. Descartado: `--color-neutral-500` (`#64748B`), que da 4,34 sobre app y no llega.
- Los placeholders y los chevrons de los select (`neutral-400`) no se tocan. No son mensajes, y los placeholders tienen sus propios criterios; queda fuera del alcance de la issue.

### 2.2 `Input.tsx`: asociación accesible
- ID del mensaje: `const mensajeId = \`${generatedId}-msg\``, a partir del `useId()` que el componente ya tiene (`Input.tsx:32`), no del `id` público. Así no puede chocar con un `id` del consumidor que ya termine en `-msg`. El `<span>` del mensaje, sea error o ayuda, recibe `id={mensajeId}`.
- Se extraen `"aria-describedby": describedByExterno` y `"aria-invalid": invalidExterno` de las props **antes** de construir `rest`. Así ninguno de los dos se pierde ni se pisa.
- `describedBy = [describedByExterno, hayMensaje ? mensajeId : undefined].filter(Boolean).join(" ") || undefined`.
- `invalid = error ? true : invalidExterno`. Prioridades: si hay `error` local, el campo es inválido (`true`) pase lo que pase el consumidor; si no hay `error`, se respeta tal cual el `aria-invalid` del consumidor (por ejemplo, un formulario que pinta el error fuera del componente). Si no hay ninguno, el atributo no aparece.
- Al `<input>` y al `<textarea>` se les pasa `aria-describedby={describedBy}` y `aria-invalid={invalid}`. Se pasan **después** de `{...rest}`; como los dos ya salieron de `rest`, el orden solo importa para que nada más los anule.
- No cambia nada visual aparte del color (2.1). El comportamiento «el error sustituye a la ayuda» se mantiene.

### 2.3 `NativeSelect.tsx`: la misma asociación (⚠ ampliación pequeña)
- La issue nombra `Input`, pero `NativeSelect` tiene el mismo defecto y su error se ve justo al lado de los de `Input` en los mismos formularios. Corregir uno solo dejaría los formularios a medias.
- El mismo patrón que en 2.2: `id` en el `<span>` del error (`${generatedId}-msg`, del `useId()` de `NativeSelect.tsx:42`, por el mismo motivo que en 2.2); se extraen de las props `aria-describedby` y `aria-invalid` externos; el `<select>` recibe el `aria-describedby` combinado y `aria-invalid={error ? true : invalidExterno}`, después de `{...rest}`. `NativeSelect` no tiene ayuda, solo error.

### 2.4 `aria-live` (la issue pedía valorarlo): NO se añade
- Un `aria-live` en el mensaje genérico de `Input` hablaría en cada tecla en los mensajes que cambian mientras se escribe, como el contador de notas de JOS-74. Los errores de estos formularios aparecen al enviar o en el blur, y con `aria-describedby` se leen al volver al campo.
- Si un formulario concreto necesita anunciar algo en vivo, se hará en ese formulario con una región propia que solo hable al cruzar un umbral. Queda fuera de esta issue.
- Límite conocido: en el alta de prospectos, `validar()` (`prospectos/nuevo/page.tsx:87-96`) publica los errores y corta el envío sin mover el foco al primer campo inválido. Con este plan el mensaje se lee al volver al campo, pero el aviso inmediato al enviar no lo da ningún componente. Se comprueba a mano (sección 4) y, si el aviso falta, se abre una issue aparte para gestionarlo en el formulario (foco al primer error o región propia), sin meter el contador de JOS-74 en una región viva genérica.

### 2.5 Lo que NO cambia
- `PillSelect` solo cambia de color: su ARIA ya es correcto.
- `Select.tsx` (dropdown propio) no tiene mensajes de ayuda ni de error.
- No cambian los mensajes de error que no van bajo un campo (banners, `role="alert"` de auth, páginas de error).

### 2.6 Pantallas de auth que heredan el cambio (⚠)
- Registro (`(auth)/registro/page.tsx:157`) y recuperación (`(auth)/recuperar/page.tsx:204`) usan `Input` con `helper="Mínimo 8 caracteres."` en el campo de contraseña. Ninguna pantalla de auth pasa `error`, `aria-invalid` ni `aria-describedby` a `Input` (grep en `src/app/(auth)`).
- Efecto: ese texto se verá en `neutral-600` (de 2,34–2,56:1 a 6,92–7,58:1) y el lector de pantalla lo leerá como descripción del campo de contraseña. No cambia ningún fichero de auth, ni el flujo con Clerk, ni la validación, ni lo que se envía.
- ⚠ Clasificación: **no se considera parada dura**. La parada dura de auth protege la autenticación (Clerk, claves, permisos, sesión); esto es la presentación de un componente compartido. Descartados: (a) excluir las pantallas de auth con una prop de exclusión, que dejaría ahí justo el texto que no cumple contraste; (b) sacar el cambio de la ayuda de esta issue, que la dejaría a medias. Se señala en el PR para la revisión visual del CEO, junto con 5.1.

## 3. Tests

`src/components/ui/Input.test.tsx` (nuevo):
1. Con `helper`: el campo tiene `aria-describedby` con el `id` de un elemento cuyo texto es la ayuda, y no tiene `aria-invalid`.
2. Con `error`: `aria-describedby` apunta al error y el campo tiene `aria-invalid="true"`. Con `error` y `helper` a la vez solo se ve el error, como hoy.
3. Sin mensaje: no hay `aria-describedby` ni `aria-invalid`.
4. Con `aria-describedby="externo"` y con ayuda, el atributo contiene `externo` y el `id` del mensaje. Sin mensaje, solo `externo`.
4b. `aria-invalid` externo: sin `error` y con `aria-invalid="true"` del consumidor, el campo conserva `aria-invalid="true"`; con `error` y `aria-invalid={false}` del consumidor, el campo tiene `aria-invalid="true"` (gana el error local).
4c. Transiciones con `rerender`, con `aria-describedby="externo"` puesto todo el rato: de ayuda a error (la descripción pasa a ser el error y aparece `aria-invalid="true"`), y de error a sin mensaje (desaparecen `aria-invalid` y el `id` del mensaje, y `externo` se mantiene).
4d. Con un `id` público (`id="campo"`), el `id` del mensaje no deriva de él: `aria-describedby` no contiene `campo-msg` y apunta a un elemento que existe y cuyo texto es el mensaje.
5. Los tests 1 a 4d se ejecutan con `<input>` y con `multiline` (`<textarea>`), con `describe.each` o un bucle.
6. El color del mensaje: la ayuda usa `var(--color-neutral-600)` y el error `var(--color-error-text-strong)`. Se comprueba el `style` en línea, que es como pinta hoy el componente.

`src/components/ui/NativeSelect.test.tsx` (ampliado):
7. Con `error`: el `<select>` tiene `aria-describedby` hacia el error y `aria-invalid="true"`. Sin error, no tiene ninguno de los dos. El `aria-describedby` externo se conserva. Las dos prioridades de `aria-invalid` del test 4b también se comprueban en el `<select>`, y la transición de error a sin error con `rerender` (como en 4c).
8. El error usa `var(--color-error-text-strong)`.

`src/components/ui/PillSelect.test.tsx` (ampliado):
9. El error usa `var(--color-error-text-strong)`, y el `aria-describedby` existente sigue igual.

Los tests existentes de los formularios (alta, edición, interacciones) deben seguir pasando. Si alguno busca el error o la ayuda por un selector que cambie, se ajusta lo mínimo. Las consultas por texto o por rol no deberían cambiar.

## 4. Gates y criterio de cierre
`gates.sh JOS-203`: lint, unit y build en PASS.

Criterios:
- La ayuda de `Input` y el error de campo de `Input`, `NativeSelect` y `PillSelect` tienen al menos 4,5:1 sobre blanco, sunken y app (tabla de 2.1).
- En `Input` (input y textarea) y en `NativeSelect`, el mensaje queda asociado al campo con `aria-describedby` y el error marca `aria-invalid`, sin pisar el `aria-describedby` ni el `aria-invalid` de quien llama (este último solo cede ante un `error` local).
- Los tests 1 a 9 (incluidos 4b, 4c y 4d) están en verde.
- Comprobación manual en el alta de prospectos, solo con teclado y con un lector de pantalla. El formulario vacío no se puede enviar: «Guardar prospecto» está deshabilitado hasta completar los obligatorios (`prospectos/nuevo/page.tsx:236`, `disabled={!obligatoriosListos}`), y salir de «Nombre» o de «Email» ya valida en `blur` (`:148`, `:193-196`). Por eso:
  1. Completar «Nombre», «Canal de contacto preferido» y «Cómo se le conoció» (condición de `obligatoriosListos`, `:72`).
  2. Escribir un correo inválido en «Email» (por ejemplo `ana@`) y, **sin salir del campo**, pulsar Enter. Esto envía el formulario sin disparar el `blur`. Si se llegara al botón con Tab, el `blur` de «Email» pintaría el error antes de enviar y la prueba no distinguiría los dos casos.
  3. **Aviso al enviar:** anotar si el lector anuncia algo en ese momento. Si no lo hace, no bloquea el cierre: se abre la issue de seguimiento de 2.4.
  4. **Asociación:** salir de «Email» con Tab y volver con Mayús+Tab. El lector debe leer el error y el estado inválido. **Si no los lee, no se cierra la issue.**
  5. Se anota el resultado de 3 y 4 en el PR.

## 5. Riesgos y preguntas para el auditor
1. **Cambio visual en todos los formularios** (ayuda más oscura, error algo más oscuro). ⚠ Es la intención de la issue, que el CEO aceptó al crearla («revisar visualmente antes de fusionar»). Se señala en el PR.
2. **Interacción con JOS-74:** ese PR añade un `helper` (el contador de notas) y no toca `Input.tsx`. No hay conflicto de ficheros. Tras fusionar los dos, el contador hereda el contraste y el `aria-describedby`.
3. **Orden de props y `rest`:** el detalle de 2.2 evita que `rest` pise los atributos ARIA y que el componente borre el `aria-invalid` del consumidor. Los tests 4, 4b, 4c y 7 lo cubren. El `id` del mensaje sale de `useId()` y no del `id` público, para evitar colisiones (test 4d).
4. **Medición del contraste:** los valores salen de la fórmula de luminancia relativa de WCAG 2.x, calculados en local sobre los hex de `colors.css`. El auditor los recalculó en la ronda 1 y coinciden.
5. **Pantallas de auth:** heredan la ayuda más oscura y la asociación por `aria-describedby` sin editar ningún fichero de auth (2.6). ⚠
