/**
 * ============================================================================
 * Cotizador Estándar Parametrizable — Backend Google Apps Script (V8)
 * ============================================================================
 *
 * Propiedades del script (Configuración del proyecto → Propiedades del script):
 * - ADMIN_PIN (Requerida para el panel Admin): Clave del dueño/administrador.
 * - APP_SHEET_ID (Opcional; también acepta QUOTE_SHEET_ID): ID de Google Sheets
 *   donde se crean/gestionan automáticamente las pestañas Config, Servicios y Cotizaciones.
 *   Si no se configura, Config y Servicios se guardan en PropertiesService.
 * - NOTIFICATION_EMAIL (Opcional): Correo que recibirá cada nueva cotización.
 */

const SHEET_TABS = {
  config: 'Config',
  services: 'Servicios',
  quotes: 'Cotizaciones'
};

const PROPS_KEYS = {
  config: 'APP_CONFIG_JSON',
  services: 'APP_SERVICES_JSON',
  adminPin: 'ADMIN_PIN',
  sheetId: 'APP_SHEET_ID',
  legacySheetId: 'QUOTE_SHEET_ID',
  notifyEmail: 'NOTIFICATION_EMAIL'
};

const QUOTE_STATUSES = ['Nueva', 'En revisión', 'Aprobada', 'Cancelada'];
const ALLOWED_CURRENCIES = {
  COP: 'es-CO',
  USD: 'es-US',
  MXN: 'es-MX',
  EUR: 'es-ES',
  PEN: 'es-PE',
  CLP: 'es-CL',
  ARS: 'es-AR'
};

const ADMIN_TOKEN_TTL_SECONDS = 1800; // 30 minutos
const LOGIN_FAIL_LIMIT = 5;
const LOGIN_LOCK_SECONDS = 300; // 5 minutos
const QUOTE_RATE_LIMIT_SECONDS = 60;

const DEFAULT_CONFIG = {
  brandName: 'NovaObra Studio',
  tagline: 'Cotizador automático de servicios',
  heroTitle: 'Cotiza tu proyecto al instante',
  heroSubtitle: 'Selecciona los servicios que necesitas, define las cantidades según tu sistema de medidas y recibe un estimado inmediato.',
  currencyCode: 'COP',
  locale: 'es-CO',
  taxName: 'IVA',
  taxRate: 19,
  discountLabel: 'Descuento promocional',
  discountRate: 0,
  quoteValidityDays: 15,
  whatsapp: '573001234567',
  email: 'contacto@novaobra.com',
  schedule: 'Lunes a sábado 7:00 a.m. - 6:00 p.m.',
  coverage: 'Cobertura urbana y municipios cercanos',
  terms: 'Los precios son estimados según las cantidades ingresadas y están sujetos a verificación técnica final.',
  projectTypes: ['Domicilio', 'Oficina', 'Local comercial'],
  units: ['m²', 'm lineal', 'unidad', 'punto', 'global', 'hora', 'día'],
  trackStock: true
};

