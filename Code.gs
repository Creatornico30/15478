/**
 * ============================================================================
 * Cotizador Estándar Parametrizable v2 — Backend Google Apps Script (V8)
 * ============================================================================
 * Incluye:
 * - Catálogo parametrizable de servicios (precios, unidades, mínimos, pasos, stock)
 * - Descuentos automáticos por volumen (bulkTiers) por servicio
 * - Paquetes / combos promocionales con descuento especial
 * - Descuento automático de stock al aprobar cotizaciones (y reversión al cancelar)
 * - Recálculo autoritativo en el servidor + anti-spam + sanitización anti-fórmulas
 *
 * Propiedades del script (Configuración del proyecto → Propiedades del script):
 * - ADMIN_PIN (Requerida para el panel Admin): Clave del dueño/administrador.
 * - APP_SHEET_ID (Opcional; también acepta QUOTE_SHEET_ID): ID de Google Sheets
 *   donde se crean/gestionan pestañas Config, Servicios, Paquetes y Cotizaciones.
 * - NOTIFICATION_EMAIL (Opcional): Correo que recibirá cada nueva cotización.
 */

const SHEET_TABS = {
  config: 'Config',
  services: 'Servicios',
  packages: 'Paquetes',
  quotes: 'Cotizaciones',
  auditLog: 'LogAdmin'
};

const PROPS_KEYS = {
  config: 'APP_CONFIG_JSON',
  services: 'APP_SERVICES_JSON',
  packages: 'APP_PACKAGES_JSON',
  quotes: 'APP_QUOTES_JSON',
  auditLog: 'APP_AUDIT_LOG_JSON',
  adminPin: 'ADMIN_PIN',
  sheetId: 'APP_SHEET_ID',
  legacySheetId: 'QUOTE_SHEET_ID',
  notifyEmail: 'NOTIFICATION_EMAIL'
};

// Hash SHA-256 de la clave inicial solicitada (si defines ADMIN_PIN en Propiedades del script, esa tiene prioridad).
const DEFAULT_ADMIN_PIN_HASH = 'a8476735b37a541a38402a2e7037c79e2d217fe9780e5e34347156ef61eff42b';

const QUOTE_STATUSES = ['Nueva', 'En revisión', 'Aprobada', 'En obra', 'Ejecutado', 'Entregado', 'Cancelada'];
const STATUS_ORDER = {
  'Nueva': 0,
  'En revisión': 1,
  'Aprobada': 2,
  'En obra': 3,
  'Ejecutado': 4,
  'Entregado': 5
};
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
  heroSubtitle: 'Selecciona servicios o combos promocionales, ajusta las cantidades según tu sistema de medidas y recibe descuentos por volumen automáticamente.',
  currencyCode: 'COP',
  locale: 'es-CO',
  taxName: 'IVA',
  taxRate: 19,
  discountLabel: 'Descuento general',
  discountRate: 0,
  quoteValidityDays: 15,
  whatsapp: '573001234567',
  email: 'contacto@novaobra.com',
  schedule: 'Lunes a sábado 7:00 a.m. - 6:00 p.m.',
  coverage: 'Cobertura urbana y municipios cercanos',
  terms: 'Los precios son estimados según las cantidades ingresadas y están sujetos a verificación técnica final.',
  projectTypes: ['Domicilio', 'Oficina', 'Local comercial'],
  units: ['m²', 'm lineal', 'unidad', 'punto', 'global', 'hora', 'día'],
  trackStock: true,
  autoDeductStockOnApprove: true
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
    bulkTiers: [
      { minQty: 30, discountPercent: 5 },
      { minQty: 60, discountPercent: 10 }
    ],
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
    bulkTiers: [
      { minQty: 20, discountPercent: 7 }
    ],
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
    bulkTiers: [
      { minQty: 50, discountPercent: 8 },
      { minQty: 100, discountPercent: 15 }
    ],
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
    bulkTiers: [
      { minQty: 15, discountPercent: 6 }
    ],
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
    bulkTiers: [
      { minQty: 8, discountPercent: 10 }
    ],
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
    bulkTiers: [],
    active: true
  }
];

