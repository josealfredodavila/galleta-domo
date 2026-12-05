'use strict';

/**
 * ================================================================
 * LANZAMIENTO INTERNACIONAL · RUTAS HTTP
 * Ruta: backend/routes/launch.js
 *
 * Expone la configuración de lanzamiento como API de solo lectura.
 * No escribe en base de datos ni en tablas: todo sale de
 * launch-countries.js, timezones.js, launch-status.js,
 * country-service.js y availability.js.
 *
 * Endpoints:
 *   GET /api/launch/paises                       → todos los países (resumen)
 *   GET /api/launch/paises/:codigo               → un país por código ISO
 *   GET /api/launch/paises/:codigo/zonas         → zonas disponibles
 *   GET /api/launch/paises/:codigo/hora          → hora local ahora
 *   GET /api/launch/paises/:codigo/ventana       → estado de ventana atención
 *   GET /api/launch/paises/:codigo/disponibilidad → disponibilidad por módulo
 *   GET /api/launch/modulos                      → catálogo de módulos
 *   GET /api/launch/config                       → resumen global (frontend)
 * ================================================================
 */

const express = require('express');
const router = express.Router();

const countryService = require('../services/launch/country-service');
const availability = require('../services/launch/availability');

const { ESTADOS_PAIS, CLAVES_MODULO } = countryService;

// ================================================================
// CACHÉ EN MEMORIA (SOLO CATÁLOGO / CONFIGURACIÓN ESTÁTICA)
// ================================================================

const CACHE_TTL_MS = 60 * 1000; // 60 segundos en memoria
const CACHE_MAX_ENTRIES = 64;
const cacheStore = new Map();

function leerCache(clave) {
    const entrada = cacheStore.get(clave);
    if (!entrada) return null;
    if (Date.now() > entrada.expiraEn) {
        cacheStore.delete(clave);
        return null;
    }
    return entrada.datos;
}

function guardarCache(clave, datos) {
    if (cacheStore.size >= CACHE_MAX_ENTRIES) {
        const primeraClave = cacheStore.keys().next().value;
        if (primeraClave !== undefined) {
            cacheStore.delete(primeraClave);
        }
    }
    cacheStore.set(clave, {
        datos: datos,
        expiraEn: Date.now() + CACHE_TTL_MS
    });
}

function setCacheHeaders(res, maxAgeSec, staleWhileRevalidateSec) {
    res.set(
        'Cache-Control',
        'public, max-age=' + maxAgeSec + ', stale-while-revalidate=' + staleWhileRevalidateSec
    );
}

// ================================================================
// HELPERS DE RESPUESTA
// ================================================================

function ok(res, datos) {
    return res.status(200).json({ ok: true, datos: datos });
}

function fallo(res, status, codigo, mensaje) {
    return res.status(status).json({
        ok: false,
        error: { codigo: codigo, mensaje: mensaje }
    });
}

/**
 * Envuelve un handler para capturar LaunchError y errores
 * inesperados sin repetir try/catch en cada ruta.
 */
function manejar(handler) {
    return function (req, res, next) {
        try {
            handler(req, res, next);
        } catch (err) {
            if (err && err.name === 'LaunchError') {
                return fallo(res, err.statusHttp || 400, err.codigo, err.message);
            }
            return fallo(res, 500, 'ERROR_INTERNO', 'Error interno del servidor');
        }
    };
}

/**
 * Lee un parámetro de query como string limpio (o undefined).
 * @param {*} valor
 * @returns {string|undefined}
 */
function queryString(valor) {
    if (typeof valor !== 'string') return undefined;
    const limpio = valor.trim();
    return limpio.length > 0 ? limpio : undefined;
}

// ================================================================
// GET /api/launch/config
// ================================================================
// Resumen global pensado para el frontend (archivo #7):
// lista de países visibles, estados, módulos, zonas y ventana.

router.get('/config', manejar(function (req, res) {
    const soloVisiblesRaw = queryString(req.query.visibles);
    const soloVisibles = soloVisiblesRaw === '1' || soloVisiblesRaw === 'true';
    const estado = queryString(req.query.estado);

    if (estado && !Object.values(ESTADOS_PAIS).includes(estado)) {
        throw new countryService.LaunchError(
            'ESTADO_INVALIDO',
            'Estado no reconocido: ' + estado,
            400
        );
    }

    const claveCache = 'config:' + (estado || '*') + ':' + (soloVisibles ? '1' : '0');
    setCacheHeaders(res, 60, 120);

    const cacheada = leerCache(claveCache);
    if (cacheada) {
        return ok(res, cacheada);
    }

    const resumenes = countryService.obtenerResumenPaises(estado);
    const filtrados = soloVisibles
        ? resumenes.filter(function (p) { return p.visible === true; })
        : resumenes;

    const payload = {
        paises: filtrados,
        estados: Object.values(ESTADOS_PAIS),
        modulos: CLAVES_MODULO.slice()
    };

    guardarCache(claveCache, payload);
    return ok(res, payload);
}));

// ================================================================
// GET /api/launch/paises
// ================================================================
// Lista de países. Query opcional: ?estado=activo

