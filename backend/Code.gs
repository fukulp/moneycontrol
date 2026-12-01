/**
 * ============================================================
 *  MONEY MANAGER — Backend (Google Apps Script + Google Sheets)
 * ============================================================
 *
 *  Este script convierte un Google Sheet en la base de datos y la API
 *  de la app. La pantalla (index.html) vive aparte, para poder
 *  funcionar sin conexión, y se comunica con esta API vía doPost.
 *
 *  PRIMEROS PASOS
 *   1. Ejecutá setup() una vez: crea las hojas, los datos iniciales,
 *      el token de acceso y el disparador mensual.
 *   2. Ejecutá mostrarToken() y copiá el token del registro.
 *   3. Implementar → Nueva implementación → Aplicación web
 *      (Ejecutar como: Yo · Quién tiene acceso: Cualquier usuario).
 *
 *  REGLAS DE VENCIMIENTO / CIERRE (columnas "vencimiento" y "cierre")
 *   "10"      → día 10 de cada mes
 *   "2-habil" → 2º día hábil del mes (sin sábados, domingos ni feriados)
 *   "3-jue"   → 3er jueves del mes (lun, mar, mie, jue, vie, sab, dom)
 * ============================================================
 */

const TZ = 'America/Argentina/Buenos_Aires';
const VERSION = 13;   // la app avisa si la planilla corre una versión más vieja de este código

// Estructura de cada hoja: nombre → columnas
const HOJAS = {
  Config:         ['clave', 'valor'],
  Cuentas:        ['id', 'nombre', 'tipo', 'moneda', 'saldo_inicial', 'ambito', 'colchon', 'activa', 'creado', 'icono', 'color'],
  Categorias:     ['id', 'nombre', 'padre', 'tipo', 'ambito', 'presupuesto', 'activa', 'icono', 'color'],
  Movimientos:    ['id', 'fecha', 'tipo', 'monto', 'moneda', 'cuenta', 'cuenta_destino', 'monto_destino',
                   'categoria', 'ambito', 'deuda', 'nota', 'creado',
                   'tarjeta', 'cuotas', 'sub', 'titulo', 'hora'],   // sub: a quién o a qué corresponde dentro del ámbito (ej. Fuku, Atocha)   // compra con tarjeta: id de la tarjeta (deuda) y cantidad de cuotas
  Deudas:         ['id', 'tipo', 'acreedor', 'moneda', 'saldo_inicial', 'fecha_alta', 'cuota', 'cuotas_restantes',
                   'vencimiento', 'cierre', 'tasa', 'pago_minimo', 'estado', 'notas', 'creado',
                   'iva', 'cargos', 'icono', 'color'],   // iva: % sobre intereses (préstamos) · cargos: seguro y otros fijos por mes
  DeudaEventos:   ['id', 'deuda', 'fecha', 'tipo', 'monto', 'nota', 'creado'],
  // Cuotas que ya venías pagando antes de usar la app. fecha_primera = mes (aaaa-mm) del cierre en que entra la próxima cuota
  TarjetaCuotas:  ['id', 'deuda', 'descripcion', 'monto_cuota', 'cuotas_totales', 'cuota_actual', 'fecha_primera', 'categoria', 'creado'],
  HistorialDeuda: ['mes', 'deuda_total_ars', 'deuda_total_usd', 'tipo_cambio', 'creado'],
  // Fechas reales de un resumen de tarjeta (tienen prioridad sobre la regla). mes = aaaa-mm del cierre
  Cierres:        ['id', 'deuda', 'mes', 'cierre', 'vence', 'creado'],
  Log:            ['op_id', 'accion', 'creado']   // operaciones ya procesadas (evita duplicados)
};

// Columnas que guardan fechas como texto "aaaa-mm-dd"
const COLS_FECHA = ['fecha', 'fecha_alta', 'fecha_primera'];

// Feriados nacionales de fecha fija (MM-DD). Los movibles se agregan en Config → feriados.
const FERIADOS_FIJOS = ['01-01', '03-24', '04-02', '05-01', '05-25', '06-20', '07-09', '12-08', '12-25'];

const CONFIG_INICIAL = {
  tipo_cambio: '',
  tipo_cambio_fecha: '',
  meta_colchon: 10000000,
  limite_cuotas: 15,      // % de los ingresos que pueden ir a cuotas de tarjeta
  monto_mensual_deudas: 700000,
  feriados: ''            // ej: 2027-02-08,2027-02-09 (carnaval)
};

const CUENTAS_INICIALES = [
  // id, nombre, tipo, moneda
  ['cta_efectivo', 'Efectivo', 'efectivo', 'ARS'],
  ['cta_mp', 'Mercado Pago', 'billetera', 'ARS'],
  ['cta_bna', 'Banco Nación', 'banco', 'ARS'],
  ['cta_bapro', 'Banco Provincia', 'banco', 'ARS']
];

const CATEGORIAS_INICIALES = [
  // id, nombre, padre, tipo, ámbito sugerido
  ['cat_comida', 'Comida', '', 'egreso', ''],
  ['cat_super', 'Supermercado', 'cat_comida', 'egreso', ''],
  ['cat_delivery', 'Delivery y salidas', 'cat_comida', 'egreso', ''],
  ['cat_servicios', 'Servicios', '', 'egreso', ''],
  ['cat_luz', 'Luz', 'cat_servicios', 'egreso', ''],
  ['cat_gas', 'Gas', 'cat_servicios', 'egreso', ''],
  ['cat_agua', 'Agua', 'cat_servicios', 'egreso', ''],
  ['cat_internet', 'Internet y celular', 'cat_servicios', 'egreso', ''],
  ['cat_alquiler', 'Alquiler', '', 'egreso', 'PERSONAL'],
  ['cat_transporte', 'Transporte', '', 'egreso', ''],
  ['cat_combustible', 'Combustible', 'cat_transporte', 'egreso', ''],
  ['cat_transp_pub', 'Transporte público', 'cat_transporte', 'egreso', ''],
  ['cat_salud', 'Salud', '', 'egreso', 'PERSONAL'],
  ['cat_ocio', 'Ocio', '', 'egreso', 'PERSONAL'],
  ['cat_hogar', 'Hogar', '', 'egreso', 'PERSONAL'],
  ['cat_ropa', 'Ropa', '', 'egreso', 'PERSONAL'],
  ['cat_impuestos', 'Impuestos', '', 'egreso', ''],
  ['cat_deudas', 'Pago de deudas', '', 'egreso', 'PERSONAL'],   // id fijo: la app lo usa para pagos
  ['cat_intereses', 'Intereses y comisiones', '', 'egreso', 'PERSONAL'],   // id fijo: intereses de deudas
  ['cat_neg_insumos', 'Negocio-Insumos', '', 'egreso', 'NEGOCIO'],
  ['cat_neg_servicios', 'Negocio-Servicios', '', 'egreso', 'NEGOCIO'],
  ['cat_neg_envios', 'Negocio-Envíos', '', 'egreso', 'NEGOCIO'],
  ['cat_otros_eg', 'Otros gastos', '', 'egreso', ''],
  ['cat_sueldo', 'Sueldo', '', 'ingreso', 'PERSONAL'],
  ['cat_neg_ventas', 'Negocio-Ventas', '', 'ingreso', 'NEGOCIO'],
  ['cat_otros_in', 'Otros ingresos', '', 'ingreso', '']
];