const DEFAULT_SERVICES = [
  {
    id: 'SRV-001',
    name: 'Cielorraso en drywall con masilla',
    category: 'Drywall y panel yeso',
    description: 'Estructura metálica galvanizada, placa de yeso estándar, cinta y acabado en junta invisible listo para pintar.',
    unit: 'm²',
    unitPrice: 78000,
    minQty: 1,
    stepQty: 0.5,
    stock: 250,
    active: true
  },
  {
    id: 'SRV-002',
    name: 'División liviana doble cara',
    category: 'Drywall y panel yeso',
    description: 'Muro divisorio en panel yeso con perfilería calibre 26 para oficinas, locales o habitaciones.',
    unit: 'm²',
    unitPrice: 115000,
    minQty: 1,
    stepQty: 0.5,
    stock: 180,
    active: true
  },
  {
    id: 'SRV-003',
    name: 'Estuco y pintura interior 2 manos',
    category: 'Obra blanca y pintura',
    description: 'Preparación de superficie, estuco plástico, lijado fino y pintura lavable de alto cubrimiento.',
    unit: 'm²',
    unitPrice: 36000,
    minQty: 5,
    stepQty: 1,
    stock: 500,
    active: true
  },
  {
    id: 'SRV-004',
    name: 'Cenefa perimetral con luz indirecta',
    category: 'Iluminación indirecta',
    description: 'Diseño en drywall para tira LED indirecta en salas, recepciones o locales comerciales (no incluye luminaria).',
    unit: 'm lineal',
    unitPrice: 68000,
    minQty: 2,
    stepQty: 0.5,
    stock: 120,
    active: true
  },
  {
    id: 'SRV-005',
    name: 'Punto eléctrico o instalación LED',
    category: 'Iluminación indirecta',
    description: 'Adecuación de punto eléctrico o instalación de perfil y tira LED con conexión segura.',
    unit: 'punto',
    unitPrice: 85000,
    minQty: 1,
    stepQty: 1,
    stock: 60,
    active: true
  },
  {
    id: 'SRV-006',
    name: 'Visita técnica y diagnóstico en sitio',
    category: 'Obra civil y asesoría',
    description: 'Levantamiento de medidas, revisión técnica y propuesta detallada descontable al contratar la obra.',
    unit: 'global',
    unitPrice: 120000,
    minQty: 1,
    stepQty: 1,
    stock: null,
    active: true
  }
];

/**
 * Punto de entrada web app de Google Apps Script.
 */
