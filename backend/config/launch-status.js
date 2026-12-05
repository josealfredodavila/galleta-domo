'use strict';

/**
 * ================================================================
 * LANZAMIENTO INTERNACIONAL · ESTADO Y BANDERAS POR PAÍS
 * Ruta: backend/config/launch-status.js
 *
 * Capa de consulta sobre launch-countries.js y timezones.js.
 * No duplica datos: lee el catálogo y expone utilidades puras
 * para que servicios, rutas y middleware evalúen:
 *
 *   - si un país existe y en qué estado está (activo / preparacion / bloqueado)
 *   - si un módulo específico está encendido en ese país
 *   - si un país puede registrarse, cobrar o mostrarse
 *   - la zona horaria efectiva (defecto o elegida por el usuario)
 *
 * Este archivo NO toca tablas ni base de datos. Es solo lógica de
 * consulta sobre la configuración.
 * ================================================================
 */

const {
    PAISES,
    ESTADOS_PAIS,
    CLAVES_MODULO,
    MODULOS_APAGADOS
} = require('./launch-countries');

const {
    zonaPorDefecto,
    zonasDePais,
    esPaisMultiZona,
    esZonaIanaValida
} = require('./timezones');

// ================================================================
// NORMALIZACIÓN DE CÓDIGO DE PAÍS
// ================================================================

/**
 * Normaliza un código de país a ISO 3166-1 alpha-2 en mayúsculas.
 * Acepta entradas con espacios, minúsculas o no-string.
 * @param {*} valor
 * @returns {string|null}
 */
function normalizarCodigoPais(valor) {
    if (typeof valor !== 'string') return null;
    const limpio = valor.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(limpio)) return null;
    return limpio;
}

// ================================================================
// ACCESO AL CATÁLOGO
// ================================================================

/**
 * Devuelve la definición completa de un país, o null si no existe.
 * @param {string} codigoPais
 * @returns {object|null}
 */
function obtenerPais(codigoPais) {
    const codigo = normalizarCodigoPais(codigoPais);
    if (!codigo) return null;
    return PAISES[codigo] || null;
}

/**
 * Indica si un país existe en el catálogo (en cualquier estado).
 * @param {string} codigoPais
 * @returns {boolean}
 */
function existePais(codigoPais) {
    return obtenerPais(codigoPais) !== null;
}

/**
 * Lista de códigos de país del catálogo (todos los estados).
 * @returns {string[]}
 */
function listarCodigosPais() {
    return Object.keys(PAISES);
}

/**
 * Lista de definiciones completas, opcionalmente filtradas por estado.
 * @param {string} [estado] Uno de ESTADOS_PAIS.
 * @returns {object[]}
 */
function listarPaises(estado) {
    const codigos = listarCodigosPais();
    const resultado = [];

    for (let i = 0; i < codigos.length; i++) {
        const p = PAISES[codigos[i]];
        if (!estado || p.estado === estado) {
            resultado.push(p);
        }
    }
    return resultado;
}

// ================================================================
// ESTADO DEL PAÍS
// ================================================================

/**
 * Devuelve el estado de un país: 'activo' | 'preparacion' | 'bloqueado'.
 * Retorna null si el país no existe.
 * @param {string} codigoPais
 * @returns {string|null}
 */
function obtenerEstado(codigoPais) {
    const p = obtenerPais(codigoPais);
    return p ? p.estado : null;
}

/**
 * @param {string} codigoPais
 * @returns {boolean}
 */
function estaActivo(codigoPais) {
    return obtenerEstado(codigoPais) === ESTADOS_PAIS.ACTIVO;
}

/**
 * @param {string} codigoPais
 * @returns {boolean}
 */
function estaEnPreparacion(codigoPais) {
    return obtenerEstado(codigoPais) === ESTADOS_PAIS.PREPARACION;
}

/**
 * @param {string} codigoPais
 * @returns {boolean}
 */
function estaBloqueado(codigoPais) {
    return obtenerEstado(codigoPais) === ESTADOS_PAIS.BLOQUEADO;
}

// ================================================================
// MÓDULOS
// ================================================================

/**
 * Indica si un módulo está encendido en un país.
 * Regla: el país debe estar en estado 'activo' Y el módulo en true.
 * Un país en preparacion o bloqueado siempre devuelve false.
 * @param {string} codigoPais
 * @param {string} claveModulo
 * @returns {boolean}
 */