// Clasificación dentro de cada ámbito (editable desde la app, se guarda en Config → subambitos)
const SUBAMBITOS_INICIALES = [
  { id: 'fuku', nombre: 'Fuku', ambito: 'PERSONAL', color: '#0a6cff' },
  { id: 'sari', nombre: 'Sari', ambito: 'PERSONAL', color: '#ec3d77' },
  { id: 'atocha', nombre: 'Atocha', ambito: 'NEGOCIO', color: '#f08a00' },
  { id: 'proxies', nombre: 'Proxies', ambito: 'NEGOCIO', color: '#a64fd8' }
];

const CATS_RAPIDAS_DEFAULT = ['cat_super', 'cat_delivery', 'cat_transporte', 'cat_servicios',
                              'cat_neg_insumos', 'cat_deudas', 'cat_sueldo', 'cat_neg_ventas'];

/* ============================================================
 *  SETUP
 * ============================================================ */

/** Crea todo lo necesario. Se puede ejecutar más de una vez: no borra datos. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.keys(HOJAS).forEach(nombre => {
    let sh = ss.getSheetByName(nombre);
    if (!sh) sh = ss.insertSheet(nombre);
    completarEncabezados(sh, HOJAS[nombre]);
    if (sh.getLastRow() === 0) {
      const cols = HOJAS[nombre];
      sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
      sh.setFrozenRows(1);
      // Columnas de fecha como texto, para evitar problemas de zona horaria
      cols.forEach((c, i) => {
        if (COLS_FECHA.indexOf(c) >= 0 || c === 'mes') sh.getRange(2, i + 1, 999, 1).setNumberFormat('@');
      });
    }
  });

  // Config inicial
  const cfg = leerConfig();
  Object.keys(CONFIG_INICIAL).forEach(k => {
    if (!(k in cfg)) appendRow('Config', { clave: k, valor: CONFIG_INICIAL[k] });
  });

  // Cuentas y categorías iniciales (solo si las hojas están vacías)
  if (readTable('Cuentas').length === 0) {
    CUENTAS_INICIALES.forEach(c => appendRow('Cuentas', {
      id: c[0], nombre: c[1], tipo: c[2], moneda: c[3], saldo_inicial: 0,
      ambito: '', colchon: false, activa: true, creado: new Date()
    }));
  }
  if (readTable('Categorias').length === 0) {
    CATEGORIAS_INICIALES.forEach(c => appendRow('Categorias', {
      id: c[0], nombre: c[1], padre: c[2], tipo: c[3], ambito: c[4], presupuesto: '', activa: true
    }));
  }

  // Borrar la Hoja 1 vacía que trae todo Sheet nuevo
  const h1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (h1 && h1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(h1);

  // Token de acceso
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TOKEN')) props.setProperty('TOKEN', Utilities.getUuid().replace(/-/g, ''));

  // Disparador: foto mensual de la deuda (día 1, 6 AM)
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'snapshotMensual')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('snapshotMensual').timeBased().onMonthDay(1).atHour(6).create();

  Logger.log('Setup listo. Tu token es: ' + props.getProperty('TOKEN'));
}

/** Agrega al encabezado las columnas nuevas de versiones posteriores (no toca los datos). */
function completarEncabezados(sh, cols) {
  if (sh.getLastRow() === 0) return;
  const ancho = Math.max(sh.getLastColumn(), 1);
  const actual = sh.getRange(1, 1, 1, ancho).getValues()[0];
  if (actual.length >= cols.length && cols.every((c, i) => actual[i] === c)) return;
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
}