function doGet() {
  const config = loadConfig_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle((config.brandName || 'Cotizador') + ' | ' + (config.tagline || 'Cotización automática'))
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * Retorna el estado público para clientes finales (nunca incluye secretos ni ítems inactivos).
 */
function getPublicState() {
  const config = loadConfig_();
  const services = loadServices_().filter(function (s) {
    return s.active === true;
  });
  return {
    config: config,
    services: services,
    mode: 'gas',
    storage: getStorageMode_(),
    adminConfigured: Boolean(getConfiguredAdminPin_())
  };
}

/**
 * Recibe y recalcula una cotización completamente en el servidor a partir del catálogo vigente.
 */
function submitQuote(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('No se recibieron datos válidos para cotizar.');
  }

  // Campo trampa (honeypot) contra bots.
  if (sanitizeLine_(payload.website, 100)) {
    throw new Error('No fue posible procesar tu solicitud.');
  }

  const config = loadConfig_();
  const catalog = loadServices_();
  const catalogMap = {};
  catalog.forEach(function (svc) {
    if (svc.active) {
      catalogMap[svc.id] = svc;
    }
  });

  const customerRaw = payload.customer || {};
  const nombre = sanitizeLine_(customerRaw.nombre, 120);
  const telefono = sanitizeLine_(customerRaw.telefono, 30);
  const correo = sanitizeLine_(customerRaw.correo, 160).toLowerCase();
  const espacio = sanitizeLine_(customerRaw.espacio, 80);
  const notas = sanitizeMultiline_(customerRaw.notas, 1500);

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

  if (config.projectTypes.length > 0 && config.projectTypes.indexOf(espacio) === -1) {
    throw new Error('Por favor selecciona un tipo de proyecto válido.');
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  if (rawItems.length === 0) {
    throw new Error('Agrega al menos un servicio para generar la cotización.');
  }
  if (rawItems.length > 50) {
    throw new Error('La cotización supera el máximo de 50 ítems por solicitud.');
  }

  // Agrupar cantidades si un servicio llega repetido y validar contra el catálogo real.
  const qtyById = {};
  rawItems.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const id = sanitizeLine_(item.id, 60);
    const qty = Number(item.qty);
    if (!id || !isFinite(qty) || qty <= 0) return;
    qtyById[id] = roundNumber_((qtyById[id] || 0) + qty, 3);
  });

  const computedItems = [];
  let subtotal = 0;

  Object.keys(qtyById).forEach(function (id) {
    const svc = catalogMap[id];
    if (!svc) {
      throw new Error('Uno de los servicios seleccionados ya no está disponible. Actualiza la página.');
    }
    const qty = qtyById[id];
    if (qty < svc.minQty) {
      throw new Error('La cantidad mínima para "' + svc.name + '" es ' + svc.minQty + ' ' + svc.unit + '.');
    }
    if (config.trackStock && svc.stock !== null && qty > svc.stock) {
      throw new Error('La cantidad solicitada de "' + svc.name + '" supera la disponibilidad actual (' + svc.stock + ' ' + svc.unit + ').');
    }
    const lineTotal = roundNumber_(qty * svc.unitPrice, 2);
    subtotal = roundNumber_(subtotal + lineTotal, 2);
    computedItems.push({
      id: svc.id,
      name: svc.name,
      category: svc.category,
      unit: svc.unit,
      qty: qty,
      unitPrice: svc.unitPrice,
      lineTotal: lineTotal
    });
  });

  if (computedItems.length === 0) {
    throw new Error('Agrega al menos un servicio con cantidad válida.');
  }

  const cache = CacheService.getScriptCache();
  const rateKey = 'qrl_' + sha256Hex_(correo + '|' + phoneDigits).slice(0, 24);
  if (cache.get(rateKey)) {
    throw new Error('Ya recibimos una cotización reciente con tus datos. Espera un minuto antes de enviar otra.');
  }

  const discountRate = clampNumber_(config.discountRate, 0, 100);
  const taxRate = clampNumber_(config.taxRate, 0, 100);
  const discountAmount = roundNumber_(subtotal * (discountRate / 100), 2);
  const taxableBase = roundNumber_(Math.max(0, subtotal - discountAmount), 2);
  const taxAmount = roundNumber_(taxableBase * (taxRate / 100), 2);
  const total = roundNumber_(taxableBase + taxAmount, 2);

  const now = new Date();
  const tz = Session.getScriptTimeZone() || 'America/Bogota';
  const quoteId = 'COT-' + Utilities.formatDate(now, tz, 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();

  const quoteRecord = {
    quoteId: quoteId,
    createdAt: now.toISOString(),
    status: 'Nueva',
    customer: {
      nombre: nombre,
      telefono: telefono,
      correo: correo,
      espacio: espacio,
      notas: notas
    },
    items: computedItems,
    totals: {
      currencyCode: config.currencyCode,
      locale: config.locale,
      subtotal: subtotal,
      discountLabel: config.discountLabel,
      discountRate: discountRate,
      discountAmount: discountAmount,
      taxableBase: taxableBase,
      taxName: config.taxName,
      taxRate: taxRate,
      taxAmount: taxAmount,
      total: total
    }
  };

  let savedToSheet = false;
  let notifiedByEmail = false;
  const sheetId = getConfiguredSheetId_();
  const notifyEmail = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.notifyEmail);

  if (sheetId) {
    try {
      appendQuoteRow_(sheetId, quoteRecord);
      savedToSheet = true;
    } catch (err) {
      console.error(JSON.stringify({ event: 'quote_sheet_error', quoteId: quoteId, error: String((err && err.message) || err) }));
    }
  }

  if (notifyEmail) {
    try {
      sendQuoteEmail_(notifyEmail, config, quoteRecord);
      notifiedByEmail = true;
    } catch (err) {
      console.error(JSON.stringify({ event: 'quote_email_error', quoteId: quoteId, error: String((err && err.message) || err) }));
    }
  }

  if ((sheetId || notifyEmail) && !savedToSheet && !notifiedByEmail) {
    throw new Error('Ocurrió un inconveniente al registrar tu cotización. Puedes enviarla directamente por WhatsApp.');
  }

  cache.put(rateKey, '1', QUOTE_RATE_LIMIT_SECONDS);

  // Registro estructurado sin datos personales (PII).
  console.log(JSON.stringify({
    event: 'quote_created',
    quoteId: quoteId,
    createdAt: quoteRecord.createdAt,
    itemCount: computedItems.length,
    currency: config.currencyCode,
    total: total,
    savedToSheet: savedToSheet,
    notifiedByEmail: notifiedByEmail
  }));

  return {
    ok: true,
    quoteId: quoteId,
    createdAt: quoteRecord.createdAt,
    items: computedItems,
    totals: quoteRecord.totals,
    validityDays: config.quoteValidityDays,
    terms: config.terms,
    persisted: savedToSheet || notifiedByEmail,
    message: '¡Cotización generada exitosamente!'
  };
}

