'use strict';

/**
 * ================================================================
 * LANZAMIENTO INTERNACIONAL · DISPONIBILIDAD Y HORARIOS
 * Ruta: backend/services/launch/availability.js
 *
 * Calcula la hora local de un país/usuario a partir de su zona IANA
 * y evalúa si una ventana de atención (configurable) está abierta.
 *
 * Distingue explícitamente dos tipos de disponibilidad:
 *
 *   1. SIEMPRE_DISPONIBLE (24/7): funciones automáticas o sociales.
 *      Ej: cripto, web3, live, internet, mercado (pedidos),
 *      chat/soporte automático, notificaciones.
 *
 *   2. VENTANA_ATENCION: atención humana o servicios que solo
 *      operan en horario local del mercado (ej: soporte humano,
 *      reparto programado, atención telefónica).
 *
 * Nunca lanza por zona inválida: cae al default del país o a UTC,
 * y marca `zona_valida: false` para que el caller lo sepa.
 *
 * No toca base de datos ni tablas.
 * ================================================================
 */

const timezones = require('../../config/timezones');
const countryService = require('./country-service');

// ================================================================
// MODOS DE DISPONIBILIDAD
// ================================================================

const MODOS_DISPONIBILIDAD = Object.freeze({
    SIEMPRE: 'siempre',        // 24/7, no depende de horario
    VENTANA: 'ventana'         // depende de la ventana de atención
});

// ================================================================
// VENTANA DE ATENCIÓN POR DEFECTO
// ================================================================
// Lunes a viernes, 09:00 a 18:00 en hora local del mercado.
// Configurable por llamada; este es solo el default.

const VENTANA_DEFECTO = Object.freeze({
    dias: Object.freeze([1, 2, 3, 4, 5]), // 1=lunes ... 7=domingo (ISO)
    hora_inicio: 9,                        // 09:00
    minuto_inicio: 0,
    hora_fin: 18,                          // 18:00 (exclusivo)
    minuto_fin: 0
});

// ================================================================
// MÓDULOS SIEMPRE DISPONIBLES (24/7)
// ================================================================
// Cualquier módulo no listado aquí se trata como VENTANA por defecto
// cuando el caller pregunta por "tipo de disponibilidad del módulo".
// Nota: esta clasificación es de disponibilidad horaria, no de
// habilitación por país (eso lo resuelve country-service).

const MODULOS_SIEMPRE = Object.freeze([
    'cripto',
    'web3',
    'live',
    'internet',
    'mercado'
]);

// ================================================================
// HELPERS INTERNOS DE FECHA
// ================================================================

/**
 * Devuelve las partes de fecha/hora en una zona IANA.
 * Usa Intl.DateTimeFormat, sin dependencias externas.
 * Si la zona es inválida, cae a UTC y lo marca.
 *
 * @param {Date} fecha
 * @param {string} zona
 * @returns {object} { year, month, day, hour, minute, second, weekday, zona_valida }
 */
function partesEnZona(fecha, zona) {
    const zonaSolicitada = typeof zona === 'string' && zona.length > 0 ? zona : 'UTC';
    let zonaUsada = zonaSolicitada;
    let zonaValida = true;

    try {
        Intl.DateTimeFormat('en-US', { timeZone: zonaUsada }).format(fecha);
    } catch (err) {
        zonaUsada = 'UTC';
        zonaValida = false;
    }

    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: zonaUsada,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
        weekday: 'short'
    });

    const partes = fmt.formatToParts(fecha);
    const mapa = {};
    for (let i = 0; i < partes.length; i++) {
        mapa[partes[i].type] = partes[i].value;
    }

    // Intl devuelve "24" para medianoche en algunos entornos: normalizamos.
    let hora = parseInt(mapa.hour, 10);
    if (hora === 24) hora = 0;

    // weekday en ISO: Mon=1 ... Sun=7
    const mapaDias = {
        Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7
    };

    return {
        year: parseInt(mapa.year, 10),
        month: parseInt(mapa.month, 10),
        day: parseInt(mapa.day, 10),
        hour: hora,
        minute: parseInt(mapa.minute, 10),
        second: parseInt(mapa.second, 10),
        weekday: mapaDias[mapa.weekday] || 0,
        zona_usada: zonaUsada,
        zona_valida: zonaValida
    };
}

