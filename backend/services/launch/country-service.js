'use strict';

/**
 * ================================================================
 * LANZAMIENTO INTERNACIONAL · COUNTRY SERVICE
 * Ruta: backend/services/launch/country-service.js
 *
 * Capa de servicio para que rutas y controladores consulten países,
 * zonas horarias y módulos sin tocar la configuración directamente.
 *
 * Reglas de diseño:
 *   - Nunca lanza por un país inexistente: devuelve resultados
 *     limpios (null, false, listas vacías) para que el caller decida.
 *   - Normaliza códigos de país (trim + upper) en todas las entradas.
 *   - Delega toda la lógica de estado y módulos en launch-status.js.
 *   - No toca base de datos ni tablas.
 * ================================================================
 */

const launchStatus = require('../../config/launch-status');
const timezones = require('../../config/timezones');

const {
    ESTADOS_PAIS,
    CLAVES_MODULO
} = launchStatus;

// ================================================================
// ERRORES DE DOMINIO
// ================================================================
// Errores tipados para que la capa HTTP (archivo #6) pueda mapear
// a códigos de respuesta sin parsear strings.

class LaunchError extends Error {
    constructor(codigo, mensaje, statusHttp) {
        super(mensaje);
        this.name = 'LaunchError';
        this.codigo = codigo;
        this.statusHttp = statusHttp || 400;
    }
}

function errorPaisNoEncontrado(codigo) {
    return new LaunchError(
        'PAIS_NO_ENCONTRADO',
        'País no encontrado en el catálogo de lanzamiento: ' + codigo,
        404
    );
}

function errorPaisNoActivo(codigo, estado) {
    return new LaunchError(
        'PAIS_NO_ACTIVO',
        'El país ' + codigo + ' no está activo (estado: ' + estado + ')',
        403
    );
}

function errorModuloNoDisponible(codigo, modulo) {
    return new LaunchError(
        'MODULO_NO_DISPONIBLE',
        'El módulo "' + modulo + '" no está disponible en ' + codigo,
        403
    );
}

function errorZonaInvalida(zona) {
    return new LaunchError(
        'ZONA_INVALIDA',
        'Zona horaria inválida: ' + zona,
        400
    );
}

function errorEntradaInvalida(campo) {
    return new LaunchError(
        'ENTRADA_INVALIDA',
        'Entrada inválida: ' + campo,
        400
    );
}

// ================================================================
// VALIDADORES DE ENTRADA
// ================================================================

function validarCodigoPais(codigoPais) {
    const normalizado = launchStatus.normalizarCodigoPais(codigoPais);
    if (!normalizado) {
        throw errorEntradaInvalida('codigoPais (se esperaba ISO 3166-1 alpha-2)');
    }
    return normalizado;
}

function validarClaveModulo(claveModulo) {
    if (typeof claveModulo !== 'string' || !CLAVES_MODULO.includes(claveModulo)) {
        throw errorEntradaInvalida('claveModulo (no reconocida)');
    }
    return claveModulo;
}

// ================================================================
// CONSULTA DE PAÍSES
// ================================================================

/**
 * Devuelve la definición completa de un país o null.
 * Acepta códigos en cualquier case; normaliza a mayúsculas.
 * @param {string} codigoPais
 * @returns {object|null}
 */
function obtenerPais(codigoPais) {
    const codigo = launchStatus.normalizarCodigoPais(codigoPais);
    if (!codigo) return null;
    return launchStatus.obtenerPais(codigo);
}

/**
 * Como obtenerPais, pero lanza LaunchError si no existe.
 * @param {string} codigoPais
 * @returns {object}
 */
function obtenerPaisObligatorio(codigoPais) {
    const codigo = validarCodigoPais(codigoPais);
    const pais = launchStatus.obtenerPais(codigo);
    if (!pais) throw errorPaisNoEncontrado(codigo);
    return pais;
}

/**
 * Indica si un país existe en el catálogo (en cualquier estado).
 * @param {string} codigoPais
 * @returns {boolean}
 */
function existePais(codigoPais) {
    const codigo = launchStatus.normalizarCodigoPais(codigoPais);
    if (!codigo) return false;
    return launchStatus.existePais(codigo);
}

/**
 * Lista de países en un estado dado (o todos si se omite).
 * @param {string} [estado]
 * @returns {object[]}
 */
function listarPaises(estado) {
    if (estado && !Object.values(ESTADOS_PAIS).includes(estado)) {
        throw errorEntradaInvalida('estado (no reconocido)');
    }
    return launchStatus.listarPaises(estado);
}

/**
 * Lista de códigos de país (todos los estados).
 * @returns {string[]}
 */
function listarCodigos() {
    return launchStatus.listarCodigosPais();
}

// ================================================================
// ESTADO
// ================================================================

/**
 * Estado de un país, o null si no existe.
 * @param {string} codigoPais
 * @returns {string|null}
 */
function obtenerEstado(codigoPais) {
    return launchStatus.obtenerEstado(codigoPais);
}

/**
 * Verifica que el país esté activo o lanza LaunchError.
 * Usado por rutas que requieren operación real (registro, cobro).
 * @param {string} codigoPais
 * @returns {object} El país ya validado.
 */