function moduloActivo(codigoPais, claveModulo) {
    if (typeof claveModulo !== 'string') return false;
    if (!CLAVES_MODULO.includes(claveModulo)) return false;

    const p = obtenerPais(codigoPais);
    if (!p) return false;
    if (p.estado !== ESTADOS_PAIS.ACTIVO) return false;

    return p.modulos[claveModulo] === true;
}

/**
 * Devuelve un objeto con los 7 módulos evaluados (booleanos),
 * ya aplicada la regla de estado del país. Nunca devuelve null:
 * si el país no existe, devuelve todo apagado.
 * @param {string} codigoPais
 * @returns {object}
 */
function modulosEfectivos(codigoPais) {
    const p = obtenerPais(codigoPais);
    const resultado = {};

    for (let i = 0; i < CLAVES_MODULO.length; i++) {
        const clave = CLAVES_MODULO[i];
        resultado[clave] = !!p && p.estado === ESTADOS_PAIS.ACTIVO && p.modulos[clave] === true;
    }
    return resultado;
}

/**
 * Lista de claves de módulo encendidas en un país.
 * @param {string} codigoPais
 * @returns {string[]}
 */
function modulosEncendidos(codigoPais) {
    const efectivos = modulosEfectivos(codigoPais);
    return CLAVES_MODULO.filter(function (clave) {
        return efectivos[clave] === true;
    });
}

/**
 * Lista de claves de módulo apagadas en un país.
 * @param {string} codigoPais
 * @returns {string[]}
 */
function modulosApagados(codigoPais) {
    const efectivos = modulosEfectivos(codigoPais);
    return CLAVES_MODULO.filter(function (clave) {
        return efectivos[clave] !== true;
    });
}

// ================================================================
// CAPACIDADES DERIVADAS (atajos de negocio)
// ================================================================
// Se apoyan en moduloActivo para no repetir la regla de estado.

/**
 * Puede el país cobrar en moneda local (tarjeta, SPEI, etc.).
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeCobrarFiat(codigoPais) {
    return moduloActivo(codigoPais, 'pagos_fiat');
}

/**
 * Puede el país cobrar con USDT/USDC.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeCobrarCripto(codigoPais) {
    return moduloActivo(codigoPais, 'cripto');
}

/**
 * Puede el país usar wallet y tokens Es.stoks.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeUsarWeb3(codigoPais) {
    return moduloActivo(codigoPais, 'web3');
}

/**
 * Puede el país operar tiendas, pedidos y repartidores.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeUsarMercado(codigoPais) {
    return moduloActivo(codigoPais, 'mercado');
}

/**
 * Puede el país operar entregas a domicilio.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeUsarEnvios(codigoPais) {
    return moduloActivo(codigoPais, 'envios');
}

/**
 * Puede el país operar transmisiones en vivo.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeUsarLive(codigoPais) {
    return moduloActivo(codigoPais, 'live');
}

/**
 * Puede el país vender paquetes de Internet / eSIM.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function puedeUsarInternet(codigoPais) {
    return moduloActivo(codigoPais, 'internet');
}

// ================================================================
// REGLAS DE VISIBILIDAD Y ACCESO
// ================================================================

/**
 * Un país es visible en el frontend si está activo o en preparacion.
 * Los bloqueados nunca se muestran.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function esVisible(codigoPais) {
    const estado = obtenerEstado(codigoPais);
    return estado === ESTADOS_PAIS.ACTIVO || estado === ESTADOS_PAIS.PREPARACION;
}

/**
 * Un país permite registro de usuarios solo si está activo.
 * En preparacion se muestra pero no se permite crear cuenta.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function permiteRegistro(codigoPais) {
    return estaActivo(codigoPais);
}

/**
 * Un país permite operaciones de cobro si está activo Y tiene al
 * menos un método de pago encendido (fiat o cripto).
 * @param {string} codigoPais
 * @returns {boolean}
 */
function permiteCobros(codigoPais) {
    if (!estaActivo(codigoPais)) return false;
    return puedeCobrarFiat(codigoPais) || puedeCobrarCripto(codigoPais);
}

// ================================================================
// ZONA HORARIA EFECTIVA
// ================================================================