router.get('/paises', manejar(function (req, res) {
    const estado = queryString(req.query.estado);
    const claveCache = 'paises:' + (estado || '*');
    setCacheHeaders(res, 60, 120);

    const cacheada = leerCache(claveCache);
    if (cacheada) {
        return ok(res, cacheada);
    }

    const paises = countryService.obtenerResumenPaises(estado);
    guardarCache(claveCache, paises);
    return ok(res, paises);
}));

// ================================================================
// GET /api/launch/paises/:codigo
// ================================================================

router.get('/paises/:codigo', manejar(function (req, res) {
    const codigoNormalizado = String(req.params.codigo || '').trim().toUpperCase();
    const claveCache = 'pais:' + codigoNormalizado;
    setCacheHeaders(res, 60, 120);

    const cacheada = leerCache(claveCache);
    if (cacheada) {
        return ok(res, cacheada);
    }

    const resumen = countryService.obtenerResumen(req.params.codigo);
    if (!resumen) {
        throw new countryService.LaunchError(
            'PAIS_NO_ENCONTRADO',
            'País no encontrado: ' + req.params.codigo,
            404
        );
    }

    guardarCache(claveCache, resumen);
    return ok(res, resumen);
}));

// ================================================================
// GET /api/launch/paises/:codigo/zonas
// ================================================================

router.get('/paises/:codigo/zonas', manejar(function (req, res) {
    const pais = countryService.obtenerPaisObligatorio(req.params.codigo);
    const zonas = countryService.obtenerZonasDisponibles(pais.codigo);

    setCacheHeaders(res, 300, 600);
    return ok(res, {
        pais: pais.codigo,
        zona_horaria_defecto: countryService.resolverZona(pais.codigo),
        multi_zona: countryService.esMultiZona(pais.codigo),
        zonas: zonas
    });
}));

// ================================================================
// GET /api/launch/paises/:codigo/hora
// ================================================================
// Query opcional: ?zona=America/Cancun

router.get('/paises/:codigo/hora', manejar(function (req, res) {
    const pais = countryService.obtenerPaisObligatorio(req.params.codigo);
    const zona = queryString(req.query.zona);

    res.set('Cache-Control', 'no-store');
    const hora = availability.obtenerHoraLocal(pais.codigo, { zona: zona });
    return ok(res, hora);
}));

// ================================================================
// GET /api/launch/paises/:codigo/ventana
// ================================================================
// Query opcional:
//   ?zona=America/Cancun
//   &desde=09:00&hasta=18:00&dias=1,2,3,4,5
// (si no se pasan, se usa VENTANA_DEFECTO: lun-vie 09:00-18:00)

function leerVentanaDeQuery(query) {
    const desde = queryString(query.desde);
    const hasta = queryString(query.hasta);
    const diasRaw = queryString(query.dias);

    const ventana = {};

    if (desde) ventana.hora_inicio = desde;
    if (hasta) ventana.hora_fin = hasta;

    if (diasRaw) {
        const dias = diasRaw.split(',')
            .map(function (d) { return parseInt(d.trim(), 10); })
            .filter(function (d) { return Number.isInteger(d) && d >= 1 && d <= 7; });
        if (dias.length) ventana.dias = dias;
    }

    return Object.keys(ventana).length ? ventana : undefined;
}

router.get('/paises/:codigo/ventana', manejar(function (req, res) {
    const pais = countryService.obtenerPaisObligatorio(req.params.codigo);
    const zona = queryString(req.query.zona);
    const ventana = leerVentanaDeQuery(req.query);

    res.set('Cache-Control', 'no-store');
    const evaluacion = availability.evaluarVentana(pais.codigo, {
        zona: zona,
        ventana: ventana
    });
    return ok(res, evaluacion);
}));

// ================================================================
// GET /api/launch/paises/:codigo/disponibilidad
// ================================================================
// Devuelve disponibilidad de los 7 módulos del país, combinando
// habilitación (catálogo) + horario (ventana de atención).
// Query opcional: ?zona=...&desde=...&hasta=...&dias=...

router.get('/paises/:codigo/disponibilidad', manejar(function (req, res) {
    const pais = countryService.obtenerPaisObligatorio(req.params.codigo);
    const zona = queryString(req.query.zona);
    const ventana = leerVentanaDeQuery(req.query);

    res.set('Cache-Control', 'no-store');
    const evaluacion = availability.evaluarPais(pais.codigo, {
        zona: zona,
        ventana: ventana
    });
    return ok(res, evaluacion);
}));

// ================================================================
// GET /api/launch/modulos
// ================================================================
// Catálogo de módulos y su modo de disponibilidad horaria.

router.get('/modulos', manejar(function (req, res) {
    const claveCache = 'modulos:all';
    setCacheHeaders(res, 300, 600);

    const cacheada = leerCache(claveCache);
    if (cacheada) {
        return ok(res, cacheada);
    }

    const lista = CLAVES_MODULO.map(function (clave) {
        return {
            clave: clave,
            modo: availability.modoDeModulo(clave)
        };
    });

    guardarCache(claveCache, lista);
    return ok(res, lista);
}));

// ================================================================
// 404 del subrouter (cualquier otra ruta bajo /api/launch)
// ================================================================

router.use(function (req, res) {
    return fallo(res, 404, 'RUTA_NO_ENCONTRADA', 'Ruta no encontrada en /api/launch');
});

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = router;
