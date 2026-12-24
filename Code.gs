/**
 * Configuración global de validación.
 */
const ALLOWED_PROJECT_TYPES = ['Domicilio', 'Oficina', 'Local comercial'];
const RATE_LIMIT_SECONDS = 60;
const FIELD_LIMITS = {
  nombre: 120,
  telefono: 30,
  correo: 160,
  servicios: 1500
};

/**
 * Punto de entrada para publicar como aplicación web en Google Apps Script.
 */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('NovaObra Studio | Drywall, obra blanca y remodelación comercial')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    // Usa DEFAULT por seguridad; cambia a ALLOWALL solo si necesitas incrustar la app en un iframe externo.
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * Procesa una solicitud de cotización enviada desde la interfaz.
 *
 * Propiedades opcionales del script (Configuración del proyecto → Propiedades del script):
 * - QUOTE_SHEET_ID: ID de Google Sheets donde se guardarán las cotizaciones.
 * - QUOTE_SHEET_NAME: Nombre de la hoja (por defecto "Cotizaciones").
 * - NOTIFICATION_EMAIL: Correo electrónico que recibirá cada nueva solicitud.
 */
function processQuote(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('No se recibieron datos válidos. Intenta nuevamente.');
  }

  // Campo trampa (honeypot) para bots: debe llegar vacío.
  if (sanitizeLine_(data.website, 100)) {
    throw new Error('No fue posible procesar tu solicitud.');
  }

  const nombre = sanitizeLine_(data.nombre, FIELD_LIMITS.nombre);
  const telefono = sanitizeLine_(data.telefono, FIELD_LIMITS.telefono);
  const correo = sanitizeLine_(data.correo, FIELD_LIMITS.correo).toLowerCase();
  const espacio = sanitizeLine_(data.espacio, 60);
  const servicios = sanitizeMultiline_(data.servicios, FIELD_LIMITS.servicios);

  if (!nombre || nombre.length < 2) {
    throw new Error('Por favor ingresa tu nombre completo.');
  }

  const phoneDigits = telefono.replace(/\D/g, '');
  if (!telefono || phoneDigits.length < 7 || phoneDigits.length > 15 || !/^[+\d\s().-]+$/.test(telefono)) {
    throw new Error('Por favor ingresa un teléfono o WhatsApp válido.');
  }

  if (!correo || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) {
    throw new Error('Por favor ingresa un correo electrónico válido.');
  }

  if (ALLOWED_PROJECT_TYPES.indexOf(espacio) === -1) {
    throw new Error('Por favor selecciona un tipo de proyecto válido.');
  }

  const cache = CacheService.getScriptCache();
  const rateKey = buildRateLimitKey_(correo, phoneDigits);
  if (cache.get(rateKey)) {
    throw new Error('Ya recibimos una solicitud reciente con tus datos. Espera un minuto antes de reenviar.');
  }

  const now = new Date();
  const tz = Session.getScriptTimeZone() || 'America/Bogota';
  const suffix = Utilities.getUuid().slice(0, 6).toUpperCase();
  const quoteId = 'NOVA-' + Utilities.formatDate(now, tz, 'yyyyMMdd-HHmmss') + '-' + suffix;

  const record = {
    quoteId: quoteId,
    createdAt: now.toISOString(),
    nombre: nombre,
    telefono: telefono,
    correo: correo,
    espacio: espacio,
    servicios: servicios
  };

  const props = PropertiesService.getScriptProperties();
  const sheetId = props.getProperty('QUOTE_SHEET_ID');
  const sheetName = props.getProperty('QUOTE_SHEET_NAME') || 'Cotizaciones';
  const notifyEmail = props.getProperty('NOTIFICATION_EMAIL');

  let savedToSheet = false;
  let notifiedByEmail = false;
  let configuredTargets = 0;

  if (sheetId) {
    configuredTargets += 1;
    try {
      appendQuoteToSheet_(sheetId, sheetName, record);
      savedToSheet = true;
    } catch (err) {
      console.error(JSON.stringify({ event: 'sheet_write_error', quoteId: quoteId, error: String(err && err.message || err) }));
    }
  }

  if (notifyEmail) {
    configuredTargets += 1;
    try {
      sendQuoteNotification_(notifyEmail, record);
      notifiedByEmail = true;
    } catch (err) {
      console.error(JSON.stringify({ event: 'email_send_error', quoteId: quoteId, error: String(err && err.message || err) }));
    }
  }

  if (configuredTargets > 0 && !savedToSheet && !notifiedByEmail) {
    throw new Error('Ocurrió un inconveniente al registrar tu solicitud. Escríbenos por WhatsApp para atenderte de inmediato.');
  }

  cache.put(rateKey, '1', RATE_LIMIT_SECONDS);

  // Log estructurado sin datos personales (PII).
  console.log(JSON.stringify({
    event: 'quote_received',
    quoteId: quoteId,
    createdAt: record.createdAt,
    espacio: espacio,
    hasDetails: servicios.length > 0,
    savedToSheet: savedToSheet,
    notifiedByEmail: notifiedByEmail,
    persistenceConfigured: configuredTargets > 0
  }));

  return {
    ok: true,
    quoteId: quoteId,
    persisted: savedToSheet || notifiedByEmail,
    message: '¡Cotización recibida! Te contactaremos muy pronto.'
  };
}