/** Ajustes de versiones nuevas sobre planillas ya creadas. */
function migrar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(HOJAS).forEach(n => {   // hojas nuevas de versiones posteriores
    if (ss.getSheetByName(n)) return;
    const sh = ss.insertSheet(n);
    sh.getRange(1, 1, 1, HOJAS[n].length).setValues([HOJAS[n]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  ['Cuentas', 'Categorias', 'Deudas', 'Movimientos', 'TarjetaCuotas'].forEach(n => completarEncabezados(hoja(n), HOJAS[n]));
  if (!buscar('Categorias', 'cat_intereses')) {
    appendRow('Categorias', { id: 'cat_intereses', nombre: 'Intereses y comisiones', padre: '', tipo: 'egreso', ambito: 'PERSONAL', presupuesto: '', activa: true });
  }
  const cfg = leerConfig();
  if (!('limite_cuotas' in cfg)) appendRow('Config', { clave: 'limite_cuotas', valor: 15 });
  if (!('subambitos' in cfg)) appendRow('Config', { clave: 'subambitos', valor: JSON.stringify(SUBAMBITOS_INICIALES) });
}

/** Muestra el token en el registro de ejecución. */
function mostrarToken() {
  Logger.log('Token: ' + PropertiesService.getScriptProperties().getProperty('TOKEN'));
}

/** Genera un token nuevo (el anterior deja de funcionar). */
function regenerarToken() {
  PropertiesService.getScriptProperties().setProperty('TOKEN', Utilities.getUuid().replace(/-/g, ''));
  mostrarToken();
}

/** Guarda la deuda total del momento. Lo ejecuta el disparador del día 1. */
function snapshotMensual() {
  const b = bootstrap();
  const mes = hoyStr().slice(0, 7);
  const ya = readTable('HistorialDeuda').some(r => String(r.mes) === mes);
  if (ya) return;
  appendRow('HistorialDeuda', {
    mes: mes,
    deuda_total_ars: b.dashboard.deudaTotal,
    deuda_total_usd: b.dashboard.tipoCambio ? b.dashboard.deudaTotal / b.dashboard.tipoCambio : '',
    tipo_cambio: b.dashboard.tipoCambio || '',
    creado: new Date()
  });
}

/* ============================================================
 *  API
 * ============================================================ */

function doGet() {
  return json({ ok: true, app: 'Money Manager API', version: VERSION, mensaje: 'La API funciona. Usá la app para conectarte.' });
}

/**
 * Recibe: { token, ops: [{ id, action, data, ts }] }
 * Aplica cada operación una sola vez (las ya procesadas se ignoran)
 * y devuelve todos los datos actualizados.
 */
function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'Pedido inválido' });
  }
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || req.token !== token) return json({ ok: false, error: 'Token inválido' });

  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    migrar();
    const hechos = [];
    const errores = [];
    const procesados = new Set(readTable('Log').map(r => String(r.op_id)));

    (req.ops || []).forEach(op => {
      if (!op || !op.id) return;
      if (procesados.has(String(op.id))) { hechos.push(op.id); return; }
      try {
        aplicarOp(op);
        appendRow('Log', { op_id: op.id, accion: op.action, creado: new Date() });
        hechos.push(op.id);
      } catch (err) {
        errores.push({ id: op.id, error: String(err && err.message || err) });
      }
    });

    return json({ ok: true, hechos: hechos, errores: errores, data: bootstrap() });
  } finally {
    lock.releaseLock();
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================
 *  OPERACIONES
 * ============================================================ */

function aplicarOp(op) {
  const d = op.data || {};
  const creado = op.ts ? new Date(op.ts) : new Date();

  switch (op.action) {

    case 'mov.add':
      appendRow('Movimientos', Object.assign({ id: op.id }, armarMovimiento(d), { creado: creado }));
      return;

    case 'mov.edit': {
      // Se conserva la fecha de carga original: ordena los pagos de deudas
      if (!buscar('Movimientos', d.id)) throw new Error('El movimiento ya no existe');
      actualizarFila('Movimientos', d.id, armarMovimiento(d));
      return;
    }

    case 'plan.save': {
      const tj = buscar('Deudas', d.deuda);
      if (!tj || tj.tipo !== 'tarjeta') throw new Error('Tarjeta inexistente');
      const campos = {
        deuda: tj.id, descripcion: req(d.descripcion, 'Falta la descripción'),
        monto_cuota: num(d.monto_cuota), cuotas_totales: Math.max(1, Math.round(num(d.cuotas_totales))),
        cuota_actual: 1, fecha_primera: /^\d{4}-\d{2}$/.test(String(d.fecha_primera)) ? d.fecha_primera : hoyStr().slice(0, 7),
        categoria: d.categoria || ''
      };
      if (!(campos.monto_cuota > 0)) throw new Error('El monto de la cuota tiene que ser mayor a cero');
      guardar('TarjetaCuotas', d, op.id, campos, { creado: creado });
      return;
    }

    case 'cierres.save': {
      // fechas: [{ mes, cierre, vence }]. Vacías = volver a la regla automática
      const tj = buscar('Deudas', d.deuda);
      if (!tj || tj.tipo !== 'tarjeta') throw new Error('Tarjeta inexistente');
      (d.fechas || []).forEach(f => {
        const cierre = validarFecha(f.cierre), vence = validarFecha(f.vence);
        const mes = /^\d{4}-\d{2}$/.test(String(f.mes)) ? String(f.mes) : (cierre ? cierre.slice(0, 7) : '');
        if (!mes) return;
        if (cierre && vence && vence <= cierre) throw new Error('El vencimiento tiene que ser después del cierre');
        const fila = readTable('Cierres').filter(r => r.deuda === tj.id && String(r.mes) === mes)[0];
        if (!cierre && !vence) { if (fila) borrarFila('Cierres', fila.id); return; }
        if (fila) actualizarFila('Cierres', fila.id, { cierre: cierre, vence: vence });
        else appendRow('Cierres', { id: Utilities.getUuid(), deuda: tj.id, mes: mes, cierre: cierre, vence: vence, creado: creado });
      });
      return;
    }

    case 'plan.del':
      borrarFila('TarjetaCuotas', d.id);
      return;

    case 'mov.del':
      borrarFila('Movimientos', d.id);
      return;

    case 'cuenta.save':
      guardar('Cuentas', d, op.id, {
        nombre: req(d.nombre, 'Falta el nombre'),
        tipo: d.tipo || 'efectivo',
        moneda: d.moneda === 'USD' ? 'USD' : 'ARS',
        saldo_inicial: num(d.saldo_inicial),
        ambito: d.ambito || '',
        colchon: !!d.colchon,
        activa: d.activa !== false,
        icono: limpiarIcono(d.icono), color: limpiarColor(d.color)
      }, { creado: creado });
      return;

    case 'cat.save':
      guardar('Categorias', d, op.id, {
        nombre: req(d.nombre, 'Falta el nombre'),
        padre: d.padre || '',
        tipo: d.tipo === 'ingreso' ? 'ingreso' : 'egreso',
        ambito: d.ambito || '',
        presupuesto: num(d.presupuesto) || '',
        activa: d.activa !== false,
        icono: limpiarIcono(d.icono), color: limpiarColor(d.color)
      }, {});
      return;

    case 'deuda.save':
      guardar('Deudas', d, op.id, {
        tipo: ['tarjeta', 'prestamo', 'personal'].indexOf(d.tipo) >= 0 ? d.tipo : 'personal',
        acreedor: req(d.acreedor, 'Falta el acreedor'),
        moneda: d.moneda === 'USD' ? 'USD' : 'ARS',
        saldo_inicial: num(d.saldo_inicial),
        cuota: num(d.cuota) || '',
        cuotas_restantes: num(d.cuotas_restantes) || '',
        vencimiento: String(d.vencimiento || '').trim(),
        cierre: String(d.cierre || '').trim(),
        tasa: num(d.tasa) || '',
        pago_minimo: num(d.pago_minimo) || '',
        iva: d.iva === '' || d.iva === undefined ? '' : num(d.iva),
        cargos: num(d.cargos) || '',
        icono: limpiarIcono(d.icono), color: limpiarColor(d.color),
        estado: d.estado === 'cancelada' ? 'cancelada' : 'activa',
        notas: String(d.notas || '')
      }, { fecha_alta: hoyStr(), creado: creado });
      return;

    case 'deuda.evento': {
      const deuda = buscar('Deudas', d.deuda);
      if (!deuda) throw new Error('Deuda inexistente');
      const tipos = ['resumen', 'interes', 'consumo', 'ajuste'];
      if (tipos.indexOf(d.tipo) < 0) throw new Error('Tipo de evento inválido');
      const monto = num(d.monto);
      if (d.tipo !== 'ajuste' && !(monto >= 0)) throw new Error('Monto inválido');
      appendRow('DeudaEventos', {
        id: op.id, deuda: deuda.id, fecha: validarFecha(d.fecha) || hoyStr(),
        tipo: d.tipo, monto: monto, nota: String(d.nota || ''), creado: creado
      });
      // Un resumen nuevo de tarjeta también actualiza el pago mínimo
      if (d.tipo === 'resumen' && d.pago_minimo !== undefined && d.pago_minimo !== '') {
        actualizarFila('Deudas', deuda.id, { pago_minimo: num(d.pago_minimo) });
      }
      return;
    }

    case 'config.set':
      Object.keys(d).forEach(k => setConfig(k, d[k]));
      return;

    default:
      throw new Error('Acción desconocida: ' + op.action);
  }
}

/** Valida los datos de un movimiento y devuelve la fila (sin id ni fecha de carga). */
function armarMovimiento(d) {
  const tipos = ['ingreso', 'egreso', 'transferencia'];
  if (tipos.indexOf(d.tipo) < 0) throw new Error('Tipo de movimiento inválido');
  const monto = num(d.monto);
  if (!(monto > 0)) throw new Error('El monto tiene que ser mayor a cero');
  if (d.tarjeta) {
    // Compra con tarjeta: no toca ninguna cuenta, suma a la deuda de la tarjeta
    const tj = buscar('Deudas', d.tarjeta);
    if (!tj || tj.tipo !== 'tarjeta') throw new Error('Tarjeta inexistente');
    if (d.tipo !== 'egreso') throw new Error('Con tarjeta solo se cargan gastos');
    return {
      fecha: validarFecha(d.fecha) || hoyStr(), tipo: 'egreso', monto: monto, moneda: tj.moneda || 'ARS',
      cuenta: '', cuenta_destino: '', monto_destino: '', categoria: d.categoria || '',
      ambito: d.ambito === 'NEGOCIO' ? 'NEGOCIO' : 'PERSONAL', deuda: '', nota: String(d.nota || '').slice(0, 300),
      tarjeta: tj.id, cuotas: Math.max(1, Math.min(60, Math.round(num(d.cuotas) || 1))), sub: limpiarSub(d.sub),
      titulo: String(d.titulo || '').slice(0, 80), hora: validarHora(d.hora) ? "'" + validarHora(d.hora) : ''   /* el apóstrofo evita que Sheets la convierta en fecha */
    };
  }
  const cuenta = buscar('Cuentas', d.cuenta);
  if (!cuenta) throw new Error('Cuenta inexistente');
  let destino = null;
  if (d.tipo === 'transferencia') {
    destino = buscar('Cuentas', d.cuenta_destino);
    if (!destino) throw new Error('Cuenta destino inexistente');
    if (destino.id === cuenta.id) throw new Error('Origen y destino son la misma cuenta');
  }
  return {
    fecha: validarFecha(d.fecha) || hoyStr(),
    tipo: d.tipo,
    monto: monto,
    moneda: cuenta.moneda,               // la moneda la define la cuenta
    cuenta: cuenta.id,
    cuenta_destino: destino ? destino.id : '',
    monto_destino: num(d.monto_destino) || '',
    categoria: d.tipo === 'transferencia' ? '' : (d.categoria || ''),
    ambito: d.ambito === 'NEGOCIO' ? 'NEGOCIO' : 'PERSONAL',
    deuda: d.tipo === 'egreso' ? (d.deuda || '') : '',
    nota: String(d.nota || '').slice(0, 300),
    tarjeta: '', cuotas: '', sub: d.tipo === 'transferencia' ? '' : limpiarSub(d.sub),
    titulo: String(d.titulo || '').slice(0, 80), hora: validarHora(d.hora) ? "'" + validarHora(d.hora) : ''
  };
}

/** Sheets puede devolver la hora como fecha; se normaliza a HH:MM. */
function horaTexto(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'HH:mm');
  return validarHora(String(v || '').replace(/^'/, ''));
}
function limpiarSub(v) { return /^[a-z0-9_-]{1,30}$/i.test(String(v || '')) ? String(v) : ''; }
function limpiarIcono(v) { return /^[a-zA-Z]{1,20}$/.test(String(v || '')) ? String(v) : ''; }
function limpiarColor(v) { return /^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v) : ''; }

/** Inserta (si no hay id) o actualiza (si hay id) un registro. */
function guardar(hoja, d, nuevoId, campos, soloAlCrear) {
  if (d.id && buscar(hoja, d.id)) {
    actualizarFila(hoja, d.id, campos);
  } else {
    appendRow(hoja, Object.assign({ id: d.id || nuevoId }, campos, soloAlCrear));
  }
}

/* ============================================================
 *  DATOS PARA LA APP
 * ============================================================ */

function bootstrap() {
  const cfg = leerConfig();
  const tc = num(cfg.tipo_cambio);
  const hoy = hoyStr();
  const mes = hoy.slice(0, 7);
  const feriados = listaFeriados(cfg);

  const cuentas = readTable('Cuentas');
  const categorias = readTable('Categorias');
  const movs = readTable('Movimientos');
  const deudas = readTable('Deudas');
  const eventos = readTable('DeudaEventos');
  const historial = readTable('HistorialDeuda');
  const planesPrevios = readTable('TarjetaCuotas');
  // Fechas reales cargadas por resumen: quedan dentro de cada tarjeta
  const cierresReales = readTable('Cierres');
  deudas.forEach(d => {
    d._cierres = {};
    cierresReales.filter(c => c.deuda === d.id).forEach(c => { d._cierres[String(c.mes)] = { cierre: c.cierre || '', vence: c.vence || '' }; });
  });
  const catNom = {};
  categorias.forEach(c => { catNom[c.id] = c.nombre; });

  const aArs = (monto, moneda) => moneda === 'USD' ? monto * tc : monto;

  // --- Saldos de cuentas ---
  const saldo = {};
  cuentas.forEach(c => { saldo[c.id] = num(c.saldo_inicial); });
  movs.forEach(m => {
    const monto = num(m.monto);
    if (m.tarjeta) return;   // las compras con tarjeta no mueven ninguna cuenta
    if (m.tipo === 'ingreso') saldo[m.cuenta] = (saldo[m.cuenta] || 0) + monto;
    else if (m.tipo === 'egreso') saldo[m.cuenta] = (saldo[m.cuenta] || 0) - monto;
    else if (m.tipo === 'transferencia') {
      saldo[m.cuenta] = (saldo[m.cuenta] || 0) - monto;
      saldo[m.cuenta_destino] = (saldo[m.cuenta_destino] || 0) + (num(m.monto_destino) || monto);
    }
  });
  const cuentasOut = cuentas.map(c => ({
    id: c.id, nombre: c.nombre, tipo: c.tipo, moneda: c.moneda || 'ARS',
    saldo_inicial: num(c.saldo_inicial), ambito: c.ambito || '',
    colchon: bool(c.colchon), activa: bool(c.activa),
    saldo: redondear(saldo[c.id] || 0),
    icono: c.icono || '', color: c.color || ''
  }));

  // --- Deudas ---
  const desglosePagos = {};   // id de movimiento → { capital, interes, iva, cargos }
  const deudasOut = deudas.map(d => {
    const planes = d.tipo === 'tarjeta' ? planesTarjeta(d, movs, planesPrevios, feriados, catNom) : [];
    const info = { pagos: {}, capital: 0, intereses: 0 };
    const s = redondear(saldoDeuda(d, eventos, movs, planes, feriados, info));
    if (esPrestamoConTasa(d)) Object.keys(info.pagos).forEach(k => { desglosePagos[k] = info.pagos[k]; });
    const cuota = num(d.cuota);
    // Vencimientos: si ya hay un pago entre el vencimiento anterior y el próximo, ese ya está pagado
    const fechasPago = movs.filter(m => m.deuda === d.id && m.tipo === 'egreso').map(m => String(m.fecha));
    let proxVto = d.vencimiento ? proximaFecha(d.vencimiento, hoy, feriados) : '';
    let vtoPagado = '';
    if (proxVto && d.tipo !== 'tarjeta') {
      const anterior = sumarMesesRegla(d.vencimiento, proxVto, -1, feriados);
      if (fechasPago.some(f => f > anterior && f <= proxVto)) {
        vtoPagado = proxVto;
        proxVto = sumarMesesRegla(d.vencimiento, proxVto, 1, feriados);
      }
    }
    const proxCierre = d.cierre ? proximaFecha(d.cierre, hoy, feriados) : '';
    let cuotasEst = '', finEst = '', proxCuota = cuota, detalle = null, totalAPagar = '';
    if (esPrestamoConTasa(d) && s > 0) {
      // Sistema francés: cuota pura fija + IVA sobre el interés (que baja mes a mes) + cargos
      const plan = cronograma(s, d);
      cuotasEst = plan.cuotas.length;
      detalle = plan.cuotas[0];
      proxCuota = detalle ? detalle.total : cuota;
      totalAPagar = redondear(plan.total);
      if (proxVto && cuotasEst) finEst = sumarMesesRegla(d.vencimiento, proxVto, cuotasEst - 1, feriados);
    } else if (cuota > 0 && s > 0) {
      cuotasEst = Math.ceil(s / cuota - 1e-9);
      if (proxVto) finEst = sumarMesesRegla(d.vencimiento, proxVto, cuotasEst - 1, feriados);
    }
    let resTj = null, pVto = proxVto, pCierre = proxCierre;
    if (d.tipo === 'tarjeta') {
      resTj = resumenTarjeta(d, planes, hoy, feriados);
      pCierre = resTj.periodos[0].cierre;
      // Un resumen está pagado si hay un pago después de su cierre y hasta su vencimiento
      const cand = [resTj.anterior, resTj.periodos[0], resTj.periodos[1]].filter(p => p.vence && p.vence >= hoy);
      const pendiente = cand.filter(p => {
        const pagado = fechasPago.some(f => f > p.cierre && f <= p.vence);
        if (pagado) vtoPagado = p.vence;
        return !pagado;
      })[0];
      pVto = pendiente ? pendiente.vence : '';
    }
    return {
      id: d.id, tipo: d.tipo, acreedor: d.acreedor, moneda: d.moneda || 'ARS', icono: d.icono || '', color: d.color || '',
      saldo_inicial: num(d.saldo_inicial), cuota: cuota, cuotas_restantes: num(d.cuotas_restantes),
      vencimiento: d.vencimiento || '', cierre: d.cierre || '', tasa: num(d.tasa),
      pago_minimo: num(d.pago_minimo), estado: d.estado || 'activa', notas: d.notas || '',
      fecha_alta: d.fecha_alta || '',
      saldo: s, saldoArs: redondear(aArs(s, d.moneda)),
      proxVto: pVto, vtoPagado: vtoPagado, proxCierre: pCierre, cuotasEst: cuotasEst, finEst: finEst,
      iva: d.iva === '' || d.iva === undefined ? '' : num(d.iva), cargos: num(d.cargos),
      proxCuota: redondear(proxCuota || 0), detalleCuota: detalle, totalAPagar: totalAPagar,
      interesesFuturos: totalAPagar ? redondear(totalAPagar - s) : '',
      pagadoCapital: redondear(info.capital), pagadoIntereses: redondear(info.intereses),
      // Todo lo que bajó la deuda con pagos desde que se cargó (en préstamos con tasa, solo la parte de capital)
      pagado: redondear(movs.filter(m => m.deuda === d.id && m.tipo === 'egreso').reduce((a, m) => {
        const dg = info.pagos[m.id];
        return a + (dg && esPrestamoConTasa(d) ? dg.capital : (num(m.monto_destino) || num(m.monto)));
      }, 0)),
      tarjeta: resTj
    };
  });
  const activas = deudasOut.filter(d => d.estado === 'activa');

  // --- Totales por mes (últimos 12 meses) ---
  const meses = {};
  for (let k = 11; k >= 0; k--) {
    const d = aFecha(mes + '-01');
    d.setUTCMonth(d.getUTCMonth() - k);
    const clave = aStr(d).slice(0, 7);
    meses[clave] = { mes: clave, ingresos: { PERSONAL: 0, NEGOCIO: 0 }, egresos: { PERSONAL: 0, NEGOCIO: 0 },
                     pagosDeudas: 0, categorias: {}, cantidad: 0, subs: {},   // subs: { sub: { ing, egr } } (consumo)
                     // Flujo de caja: plata que entró y salió de las cuentas (pagos de tarjeta y cuotas completas incluidos)
                     caja: { entradas: { PERSONAL: 0, NEGOCIO: 0 }, salidas: { PERSONAL: 0, NEGOCIO: 0 }, categorias: {}, deudas: {}, subs: {} } };
  }
  const esTarjeta = {};
  deudas.forEach(d => { esTarjeta[d.id] = d.tipo === 'tarjeta'; });
  const sumarSub = (obj, sub, campo, v) => {
    const k = sub || '_';
    obj[k] = obj[k] || { ing: 0, egr: 0 };
    obj[k][campo] = redondear(obj[k][campo] + v);
  };
  const sumarGasto = (clave, amb, cat, v, sub) => {
    const M = meses[clave]; if (!M) return;
    M.egresos[amb] += v;
    sumarSub(M.subs, sub, 'egr', v);
    M.categorias[cat] = redondear((M.categorias[cat] || 0) + v);
  };
  movs.forEach(m => {
    if (m.tipo === 'transferencia') return;
    const v = aArs(num(m.monto), m.moneda);
    const amb = m.ambito === 'NEGOCIO' ? 'NEGOCIO' : 'PERSONAL';
    const clave = String(m.fecha).slice(0, 7);
    if (!m.tarjeta && meses[clave]) {
      const C = meses[clave].caja, cat = m.categoria || '_sin';
      if (m.tipo === 'ingreso') { C.entradas[amb] += v; C.categorias[cat] = redondear((C.categorias[cat] || 0) + v); sumarSub(C.subs, m.sub, 'ing', v); }
      else {
        C.salidas[amb] += v;
        sumarSub(C.subs, m.sub, 'egr', v);
        if (m.deuda) C.deudas[m.deuda] = redondear((C.deudas[m.deuda] || 0) + v);
        else C.categorias[cat] = redondear((C.categorias[cat] || 0) + v);
      }
    }
    if (m.tarjeta) {
      // Compra con tarjeta: el gasto se reparte una cuota por mes desde el mes de la compra
      const n = Math.max(1, num(m.cuotas) || 1);
      for (let k = 0; k < n; k++) sumarGasto(mesMas(clave, k), amb, m.categoria || '_sin', v / n, m.sub);
      if (meses[clave]) meses[clave].cantidad++;
      return;
    }
    const M = meses[clave];
    if (!M) return;
    M.cantidad++;
    if (m.tipo === 'ingreso') {
      M.ingresos[amb] += v;
      sumarSub(M.subs, m.sub, 'ing', v);
      M.categorias[m.categoria || '_sin'] = redondear((M.categorias[m.categoria || '_sin'] || 0) + v);
      return;
    }
    if (m.deuda || m.categoria === 'cat_deudas') M.pagosDeudas += v;
    if (m.deuda && esTarjeta[m.deuda]) return;   // pagar la tarjeta no es gasto: las compras ya se contaron
    const dg = desglosePagos[m.id];
    if (dg) {
      // Préstamo con tasa: solo interés, IVA y cargos son gasto; el capital es devolución de deuda
      const costo = dg.interes + dg.iva + dg.cargos, bruto = dg.capital + costo;
      if (costo > 0) sumarGasto(clave, amb, 'cat_intereses', bruto > 0 ? v * costo / bruto : 0, m.sub);
      return;
    }
    sumarGasto(clave, amb, m.categoria || '_sin', v, m.sub);
  });
  // Cuotas que venías pagando de antes: gasto en el mes en que vence cada resumen (cuando se paga)
  deudas.filter(d => d.tipo === 'tarjeta').forEach(d => {
    planesTarjeta(d, [], planesPrevios, feriados, catNom).forEach(pl => {
      for (let k = 0; k < pl.n; k++) {
        const ym = mesMas(pl.mesPrimero, k);
        const mesPago = (vencimientoDeCierre(d, ym, feriados) || '').slice(0, 7) || mesMas(ym, 1);
        sumarGasto(mesPago, 'PERSONAL', pl.categoria || 'cat_otros_eg', aArs(pl.cuota, d.moneda));
      }
    });
  });
  // Intereses y cargos informados en las deudas: gasto
  eventos.filter(e => e.tipo === 'interes').forEach(e => {
    const de = deudas.filter(x => x.id === e.deuda)[0];
    sumarGasto(String(e.fecha).slice(0, 7), 'PERSONAL', 'cat_intereses', aArs(num(e.monto), de ? de.moneda : 'ARS'));
  });

  // --- Mes actual ---
  const tot = meses[mes];
  const gastoCat = {};
  const catPadre = {};
  const catTipo = {};
  categorias.forEach(c => { catPadre[c.id] = c.padre || ''; catTipo[c.id] = c.tipo; });
  Object.keys(tot.categorias).forEach(id => {
    if (catTipo[id] !== 'egreso') return;
    const v = tot.categorias[id];
    gastoCat[id] = (gastoCat[id] || 0) + v;
    const p = catPadre[id];
    if (p) gastoCat[p] = (gastoCat[p] || 0) + v;   // suma también al padre
  });

  // --- Dashboard ---
  const disponible = cuentasOut.filter(c => c.activa && !c.colchon)
    .reduce((a, c) => a + aArs(c.saldo, c.moneda), 0);
  const colchon = cuentasOut.filter(c => c.activa && c.colchon)
    .reduce((a, c) => a + aArs(c.saldo, c.moneda), 0);
  const deudaTotal = activas.reduce((a, d) => a + Math.max(0, d.saldoArs), 0);
  const deudaUsd = activas.filter(d => d.moneda === 'USD').reduce((a, d) => a + Math.max(0, d.saldo), 0);
  // Progreso: lo pagado sobre lo pagado + lo que falta (incluye deudas ya canceladas)
  const deudaPagada = deudasOut.reduce((a, d) => a + aArs(d.pagado || 0, d.moneda), 0);
  const deudaRef = deudaTotal + deudaPagada;

  const limite = sumarDias(hoy, 7);
  const vencimientos = [];
  activas.forEach(d => {
    if (d.proxVto && d.proxVto <= limite) {
      vencimientos.push({
        deuda: d.id, fecha: d.proxVto, acreedor: d.acreedor, que: 'Vencimiento',
        monto: d.tipo === 'tarjeta' ? (d.pago_minimo || d.cuota) : d.proxCuota, moneda: d.moneda
      });
    }
    if (d.proxCierre && d.proxCierre <= limite) {
      vencimientos.push({ deuda: d.id, fecha: d.proxCierre, acreedor: d.acreedor, que: 'Cierre', monto: '', moneda: d.moneda });
    }
  });
  vencimientos.sort((a, b) => a.fecha < b.fecha ? -1 : 1);

  // --- Categorías más usadas (últimos 90 días) ---
  const desde = sumarDias(hoy, -90);
  const usos = {};
  movs.filter(m => m.categoria && String(m.fecha) >= desde)
    .forEach(m => { usos[m.categoria] = (usos[m.categoria] || 0) + 1; });
  let rapidas = Object.keys(usos).sort((a, b) => usos[b] - usos[a]);
  CATS_RAPIDAS_DEFAULT.forEach(id => { if (rapidas.indexOf(id) < 0) rapidas.push(id); });

  // --- Últimos movimientos ---
  const recientes = movs.slice().sort((a, b) =>
    String(b.fecha).localeCompare(String(a.fecha)) || String(b.hora || '').localeCompare(String(a.hora || '')) || tsNum(b.creado) - tsNum(a.creado)
  ).slice(0, 200).map(m => ({
    id: m.id, fecha: m.fecha, tipo: m.tipo, monto: num(m.monto), moneda: m.moneda,
    cuenta: m.cuenta, cuenta_destino: m.cuenta_destino, monto_destino: num(m.monto_destino),
    categoria: m.categoria, ambito: m.ambito, deuda: m.deuda, nota: m.nota,
    tarjeta: m.tarjeta || '', cuotas: num(m.cuotas) || '', sub: m.sub || '', titulo: m.titulo || '', hora: horaTexto(m.hora), desglose: desglosePagos[m.id] || null
  }));

  return {
    version: VERSION,
    hoy: hoy,
    actualizado: new Date().toISOString(),
    config: cfg,
    cuentas: cuentasOut,
    categorias: categorias.map(c => ({
      id: c.id, nombre: c.nombre, padre: c.padre || '', tipo: c.tipo, ambito: c.ambito || '',
      presupuesto: num(c.presupuesto), activa: bool(c.activa),
      icono: c.icono || '', color: c.color || ''
    })),
    deudas: deudasOut,
    movimientos: recientes,
    rapidas: rapidas,
    historial: historial.map(h => ({ mes: h.mes, deuda_total_ars: num(h.deuda_total_ars) })),
    meses: Object.keys(meses).sort().map(k => meses[k]),
    dashboard: {
      mes: mes,
      tipoCambio: tc,
      ingresos: tot.ingresos,
      egresos: tot.egresos,
      pagosDeudas: redondear(tot.pagosDeudas),
      gastoPorCategoria: gastoCat,
      disponible: redondear(disponible),
      colchon: redondear(colchon),
      metaColchon: num(cfg.meta_colchon),
      deudaTotal: redondear(deudaTotal),
      deudaUsd: redondear(deudaUsd),
      deudaRef: redondear(deudaRef),
      deudaPagada: redondear(deudaPagada),
      cuotasMensuales: redondear(activas.reduce((a, d) => a + aArs(d.proxCuota || 0, d.moneda), 0)),
      vencimientos: vencimientos
    }
  };
}

/**
 * Saldo de una deuda:
 *   punto de partida = saldo inicial, o el último "resumen" (saldo informado)
 *   + intereses, consumos y ajustes posteriores
 *   − pagos posteriores (movimientos vinculados a la deuda)
 */
function saldoDeuda(d, eventos, movs, planes, feriados, info) {
  let base = num(d.saldo_inicial);
  let baseTs = tsNum(d.creado);
  let baseFecha = d.fecha_alta || aStr(new Date(baseTs || Date.now()));
  const evs = eventos.filter(e => e.deuda === d.id).sort((a, b) => tsNum(a.creado) - tsNum(b.creado));
  evs.forEach(e => {
    if (e.tipo === 'resumen') { base = num(e.monto); baseTs = tsNum(e.creado); baseFecha = e.fecha || baseFecha; }
  });
  // Tarjeta: el saldo informado incluye lo facturado hasta el último cierre.
  // Se suman las cuotas que entran en cierres posteriores (compras nuevas y cuotas a vencer).
  if (planes && planes.length) {
    const corte = ultimoMesCerrado(d, baseFecha, feriados);
    planes.forEach(pl => { for (let k = 0; k < pl.n; k++) if (mesMas(pl.mesPrimero, k) > corte) base += pl.cuota; });
  }
  // Eventos y pagos posteriores, en orden cronológico
  const pasos = [];
  evs.forEach(e => { if (e.tipo !== 'resumen' && tsNum(e.creado) > baseTs) pasos.push({ ts: tsNum(e.creado), suma: num(e.monto) }); });
  movs.forEach(m => {
    if (m.deuda === d.id && m.tipo === 'egreso' && tsNum(m.creado) > baseTs) {
      pasos.push({ ts: tsNum(m.creado), pago: num(m.monto_destino) || num(m.monto), mov: m.id });   // monto_destino = lo aplicado en la moneda de la deuda
    }
  });
  pasos.sort((a, b) => a.ts - b.ts);
  let s = base;
  pasos.forEach(p => {
    if (p.suma !== undefined) { s += p.suma; return; }
    const dg = desglosarPago(s, p.pago, d);
    s = Math.max(0, s - dg.capital);
    if (info) {
      info.pagos[p.mov] = dg;
      info.capital += dg.capital; info.intereses += dg.interes + dg.iva + dg.cargos;
    }
  });
  return s;
}

/** Cómo se reparte un pago: interés del mes, IVA, cargos y lo que va a capital. */
function desglosarPago(capital, pago, d) {
  if (!esPrestamoConTasa(d)) return { capital: pago, interes: 0, iva: 0, cargos: 0 };
  const interes = capital * num(d.tasa) / 1200;
  const iva = interes * ivaDe(d) / 100;
  const cargos = Math.min(num(d.cargos), Math.max(0, pago - interes - iva));
  return { capital: redondear(Math.max(0, pago - interes - iva - cargos)), interes: redondear(interes), iva: redondear(iva), cargos: redondear(cargos) };
}

/* ============================================================
 *  PRÉSTAMOS (sistema francés con IVA sobre intereses)
 *   tasa  = TNA %. Interés del mes = capital × TNA / 12
 *   iva   = % de IVA sobre el interés (21 por defecto)
 *   cargos= seguro y otros cargos fijos por cuota
 *   cuota = cuota pura (capital + interés), fija
 * ============================================================ */

/* ============================================================
 *  TARJETAS: compras en cuotas y cierres
 *   Cada cuota entra en el resumen de un cierre. Un cierre se
 *   identifica por su mes (aaaa-mm). Una compra hecha hasta el día
 *   del cierre entra en ese resumen; después, en el siguiente.
 * ============================================================ */

function mesMas(ym, k) {
  const p = String(ym).split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1 + k, 1));
  return aStr(d).slice(0, 7);
}
function fechaCierre(d, ym, feriados) {
  const real = d._cierres && d._cierres[ym];
  if (real && real.cierre) return real.cierre;
  const p = ym.split('-').map(Number);
  return (d.cierre && fechaRegla(d.cierre, p[0], p[1] - 1, feriados)) || aStr(new Date(Date.UTC(p[0], p[1], 0)));
}
/** Mes del cierre en que entra una compra hecha en "fecha". */
function mesDeCierre(d, fecha, feriados) {
  const ym = String(fecha).slice(0, 7);
  return fecha <= fechaCierre(d, ym, feriados) ? ym : mesMas(ym, 1);
}
/** Último cierre ya ocurrido a una fecha (lo que ya está facturado). */
function ultimoMesCerrado(d, fecha, feriados) {
  const ym = String(fecha).slice(0, 7);
  return fecha > fechaCierre(d, ym, feriados) ? ym : mesMas(ym, -1);
}
/** Vencimiento del resumen que cierra en el mes ym (el primero después del cierre). */
function vencimientoDeCierre(d, ym, feriados) {
  const real = d._cierres && d._cierres[ym];
  if (real && real.vence) return real.vence;
  if (!d.vencimiento) return '';
  return proximaFecha(d.vencimiento, sumarDias(fechaCierre(d, ym, feriados), 1), feriados);
}