/* ============================================================================
 * PANEL ADMINISTRADOR (autenticado por ADMIN_PIN en Propiedades del script)
 * ============================================================================ */

function adminLogin(pin) {
  const configuredPin = getConfiguredAdminPin_();
  if (!configuredPin) {
    throw new Error('El administrador aún no ha configurado la propiedad ADMIN_PIN en Google Apps Script.');
  }

  const cache = CacheService.getScriptCache();
  const failKey = 'admin_login_fails';
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= LOGIN_FAIL_LIMIT) {
    throw new Error('Demasiados intentos fallidos. Espera 5 minutos antes de volver a intentar.');
  }

  const provided = String(pin == null ? '' : pin).trim();
  if (!constantTimeEqual_(provided, configuredPin)) {
    cache.put(failKey, String(fails + 1), LOGIN_LOCK_SECONDS);
    throw new Error('Clave de administrador incorrecta.');
  }

  cache.remove(failKey);
  const token = Utilities.getUuid() + '-' + Utilities.getUuid().slice(0, 8);
  cache.put('adm_' + token, '1', ADMIN_TOKEN_TTL_SECONDS);

  return {
    ok: true,
    token: token,
    data: buildAdminPayload_()
  };
}

function adminLogout(token) {
  const cleanToken = sanitizeLine_(token, 120);
  if (cleanToken) {
    CacheService.getScriptCache().remove('adm_' + cleanToken);
  }
  return { ok: true };
}

function adminGetData(token) {
  requireAdmin_(token);
  return {
    ok: true,
    data: buildAdminPayload_()
  };
}

function adminSaveConfig(token, input) {
  requireAdmin_(token);
  return withLock_(function () {
    const clean = normalizeConfig_(input);
    saveConfig_(clean);
    return {
      ok: true,
      config: clean,
      message: 'Configuración guardada correctamente.'
    };
  });
}

function adminSaveService(token, input) {
  requireAdmin_(token);
  return withLock_(function () {
    const services = loadServices_();
    const clean = normalizeService_(input);

    const existingIdx = services.findIndex(function (s) {
      return s.id === clean.id;
    });

    if (existingIdx >= 0) {
      services[existingIdx] = clean;
    } else {
      services.push(clean);
    }

    saveServices_(services);
    return {
      ok: true,
      service: clean,
      services: services,
      message: existingIdx >= 0 ? 'Servicio actualizado.' : 'Servicio agregado al catálogo.'
    };
  });
}

function adminDeleteService(token, serviceId) {
  requireAdmin_(token);
  return withLock_(function () {
    const id = sanitizeLine_(serviceId, 60);
    const services = loadServices_();
    const next = services.filter(function (s) {
      return s.id !== id;
    });
    if (next.length === services.length) {
      throw new Error('No se encontró el servicio especificado.');
    }
    saveServices_(next);
    return {
      ok: true,
      services: next,
      message: 'Servicio eliminado.'
    };
  });
}

function adminResetCatalog(token) {
  requireAdmin_(token);
  return withLock_(function () {
    const cloned = JSON.parse(JSON.stringify(DEFAULT_SERVICES));
    saveServices_(cloned);
    return {
      ok: true,
      services: cloned,
      message: 'Catálogo de ejemplo restaurado.'
    };
  });
}

function adminImportData(token, payload) {
  requireAdmin_(token);
  if (!payload || typeof payload !== 'object') {
    throw new Error('Archivo de importación inválido.');
  }
  return withLock_(function () {
    let config = loadConfig_();
    if (payload.config && typeof payload.config === 'object') {
      config = normalizeConfig_(payload.config);
      saveConfig_(config);
    }

    let services = loadServices_();
    if (Array.isArray(payload.services)) {
      if (payload.services.length > 300) {
        throw new Error('El archivo excede el máximo de 300 servicios permitidos.');
      }
      const seen = {};
      services = payload.services.map(function (raw) {
        const s = normalizeService_(raw);
        if (seen[s.id]) {
          s.id = generateServiceId_();
        }
        seen[s.id] = true;
        return s;
      });
      saveServices_(services);
    }

    return {
      ok: true,
      data: buildAdminPayload_(),
      message: 'Datos importados correctamente.'
    };
  });
}