/**
 * Añade la cotización a una hoja de Google Sheets creando encabezados si está vacía.
 */
function appendQuoteToSheet_(sheetId, sheetName, record) {
  const spreadsheet = SpreadsheetApp.openById(sheetId);
  let sheet = spreadsheet.getSheetByName(sheetName);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(sheetName);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow([
      'ID Cotización',
      'Fecha (ISO)',
      'Nombre',
      'Teléfono / WhatsApp',
      'Correo',
      'Tipo de proyecto',
      'Descripción / Servicios',
      'Estado'
    ]);
  }
  sheet.appendRow([
    sanitizeForSheet_(record.quoteId),
    sanitizeForSheet_(record.createdAt),
    sanitizeForSheet_(record.nombre),
    sanitizeForSheet_(record.telefono),
    sanitizeForSheet_(record.correo),
    sanitizeForSheet_(record.espacio),
    sanitizeForSheet_(record.servicios),
    'Nueva'
  ]);
}

/**
 * Envía notificación por correo electrónico al responsable comercial.
 */
function sendQuoteNotification_(recipient, record) {
  const subject = '[NovaObra Studio] Nueva cotización ' + record.quoteId + ' (' + record.espacio + ')';
  const body = [
    'Se recibió una nueva solicitud de cotización desde la web:',
    '',
    'Código: ' + record.quoteId,
    'Fecha: ' + record.createdAt,
    'Nombre: ' + record.nombre,
    'Teléfono / WhatsApp: ' + record.telefono,
    'Correo: ' + record.correo,
    'Tipo de proyecto: ' + record.espacio,
    'Detalles:',
    record.servicios || '(Sin descripción adicional)'
  ].join('\n');

  MailApp.sendEmail({
    to: recipient,
    subject: subject,
    body: body,
    replyTo: record.correo
  });
}

function sanitizeLine_(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function sanitizeMultiline_(value, maxLength) {
  return String(value == null ? '' : value)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim()
    .slice(0, maxLength);
}

/**
 * Evita inyección de fórmulas al guardar texto de usuarios en Google Sheets.
 */
function sanitizeForSheet_(value) {
  const text = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) {
    return "'" + text;
  }
  return text;
}

function buildRateLimitKey_(email, phoneDigits) {
  const raw = email + '|' + phoneDigits;
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  const hex = bytes
    .map(function (b) {
      const n = b < 0 ? b + 256 : b;
      return ('0' + n.toString(16)).slice(-2);
    })
    .join('');
  return 'quote_' + hex.slice(0, 24);
}