/** Planes de cuotas de una tarjeta: compras cargadas en la app + cuotas previas. */
function planesTarjeta(d, movs, previos, feriados, catNom) {
  const out = [];
  movs.forEach(m => {
    if (m.tarjeta !== d.id || m.tipo !== 'egreso') return;
    const n = Math.max(1, num(m.cuotas) || 1);
    out.push({ id: m.id, origen: 'compra', descripcion: m.nota || catNom[m.categoria] || 'Compra', categoria: m.categoria,
               fecha: m.fecha, total: num(m.monto), n: n, cuota: num(m.monto) / n, mesPrimero: mesDeCierre(d, m.fecha, feriados) });
  });
  previos.forEach(p => {
    if (p.deuda !== d.id) return;
    const n = Math.max(1, num(p.cuotas_totales));
    out.push({ id: p.id, origen: 'previa', descripcion: p.descripcion, categoria: p.categoria, fecha: '',
               total: num(p.monto_cuota) * n, n: n, cuota: num(p.monto_cuota), mesPrimero: String(p.fecha_primera).slice(0, 7) });
  });
  return out;
}

/** Datos para la pantalla: próximo cierre, cuotas a vencer, planes activos y compromiso por mes. */
function resumenTarjeta(d, planes, hoy, feriados) {
  const abierto = mesDeCierre(d, hoy, feriados);
  const periodos = [];
  for (let k = 0; k < 7; k++) {
    const ym = mesMas(abierto, k);
    const real = (d._cierres || {})[ym] || {};
    periodos.push({ mes: ym, cierre: fechaCierre(d, ym, feriados), vence: vencimientoDeCierre(d, ym, feriados), cuotas: 0,
                    cierreReal: !!real.cierre, venceReal: !!real.vence });
  }
  let aVencer = 0;
  const activos = [];
  planes.forEach(pl => {
    let pendientes = 0, ultimo = '';
    for (let k = 0; k < pl.n; k++) {
      const ym = mesMas(pl.mesPrimero, k);
      ultimo = ym;
      if (ym < abierto) continue;
      pendientes++;
      const per = periodos.filter(x => x.mes === ym)[0];
      if (per) per.cuotas += pl.cuota;
      if (ym > abierto) aVencer += pl.cuota;
    }
    if (pendientes > 0 && pl.n > 1 || (pl.origen === 'previa' && pendientes > 0)) {
      activos.push({ id: pl.id, origen: pl.origen, descripcion: pl.descripcion, categoria: pl.categoria, fecha: pl.fecha,
                     cuota: redondear(pl.cuota), n: pl.n, pagadas: pl.n - pendientes, ultimoMes: ultimo, total: redondear(pl.total),
                     ultimoVence: vencimientoDeCierre(d, ultimo, feriados),
                     mesPrimero: pl.mesPrimero });
    }
  });
  periodos.forEach(p => { p.cuotas = redondear(p.cuotas); });
  const ym0 = mesMas(abierto, -1), real0 = (d._cierres || {})[ym0] || {};
  const anterior = { mes: ym0, cierre: fechaCierre(d, ym0, feriados), vence: vencimientoDeCierre(d, ym0, feriados), cierreReal: !!real0.cierre, venceReal: !!real0.vence };
  return { anterior: anterior, abierto: abierto, proxCierreMonto: periodos[0].cuotas, aVencer: redondear(aVencer), periodos: periodos, planes: activos };
}