function adminUpdateQuoteStatus(token, quoteId, status) {
  requireAdmin_(token);
  const cleanId = sanitizeLine_(quoteId, 60);
  const cleanStatus = sanitizeLine_(status, 30);
  if (QUOTE_STATUSES.indexOf(cleanStatus) === -1) {
    throw new Error('Estado de cotización no válido.');
  }
  const sheetId = getConfiguredSheetId_();
  if (!sheetId) {
    throw new Error('Conecta APP_SHEET_ID en Propiedades del script para gestionar el historial de cotizaciones.');
  }
  return withLock_(function () {
    const sheet = getOrCreateQuotesSheet_(sheetId);
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) === cleanId) {
        sheet.getRange(i + 1, 13).setValue(cleanStatus);
        return {
          ok: true,
          quoteId: cleanId,
          status: cleanStatus,
          message: 'Estado actualizado.'
        };
      }
    }
    throw new Error('No se encontró la cotización indicada.');
  });
}

function buildAdminPayload_() {
  return {
    config: loadConfig_(),
    services: loadServices_(),
    recentQuotes: loadRecentQuotes_(50),
    storage: getStorageMode_(),
    hasSheet: Boolean(getConfiguredSheetId_()),
    hasEmail: Boolean(PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.notifyEmail))
  };
}

function requireAdmin_(token) {
  const cleanToken = sanitizeLine_(token, 120);
  if (!cleanToken) {
    throw new Error('Sesión expirada. Inicia sesión nuevamente.');
  }
  const cache = CacheService.getScriptCache();
  if (!cache.get('adm_' + cleanToken)) {
    throw new Error('Sesión expirada. Inicia sesión nuevamente.');
  }
  // Renovar ventana deslizante de sesión.
  cache.put('adm_' + cleanToken, '1', ADMIN_TOKEN_TTL_SECONDS);
}

/* ============================================================================
 * CAPA DE PERSISTENCIA (Google Sheets opcional o PropertiesService por defecto)
 * ============================================================================ */

function getConfiguredSheetId_() {
  const props = PropertiesService.getScriptProperties();
  return sanitizeLine_(
    props.getProperty(PROPS_KEYS.sheetId) || props.getProperty(PROPS_KEYS.legacySheetId),
    120
  );
}

function getConfiguredAdminPin_() {
  return String(PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.adminPin) || '').trim();
}

function getStorageMode_() {
  return getConfiguredSheetId_() ? 'sheet' : 'properties';
}

function loadConfig_() {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    try {
      const sheet = getOrCreateConfigSheet_(sheetId);
      const rows = sheet.getDataRange().getValues();
      if (rows.length > 1) {
        const obj = {};
        for (let i = 1; i < rows.length; i++) {
          const key = String(rows[i][0] || '').trim();
          const rawVal = rows[i][1];
          if (!key) continue;
          try {
            obj[key] = JSON.parse(String(rawVal));
          } catch (_e) {
            obj[key] = rawVal;
          }
        }
        return normalizeConfig_(Object.assign({}, DEFAULT_CONFIG, obj));
      }
    } catch (err) {
      console.error(JSON.stringify({ event: 'load_config_sheet_error', error: String((err && err.message) || err) }));
    }
  }

  const raw = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.config);
  if (raw) {
    try {
      return normalizeConfig_(Object.assign({}, DEFAULT_CONFIG, JSON.parse(raw)));
    } catch (_e) {
      // Continúa con valores por defecto si el JSON está corrupto.
    }
  }
  return normalizeConfig_(DEFAULT_CONFIG);
}

function saveConfig_(config) {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    const sheet = getOrCreateConfigSheet_(sheetId);
    const rows = [['Clave', 'Valor (JSON)']];
    Object.keys(config).forEach(function (key) {
      rows.push([sanitizeForSheet_(key), sanitizeForSheet_(JSON.stringify(config[key]))]);
    });
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, 2).setValues(rows);
    return;
  }
  PropertiesService.getScriptProperties().setProperty(PROPS_KEYS.config, JSON.stringify(config));
}