const DEFAULT_PACKAGES = [
  {
    id: 'PKG-001',
    name: 'Combo Sala Moderna',
    description: 'Cielorraso en drywall (25 m²) + cenefa luz indirecta (12 m lineales) + 4 puntos LED.',
    discountPercent: 8,
    items: [
      { serviceId: 'SRV-001', qty: 25 },
      { serviceId: 'SRV-004', qty: 12 },
      { serviceId: 'SRV-005', qty: 4 }
    ],
    active: true
  },
  {
    id: 'PKG-002',
    name: 'Pack Renovación Express',
    description: 'Estuco y pintura (60 m²) + visita técnica incluida para renovación rápida.',
    discountPercent: 10,
    items: [
      { serviceId: 'SRV-003', qty: 60 },
      { serviceId: 'SRV-006', qty: 1 }
    ],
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
  const services = loadServices_().filter(function (s) { return s.active === true; });
  const activeIds = {};
  services.forEach(function (s) { activeIds[s.id] = true; });
  const packages = loadPackages_().filter(function (p) {
    if (!p.active || !p.items || p.items.length === 0) return false;
    return p.items.every(function (it) { return activeIds[it.serviceId]; });
  });
  return {
    config: config,
    services: services,
    packages: packages,
    mode: 'gas',
    storage: getStorageMode_(),
    adminConfigured: true
  };
}

/**
 * Recibe y recalcula una cotización completamente en el servidor.
 * Aplica descuentos por volumen (bulkTiers), descuento de paquete si fue aplicado,
 * descuento general y tasa de impuesto (IVA).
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
    if (svc.active) catalogMap[svc.id] = svc;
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

  // Agrupar cantidades y validar contra el catálogo real.
  const qtyById = {};
  rawItems.forEach(function (item) {
    if (!item || typeof item !== 'object') return;
    const id = sanitizeLine_(item.id, 60);
    const qty = Number(item.qty);
    if (!id || !isFinite(qty) || qty <= 0) return;
    qtyById[id] = roundNumber_((qtyById[id] || 0) + qty, 3);
  });

  const computedItems = [];
  let grossSubtotal = 0;
  let volumeDiscountTotal = 0;
  let netSubtotal = 0;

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

    const grossLine = roundNumber_(qty * svc.unitPrice, 2);
    const tier = getAppliedBulkTier_(svc, qty);
    const tierDiscountRate = tier ? tier.discountPercent : 0;
    const tierDiscountAmount = roundNumber_(grossLine * (tierDiscountRate / 100), 2);
    const lineTotal = roundNumber_(grossLine - tierDiscountAmount, 2);

    grossSubtotal = roundNumber_(grossSubtotal + grossLine, 2);
    volumeDiscountTotal = roundNumber_(volumeDiscountTotal + tierDiscountAmount, 2);
    netSubtotal = roundNumber_(netSubtotal + lineTotal, 2);

    computedItems.push({
      id: svc.id,
      name: svc.name,
      category: svc.category,
      unit: svc.unit,
      qty: qty,
      unitPrice: svc.unitPrice,
      grossLine: grossLine,
      bulkDiscountRate: tierDiscountRate,
      bulkDiscountAmount: tierDiscountAmount,
      lineTotal: lineTotal
    });
  });

  if (computedItems.length === 0) {
    throw new Error('Agrega al menos un servicio con cantidad válida.');
  }

  // Verificar descuento de paquete (solo si el paquete existe, está activo y el carrito contiene todas las cantidades del combo).
  let appliedPackage = null;
  let packageDiscountAmount = 0;
  const reqPkgId = sanitizeLine_(payload.appliedPackageId, 60);
  if (reqPkgId) {
    const pkgs = loadPackages_();
    const pkg = pkgs.find(function (p) { return p.id === reqPkgId && p.active; });
    if (pkg && pkg.discountPercent > 0 && pkg.items.length > 0) {
      const qualifies = pkg.items.every(function (pi) {
        return (qtyById[pi.serviceId] || 0) >= pi.qty;
      });
      if (qualifies) {
        appliedPackage = { id: pkg.id, name: pkg.name, discountPercent: pkg.discountPercent };
        packageDiscountAmount = roundNumber_(netSubtotal * (pkg.discountPercent / 100), 2);
      }
    }
  }

  const cache = CacheService.getScriptCache();
  const rateKey = 'qrl_' + sha256Hex_(correo + '|' + phoneDigits).slice(0, 24);
  if (cache.get(rateKey)) {
    throw new Error('Ya recibimos una cotización reciente con tus datos. Espera un minuto antes de enviar otra.');
  }

  const afterPackage = roundNumber_(Math.max(0, netSubtotal - packageDiscountAmount), 2);
  const discountRate = clampNumber_(config.discountRate, 0, 100);
  const taxRate = clampNumber_(config.taxRate, 0, 100);
  const generalDiscountAmount = roundNumber_(afterPackage * (discountRate / 100), 2);
  const taxableBase = roundNumber_(Math.max(0, afterPackage - generalDiscountAmount), 2);
  const taxAmount = roundNumber_(taxableBase * (taxRate / 100), 2);
  const total = roundNumber_(taxableBase + taxAmount, 2);

  const now = new Date();
  const tz = Session.getScriptTimeZone() || 'America/Bogota';
  const quoteId = 'COT-' + Utilities.formatDate(now, tz, 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 6).toUpperCase();

  const quoteRecord = {
    quoteId: quoteId,
    createdAt: now.toISOString(),
    status: 'Nueva',
    statusHistory: [{ from: null, to: 'Nueva', reason: 'Cotización generada', changedAt: now.toISOString() }],
    stockDeducted: false,
    customer: {
      nombre: nombre,
      telefono: telefono,
      correo: correo,
      espacio: espacio,
      notas: notas
    },
    items: computedItems,
    appliedPackage: appliedPackage,
    totals: {
      currencyCode: config.currencyCode,
      locale: config.locale,
      grossSubtotal: grossSubtotal,
      volumeDiscountTotal: volumeDiscountTotal,
      subtotal: netSubtotal,
      packageDiscountName: appliedPackage ? appliedPackage.name : null,
      packageDiscountRate: appliedPackage ? appliedPackage.discountPercent : 0,
      packageDiscountAmount: packageDiscountAmount,
      discountLabel: config.discountLabel,
      discountRate: discountRate,
      discountAmount: generalDiscountAmount,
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
  } else {
    try {
      const props = PropertiesService.getScriptProperties();
      const rawQ = props.getProperty(PROPS_KEYS.quotes);
      let listQ = [];
      if (rawQ) { try { listQ = JSON.parse(rawQ); } catch (_e) { listQ = []; } }
      if (!Array.isArray(listQ)) listQ = [];
      listQ.unshift(quoteRecord);
      props.setProperty(PROPS_KEYS.quotes, JSON.stringify(listQ.slice(0, 50)));
    } catch (err) {
      console.error(JSON.stringify({ event: 'quote_props_error', quoteId: quoteId, error: String((err && err.message) || err) }));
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
    appliedPackage: appliedPackage,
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
  const cache = CacheService.getScriptCache();
  const failKey = 'admin_login_fails';
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= LOGIN_FAIL_LIMIT) {
    appendAuditLog_('LOGIN_BLOQUEADO', 'Límite de intentos fallidos alcanzado', false);
    throw new Error('Demasiados intentos fallidos. Espera 5 minutos antes de volver a intentar.');
  }

  const provided = String(pin == null ? '' : pin).trim();
  const valid = configuredPin
    ? constantTimeEqual_(provided, configuredPin)
    : constantTimeEqual_(sha256Hex_(provided), DEFAULT_ADMIN_PIN_HASH);

  if (!valid) {
    cache.put(failKey, String(fails + 1), LOGIN_LOCK_SECONDS);
    appendAuditLog_('LOGIN_FALLIDO', 'Contraseña incorrecta (intento ' + (fails + 1) + ')', false);
    throw new Error('Contraseña de administrador incorrecta.');
  }

  cache.remove(failKey);
  const token = Utilities.getUuid() + '-' + Utilities.getUuid().slice(0, 8);
  cache.put('adm_' + token, '1', ADMIN_TOKEN_TTL_SECONDS);
  appendAuditLog_('LOGIN_EXITOSO', configuredPin ? 'Acceso con ADMIN_PIN' : 'Acceso con clave inicial', true);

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
    appendAuditLog_('LOGOUT', 'Sesión cerrada por el administrador', true);
  }
  return { ok: true };
}

function adminGetData(token) {
  requireAdmin_(token);
  return { ok: true, data: buildAdminPayload_() };
}

function adminSaveConfig(token, input) {
  requireAdmin_(token);
  return withLock_(function () {
    const clean = normalizeConfig_(input);
    saveConfig_(clean);
    appendAuditLog_('CONFIG_ACTUALIZADA', 'Marca: ' + clean.brandName + ' · Moneda: ' + clean.currencyCode, true);
    return { ok: true, config: clean, message: 'Configuración guardada correctamente.' };
  });
}

function adminSaveService(token, input) {
  requireAdmin_(token);
  return withLock_(function () {
    const services = loadServices_();
    const clean = normalizeService_(input);
    const existingIdx = services.findIndex(function (s) { return s.id === clean.id; });
    if (existingIdx >= 0) services[existingIdx] = clean;
    else services.push(clean);
    saveServices_(services);
    appendAuditLog_(existingIdx >= 0 ? 'SERVICIO_EDITADO' : 'SERVICIO_CREADO', clean.id + ' · ' + clean.name, true);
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
    const next = services.filter(function (s) { return s.id !== id; });
    if (next.length === services.length) {
      throw new Error('No se encontró el servicio especificado.');
    }
    saveServices_(next);
    appendAuditLog_('SERVICIO_ELIMINADO', id, true);
    return { ok: true, services: next, message: 'Servicio eliminado.' };
  });
}

function adminSavePackage(token, input) {
  requireAdmin_(token);
  return withLock_(function () {
    const services = loadServices_();
    const validIds = {};
    services.forEach(function (s) { validIds[s.id] = true; });
    const clean = normalizePackage_(input, validIds, false);
    const packages = loadPackages_();
    const idx = packages.findIndex(function (p) { return p.id === clean.id; });
    if (idx >= 0) packages[idx] = clean;
    else packages.push(clean);
    savePackages_(packages);
    appendAuditLog_(idx >= 0 ? 'COMBO_EDITADO' : 'COMBO_CREADO', clean.id + ' · ' + clean.name, true);
    return {
      ok: true,
      package: clean,
      packages: packages,
      message: idx >= 0 ? 'Combo actualizado.' : 'Combo creado.'
    };
  });
}

function adminDeletePackage(token, packageId) {
  requireAdmin_(token);
  return withLock_(function () {
    const id = sanitizeLine_(packageId, 60);
    const packages = loadPackages_();
    const next = packages.filter(function (p) { return p.id !== id; });
    if (next.length === packages.length) {
      throw new Error('No se encontró el combo especificado.');
    }
    savePackages_(next);
    appendAuditLog_('COMBO_ELIMINADO', id, true);
    return { ok: true, packages: next, message: 'Combo eliminado.' };
  });
}

function adminResetCatalog(token) {
  requireAdmin_(token);
  return withLock_(function () {
    const services = JSON.parse(JSON.stringify(DEFAULT_SERVICES));
    const packages = JSON.parse(JSON.stringify(DEFAULT_PACKAGES));
    saveServices_(services);
    savePackages_(packages);
    appendAuditLog_('CATALOGO_RESTAURADO', 'Catálogo y combos de ejemplo restaurados', true);
    return { ok: true, services: services, packages: packages, message: 'Catálogo y combos de ejemplo restaurados.' };
  });
}

function adminImportData(token, payload) {
  requireAdmin_(token);
  if (!payload || typeof payload !== 'object') {
    throw new Error('Archivo de importación inválido.');
  }
  return withLock_(function () {
    if (payload.config && typeof payload.config === 'object') {
      saveConfig_(normalizeConfig_(payload.config));
    }
    let services = loadServices_();
    if (Array.isArray(payload.services)) {
      if (payload.services.length > 300) throw new Error('Máximo 300 servicios permitidos.');
      const seen = {};
      services = payload.services.map(function (raw) {
        const s = normalizeService_(raw);
        if (seen[s.id]) s.id = generateServiceId_();
        seen[s.id] = true;
        return s;
      });
      saveServices_(services);
    }
    if (Array.isArray(payload.packages)) {
      if (payload.packages.length > 100) throw new Error('Máximo 100 combos permitidos.');
      const validIds = {};
      services.forEach(function (s) { validIds[s.id] = true; });
      const seenPkg = {};
      const pkgs = payload.packages.map(function (raw) {
        const p = normalizePackage_(raw, validIds, true);
        if (seenPkg[p.id]) p.id = generatePackageId_();
        seenPkg[p.id] = true;
        return p;
      });
      savePackages_(pkgs);
    }
    appendAuditLog_('DATOS_IMPORTADOS', 'Importación JSON aplicada', true);
    return { ok: true, data: buildAdminPayload_(), message: 'Datos importados correctamente.' };
  });
}

/**
 * Verifica/crea la hoja de Google Sheets y todas sus pestañas, y sincroniza
 * Config, Servicios, Paquetes, Cotizaciones y LogAdmin.
 */
function adminForceSync(token) {
  requireAdmin_(token);
  return withLock_(function () {
    const props = PropertiesService.getScriptProperties();
    let sheetId = getConfiguredSheetId_();
    let createdNew = false;

    if (!sheetId) {
      const cfg = loadConfig_();
      const ss = SpreadsheetApp.create((cfg.brandName || 'Cotizador') + ' — Base de Datos');
      sheetId = ss.getId();
      props.setProperty(PROPS_KEYS.sheetId, sheetId);
      createdNew = true;
    }

    // Verificar o crear todas las pestañas con sus encabezados
    const cfgSheet = getOrCreateConfigSheet_(sheetId);
    const srvSheet = getOrCreateServicesSheet_(sheetId);
    const pkgSheet = getOrCreatePackagesSheet_(sheetId);
    const quoSheet = getOrCreateQuotesSheet_(sheetId);
    const logSheet = getOrCreateAuditLogSheet_(sheetId);

    // Sincronizar Config, Servicios y Paquetes actuales hacia la hoja si están vacíos o para asegurar consistencia
    const currentConfig = loadConfig_();
    if (cfgSheet.getLastRow() <= 1) saveConfig_(currentConfig);

    const currentServices = loadServices_();
    if (srvSheet.getLastRow() <= 1) saveServices_(currentServices);

    const currentPackages = loadPackages_();
    if (pkgSheet.getLastRow() <= 1) savePackages_(currentPackages);

    // Si había cotizaciones en PropertiesService sin migrar a Sheets, migrarlas ahora
    const rawQuotes = props.getProperty(PROPS_KEYS.quotes);
    if (rawQuotes && quoSheet.getLastRow() <= 1) {
      try {
        const parsedQ = JSON.parse(rawQuotes);
        if (Array.isArray(parsedQ)) {
          parsedQ.slice().reverse().forEach(function (q) {
            appendQuoteRow_(sheetId, q);
          });
        }
      } catch (_e) {}
    }

    appendAuditLog_('SINCRONIZACION_FORZADA', createdNew ? 'Hoja creada y sincronizada: ' + sheetId : 'Tablas verificadas y sincronizadas', true);
    if (logSheet.getLastRow() <= 1) {
      getOrCreateAuditLogSheet_(sheetId);
    }

    const payload = buildAdminPayload_();
    return {
      ok: true,
      createdNew: createdNew,
      sheetId: sheetId,
      sheetUrl: 'https://docs.google.com/spreadsheets/d/' + sheetId,
      data: payload,
      message: createdNew
        ? 'Base de datos Google Sheets creada y sincronizada con todas las tablas.'
        : 'Tablas verificadas y datos sincronizados correctamente.'
    };
  });
}

function validateStatusTransition_(fromStatus, toStatus, reason) {
  if (fromStatus === toStatus) return false;
  if (fromStatus === 'Entregado' || fromStatus === 'Cancelada') {
    throw new Error('No se puede cambiar el estado de una obra ya finalizada o cancelada.');
  }
  if (toStatus !== 'Cancelada') {
    const fromIdx = STATUS_ORDER[fromStatus] !== undefined ? STATUS_ORDER[fromStatus] : 0;
    const toIdx = STATUS_ORDER[toStatus] !== undefined ? STATUS_ORDER[toStatus] : 0;
    if (toIdx < fromIdx) {
      throw new Error('No se permite retroceder de estado (de "' + fromStatus + '" a "' + toStatus + '").');
    }
  }
  const cleanReason = sanitizeLine_(reason, 300);
  if (!cleanReason || cleanReason.length < 3) {
    throw new Error('Debes ingresar una justificación (mínimo 3 caracteres) para cambiar de estado.');
  }
  return true;
}

/**
 * Actualiza el estado de una cotización (solo avance + justificación obligatoria)
 * y descuenta stock automáticamente al aprobar/iniciar obra.
 */
function adminUpdateQuoteStatus(token, quoteId, status, reason) {
  requireAdmin_(token);
  const cleanId = sanitizeLine_(quoteId, 60);
  const cleanStatus = sanitizeLine_(status, 30);
  const cleanReason = sanitizeLine_(reason, 300);
  if (QUOTE_STATUSES.indexOf(cleanStatus) === -1) {
    throw new Error('Estado de cotización no válido.');
  }
  const sheetId = getConfiguredSheetId_();
  if (!sheetId) {
    throw new Error('Conecta APP_SHEET_ID en Propiedades del script para gestionar el historial en Sheets.');
  }

  return withLock_(function () {
    const config = loadConfig_();
    const sheet = getOrCreateQuotesSheet_(sheetId);
    const values = sheet.getDataRange().getValues();
    const activeStatuses = ['Aprobada', 'En obra', 'Ejecutado', 'Entregado'];
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) !== cleanId) continue;

      const currentStatus = String(values[i][12] || 'Nueva');
      const changed = validateStatusTransition_(currentStatus, cleanStatus, cleanReason);
      let history = [];
      try { history = JSON.parse(String(values[i][20] || '[]')); } catch (_e) { history = []; }
      if (!Array.isArray(history)) history = [];
      if (changed) {
        history.push({ from: currentStatus, to: cleanStatus, reason: cleanReason, changedAt: new Date().toISOString() });
      }

      const wasDeducted = String(values[i][13] || '').toUpperCase() === 'SI';
      let nextDeducted = wasDeducted;
      let items = [];
      try { items = JSON.parse(String(values[i][7] || '[]')); } catch (_e) { items = []; }

      let services = loadServices_();
      let stockChanged = false;
      let stockMessage = '';

      if (config.autoDeductStockOnApprove && activeStatuses.indexOf(cleanStatus) !== -1 && !wasDeducted) {
        const svcMap = {};
        services.forEach(function (s) { svcMap[s.id] = s; });
        items.forEach(function (it) {
          const svc = svcMap[it.id];
          if (svc && svc.stock !== null && config.trackStock && Number(it.qty) > svc.stock) {
            throw new Error('Stock insuficiente para "' + svc.name + '" (disponible: ' + svc.stock + ' ' + svc.unit + ').');
          }
        });
        items.forEach(function (it) {
          const svc = svcMap[it.id];
          if (svc && svc.stock !== null) {
            svc.stock = roundNumber_(Math.max(0, svc.stock - Number(it.qty)), 3);
            stockChanged = true;
          }
        });
        nextDeducted = true;
        stockMessage = stockChanged ? ' Stock descontado automáticamente.' : '';
      } else if (activeStatuses.indexOf(cleanStatus) === -1 && wasDeducted) {
        const svcMap = {};
        services.forEach(function (s) { svcMap[s.id] = s; });
        items.forEach(function (it) {
          const svc = svcMap[it.id];
          if (svc && svc.stock !== null) {
            svc.stock = roundNumber_(svc.stock + Number(it.qty), 3);
            stockChanged = true;
          }
        });
        nextDeducted = false;
        stockMessage = stockChanged ? ' Stock restaurado automáticamente.' : '';
      }

      if (stockChanged) saveServices_(services);
      sheet.getRange(i + 1, 13).setValue(cleanStatus);
      sheet.getRange(i + 1, 14).setValue(nextDeducted ? 'SI' : 'NO');
      sheet.getRange(i + 1, 21).setValue(sanitizeForSheet_(JSON.stringify(history)));

      if (changed) {
        appendAuditLog_('ESTADO_ACTUALIZADO', cleanId + ': ' + currentStatus + ' → ' + cleanStatus + ' (' + cleanReason + ')', true);
      }

      return {
        ok: true,
        quoteId: cleanId,
        status: cleanStatus,
        statusHistory: history,
        stockDeducted: nextDeducted,
        services: stockChanged ? services : null,
        message: 'Estado actualizado.' + stockMessage
      };
    }
    throw new Error('No se encontró la cotización indicada.');
  });
}