function esPrestamoConTasa(d) { return d.tipo === 'prestamo' && num(d.tasa) > 0; }
function ivaDe(d) { return d.iva === '' || d.iva === undefined || d.iva === null ? 21 : num(d.iva); }

/** Un pago baja el capital en lo que sobra después de interés, IVA y cargos. */
function aplicarPago(capital, pago, d) {
  if (!esPrestamoConTasa(d)) return capital - pago;
  const interes = capital * num(d.tasa) / 1200;
  const iva = interes * ivaDe(d) / 100;
  return Math.max(0, capital - (pago - interes - iva - num(d.cargos)));
}

/** Cuotas que faltan, desde el capital actual. */
function cronograma(capital, d) {
  const i = num(d.tasa) / 1200, pIva = ivaDe(d) / 100, cargos = num(d.cargos);
  let pura = num(d.cuota);
  if (!(pura > capital * i)) {   // sin cuota cargada (o insuficiente): la calcula con las cuotas que faltan
    const n = num(d.cuotas_restantes) || 12;
    pura = capital * i / (1 - Math.pow(1 + i, -n));
  }
  const cuotas = [];
  let c = capital, total = 0;
  while (c > 0.5 && cuotas.length < 600) {
    const interes = c * i;
    const amort = Math.min(c, pura - interes);
    const iva = interes * pIva;
    const tot = amort + interes + iva + cargos;
    cuotas.push({ pura: redondear(amort + interes), interes: redondear(interes), iva: redondear(iva), cargos: cargos, total: redondear(tot), capital: redondear(amort) });
    total += tot; c -= amort;
  }
  return { cuotas: cuotas, total: total };
}

