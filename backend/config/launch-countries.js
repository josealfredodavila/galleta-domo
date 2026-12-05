'use strict';

/**
 * ================================================================
 * LANZAMIENTO INTERNACIONAL · CATÁLOGO DE PAÍSES
 * Ruta: backend/config/launch-countries.js
 *
 * Fuente única de verdad para qué países están disponibles y qué
 * módulos están encendidos en cada uno. Sin esto en código, no hay
 * cambios de comportamiento: solo este archivo se modifica al lanzar.
 *
 * Estados por país:
 *   - activo        → visible y operativo según sus módulos.
 *   - preparacion   → en el catálogo, con todos los módulos apagados,
 *                     listo para activar por regulación.
 *   - bloqueado     → no se muestra ni se permite registro/cobro.
 *
 * Módulos (booleanos por país):
 *   - pagos_fiat    → cobros en moneda local (tarjeta, SPEI, etc.)
 *   - cripto        → pagos con USDT/USDC
 *   - web3          → wallet, tokens Es.stoks
 *   - mercado       → tiendas, pedidos y repartidores
 *   - envios        → entregas a domicilio
 *   - live          → transmisiones en vivo
 *   - internet      → paquetes de Internet / eSIM
 *
 * Zonas horarias: se guardan como identificadores IANA en
 * backend/config/timezones.js (archivo #2). Aquí solo la zona por
 * defecto del país; los países multi-zona usan `zonas_multiples`.
 *
 * Códigos de país: ISO 3166-1 alpha-2, en mayúsculas.
 * ================================================================
 */

// ================================================================
// MÓDULOS POR DEFECTO (todo apagado)
// ================================================================
// Se usa como base para no repetir las 7 llaves en cada país.
// Cada país sobrescribe solo lo que sí quiere encender.

const MODULOS_APAGADOS = Object.freeze({
    pagos_fiat: false,
    cripto: false,
    web3: false,
    mercado: false,
    envios: false,
    live: false,
    internet: false
});

function modulos(overrides) {
    return Object.freeze(Object.assign({}, MODULOS_APAGADOS, overrides || {}));
}

// ================================================================
// CATÁLOGO
// ================================================================
// Orden de prioridad de lanzamiento:
//   Fase 1: MX, GT, CO, VE, BR, CL, AR  (Latinoamérica, México primero)
//   Preparados (apagados): US, CA
// ================================================================