/**
 * Guarda novedades de obra, costo real, estado de avance y calcula ganancia real.
 */
function adminSaveQuoteWork(token, payload) {
  requireAdmin_(token);
  if (!payload || typeof payload !== 'object') {
    throw new Error('Datos de obra inválidos.');
  }
  const cleanId = sanitizeLine_(payload.quoteId, 60);
  const cleanStatus = sanitizeLine_(payload.status, 30);
  if (QUOTE_STATUSES.indexOf(cleanStatus) === -1) {
    throw new Error('Estado de cotización no válido.');
  }

  const novelties = Array.isArray(payload.novelties)
    ? payload.novelties.slice(0, 50).map(function (n) {
        return {
          id: sanitizeLine_(n.id, 40) || ('NOV-' + Utilities.getUuid().slice(0, 6).toUpperCase()),
          type: sanitizeLine_(n.type, 50) || 'Observación',
          note: sanitizeMultiline_(n.note, 500),
          amount: roundNumber_(Number(n.amount) || 0, 2),
          createdAt: sanitizeLine_(n.createdAt, 40) || new Date().toISOString()
        };
      })
    : [];

  const actualCost = Math.max(0, roundNumber_(Number(payload.actualCost) || 0, 2));
  const closureNote = sanitizeMultiline_(payload.closureNote, 800);
  const closureSent = Boolean(payload.closureSent);
  const sheetId = getConfiguredSheetId_();

  return withLock_(function () {
    const config = loadConfig_();
    let services = loadServices_();
    const activeStatuses = ['Aprobada', 'En obra', 'Ejecutado', 'Entregado'];

    if (!sheetId) {
      const props = PropertiesService.getScriptProperties();
      const rawQ = props.getProperty(PROPS_KEYS.quotes);
      let listQ = [];
      if (rawQ) { try { listQ = JSON.parse(rawQ); } catch (_e) { listQ = []; } }
      const target = listQ.find(function (q) { return q.quoteId === cleanId; });
      if (!target) throw new Error('No se encontró la cotización indicada.');

      const currentStatus = target.status || 'Nueva';
      const changed = validateStatusTransition_(currentStatus, cleanStatus, payload.statusReason);
      if (!Array.isArray(target.statusHistory)) target.statusHistory = [];
      if (changed) {
        target.statusHistory.push({
          from: currentStatus,
          to: cleanStatus,
          reason: sanitizeLine_(payload.statusReason, 300),
          changedAt: new Date().toISOString()
        });
      }

      const extrasTotal = novelties.reduce(function (acc, n) { return roundNumber_(acc + n.amount, 2); }, 0);
      const baseTotal = Number((target.totals && target.totals.total) || 0);
      const finalTotal = roundNumber_(Math.max(0, baseTotal + extrasTotal), 2);
      const profit = roundNumber_(finalTotal - actualCost, 2);

      target.status = cleanStatus;
      target.novelties = novelties;
      target.actualCost = actualCost;
      target.extrasTotal = extrasTotal;
      target.finalTotal = finalTotal;
      target.profit = profit;
      target.closureNote = closureNote;
      target.closureSent = closureSent;

      props.setProperty(PROPS_KEYS.quotes, JSON.stringify(listQ));
      appendAuditLog_('OBRA_ACTUALIZADA', cleanId + ' · ' + cleanStatus + (changed ? ' (' + sanitizeLine_(payload.statusReason, 120) + ')' : '') + ' · Ganancia: ' + profit, true);
      return { ok: true, quote: target, services: null, message: 'Gestión de obra guardada.' };
    }

    const sheet = getOrCreateQuotesSheet_(sheetId);
    const values = sheet.getDataRange().getValues();
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][0]) !== cleanId) continue;

      const currentStatus = String(values[i][12] || 'Nueva');
      const changed = validateStatusTransition_(currentStatus, cleanStatus, payload.statusReason);
      let history = [];
      try { history = JSON.parse(String(values[i][20] || '[]')); } catch (_e) { history = []; }
      if (!Array.isArray(history)) history = [];
      if (changed) {
        history.push({
          from: currentStatus,
          to: cleanStatus,
          reason: sanitizeLine_(payload.statusReason, 300),
          changedAt: new Date().toISOString()
        });
      }

      const wasDeducted = String(values[i][13] || '').toUpperCase() === 'SI';
      let nextDeducted = wasDeducted;
      let items = [];
      try { items = JSON.parse(String(values[i][7] || '[]')); } catch (_e) { items = []; }

      let stockChanged = false;
      if (config.autoDeductStockOnApprove && activeStatuses.indexOf(cleanStatus) !== -1 && !wasDeducted) {
        const svcMap = {};
        services.forEach(function (s) { svcMap[s.id] = s; });
        items.forEach(function (it) {
          const svc = svcMap[it.id];
          if (svc && svc.stock !== null && config.trackStock && Number(it.qty) > svc.stock) {
            throw new Error('Stock insuficiente para "' + svc.name + '".');
          }
        });
        items.forEach(function (it) {
          const svc = svcMap[it.id];
          if (svc && svc.stock !== null) {
            svc.stock = roundNumber_(Math.max(0, svc.stock - Number(it.qty)), 3);
            stockChanged = true;
          }
        });
        nextDeducted = true;
      } else if (activeStatuses.indexOf(cleanStatus) === -1 && wasDeducted) {
        const svcMap = {};
        services.forEach(function (s) { svcMap[s.id] = s; });
        items.forEach(function (it) {
          const svc = svcMap[it.id];
          if (svc && svc.stock !== null) {
            svc.stock = roundNumber_(svc.stock + Number(it.qty), 3);
            stockChanged = true;
          }
        });
        nextDeducted = false;
      }
      if (stockChanged) saveServices_(services);

      const baseTotal = Number(values[i][11] || 0);
      const extrasTotal = novelties.reduce(function (acc, n) { return roundNumber_(acc + n.amount, 2); }, 0);
      const finalTotal = roundNumber_(Math.max(0, baseTotal + extrasTotal), 2);
      const profit = roundNumber_(finalTotal - actualCost, 2);

      sheet.getRange(i + 1, 13).setValue(cleanStatus);
      sheet.getRange(i + 1, 14).setValue(nextDeducted ? 'SI' : 'NO');
      sheet.getRange(i + 1, 15).setValue(sanitizeForSheet_(JSON.stringify(novelties)));
      sheet.getRange(i + 1, 16).setValue(actualCost);
      sheet.getRange(i + 1, 17).setValue(extrasTotal);
      sheet.getRange(i + 1, 18).setValue(finalTotal);
      sheet.getRange(i + 1, 19).setValue(profit);
      sheet.getRange(i + 1, 20).setValue(closureSent ? 'SI' : 'NO');
      sheet.getRange(i + 1, 21).setValue(sanitizeForSheet_(JSON.stringify(history)));

      appendAuditLog_('OBRA_ACTUALIZADA', cleanId + ' · ' + cleanStatus + ' · Ganancia: ' + profit, true);
      return {
        ok: true,
        quoteId: cleanId,
        status: cleanStatus,
        stockDeducted: nextDeducted,
        services: stockChanged ? services : null,
        message: 'Gestión de obra actualizada.'
      };
    }
    throw new Error('No se encontró la cotización indicada.');
  });
}