/* ============================================================
 *  FECHAS (se trabaja con texto "aaaa-mm-dd" y fechas UTC)
 * ============================================================ */

function hoyStr() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function aFecha(s) { const p = String(s).split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); }
function aStr(d) { return d.toISOString().slice(0, 10); }
function sumarDias(s, n) { const d = aFecha(s); d.setUTCDate(d.getUTCDate() + n); return aStr(d); }
function validarHora(s) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || '')) ? String(s) : ''; }
function validarFecha(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : ''; }

function listaFeriados(cfg) {
  return String(cfg.feriados || '').split(/[,\s;]+/).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x));
}

function esHabil(d, feriados) {
  const dow = d.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const s = aStr(d);
  if (FERIADOS_FIJOS.indexOf(s.slice(5)) >= 0) return false;
  return feriados.indexOf(s) < 0;
}

/** Fecha de una regla ("10", "2-habil", "3-jue") en un mes dado (m = 0..11). */
function fechaRegla(regla, y, m, feriados) {
  regla = String(regla).trim().toLowerCase();
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  let r;
  if ((r = regla.match(/^(\d{1,2})$/))) {
    return aStr(new Date(Date.UTC(y, m, Math.min(Number(r[1]), ultimo))));
  }
  if ((r = regla.match(/^(\d)-habil$/))) {
    let n = 0;
    for (let dia = 1; dia <= ultimo; dia++) {
      const d = new Date(Date.UTC(y, m, dia));
      if (esHabil(d, feriados) && ++n === Number(r[1])) return aStr(d);
    }
    return '';
  }
  if ((r = regla.match(/^(\d)-(dom|lun|mar|mie|jue|vie|sab)$/))) {
    const dow = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'].indexOf(r[2]);
    let n = 0;
    for (let dia = 1; dia <= ultimo; dia++) {
      const d = new Date(Date.UTC(y, m, dia));
      if (d.getUTCDay() === dow && ++n === Number(r[1])) return aStr(d);
    }
    return '';
  }
  return '';
}