/**
 * Convierte "HH:MM" a { hora, minuto }. Acepta "H:MM" y "HH:MM".
 * Devuelve null si no cumple el formato.
 * @param {string} texto
 * @returns {{hora:number, minuto:number}|null}
 */
function parsearHora(texto) {
    if (typeof texto !== 'string') return null;
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(texto.trim());
    if (!m) return null;
    return { hora: parseInt(m[1], 10), minuto: parseInt(m[2], 10) };
}

/**
 * Normaliza una ventana de atención a la forma interna.
 * Acepta tanto la forma con horas numéricas como strings "HH:MM".
 * Si algo es inválido, cae al default.
 *
 * @param {object} [ventana]
 * @returns {object}
 */
function normalizarVentana(ventana) {
    const v = ventana || {};

    const dias = Array.isArray(v.dias) && v.dias.length > 0
        ? v.dias.filter(function (d) { return Number.isInteger(d) && d >= 1 && d <= 7; })
        : VENTANA_DEFECTO.dias.slice();

    let horaInicio = VENTANA_DEFECTO.hora_inicio;
    let minutoInicio = VENTANA_DEFECTO.minuto_inicio;
    let horaFin = VENTANA_DEFECTO.hora_fin;
    let minutoFin = VENTANA_DEFECTO.minuto_fin;

    if (typeof v.hora_inicio === 'string') {
        const p = parsearHora(v.hora_inicio);
        if (p) { horaInicio = p.hora; minutoInicio = p.minuto; }
    } else if (Number.isInteger(v.hora_inicio) && v.hora_inicio >= 0 && v.hora_inicio <= 23) {
        horaInicio = v.hora_inicio;
        minutoInicio = Number.isInteger(v.minuto_inicio) ? v.minuto_inicio : 0;
    }

    if (typeof v.hora_fin === 'string') {
        const p = parsearHora(v.hora_fin);
        if (p) { horaFin = p.hora; minutoFin = p.minuto; }
    } else if (Number.isInteger(v.hora_fin) && v.hora_fin >= 0 && v.hora_fin <= 24) {
        horaFin = v.hora_fin;
        minutoFin = Number.isInteger(v.minuto_fin) ? v.minuto_fin : 0;
    }

    return {
        dias: dias.length ? dias : VENTANA_DEFECTO.dias.slice(),
        hora_inicio: horaInicio,
        minuto_inicio: minutoInicio,
        hora_fin: horaFin,
        minuto_fin: minutoFin
    };
}

/**
 * Evalúa si un instante (hora local ya descompuesta) cae dentro
 * de la ventana. Soporta ventanas que cruzan medianoche
 * (ej: 22:00 a 02:00).
 *
 * @param {object} partes  Resultado de partesEnZona().
 * @param {object} ventana Ventana normalizada.
 * @returns {boolean}
 */
function dentroDeVentana(partes, ventana) {
    if (!ventana.dias.includes(partes.weekday)) return false;

    const minutosActual = partes.hour * 60 + partes.minute;
    const minutosInicio = ventana.hora_inicio * 60 + ventana.minuto_inicio;
    const minutosFin = ventana.hora_fin * 60 + ventana.minuto_fin;

    // Ventana normal (no cruza medianoche). Fin es exclusivo.
    if (minutosInicio <= minutosFin) {
        return minutosActual >= minutosInicio && minutosActual < minutosFin;
    }

    // Ventana que cruza medianoche (ej: 22:00–02:00).
    return minutosActual >= minutosInicio || minutosActual < minutosFin;
}

// ================================================================
// API PÚBLICA · HORA LOCAL
// ================================================================

/**
 * Devuelve la hora local actual de un país, con su zona efectiva.
 * Si se pasa zonaElegida y es válida para el país, se usa esa;
 * si no, cae al default del país. Si el país no existe, usa UTC.
 *
 * @param {string} codigoPais
 * @param {object} [opciones] { zona: string, fecha: Date }
 * @returns {object}
 */