function buildAdminPayload_() {
  const config = loadConfig_();
  const services = loadServices_();
  const packages = loadPackages_();
  const recentQuotes = loadRecentQuotes_(100);
  const kpis = computeKpis_(config, services, recentQuotes);
  return {
    config: config,
    services: services,
    packages: packages,
    recentQuotes: recentQuotes,
    auditLogs: loadAuditLogs_(100),
    kpis: kpis,
    storage: getStorageMode_(),
    hasSheet: Boolean(getConfiguredSheetId_()),
    hasEmail: Boolean(PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.notifyEmail)),
    usingDefaultPin: !getConfiguredAdminPin_()
  };
}

function computeKpis_(config, services, quotes) {
  let approvedQuotes = 0;
  let totalQuotedValue = 0;
  let approvedValue = 0;
  quotes.forEach(function (q) {
    const val = Number((q.totals && q.totals.total) || 0);
    totalQuotedValue = roundNumber_(totalQuotedValue + val, 2);
    if (q.status === 'Aprobada') {
      approvedQuotes += 1;
      approvedValue = roundNumber_(approvedValue + val, 2);
    }
  });
  const lowStockCount = services.filter(function (s) {
    return s.active && config.trackStock && s.stock !== null && s.stock <= s.minQty * 5;
  }).length;
  return {
    totalQuotes: quotes.length,
    approvedQuotes: approvedQuotes,
    totalQuotedValue: totalQuotedValue,
    approvedValue: approvedValue,
    lowStockCount: lowStockCount
  };
}