function loadServices_() {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    try {
      const sheet = getOrCreateServicesSheet_(sheetId);
      const rows = sheet.getDataRange().getValues();
      if (rows.length > 1) {
        const list = [];
        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          if (!String(r[0] || '').trim() && !String(r[1] || '').trim()) continue;
          list.push(normalizeService_({
            id: r[0],
            name: r[1],
            category: r[2],
            description: r[3],
            unit: r[4],
            unitPrice: r[5],
            minQty: r[6],
            stepQty: r[7],
            stock: r[8] === '' || r[8] == null ? null : r[8],
            active: String(r[9]).toLowerCase() !== 'false' && r[9] !== false && r[9] !== 0
          }, true));
        }
        return list;
      }
    } catch (err) {
      console.error(JSON.stringify({ event: 'load_services_sheet_error', error: String((err && err.message) || err) }));
    }
  }

  const raw = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.services);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(function (item) {
          return normalizeService_(item, true);
        });
      }
    } catch (_e) {
      // Continúa con catálogo de ejemplo si hay error de parseo.
    }
  }
  return JSON.parse(JSON.stringify(DEFAULT_SERVICES));
}

function saveServices_(services) {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    const sheet = getOrCreateServicesSheet_(sheetId);
    const headers = [['ID', 'Nombre', 'Categoría', 'Descripción', 'Unidad', 'Precio unitario', 'Cantidad mínima', 'Paso', 'Stock (vacío=ilimitado)', 'Activo']];
    const rows = headers.concat(services.map(function (s) {
      return [
        sanitizeForSheet_(s.id),
        sanitizeForSheet_(s.name),
        sanitizeForSheet_(s.category),
        sanitizeForSheet_(s.description),
        sanitizeForSheet_(s.unit),
        s.unitPrice,
        s.minQty,
        s.stepQty,
        s.stock === null ? '' : s.stock,
        s.active
      ];
    }));
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, headers[0].length).setValues(rows);
    return;
  }
  PropertiesService.getScriptProperties().setProperty(PROPS_KEYS.services, JSON.stringify(services));
}

function appendQuoteRow_(sheetId, q) {
  const sheet = getOrCreateQuotesSheet_(sheetId);
  sheet.appendRow([
    sanitizeForSheet_(q.quoteId),
    sanitizeForSheet_(q.createdAt),
    sanitizeForSheet_(q.customer.nombre),
    sanitizeForSheet_(q.customer.telefono),
    sanitizeForSheet_(q.customer.correo),
    sanitizeForSheet_(q.customer.espacio),
    sanitizeForSheet_(q.customer.notas),
    sanitizeForSheet_(JSON.stringify(q.items)),
    q.totals.subtotal,
    q.totals.discountAmount,
    q.totals.taxAmount,
    q.totals.total,
    q.status
  ]);
}

function loadRecentQuotes_(limit) {
  const sheetId = getConfiguredSheetId_();
  if (!sheetId) return [];
  try {
    const sheet = getOrCreateQuotesSheet_(sheetId);
    const rows = sheet.getDataRange().getValues();
    if (rows.length <= 1) return [];
    const results = [];
    for (let i = rows.length - 1; i >= 1 && results.length < (limit || 50); i--) {
      const r = rows[i];
      let items = [];
      try {
        items = JSON.parse(String(r[7] || '[]'));
      } catch (_e) {
        items = [];
      }
      results.push({
        quoteId: String(r[0] || ''),
        createdAt: String(r[1] || ''),
        customer: {
          nombre: String(r[2] || ''),
          telefono: String(r[3] || ''),
          correo: String(r[4] || ''),
          espacio: String(r[5] || ''),
          notas: String(r[6] || '')
        },
        items: items,
        totals: {
          subtotal: Number(r[8] || 0),
          discountAmount: Number(r[9] || 0),
          taxAmount: Number(r[10] || 0),
          total: Number(r[11] || 0)
        },
        status: String(r[12] || 'Nueva')
      });
    }
    return results;
  } catch (err) {
    console.error(JSON.stringify({ event: 'load_quotes_error', error: String((err && err.message) || err) }));
    return [];
  }
}

function getOrCreateConfigSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sheet = ss.getSheetByName(SHEET_TABS.config);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TABS.config);
    sheet.appendRow(['Clave', 'Valor (JSON)']);
  }
  return sheet;
}

function getOrCreateServicesSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sheet = ss.getSheetByName(SHEET_TABS.services);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TABS.services);
    sheet.appendRow(['ID', 'Nombre', 'Categoría', 'Descripción', 'Unidad', 'Precio unitario', 'Cantidad mínima', 'Paso', 'Stock (vacío=ilimitado)', 'Activo']);
  }
  return sheet;
}

function getOrCreateQuotesSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sheet = ss.getSheetByName(SHEET_TABS.quotes);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TABS.quotes);
    sheet.appendRow([
      'ID Cotización',
      'Fecha (ISO)',
      'Cliente',
      'Teléfono / WhatsApp',
      'Correo',
      'Tipo de proyecto',
      'Notas',
      'Ítems (JSON)',
      'Subtotal',
      'Descuento',
      'Impuesto',
      'Total',
      'Estado'
    ]);
  }
  return sheet;
}

function sendQuoteEmail_(recipient, config, q) {
  const itemLines = q.items.map(function (it) {
    return '- ' + it.name + ': ' + it.qty + ' ' + it.unit + ' × ' + it.unitPrice + ' = ' + it.lineTotal;
  });
  const body = [
    'Nueva cotización automática en ' + config.brandName,
    '',
    'Código: ' + q.quoteId,
    'Fecha: ' + q.createdAt,
    'Cliente: ' + q.customer.nombre,
    'Teléfono / WhatsApp: ' + q.customer.telefono,
    'Correo: ' + q.customer.correo,
    'Tipo de proyecto: ' + q.customer.espacio,
    '',
    'Detalle de servicios:',
    itemLines.join('\n'),
    '',
    'Subtotal: ' + q.totals.currencyCode + ' ' + q.totals.subtotal,
    q.totals.discountRate > 0 ? (q.totals.discountLabel + ' (' + q.totals.discountRate + '%): -' + q.totals.discountAmount) : null,
    q.totals.taxRate > 0 ? (q.totals.taxName + ' (' + q.totals.taxRate + '%): +' + q.totals.taxAmount) : null,
    'TOTAL ESTIMADO: ' + q.totals.currencyCode + ' ' + q.totals.total,
    '',
    'Notas del cliente:',
    q.customer.notas || '(Sin notas adicionales)'
  ].filter(function (l) { return l !== null; }).join('\n');

  MailApp.sendEmail({
    to: recipient,
    subject: '[' + config.brandName + '] Cotización ' + q.quoteId + ' — ' + q.totals.currencyCode + ' ' + q.totals.total,
    body: body,
    replyTo: q.customer.correo
  });
}

/* ============================================================================
 * NORMALIZACIÓN, VALIDACIÓN Y UTILIDADES
 * ============================================================================ */

function normalizeConfig_(input) {
  const src = input && typeof input === 'object' ? input : {};
  const currencyRaw = sanitizeLine_(src.currencyCode || DEFAULT_CONFIG.currencyCode, 8).toUpperCase();
  const currencyCode = ALLOWED_CURRENCIES[currencyRaw] ? currencyRaw : 'COP';
  const locale = ALLOWED_CURRENCIES[currencyCode];

  const units = normalizeStringList_(src.units, DEFAULT_CONFIG.units, 30, 30);
  const projectTypes = normalizeStringList_(src.projectTypes, DEFAULT_CONFIG.projectTypes, 40, 20);

  return {
    brandName: sanitizeLine_(src.brandName, 80) || DEFAULT_CONFIG.brandName,
    tagline: sanitizeLine_(src.tagline, 100) || DEFAULT_CONFIG.tagline,
    heroTitle: sanitizeLine_(src.heroTitle, 120) || DEFAULT_CONFIG.heroTitle,
    heroSubtitle: sanitizeLine_(src.heroSubtitle, 300) || DEFAULT_CONFIG.heroSubtitle,
    currencyCode: currencyCode,
    locale: locale,
    taxName: sanitizeLine_(src.taxName, 30) || 'IVA',
    taxRate: clampNumber_(src.taxRate, 0, 100),
    discountLabel: sanitizeLine_(src.discountLabel, 50) || 'Descuento',
    discountRate: clampNumber_(src.discountRate, 0, 100),
    quoteValidityDays: Math.max(1, Math.min(365, Math.round(Number(src.quoteValidityDays) || 15))),
    whatsapp: sanitizeLine_(src.whatsapp, 25).replace(/\D/g, ''),
    email: sanitizeLine_(src.email, 160),
    schedule: sanitizeLine_(src.schedule, 120),
    coverage: sanitizeLine_(src.coverage, 120),
    terms: sanitizeMultiline_(src.terms, 600),
    projectTypes: projectTypes.length ? projectTypes : DEFAULT_CONFIG.projectTypes.slice(),
    units: units.length ? units : DEFAULT_CONFIG.units.slice(),
    trackStock: src.trackStock !== false
  };
}