/** Próxima fecha (hoy incluido) que cumple la regla. */
function proximaFecha(regla, hoy, feriados) {
  const h = aFecha(hoy);
  for (let k = 0; k < 3; k++) {
    const f = fechaRegla(regla, h.getUTCFullYear(), h.getUTCMonth() + k, feriados);
    if (f && f >= hoy) return f;
  }
  return '';
}

/** La fecha de la regla, n meses después de "desde". */
function sumarMesesRegla(regla, desde, n, feriados) {
  const d = aFecha(desde);
  const fecha = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  return fechaRegla(regla, fecha.getUTCFullYear(), fecha.getUTCMonth(), feriados);
}

/* ============================================================
 *  ACCESO A HOJAS
 * ============================================================ */

function hoja(nombre) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nombre);
  if (!sh) throw new Error('Falta la hoja "' + nombre + '". Ejecutá setup().');
  return sh;
}

/** Lee una hoja como lista de objetos { columna: valor }. */
function readTable(nombre) {
  const sh = hoja(nombre);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const cols = HOJAS[nombre];
  const vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
  return vals.filter(r => r.some(v => v !== '' && v !== null)).map(r => {
    const o = {};
    cols.forEach((c, i) => {
      let v = r[i];
      if (v instanceof Date && (COLS_FECHA.indexOf(c) >= 0 || c === 'mes')) {
        v = Utilities.formatDate(v, TZ, c === 'mes' ? 'yyyy-MM' : 'yyyy-MM-dd');
      }
      o[c] = (typeof v === 'string') ? v.trim() : v;
    });
    return o;
  });
}