function requireAdmin_(token) {
  const cleanToken = sanitizeLine_(token, 120);
  if (!cleanToken) throw new Error('Sesión expirada. Inicia sesión nuevamente.');
  const cache = CacheService.getScriptCache();
  if (!cache.get('adm_' + cleanToken)) throw new Error('Sesión expirada. Inicia sesión nuevamente.');
  cache.put('adm_' + cleanToken, '1', ADMIN_TOKEN_TTL_SECONDS);
}

/* ============================================================================
 * CAPA DE PERSISTENCIA (Google Sheets opcional o PropertiesService)
 * ============================================================================ */

function getConfiguredSheetId_() {
  const props = PropertiesService.getScriptProperties();
  return sanitizeLine_(props.getProperty(PROPS_KEYS.sheetId) || props.getProperty(PROPS_KEYS.legacySheetId), 120);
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
          try { obj[key] = JSON.parse(String(rawVal)); } catch (_e) { obj[key] = rawVal; }
        }
        return normalizeConfig_(Object.assign({}, DEFAULT_CONFIG, obj));
      }
    } catch (err) {
      console.error(JSON.stringify({ event: 'load_config_sheet_error', error: String((err && err.message) || err) }));
    }
  }
  const raw = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.config);
  if (raw) {
    try { return normalizeConfig_(Object.assign({}, DEFAULT_CONFIG, JSON.parse(raw))); } catch (_e) {}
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
          let bulkTiers = [];
          try { bulkTiers = JSON.parse(String(r[10] || '[]')); } catch (_e) { bulkTiers = []; }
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
            active: String(r[9]).toLowerCase() !== 'false' && r[9] !== false && r[9] !== 0,
            bulkTiers: bulkTiers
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
      if (Array.isArray(parsed)) return parsed.map(function (item) { return normalizeService_(item, true); });
    } catch (_e) {}
  }
  return JSON.parse(JSON.stringify(DEFAULT_SERVICES));
}