function asegurarPaisActivo(codigoPais) {
    const pais = obtenerPaisObligatorio(codigoPais);
    if (pais.estado !== ESTADOS_PAIS.ACTIVO) {
        throw errorPaisNoActivo(pais.codigo, pais.estado);
    }
    return pais;
}

// ================================================================
// MÓDULOS
// ================================================================

/**
 * Consulta si un módulo está encendido en un país.
 * Devuelve false (nunca lanza) si el país no existe o el módulo
 * no está en la lista: pensado para chequeos de disponibilidad.
 * @param {string} codigoPais
 * @param {string} claveModulo
 * @returns {boolean}
 */
function estaModuloActivo(codigoPais, claveModulo) {
    if (typeof claveModulo !== 'string' || !CLAVES_MODULO.includes(claveModulo)) {
        return false;
    }
    return launchStatus.moduloActivo(codigoPais, claveModulo);
}

/**
 * Como estaModuloActivo, pero lanza si no está disponible.
 * @param {string} codigoPais
 * @param {string} claveModulo
 * @returns {true}
 */
function asegurarModuloActivo(codigoPais, claveModulo) {
    const codigo = validarCodigoPais(codigoPais);
    const clave = validarClaveModulo(claveModulo);

    const pais = launchStatus.obtenerPais(codigo);
    if (!pais) throw errorPaisNoEncontrado(codigo);

    if (pais.estado !== ESTADOS_PAIS.ACTIVO) {
        throw errorPaisNoActivo(codigo, pais.estado);
    }
    if (!launchStatus.moduloActivo(codigo, clave)) {
        throw errorModuloNoDisponible(codigo, clave);
    }
    return true;
}

/**
 * Mapa completo de módulos efectivos (7 booleanos) para un país.
 * Si el país no existe, devuelve todos en false.
 * @param {string} codigoPais
 * @returns {object}
 */
function obtenerModulos(codigoPais) {
    return launchStatus.modulosEfectivos(codigoPais);
}

/**
 * Lista de claves de módulo encendidas en un país.
 * @param {string} codigoPais
 * @returns {string[]}
 */
function obtenerModulosEncendidos(codigoPais) {
    return launchStatus.modulosEncendidos(codigoPais);
}

// ================================================================
// ZONAS HORARIAS
// ================================================================

/**
 * Devuelve la zona horaria efectiva. No lanza: si el país no
 * existe, devuelve null.
 * @param {string} codigoPais
 * @param {string} [zonaElegida]
 * @returns {string|null}
 */
function resolverZona(codigoPais, zonaElegida) {
    return launchStatus.resolverZonaHoraria(codigoPais, zonaElegida);
}

/**
 * Como resolverZona, pero lanza si el país no existe.
 * Si zonaElegida viene y no es válida ni pertenece al país,
 * cae al default (no lanza): es la zona del usuario, no un error.
 * @param {string} codigoPais
 * @param {string} [zonaElegida]
 * @returns {string}
 */
function obtenerZonaObligatoria(codigoPais, zonaElegida) {
    const pais = obtenerPaisObligatorio(codigoPais);
    const zona = launchStatus.resolverZonaHoraria(pais.codigo, zonaElegida);
    if (!zona) throw errorZonaInvalida(zonaElegida || '(vacía)');
    return zona;
}

/**
 * Lista de zonas horarias válidas de un país.
 * @param {string} codigoPais
 * @returns {string[]}
 */
function obtenerZonasDisponibles(codigoPais) {
    return launchStatus.zonasDisponibles(codigoPais);
}

/**
 * Indica si un país tiene más de una zona horaria.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function esMultiZona(codigoPais) {
    return launchStatus.paisTieneMultiZona(codigoPais);
}

/**
 * Valida una zona IANA contra la base tz del runtime.
 * @param {string} zona
 * @returns {boolean}
 */
function esZonaValida(zona) {
    return timezones.esZonaIanaValida(zona);
}

// ================================================================
// RESUMEN PARA FRONTEND / HTTP
// ================================================================

/**
 * Resumen compacto de un país (ver launch-status.resumenPais).
 * Devuelve null si no existe.
 * @param {string} codigoPais
 * @returns {object|null}
 */
function obtenerResumen(codigoPais) {
    return launchStatus.resumenPais(codigoPais);
}

/**
 * Resumen de países filtrado por estado. Siempre array.
 * @param {string} [estado]
 * @returns {object[]}
 */
function obtenerResumenPaises(estado) {
    if (estado && !Object.values(ESTADOS_PAIS).includes(estado)) {
        throw errorEntradaInvalida('estado (no reconocido)');
    }
    return launchStatus.resumenPaises(estado);
}

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = {
    // Errores
    LaunchError,

    // Países
    obtenerPais,
    obtenerPaisObligatorio,
    existePais,
    listarPaises,
    listarCodigos,

    // Estado
    obtenerEstado,
    asegurarPaisActivo,

    // Módulos
    estaModuloActivo,
    asegurarModuloActivo,
    obtenerModulos,
    obtenerModulosEncendidos,

    // Zonas horarias
    resolverZona,
    obtenerZonaObligatoria,
    obtenerZonasDisponibles,
    esMultiZona,
    esZonaValida,

    // Resumen
    obtenerResumen,
    obtenerResumenPaises,

    // Constantes re-exportadas para comodidad del caller
    ESTADOS_PAIS,
    CLAVES_MODULO
};