function obtenerHoraLocal(codigoPais, opciones) {
    const opts = opciones || {};
    const fecha = opts.fecha instanceof Date ? opts.fecha : new Date();

    const pais = countryService.obtenerPais(codigoPais);
    const zonaSolicitada = (pais && opts.zona)
        ? countryService.resolverZona(pais.codigo, opts.zona)
        : (pais ? countryService.resolverZona(pais.codigo) : 'UTC');

    const partes = partesEnZona(fecha, zonaSolicitada || 'UTC');

    return {
        pais: pais ? pais.codigo : null,
        zona: partes.zona_usada,
        zona_solicitada: zonaSolicitada || null,
        zona_valida: partes.zona_valida,
        iso_utc: fecha.toISOString(),
        local: {
            year: partes.year,
            month: partes.month,
            day: partes.day,
            hour: partes.hour,
            minute: partes.minute,
            second: partes.second,
            weekday: partes.weekday
        },
        local_hhmm: pad2(partes.hour) + ':' + pad2(partes.minute),
        offset_minutos: calcularOffsetMinutos(fecha, partes.zona_usada)
    };
}

function pad2(n) {
    return (n < 10 ? '0' : '') + n;
}

/**
 * Calcula el offset en minutos entre UTC y la zona dada, para
 * el instante `fecha`. Positivo si la zona va adelantada de UTC.
 * @param {Date} fecha
 * @param {string} zona
 * @returns {number}
 */