function saveServices_(services) {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    const sheet = getOrCreateServicesSheet_(sheetId);
    const headers = [['ID', 'Nombre', 'Categoría', 'Descripción', 'Unidad', 'Precio unitario', 'Cantidad mínima', 'Paso', 'Stock (vacío=ilimitado)', 'Activo', 'Descuentos volumen (JSON)']];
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
        s.active,
        sanitizeForSheet_(JSON.stringify(s.bulkTiers || []))
      ];
    }));
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, headers[0].length).setValues(rows);
    return;
  }
  PropertiesService.getScriptProperties().setProperty(PROPS_KEYS.services, JSON.stringify(services));
}

function loadPackages_() {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    try {
      const sheet = getOrCreatePackagesSheet_(sheetId);
      const rows = sheet.getDataRange().getValues();
      if (rows.length > 1) {
        const list = [];
        for (let i = 1; i < rows.length; i++) {
          const r = rows[i];
          if (!String(r[0] || '').trim() && !String(r[1] || '').trim()) continue;
          let items = [];
          try { items = JSON.parse(String(r[4] || '[]')); } catch (_e) { items = []; }
          list.push(normalizePackage_({
            id: r[0],
            name: r[1],
            description: r[2],
            discountPercent: r[3],
            items: items,
            active: String(r[5]).toLowerCase() !== 'false' && r[5] !== false && r[5] !== 0
          }, null, true));
        }
        return list;
      }
    } catch (err) {
      console.error(JSON.stringify({ event: 'load_packages_sheet_error', error: String((err && err.message) || err) }));
    }
  }
  const raw = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.packages);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(function (p) { return normalizePackage_(p, null, true); });
    } catch (_e) {}
  }
  return JSON.parse(JSON.stringify(DEFAULT_PACKAGES));
}