/**
 * Devuelve la zona horaria efectiva para un país y, opcionalmente,
 * la zona elegida por el usuario. Reglas:
 *   1. Si el usuario eligió una zona válida y pertenece al país → esa.
 *   2. Si el país es multi-zona pero la elegida no pertenece → default.
 *   3. Si no hay zona elegida → default del país.
 *   4. Si el país no existe → null.
 *
 * @param {string} codigoPais
 * @param {string} [zonaElegida]
 * @returns {string|null}
 */
function resolverZonaHoraria(codigoPais, zonaElegida) {
    const p = obtenerPais(codigoPais);
    if (!p) return null;

    const zonasPermitidas = zonasDePais(p.codigo);
    const zonaDefault = zonaPorDefecto(p.codigo) || p.zona_horaria_defecto || null;

    if (typeof zonaElegida === 'string' && zonaElegida.length > 0) {
        if (zonasPermitidas.indexOf(zonaElegida) !== -1 && esZonaIanaValida(zonaElegida)) {
            return zonaElegida;
        }
    }
    return zonaDefault;
}

/**
 * Devuelve la lista de zonas válidas de un país.
 * @param {string} codigoPais
 * @returns {string[]}
 */
function zonasDisponibles(codigoPais) {
    const p = obtenerPais(codigoPais);
    if (!p) return [];
    return zonasDePais(p.codigo);
}

/**
 * Indica si el país tiene más de una zona horaria.
 * @param {string} codigoPais
 * @returns {boolean}
 */
function paisTieneMultiZona(codigoPais) {
    const p = obtenerPais(codigoPais);
    if (!p) return false;
    return esPaisMultiZona(p.codigo) === true || p.zonas_multiples === true;
}

// ================================================================
// RESUMEN PARA FRONTEND
// ================================================================

/**
 * Devuelve un objeto compacto listo para serializar a JSON y
 * consumir desde el frontend (archivo #7). Incluye estado,
 * módulos efectivos, zona por defecto y zonas disponibles.
 *
 * @param {string} codigoPais
 * @returns {object|null}
 */
function resumenPais(codigoPais) {
    const p = obtenerPais(codigoPais);
    if (!p) return null;

    return {
        codigo: p.codigo,
        nombre: p.nombre,
        nombre_nativo: p.nombre_nativo,
        bandera: p.bandera,
        estado: p.estado,
        fase: p.fase,
        moneda: p.moneda,
        idioma_por_defecto: p.idioma_por_defecto,
        zona_horaria_defecto: resolverZonaHoraria(p.codigo),
        zonas_multiples: paisTieneMultiZona(p.codigo),
        zonas_disponibles: zonasDisponibles(p.codigo),
        modulos: modulosEfectivos(p.codigo),
        visible: esVisible(p.codigo),
        permite_registro: permiteRegistro(p.codigo),
        permite_cobros: permiteCobros(p.codigo)
    };
}

/**
 * Resumen de todos los países, opcionalmente filtrado por estado.
 * @param {string} [estado]
 * @returns {object[]}
 */
function resumenPaises(estado) {
    return listarPaises(estado).map(function (p) {
        return resumenPais(p.codigo);
    });
}

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = {
    // Normalización y acceso
    normalizarCodigoPais,
    obtenerPais,
    existePais,
    listarCodigosPais,
    listarPaises,

    // Estado
    obtenerEstado,
    estaActivo,
    estaEnPreparacion,
    estaBloqueado,

    // Módulos
    moduloActivo,
    modulosEfectivos,
    modulosEncendidos,
    modulosApagados,

    // Capacidades derivadas
    puedeCobrarFiat,
    puedeCobrarCripto,
    puedeUsarWeb3,
    puedeUsarMercado,
    puedeUsarEnvios,
    puedeUsarLive,
    puedeUsarInternet,

    // Visibilidad y acceso
    esVisible,
    permiteRegistro,
    permiteCobros,

    // Zona horaria
    resolverZonaHoraria,
    zonasDisponibles,
    paisTieneMultiZona,

    // Resumen para frontend
    resumenPais,
    resumenPaises,

    // Re-exports útiles para servicios
    ESTADOS_PAIS,
    CLAVES_MODULO,
    MODULOS_APAGADOS
};