function appendRow(nombre, obj) {
  const cols = HOJAS[nombre];
  hoja(nombre).appendRow(cols.map(c => obj[c] === undefined ? '' : obj[c]));
}

function filaDe(nombre, id) {
  const sh = hoja(nombre);
  const last = sh.getLastRow();
  if (last < 2 || !id) return -1;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

function buscar(nombre, id) {
  if (!id) return null;
  return readTable(nombre).filter(r => String(r.id) === String(id))[0] || null;
}

function actualizarFila(nombre, id, cambios) {
  const fila = filaDe(nombre, id);
  if (fila < 0) throw new Error('No existe el registro ' + id);
  const cols = HOJAS[nombre];
  const sh = hoja(nombre);
  const actual = sh.getRange(fila, 1, 1, cols.length).getValues()[0];
  const nuevo = cols.map((c, i) => cambios[c] === undefined ? actual[i] : cambios[c]);
  sh.getRange(fila, 1, 1, cols.length).setValues([nuevo]);
}

function borrarFila(nombre, id) {
  const fila = filaDe(nombre, id);
  if (fila > 0) hoja(nombre).deleteRow(fila);
}

function leerConfig() {
  const o = {};
  readTable('Config').forEach(r => { o[r.clave] = r.valor; });
  return o;
}

function setConfig(clave, valor) {
  const sh = hoja('Config');
  const last = sh.getLastRow();
  const claves = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0])) : [];
  const i = claves.indexOf(clave);
  if (i >= 0) sh.getRange(i + 2, 2).setValue(valor);
  else sh.appendRow([clave, valor]);
}

/* ============================================================
 *  UTILIDADES
 * ============================================================ */

function num(v) {
  if (typeof v === 'number') return v;
  const n = Number(String(v === undefined || v === null ? '' : v).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}
function bool(v) { return v === true || String(v).toUpperCase() === 'TRUE' || v === 'sí' || v === 1; }
function tsNum(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  const t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}
function redondear(n) { return Math.round(n * 100) / 100; }
function req(v, msg) { if (!String(v || '').trim()) throw new Error(msg); return String(v).trim(); }