function normalizeService_(input, permissive) {
  const src = input && typeof input === 'object' ? input : {};
  const id = sanitizeLine_(src.id, 60) || generateServiceId_();
  const name = sanitizeLine_(src.name, 120);
  const category = sanitizeLine_(src.category, 60) || 'General';
  const description = sanitizeMultiline_(src.description, 400);
  const unit = sanitizeLine_(src.unit, 30) || 'unidad';
  const unitPrice = roundNumber_(Number(src.unitPrice), 2);
  const minQtyRaw = Number(src.minQty);
  const stepQtyRaw = Number(src.stepQty);

  if (!permissive) {
    if (!name || name.length < 2) {
      throw new Error('El nombre del servicio debe tener al menos 2 caracteres.');
    }
    if (!isFinite(unitPrice) || unitPrice < 0) {
      throw new Error('El precio unitario debe ser un número mayor o igual a 0.');
    }
  }

  let stock = null;
  if (src.stock !== '' && src.stock !== null && src.stock !== undefined) {
    const parsedStock = Number(src.stock);
    if (isFinite(parsedStock) && parsedStock >= 0) {
      stock = roundNumber_(parsedStock, 3);
    } else if (!permissive) {
      throw new Error('La disponibilidad/stock debe ser un número mayor o igual a 0, o dejarse vacía.');
    }
  }

  return {
    id: id,
    name: name || 'Servicio sin nombre',
    category: category,
    description: description,
    unit: unit,
    unitPrice: isFinite(unitPrice) && unitPrice >= 0 ? unitPrice : 0,
    minQty: isFinite(minQtyRaw) && minQtyRaw > 0 ? roundNumber_(minQtyRaw, 3) : 1,
    stepQty: isFinite(stepQtyRaw) && stepQtyRaw > 0 ? roundNumber_(stepQtyRaw, 3) : 1,
    stock: stock,
    active: src.active !== false
  };
}

function normalizeStringList_(value, fallback, maxItemLen, maxItems) {
  let list = [];
  if (Array.isArray(value)) {
    list = value;
  } else if (typeof value === 'string') {
    list = value.split(',');
  } else {
    return fallback.slice();
  }
  const seen = {};
  const result = [];
  list.forEach(function (entry) {
    const clean = sanitizeLine_(entry, maxItemLen);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen[key] || result.length >= maxItems) return;
    seen[key] = true;
    result.push(clean);
  });
  return result;
}

function generateServiceId_() {
  return 'SRV-' + Utilities.getUuid().slice(0, 6).toUpperCase();
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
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

function sanitizeForSheet_(value) {
  const text = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) {
    return "'" + text;
  }
  return text;
}

function clampNumber_(val, min, max) {
  const n = Number(val);
  if (!isFinite(n)) return min;
  return roundNumber_(Math.min(max, Math.max(min, n)), 2);
}

function roundNumber_(val, decimals) {
  const factor = Math.pow(10, decimals || 2);
  return Math.round((Number(val) + Number.EPSILON) * factor) / factor;
}

function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function sha256Hex_(raw) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return bytes
    .map(function (b) {
      const n = b < 0 ? b + 256 : b;
      return ('0' + n.toString(16)).slice(-2);
    })
    .join('');
}
