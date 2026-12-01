# Money Manager — Instalación

Son dos partes:
- **Code.gs**: va en Google Sheets. Es la base de datos y la API.
- **Archivos de la raíz** (`index.html`, `sw.js`, `manifest.json`, íconos y `manrope.woff2`): son la app que abrís en el celular. Funciona sin conexión.
- **`backend/Code.gs`**: el código del Sheet.

## 1. Google Sheet + Apps Script (5 min)
1. Creá un Google Sheet nuevo, por ejemplo "Money Manager".
2. Andá a **Extensiones → Apps Script**. Borrá el código de ejemplo y pegá todo `backend/Code.gs`.
3. En **Configuración del proyecto (⚙)**, poné la zona horaria **(GMT-03:00) Buenos Aires**.
4. Elegí la función `setup` arriba y tocá **Ejecutar**. Aceptá los permisos: es tu propio script.
5. Ejecutá `mostrarToken` y copiá el token que aparece en el registro.
6. **Implementar → Nueva implementación → ⚙ Aplicación web**:
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario**. La protección es el token: sin él, la API no responde datos.
   - Copiá la URL que termina en `/exec`.

> Si después cambiás `Code.gs`: **Implementar → Gestionar implementaciones → ✏ → Versión: Nueva**. Así se mantiene la misma URL.

## 2. Publicar la app (GitHub Pages, gratis)
En este repo: **Settings → Pages → Branch: main / (root) → Save**. En un minuto queda en `https://fukulp.github.io/moneycontrol/`. El código no contiene datos: tus datos quedan en el Sheet.

También podés subir la carpeta a tu propio hosting, siempre que tenga **https**.

## 3. En el celular
1. Abrí la URL de la app, andá a **Ajustes** y pegá la URL `/exec` y el token → **Conectar**.
2. Instalala en la pantalla de inicio:
   - **Android (Chrome):** menú ⋮ → *Agregar a pantalla principal*.
   - **iPhone (Safari):** botón compartir → *Agregar a inicio*.
3. Cargá el tipo de cambio, los saldos iniciales de tus cuentas y tus deudas.

## Cómo cargar las deudas
- **Tarjeta:** saldo = total del último resumen, pago mínimo, vencimiento `2-habil`, cierre `3-jue`.
  Cuando llega un resumen nuevo: **Actualizar saldo → Llegó un resumen nuevo**.
  - **Compras con tarjeta:** al cargar un gasto, elegí la tarjeta en «Cuenta o tarjeta» y la cantidad de cuotas. La compra suma a la deuda de la tarjeta y no toca tus cuentas. El gasto se reparte una cuota por mes desde el mes de la compra.
  - **Simulación:** antes de guardar ves en qué resumen entra cada cuota y cuánto queda comprometido. Si las cuotas pasan tu límite (15% de los ingresos por defecto, se cambia en Ajustes → Metas), aparece en rojo.
  - **Cuotas que ya venías pagando:** en la tarjeta, «Cargar cuota que ya venías pagando», con el monto y las cuotas que faltan.
  - **Pagar el resumen** no cuenta como gasto (las compras ya se contaron). Los intereses que cargues con «Actualizar saldo → Interés o cargo» van a «Intereses y comisiones».
- **Préstamo:** cargá el **capital que debés**, la **TNA**, las **cuotas que faltan**, el IVA sobre intereses (21% por defecto) y el seguro si lo hay. La app calcula cada cuota por sistema francés: la cuota pura es fija y el IVA baja mes a mes junto con el interés. Cada pago descuenta del capital solo la parte que no es interés, IVA ni cargos. Si la app se desfasa del homebanking, usá **Actualizar saldo → Informar el saldo actual** con el capital que figura ahí.
  Sin TNA, el préstamo funciona como antes: cuota fija y botón **Calcular saldo**.
- **Personal:** saldo y moneda. Cuota y vencimiento son opcionales.
- **Pagos:** desde Deudas → **Pagar**, o en Cargar con la categoría *Pago de deudas*. Si pagás en pesos una deuda en dólares, la app convierte con tu tipo de cambio y podés corregir el monto.

## Sin conexión
Todo lo que cargás se guarda primero en el teléfono, y el botón de arriba muestra "⏳ N pendientes". Cuando vuelve la señal se envía solo, aunque hayas cerrado la app: se manda la próxima vez que la abras con conexión.

## Si cambiás `index.html`
Subí el número en `sw.js` (por ejemplo `money-manager-v2` → `v3`) para que los teléfonos tomen la versión nueva. La app se actualiza la segunda vez que la abrís.