const PAISES = Object.freeze({

    // ---------- FASE 1 · LANZAMIENTO ----------

    MX: {
        codigo: 'MX',
        nombre: 'México',
        nombre_nativo: 'México',
        bandera: '🇲🇽',
        estado: 'activo',
        fase: 1,
        moneda: 'MXN',
        idioma_por_defecto: 'es-MX',
        zona_horaria_defecto: 'America/Mexico_City',
        zonas_multiples: true,
        modulos: modulos({
            pagos_fiat: true,
            cripto: true,
            web3: true,
            mercado: true,
            envios: true,
            live: true,
            internet: true
        })
    },

    GT: {
        codigo: 'GT',
        nombre: 'Guatemala',
        nombre_nativo: 'Guatemala',
        bandera: '🇬🇹',
        estado: 'activo',
        fase: 1,
        moneda: 'GTQ',
        idioma_por_defecto: 'es-MX',
        zona_horaria_defecto: 'America/Guatemala',
        zonas_multiples: false,
        modulos: modulos({
            cripto: true,
            web3: true,
            mercado: true,
            live: true
        })
    },

    CO: {
        codigo: 'CO',
        nombre: 'Colombia',
        nombre_nativo: 'Colombia',
        bandera: '🇨🇴',
        estado: 'activo',
        fase: 1,
        moneda: 'COP',
        idioma_por_defecto: 'es-MX',
        zona_horaria_defecto: 'America/Bogota',
        zonas_multiples: false,
        modulos: modulos({
            cripto: true,
            web3: true,
            mercado: true,
            live: true
        })
    },

    VE: {
        codigo: 'VE',
        nombre: 'Venezuela',
        nombre_nativo: 'Venezuela',
        bandera: '🇻🇪',
        estado: 'activo',
        fase: 1,
        moneda: 'VES',
        idioma_por_defecto: 'es-MX',
        zona_horaria_defecto: 'America/Caracas',
        zonas_multiples: false,
        modulos: modulos({
            cripto: true,
            web3: true,
            mercado: true,
            live: true
        })
    },

    BR: {
        codigo: 'BR',
        nombre: 'Brasil',
        nombre_nativo: 'Brasil',
        bandera: '🇧🇷',
        estado: 'activo',
        fase: 1,
        moneda: 'BRL',
        idioma_por_defecto: 'pt-BR',
        zona_horaria_defecto: 'America/Sao_Paulo',
        zonas_multiples: false,
        modulos: modulos({
            cripto: true,
            web3: true,
            mercado: true,
            live: true
        })
    },

    CL: {
        codigo: 'CL',
        nombre: 'Chile',
        nombre_nativo: 'Chile',
        bandera: '🇨🇱',
        estado: 'activo',
        fase: 1,
        moneda: 'CLP',
        idioma_por_defecto: 'es-MX',
        zona_horaria_defecto: 'America/Santiago',
        zonas_multiples: true,
        modulos: modulos({
            cripto: true,
            web3: true,
            mercado: true,
            live: true
        })
    },

    AR: {
        codigo: 'AR',
        nombre: 'Argentina',
        nombre_nativo: 'Argentina',
        bandera: '🇦🇷',
        estado: 'activo',
        fase: 1,
        moneda: 'ARS',
        idioma_por_defecto: 'es-MX',
        zona_horaria_defecto: 'America/Argentina/Buenos_Aires',
        zonas_multiples: false,
        modulos: modulos({
            cripto: true,
            web3: true,
            mercado: true,
            live: true
        })
    },

    // ---------- PREPARACIÓN · NO ACTIVOS ----------
    // Listos en el catálogo, apagados. Se activan por regulación.

    US: {
        codigo: 'US',
        nombre: 'Estados Unidos',
        nombre_nativo: 'United States',
        bandera: '🇺🇸',
        estado: 'preparacion',
        fase: 2,
        moneda: 'USD',
        idioma_por_defecto: 'en-US',
        zona_horaria_defecto: 'America/New_York',
        zonas_multiples: true,
        modulos: modulos({})
    },

    CA: {
        codigo: 'CA',
        nombre: 'Canadá',
        nombre_nativo: 'Canada',
        bandera: '🇨🇦',
        estado: 'preparacion',
        fase: 2,
        moneda: 'CAD',
        idioma_por_defecto: 'en-US',
        zona_horaria_defecto: 'America/Toronto',
        zonas_multiples: true,
        modulos: modulos({})
    }
});

// ================================================================
// CONSTANTES DE ESTADO Y FASE
// ================================================================

const ESTADOS_PAIS = Object.freeze({
    ACTIVO: 'activo',
    PREPARACION: 'preparacion',
    BLOQUEADO: 'bloqueado'
});

const CLAVES_MODULO = Object.freeze(Object.keys(MODULOS_APAGADOS));

// ================================================================
// VALIDACIÓN AL CARGAR
// ================================================================
// Si algún país tiene un módulo desconocido o un estado inválido,
// se lanza un error al arrancar: mejor fallar aquí que en producción.

(function validarCatalogo() {
    const estadosValidos = Object.values(ESTADOS_PAIS);

    Object.keys(PAISES).forEach(function (codigo) {
        const p = PAISES[codigo];

        if (p.codigo !== codigo) {
            throw new Error(`launch-countries: la clave ${codigo} no coincide con codigo ${p.codigo}`);
        }

        if (!estadosValidos.includes(p.estado)) {
            throw new Error(`launch-countries: estado inválido en ${codigo}: ${p.estado}`);
        }

        Object.keys(p.modulos).forEach(function (clave) {
            if (!CLAVES_MODULO.includes(clave)) {
                throw new Error(`launch-countries: módulo desconocido en ${codigo}: ${clave}`);
            }
        });
    });
})();

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = {
    PAISES,
    ESTADOS_PAIS,
    CLAVES_MODULO,
    MODULOS_APAGADOS
};