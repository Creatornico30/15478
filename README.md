# NovaObra Studio — Landing de Obra Civil y Acabados

Aplicación web promocional para **NovaObra Studio**, orientada a servicios de obra civil, obra blanca, drywall (panel yeso decorado), pintura, iluminación indirecta y remodelación comercial/residencial. Está implementada como una **Web App de Google Apps Script**.

## Estructura del proyecto

- `appsscript.json` — Configuración del proyecto en Apps Script (`V8`, zona horaria `America/Bogota`, despliegue como aplicación web).
- `Code.gs` — Backend en Google Apps Script (`doGet()` para servir la interfaz y `processQuote(data)` para validar, proteger y registrar cotizaciones).
- `Index.html` — Interfaz web responsiva (HTML, CSS y JS) con secciones de héroe, servicios, promociones, proceso, galería, formulario de cotización y contacto.

## Despliegue en Google Apps Script

1. Crea un proyecto nuevo en [Google Apps Script](https://script.google.com/) (o usa `clasp` localmente).
2. Sube `appsscript.json`, `Code.gs` e `Index.html` (en el editor web, crea un archivo HTML llamado `Index`).
3. En **Configuración del proyecto → Propiedades del script**, configura opcionalmente:
   - `QUOTE_SHEET_ID`: ID de la hoja de Google Sheets donde se almacenarán las cotizaciones.
   - `QUOTE_SHEET_NAME`: Nombre de la pestaña (por defecto `Cotizaciones`).
   - `NOTIFICATION_EMAIL`: Correo electrónico que recibirá cada nueva solicitud.
4. Haz clic en **Implementar → Nueva implementación → Aplicación web**:
   - **Ejecutar como:** Yo.
   - **Quién tiene acceso:** Cualquier usuario.

## Datos por reemplazar antes de publicar en producción

- Teléfono / WhatsApp de ejemplo (`+57 300 123 4567` / `wa.me/573001234567`) en `Index.html`.
- Correo de ejemplo (`contacto@novaobra.com`) en `Index.html`.
- Métricas promocionales (`+640`, `97%`, `10+ años`) y fotografías de stock de Unsplash por imágenes reales de proyectos.
- Nombre/marca comercial en `Code.gs` e `Index.html` si se requiere otra razón social.

## Nota sobre SEO

Al ejecutarse dentro de un *iframe sandbox* de Google Apps Script (`script.google.com`), esta modalidad es práctica y gratuita para captación directa por enlace/WhatsApp, pero limitada para posicionamiento orgánico (SEO) en buscadores. Si el objetivo principal es SEO con dominio propio, conviene publicar `Index.html` en un hosting estático (Cloudflare Pages, Netlify, Vercel o GitHub Pages) conectado a un endpoint backend.
