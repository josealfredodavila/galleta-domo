'use strict';

/**
 * ================================================================
 * LANZAMIENTO INTERNACIONAL · ZONAS HORARIAS (IANA)
 * Ruta: backend/config/timezones.js
 *
 * Fuente única de verdad para los identificadores IANA usados por
 * el catálogo de países (archivo #1) y por el frontend
 * (timezone-global.js, archivo #7).
 *
 * Reglas:
 *   - Todos los IDs son IANA válidos (America/Mexico_City, etc.).
 *   - Un país con zonas_multiples: true expone varias zonas; el
 *     resto usa solo la zona_horaria_defecto de launch-countries.js.
 *   - No se valida contra la base tz aquí (evita dependencias);
 *     la validación de formato se hace con una regex simple.
 * ================================================================
 */

// ================================================================
// ZONAS POR DEFECTO POR PAÍS
// ================================================================
// Coincide con zona_horaria_defecto de launch-countries.js.
// Se mantiene separado para que el frontend y los servicios puedan
// resolver la zona sin cargar el catálogo completo de países.

const ZONA_POR_DEFECTO = Object.freeze({
    MX: 'America/Mexico_City',
    GT: 'America/Guatemala',
    CO: 'America/Bogota',
    VE: 'America/Caracas',
    BR: 'America/Sao_Paulo',
    CL: 'America/Santiago',
    AR: 'America/Argentina/Buenos_Aires',
    US: 'America/New_York',
    CA: 'America/Toronto'
});

// ================================================================
// ZONAS MÚLTIPLES POR PAÍS
// ================================================================
// Solo MX, US, CA y CL tienen zonas_multiples: true en el catálogo.
// El orden importa: la primera es la zona por defecto del país.

const ZONAS_MULTIPLES = Object.freeze({
    MX: Object.freeze([
        'America/Mexico_City',        // Centro (default)
        'America/Cancun',             // Quintana Roo (UTC-5, sin DST)
        'America/Monterrey',          // Noreste
        'America/Chihuahua',          // Chihuahua
        'America/Hermosillo',         // Sonora (sin DST)
        'America/Mazatlan',           // Pacífico
        'America/Tijuana'             // Frontera noroeste
    ]),

    US: Object.freeze([
        'America/New_York',           // Este (default)
        'America/Chicago',            // Centro
        'America/Denver',             // Montaña
        'America/Phoenix',            // Arizona (sin DST)
        'America/Los_Angeles',        // Pacífico
        'America/Anchorage',          // Alaska
        'Pacific/Honolulu'            // Hawái
    ]),

    CA: Object.freeze([
        'America/Toronto',            // Este (default)
        'America/Halifax',            // Atlántico
        'America/Winnipeg',           // Centro
        'America/Edmonton',           // Montaña
        'America/Vancouver',          // Pacífico
        'America/St_Johns'            // Terranova (UTC-3:30)
    ]),

    CL: Object.freeze([
        'America/Santiago',           // Continental (default)
        'Pacific/Easter',             // Isla de Pascua
        'America/Punta_Arenas'        // Magallanes (UTC-3 fijo)
    ])
});

// ================================================================
// TODAS LAS ZONAS CONOCIDAS (aplanado)
// ================================================================
// Útil para validar entradas y para el selector del frontend.

const ZONAS_CONOCIDAS = (function construir() {
    const set = new Set();

    Object.keys(ZONA_POR_DEFECTO).forEach(function (codigo) {
        set.add(ZONA_POR_DEFECTO[codigo]);
    });

    Object.keys(ZONAS_MULTIPLES).forEach(function (codigo) {
        ZONAS_MULTIPLES[codigo].forEach(function (zona) {
            set.add(zona);
        });
    });

    return Object.freeze(Array.from(set).sort());
})();

// ================================================================
// VALIDACIÓN DE FORMATO IANA
// ================================================================
// Formato: Área/Lugar[/SubLugar], solo letras, dígitos, guion bajo,
// signo más y barra. No valida contra la base tz; eso lo hace
// Intl.DateTimeFormat en el runtime.

const RE_IANA = /^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+)+$/;

function esZonaIanaValida(zona) {
    if (typeof zona !== 'string' || zona.length === 0) return false;
    if (!RE_IANA.test(zona)) return false;
    try {
        // Verificación real contra la base tz del runtime.
        Intl.DateTimeFormat('en-US', { timeZone: zona });
        return true;
    } catch (err) {
        return false;
    }
}

// ================================================================
// HELPERS DE CONSULTA
// ================================================================

/**
 * Devuelve la zona por defecto de un país.
 * @param {string} codigoPais ISO 3166-1 alpha-2 en mayúsculas.
 * @returns {string|null}
 */
function zonaPorDefecto(codigoPais) {
    if (typeof codigoPais !== 'string') return null;
    return ZONA_POR_DEFECTO[codigoPais.toUpperCase()] || null;
}

/**
 * Devuelve la lista de zonas de un país. Si no es multi-zona,
 * retorna un array de un solo elemento (o [] si no existe).
 * @param {string} codigoPais
 * @returns {string[]}
 */
function zonasDePais(codigoPais) {
    if (typeof codigoPais !== 'string') return [];
    const codigo = codigoPais.toUpperCase();

    if (ZONAS_MULTIPLES[codigo]) {
        return ZONAS_MULTIPLES[codigo].slice();
    }
    const unica = ZONA_POR_DEFECTO[codigo];
    return unica ? [unica] : [];
}

/**
 * Indica si un país tiene más de una zona horaria.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function esPaisMultiZona(codigoPais) {
    if (typeof codigoPais !== 'string') return false;
    return Object.prototype.hasOwnProperty.call(ZONAS_MULTIPLES, codigoPais.toUpperCase());
}

// ================================================================
// VALIDACIÓN AL CARGAR
// ================================================================
// Falla temprano si alguna zona del catálogo no es válida en el
// runtime actual. Mejor detectarlo al arrancar que en producción.

(function validarZonas() {
    ZONAS_CONOCIDAS.forEach(function (zona) {
        if (!esZonaIanaValida(zona)) {
            throw new Error('timezones: zona IANA inválida en el catálogo: ' + zona);
        }
    });

    Object.keys(ZONAS_MULTIPLES).forEach(function (codigo) {
        const lista = ZONAS_MULTIPLES[codigo];
        if (lista.length === 0) {
            throw new Error('timezones: país multi-zona sin zonas: ' + codigo);
        }
        const defaultPais = ZONA_POR_DEFECTO[codigo];
        if (defaultPais && lista[0] !== defaultPais) {
            throw new Error(
                'timezones: la primera zona de ' + codigo +
                ' debe ser la zona por defecto (' + defaultPais + ')'
            );
        }
    });
})();

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = {
    ZONA_POR_DEFECTO,
    ZONAS_MULTIPLES,
    ZONAS_CONOCIDAS,
    esZonaIanaValida,
    zonaPorDefecto,
    zonasDePais,
    esPaisMultiZona
};