function savePackages_(packages) {
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    const sheet = getOrCreatePackagesSheet_(sheetId);
    const headers = [['ID', 'Nombre', 'Descripción', 'Descuento (%)', 'Ítems (JSON)', 'Activo']];
    const rows = headers.concat(packages.map(function (p) {
      return [
        sanitizeForSheet_(p.id),
        sanitizeForSheet_(p.name),
        sanitizeForSheet_(p.description),
        p.discountPercent,
        sanitizeForSheet_(JSON.stringify(p.items || [])),
        p.active
      ];
    }));
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, headers[0].length).setValues(rows);
    return;
  }
  PropertiesService.getScriptProperties().setProperty(PROPS_KEYS.packages, JSON.stringify(packages));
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
    roundNumber_((q.totals.packageDiscountAmount || 0) + (q.totals.discountAmount || 0), 2),
    q.totals.taxAmount,
    q.totals.total,
    q.status,
    q.stockDeducted ? 'SI' : 'NO'
  ]);
}

function loadRecentQuotes_(limit) {
  const maxItems = limit || 100;
  const sheetId = getConfiguredSheetId_();
  if (!sheetId) {
    const raw = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.quotes);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(0, maxItems);
      } catch (_e) {}
    }
    return [];
  }
  try {
    const sheet = getOrCreateQuotesSheet_(sheetId);
    const rows = sheet.getDataRange().getValues();
    if (rows.length <= 1) return [];
    const results = [];
    for (let i = rows.length - 1; i >= 1 && results.length < maxItems; i--) {
      const r = rows[i];
      let items = [];
      try { items = JSON.parse(String(r[7] || '[]')); } catch (_e) { items = []; }
        let novelties = [];
        try { novelties = JSON.parse(String(r[14] || '[]')); } catch (_e) { novelties = []; }
        const baseTotal = Number(r[11] || 0);
        const actualCost = Number(r[15] || 0);
        const extrasTotal = Number(r[16] || 0);
        const finalTotal = r[17] !== '' && r[17] != null ? Number(r[17]) : roundNumber_(baseTotal + extrasTotal, 2);
        const profit = r[18] !== '' && r[18] != null ? Number(r[18]) : roundNumber_(finalTotal - actualCost, 2);
        let statusHistory = [];
        try { statusHistory = JSON.parse(String(r[20] || '[]')); } catch (_e) { statusHistory = []; }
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
            total: baseTotal
          },
          status: String(r[12] || 'Nueva'),
          statusHistory: Array.isArray(statusHistory) ? statusHistory : [],
          stockDeducted: String(r[13] || '').toUpperCase() === 'SI',
          novelties: Array.isArray(novelties) ? novelties : [],
          actualCost: actualCost,
          extrasTotal: extrasTotal,
          finalTotal: finalTotal,
          profit: profit,
          closureSent: String(r[19] || '').toUpperCase() === 'SI'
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
    sheet.appendRow(['ID', 'Nombre', 'Categoría', 'Descripción', 'Unidad', 'Precio unitario', 'Cantidad mínima', 'Paso', 'Stock (vacío=ilimitado)', 'Activo', 'Descuentos volumen (JSON)']);
  }
  return sheet;
}

function getOrCreatePackagesSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sheet = ss.getSheetByName(SHEET_TABS.packages);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TABS.packages);
    sheet.appendRow(['ID', 'Nombre', 'Descripción', 'Descuento (%)', 'Ítems (JSON)', 'Activo']);
  }
  return sheet;
}

function getOrCreateQuotesSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sheet = ss.getSheetByName(SHEET_TABS.quotes);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TABS.quotes);
    sheet.appendRow([
      'ID Cotización', 'Fecha (ISO)', 'Cliente', 'Teléfono / WhatsApp', 'Correo',
      'Tipo de proyecto', 'Notas', 'Ítems (JSON)', 'Subtotal', 'Descuentos',
      'Impuesto', 'Total', 'Estado', 'Stock descontado',
      'Novedades (JSON)', 'Costo real', 'Adicionales', 'Total final', 'Ganancia', 'Cierre enviado', 'Historial estados (JSON)'
    ]);
  }
  return sheet;
}

function getOrCreateAuditLogSheet_(sheetId) {
  const ss = SpreadsheetApp.openById(sheetId);
  let sheet = ss.getSheetByName(SHEET_TABS.auditLog);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_TABS.auditLog);
    sheet.appendRow(['Fecha (ISO)', 'Evento', 'Detalle', 'Resultado']);
  }
  return sheet;
}

function appendAuditLog_(eventName, detail, ok) {
  const entry = {
    createdAt: new Date().toISOString(),
    event: sanitizeLine_(eventName, 60),
    detail: sanitizeLine_(detail, 240),
    ok: ok !== false
  };
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    try {
      const sheet = getOrCreateAuditLogSheet_(sheetId);
      sheet.appendRow([
        sanitizeForSheet_(entry.createdAt),
        sanitizeForSheet_(entry.event),
        sanitizeForSheet_(entry.detail),
        entry.ok ? 'OK' : 'ERROR'
      ]);
      return;
    } catch (err) {
      console.error(JSON.stringify({ event: 'audit_log_sheet_error', error: String((err && err.message) || err) }));
    }
  }
  try {
    const props = PropertiesService.getScriptProperties();
    const raw = props.getProperty(PROPS_KEYS.auditLog);
    let list = [];
    if (raw) {
      try { list = JSON.parse(raw); } catch (_e) { list = []; }
    }
    if (!Array.isArray(list)) list = [];
    list.unshift(entry);
    props.setProperty(PROPS_KEYS.auditLog, JSON.stringify(list.slice(0, 80)));
  } catch (err) {
    console.error(JSON.stringify({ event: 'audit_log_props_error', error: String((err && err.message) || err) }));
  }
}

