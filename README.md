# Cotizador Automático Estándar y Parametrizable (v2)

Aplicación web estándar (Google Apps Script + HTML/CSS/JS) para que cualquier negocio **parametrice su catálogo de servicios, inventario, precios, sistema de medidas, descuentos por volumen, combos promocionales, impuestos y descuentos generales**, permitiendo a sus clientes **cotizar automáticamente en tiempo real**.

## Novedades v2

- **Descuentos por volumen por servicio (`bulkTiers`):** escalas configurables desde el Panel Admin (ej. `≥30 m²: -5%`, `≥60 m²: -10%`), aplicadas automáticamente en cliente y recalculadas en servidor.
- **Combos / paquetes promocionales (`Paquetes`):** agrupa varios servicios con cantidades fijas y un descuento extra para agregar en **1 clic**.
- **Descuento automático de stock al aprobar cotizaciones:** al cambiar el estado de una cotización a **`Aprobada`**, el servidor valida disponibilidad y descuenta el inventario (sin doble descuento). Si se revierte a `Cancelada` / `Nueva` / `En revisión`, el stock se restaura automáticamente.
- **Panel Admin con KPIs:** total cotizado, cotizaciones aprobadas, valor aprobado y alertas de stock bajo, además de botón **Duplicar servicio** y enlace rápido de **WhatsApp** por cotización.
- **Respaldo completo JSON:** exporta e importa configuración, medidas, servicios, escalas por volumen y combos.

## Despliegue en Google Apps Script

1. Crea un proyecto en [Google Apps Script](https://script.google.com/) (o usa `clasp`).
2. Carga `appsscript.json`, `Code.gs` e `Index.html` (archivo HTML llamado `Index`).
3. En **Configuración del proyecto → Propiedades del script**, define:
   - `ADMIN_PIN` *(obligatoria para abrir el Panel Admin)*.
   - `APP_SHEET_ID` *(opcional; también acepta `QUOTE_SHEET_ID`)*: crea automáticamente las pestañas **`Config`**, **`Servicios`**, **`Paquetes`** y **`Cotizaciones`**.
   - `NOTIFICATION_EMAIL` *(opcional)*: correo que recibe cada cotización con su desglose.
4. Ve a **Implementar → Nueva implementación → Aplicación web** (`Ejecutar como: Yo`, `Acceso: Cualquier usuario`).

## Vista previa pública (modo local)

Si se publica en hosting estático (por ejemplo **GitHub Pages** desde la rama `gh-pages`), la app funciona en modo demostración con `localStorage`, permitiendo probar tanto el **Cotizador** como el **Panel Admin** sin servidor.

## Seguridad implementada

- Autenticación del Panel Admin por `ADMIN_PIN` (comparación en tiempo constante, tokens de sesión temporales de 30 min en `CacheService` y bloqueo tras 5 intentos fallidos).
- Recálculo autoritativo de precios, escalas por volumen, combos, stock, descuentos e impuestos exclusivamente en el servidor (`submitQuote`).
- Operaciones atómicas con `LockService` para inventario y ediciones.
- Protección anti-spam (`honeypot` y límite de frecuencia por contacto), sanitización anti-fórmulas en Google Sheets y registros sin datos personales (PII).
- Construcción segura del DOM (0 usos de `innerHTML`).