function calcularOffsetMinutos(fecha, zona) {
    try {
        const dtf = new Intl.DateTimeFormat('en-US', {
            timeZone: zona,
            hour12: false,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const partes = dtf.formatToParts(fecha);
        const mapa = {};
        for (let i = 0; i < partes.length; i++) mapa[partes[i].type] = partes[i].value;

        let h = parseInt(mapa.hour, 10);
        if (h === 24) h = 0;

        const comoUTC = Date.UTC(
            parseInt(mapa.year, 10),
            parseInt(mapa.month, 10) - 1,
            parseInt(mapa.day, 10),
            h,
            parseInt(mapa.minute, 10),
            parseInt(mapa.second, 10)
        );
        return Math.round((comoUTC - fecha.getTime()) / 60000);
    } catch (err) {
        return 0;
    }
}

// ================================================================
// API PÚBLICA · ESTADO DE VENTANA
// ================================================================

/**
 * Evalúa si la ventana de atención está abierta en el país.
 *
 * @param {string} codigoPais
 * @param {object} [opciones]
 *   - ventana: objeto con { dias, hora_inicio, hora_fin, ... } o strings "HH:MM"
 *   - zona: zona elegida por el usuario
 *   - fecha: Date para pruebas
 * @returns {object}
 */
function evaluarVentana(codigoPais, opciones) {
    const opts = opciones || {};
    const ventana = normalizarVentana(opts.ventana);
    const horaLocal = obtenerHoraLocal(codigoPais, {
        zona: opts.zona,
        fecha: opts.fecha
    });

    const abierta = dentroDeVentana(
        {
            weekday: horaLocal.local.weekday,
            hour: horaLocal.local.hour,
            minute: horaLocal.local.minute
        },
        ventana
    );

    return {
        abierta: abierta,
        zona: horaLocal.zona,
        zona_valida: horaLocal.zona_valida,
        local_hhmm: horaLocal.local_hhmm,
        weekday: horaLocal.local.weekday,
        ventana: {
            dias: ventana.dias.slice(),
            hora_inicio: pad2(ventana.hora_inicio) + ':' + pad2(ventana.minuto_inicio),
            hora_fin: pad2(ventana.hora_fin) + ':' + pad2(ventana.minuto_fin)
        }
    };
}

// ================================================================
// API PÚBLICA · DISPONIBILIDAD POR MÓDULO
// ================================================================

/**
 * Devuelve el modo de disponibilidad horaria de un módulo.
 * @param {string} claveModulo
 * @returns {'siempre'|'ventana'}
 */
function modoDeModulo(claveModulo) {
    return MODULOS_SIEMPRE.includes(claveModulo)
        ? MODOS_DISPONIBILIDAD.SIEMPRE
        : MODOS_DISPONIBILIDAD.VENTANA;
}

/**
 * Evalúa la disponibilidad completa de un módulo en un país,
 * combinando habilitación por país (country-service) con horario.
 *
 * Respuesta típica:
 *   {
 *     pais, modulo,
 *     habilitado_pais: bool,     // flag del catálogo + estado activo
 *     modo: 'siempre'|'ventana',
 *     disponible_ahora: bool,    // habilitado_pais && (siempre || ventana abierta)
 *     ventana: {...}|null,
 *     hora_local: {...}
 *   }
 *
 * @param {string} codigoPais
 * @param {string} claveModulo
 * @param {object} [opciones] { ventana, zona, fecha }
 * @returns {object}
 */
function evaluarModulo(codigoPais, claveModulo, opciones) {
    const opts = opciones || {};
    const pais = countryService.obtenerPais(codigoPais);
    const habilitadoPais = countryService.estaModuloActivo(codigoPais, claveModulo);
    const modo = modoDeModulo(claveModulo);

    const horaLocal = obtenerHoraLocal(codigoPais, {
        zona: opts.zona,
        fecha: opts.fecha
    });

    let ventana = null;
    let abiertaVentana = true;

    if (modo === MODOS_DISPONIBILIDAD.VENTANA) {
        const evalVentana = evaluarVentana(codigoPais, opts);
        ventana = evalVentana;
        abiertaVentana = evalVentana.abierta;
    }

    return {
        pais: pais ? pais.codigo : null,
        modulo: claveModulo,
        habilitado_pais: habilitadoPais,
        modo: modo,
        disponible_ahora: habilitadoPais && (modo === MODOS_DISPONIBILIDAD.SIEMPRE || abiertaVentana),
        ventana: ventana,
        hora_local: horaLocal
    };
}

/**
 * Resumen de disponibilidad de todos los módulos de un país.
 * @param {string} codigoPais
 * @param {object} [opciones]
 * @returns {object}
 */
function evaluarPais(codigoPais, opciones) {
    const opts = opciones || {};
    const pais = countryService.obtenerPais(codigoPais);
    const claves = countryService.CLAVES_MODULO;

    const horaLocal = obtenerHoraLocal(codigoPais, {
        zona: opts.zona,
        fecha: opts.fecha
    });

    // Calculamos la ventana una sola vez por país para eficiencia.
    const evalVentana = evaluarVentana(codigoPais, opts);
    const resultado = {};

    for (let i = 0; i < claves.length; i++) {
        const clave = claves[i];
        const habilitado = countryService.estaModuloActivo(codigoPais, clave);
        const modo = modoDeModulo(clave);
        const disponible = habilitado && (
            modo === MODOS_DISPONIBILIDAD.SIEMPRE ? true : evalVentana.abierta
        );

        resultado[clave] = {
            habilitado_pais: habilitado,
            modo: modo,
            disponible_ahora: disponible
        };
    }

    return {
        pais: pais ? pais.codigo : null,
        hora_local: horaLocal,
        ventana_atencion: evalVentana,
        modulos: resultado
    };
}

// ================================================================
// API PÚBLICA · ATAJOS
// ================================================================

/**
 * ¿Está abierta la atención humana ahora en el país?
 * @param {string} codigoPais
 * @param {object} [opciones]
 * @returns {boolean}
 */
function atencionHumanaAbierta(codigoPais, opciones) {
    return evaluarVentana(codigoPais, opciones).abierta;
}

/**
 * ¿Está disponible un módulo ahora? Combina país + horario.
 * Devuelve false si el país no existe o el módulo no aplica.
 * @param {string} codigoPais
 * @param {string} claveModulo
 * @param {object} [opciones]
 * @returns {boolean}
 */
function moduloDisponibleAhora(codigoPais, claveModulo, opciones) {
    if (!countryService.existePais(codigoPais)) return false;
    if (!countryService.CLAVES_MODULO.includes(claveModulo)) return false;
    return evaluarModulo(codigoPais, claveModulo, opciones).disponible_ahora;
}

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = {
    // Constantes
    MODOS_DISPONIBILIDAD,
    VENTANA_DEFECTO,
    MODULOS_SIEMPRE,

    // Hora local
    obtenerHoraLocal,

    // Ventana de atención
    evaluarVentana,
    atencionHumanaAbierta,

    // Disponibilidad por módulo
    modoDeModulo,
    evaluarModulo,
    evaluarPais,
    moduloDisponibleAhora,

    // Utilidades expuestas para pruebas / HTTP
    normalizarVentana,
    parsearHora
};