function loadAuditLogs_(limit) {
  const maxItems = limit || 100;
  const sheetId = getConfiguredSheetId_();
  if (sheetId) {
    try {
      const sheet = getOrCreateAuditLogSheet_(sheetId);
      const rows = sheet.getDataRange().getValues();
      const out = [];
      for (let i = rows.length - 1; i >= 1 && out.length < maxItems; i--) {
        out.push({
          createdAt: String(rows[i][0] || ''),
          event: String(rows[i][1] || ''),
          detail: String(rows[i][2] || ''),
          ok: String(rows[i][3] || '').toUpperCase() !== 'ERROR'
        });
      }
      return out;
    } catch (err) {
      console.error(JSON.stringify({ event: 'load_audit_sheet_error', error: String((err && err.message) || err) }));
    }
  }
  const raw = PropertiesService.getScriptProperties().getProperty(PROPS_KEYS.auditLog);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.slice(0, maxItems);
    } catch (_e) {}
  }
  return [];
}

function sendQuoteEmail_(recipient, config, q) {
  const itemLines = q.items.map(function (it) {
    const bulk = it.bulkDiscountRate > 0 ? ' (desc. vol. -' + it.bulkDiscountRate + '%)' : '';
    return '- ' + it.name + ': ' + it.qty + ' ' + it.unit + ' × ' + it.unitPrice + bulk + ' = ' + it.lineTotal;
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
    q.appliedPackage ? ('Combo aplicado: ' + q.appliedPackage.name + ' (-' + q.appliedPackage.discountPercent + '%)') : null,
    '',
    'Detalle de servicios:',
    itemLines.join('\n'),
    '',
    q.totals.volumeDiscountTotal > 0 ? ('Ahorro por volumen incluido: -' + q.totals.volumeDiscountTotal) : null,
    'Subtotal: ' + q.totals.currencyCode + ' ' + q.totals.subtotal,
    q.totals.packageDiscountAmount > 0 ? ('Descuento combo: -' + q.totals.packageDiscountAmount) : null,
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

function getAppliedBulkTier_(service, qty) {
  const tiers = Array.isArray(service.bulkTiers) ? service.bulkTiers : [];
  let best = null;
  tiers.forEach(function (t) {
    if (qty >= t.minQty && (!best || t.minQty > best.minQty)) {
      best = t;
    }
  });
  return best;
}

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
    trackStock: src.trackStock !== false,
    autoDeductStockOnApprove: src.autoDeductStockOnApprove !== false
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
    if (!name || name.length < 2) throw new Error('El nombre del servicio debe tener al menos 2 caracteres.');
    if (!isFinite(unitPrice) || unitPrice < 0) throw new Error('El precio unitario debe ser un número mayor o igual a 0.');
  }

  let stock = null;
  if (src.stock !== '' && src.stock !== null && src.stock !== undefined) {
    const parsedStock = Number(src.stock);
    if (isFinite(parsedStock) && parsedStock >= 0) stock = roundNumber_(parsedStock, 3);
    else if (!permissive) throw new Error('La disponibilidad/stock debe ser mayor o igual a 0, o vacía.');
  }

  const bulkTiers = [];
  if (Array.isArray(src.bulkTiers)) {
    src.bulkTiers.slice(0, 6).forEach(function (t) {
      if (!t || typeof t !== 'object') return;
      const mq = roundNumber_(Number(t.minQty), 3);
      const dp = clampNumber_(t.discountPercent, 0, 100);
      if (isFinite(mq) && mq > 0 && dp > 0) {
        bulkTiers.push({ minQty: mq, discountPercent: dp });
      }
    });
    bulkTiers.sort(function (a, b) { return a.minQty - b.minQty; });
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
    bulkTiers: bulkTiers,
    active: src.active !== false
  };
}

function normalizePackage_(input, validServiceIds, permissive) {
  const src = input && typeof input === 'object' ? input : {};
  const id = sanitizeLine_(src.id, 60) || generatePackageId_();
  const name = sanitizeLine_(src.name, 100);
  const description = sanitizeMultiline_(src.description, 300);
  const discountPercent = clampNumber_(src.discountPercent, 0, 100);

  const items = [];
  if (Array.isArray(src.items)) {
    src.items.slice(0, 20).forEach(function (it) {
      if (!it || typeof it !== 'object') return;
      const sid = sanitizeLine_(it.serviceId, 60);
      const qty = roundNumber_(Number(it.qty), 3);
      if (!sid || !isFinite(qty) || qty <= 0) return;
      if (validServiceIds && !validServiceIds[sid]) return;
      items.push({ serviceId: sid, qty: qty });
    });
  }

  if (!permissive) {
    if (!name || name.length < 2) throw new Error('El nombre del combo debe tener al menos 2 caracteres.');
    if (items.length === 0) throw new Error('Agrega al menos un servicio válido al combo.');
  }

  return {
    id: id,
    name: name || 'Combo',
    description: description,
    discountPercent: discountPercent,
    items: items,
    active: src.active !== false
  };
}

function normalizeStringList_(value, fallback, maxItemLen, maxItems) {
  let list = [];
  if (Array.isArray(value)) list = value;
  else if (typeof value === 'string') list = value.split(',');
  else return fallback.slice();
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

function generatePackageId_() {
  return 'PKG-' + Utilities.getUuid().slice(0, 6).toUpperCase();
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function sanitizeLine_(value, maxLength) {
  return String(value == null ? '' : value).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function sanitizeMultiline_(value, maxLength) {
  return String(value == null ? '' : value).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim().slice(0, maxLength);
}

function sanitizeForSheet_(value) {
  const text = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) return "'" + text;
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
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function sha256Hex_(raw) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    const n = b < 0 ? b + 256 : b;
    return ('0' + n.toString(16)).slice(-2);
  }).join('');
}
