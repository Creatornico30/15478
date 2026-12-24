# Cotizador Automático Estándar y Parametrizable

Aplicación web estándar (Google Apps Script + HTML/CSS/JS) para que cualquier negocio de servicios u obra **parametrice su propio catálogo, inventario/disponibilidad, precios, sistema de medidas, impuestos y descuentos**, y permita que sus clientes finales **coticen automáticamente en tiempo real**.

Viene precargada con un catálogo de ejemplo de **NovaObra Studio** (obra civil, drywall, obra blanca e iluminación indirecta), completamente editable desde el **Panel Admin** o mediante respaldo JSON.

## Características principales

### Vista Cliente (Cotizador automático)
- Catálogo interactivo con búsqueda y filtro por categorías.
- Selección de cantidades respetando **sistema de medidas** (`m²`, `m lineal`, `unidad`, `punto`, `global`, `hora`, `día` o unidades personalizadas), **cantidad mínima**, **paso/incremento** (incluye decimales como `0.5`) y **disponibilidad/stock**.
- Cálculo en tiempo real: **subtotal**, **descuento promocional**, **impuesto (IVA)** y **total estimado**.
- Validación y **recálculo completo en el servidor** al generar la cotización (nunca confía en totales enviados por el navegador).
- Envío estructurado por **WhatsApp**, **copiar resumen** y vista limpia para **Imprimir / PDF**.

### Vista Administrador (Panel de parametrización)
- **Servicios e inventario (CRUD):** crear, editar, ocultar/activar y eliminar servicios con precio unitario, categoría, unidad, mínimo, paso y stock (o ilimitado).
- **Negocio y sistema de medidas:** configurar nombre de marca, textos del hero, moneda (`COP`, `USD`, `MXN`, `EUR`, `PEN`, `CLP`, `ARS`), impuesto/IVA, descuento, vigencia, WhatsApp, correo, horario, cobertura, términos, control de stock, **unidades de medida personalizadas** y **tipos de proyecto**.
- **Cotizaciones:** historial (al conectar Google Sheets) con cambio de estado (`Nueva`, `En revisión`, `Aprobada`, `Cancelada`).
- **Respaldo:** exportar/importar toda la parametrización en formato **JSON** y restaurar catálogo de ejemplo.

## Despliegue en Google Apps Script

1. Crea un proyecto en [Google Apps Script](https://script.google.com/) (o usa `clasp`).
2. Carga `appsscript.json`, `Code.gs` e `Index.html` (archivo HTML llamado `Index`).
3. En **Configuración del proyecto → Propiedades del script**, define:
   - `ADMIN_PIN` *(obligatoria para abrir el Panel Admin)*: clave privada del propietario.
   - `APP_SHEET_ID` *(opcional; también acepta `QUOTE_SHEET_ID`)*: ID de Google Sheets. La app crea automáticamente las pestañas `Config`, `Servicios` y `Cotizaciones`. Si no se define, `Config` y `Servicios` se guardan en `PropertiesService`.
   - `NOTIFICATION_EMAIL` *(opcional)*: correo que recibe cada nueva cotización con su desglose.
4. Ve a **Implementar → Nueva implementación → Aplicación web**:
   - **Ejecutar como:** Yo.
   - **Quién tiene acceso:** Cualquier usuario.

## Modo vista previa local

Si abres `Index.html` fuera de Google Apps Script, la aplicación entra automáticamente en **modo demo local** usando `localStorage`, permitiendo probar tanto el **Cotizador** como todo el **Panel Admin** sin necesidad de servidor.

## Seguridad implementada

- Autenticación del Panel Admin por `ADMIN_PIN` con comparación en tiempo constante, tokens de sesión temporales (30 min) en `CacheService` y bloqueo tras 5 intentos fallidos.
- Recálculo de precios, cantidades mínimas, disponibilidad, descuentos e impuestos exclusivamente en el servidor (`submitQuote`).
- Protección anti-spam con campo trampa (*honeypot*) y límite de frecuencia por cliente.
- Sanitización contra inyección de fórmulas al escribir en Google Sheets (`=`, `+`, `-`, `@`).
- Registros (`console.log`) estructurados sin datos personales (PII).
- Construcción segura del DOM sin `innerHTML` con datos de usuario.
