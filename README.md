# Money Manager — Instalación

Son dos partes:
- **Code.gs**: va en Google Sheets. Es la base de datos y la API.
- **Carpeta `app/`**: es la app que abrís en el celular. Funciona sin conexión.

## 1. Google Sheet + Apps Script (5 min)
1. Creá un Google Sheet nuevo, por ejemplo "Money Manager".
2. Andá a **Extensiones → Apps Script**. Borrá el código de ejemplo y pegá todo `Code.gs`.
3. En **Configuración del proyecto (⚙)**, poné la zona horaria **(GMT-03:00) Buenos Aires**.
4. Elegí la función `setup` arriba y tocá **Ejecutar**. Aceptá los permisos: es tu propio script.
5. Ejecutá `mostrarToken` y copiá el token que aparece en el registro.
6. **Implementar → Nueva implementación → ⚙ Aplicación web**:
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario**. La protección es el token: sin él, la API no responde datos.
   - Copiá la URL que termina en `/exec`.

> Si después cambiás `Code.gs`: **Implementar → Gestionar implementaciones → ✏ → Versión: Nueva**. Así se mantiene la misma URL.

## 2. Publicar la app (GitHub Pages, gratis)
1. Creá un repositorio en GitHub, por ejemplo `money`. Puede ser privado solo con un plan pago; si no, público. El código no contiene datos: tus datos quedan en el Sheet.
2. Subí los 5 archivos de `app/`: `index.html`, `sw.js`, `manifest.json`, `icon-192.png` e `icon-512.png`.
3. Andá a **Settings → Pages → Branch: main / root → Save**. En un minuto queda en `https://TU_USUARIO.github.io/money/`.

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
- **Préstamo:** cuota y cuotas que faltan → botón **Calcular saldo**. En vencimiento poné el día del mes, por ejemplo `10`.
- **Personal:** saldo y moneda. Cuota y vencimiento son opcionales.
- **Pagos:** desde Deudas → **Pagar**, o en Cargar con la categoría *Pago de deudas*. Si pagás en pesos una deuda en dólares, la app convierte con tu tipo de cambio y podés corregir el monto.

## Sin conexión
Todo lo que cargás se guarda primero en el teléfono, y el botón de arriba muestra "⏳ N pendientes". Cuando vuelve la señal se envía solo, aunque hayas cerrado la app: se manda la próxima vez que la abras con conexión.

## Si cambiás `index.html`
Subí el número en `sw.js` (`money-manager-v1` → `v2`) para que los teléfonos tomen la versión nueva.
