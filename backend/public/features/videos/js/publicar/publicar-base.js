
/* ================================================================
   CSARIEL'S · VIDEOS · PUBLICAR · BASE (v1.3)
   ================================================================
   Primer módulo de la división de videos-publicar.js.
   Contiene lo compartido por todos los demás módulos:
   - Constantes (capas z-index, configuración, claves de almacenamiento).
   - Catálogos de sonidos y ubicaciones.
   - Estado compartido de la publicación (incluye ajustes de publicación).
   - Catálogos de tema e idioma, con respaldo si no cargan.
   - Utilidades (DOM, texto, URLs temporales, Supabase, sesión).

   v1.3:
   - Compatible con publicar-ui.js v3.
   - Consulta de temas independiente de emoji, slug y descripcion.
   - Selección base de temas: id, nombre, orden.
   - Conserva íntegros los contratos públicos de NS.
   - Mantiene validación UUID y respaldo ante errores de catálogo.

   v1.2:
   - NS.state: temaId, idiomaId, permitirDescarga (true), esSensible
     (false), permiteMeme (false).
   - NS.ajustes: cargarCatalogos, idiomaPredeterminado, setAjuste,
     ajustesActuales, resetAjustes. Valida que tema e idioma sean UUID
     existentes en su catálogo antes de guardarlos.
   - Los catálogos tienen tiempo límite. Si fallan, la publicación sigue
     sin tema ni idioma y state.catalogos.error queda en true.
   v1.1: MARCA_AGUA.ACTIVA = false (la marca la pone el Worker).

   Expuesto en window.VideosPublicarNS:
     NS.C       → constantes
     NS.DATA    → catálogos de sonidos y ubicaciones
     NS.state   → estado compartido
     NS.u       → utilidades
     NS.ajustes → catálogos y ajustes de publicación

   Lo carga videos-publicar.js (entrada); no va en videos.html.
   ================================================================ */

(function () {
    'use strict';

    var NS = window.VideosPublicarNS = window.VideosPublicarNS || {};
    if (NS.C) return;

    /* ----------------------------------------------------------------
       CONSTANTES
       ---------------------------------------------------------------- */

    var Z = {
        SHEET_BACKDROP: 100000,
        SHEET: 100001,
        PREVIEW: 100030,
        CONFIRM: 100010,
        TOAST: 100020
    };

    var FEED_UI = {
        ocultarLikes: true,
        ocultarCompartir: true,
        ocultarReacciones: true
    };

    var MARCA_AGUA = {
        ACTIVA: false,
        OPACIDAD: 1
    };

    var EQ_COLORES = [
        '#ff2bd6',
        '#ff3d7f',
        '#00f0ff',
        '#39ff14',
        '#ffe600',
        '#b026ff'
    ];

    var IDB_NAME = 'csVideosPublicar';
    var IDB_STORE = 'kv';
    var KEY_META = 'meta';
    var KEY_FILE = 'file';
    var MAX_FILE_SIZE_FOR_IDB = 15 * 1024 * 1024;

    var FAV_KEY = 'cs_sonidos_favoritos_v1';
    var DURACION_PREVIEW_MS = 5000;

    var LIMITE_BORRADORES = 3;
    var RUTA_MEMBRESIA_PRO = '/membresia-pro.html';

    var SUPABASE_URL = 'https://zultnlogdoajehbswlih.supabase.co';
    var SUPABASE_STORAGE_URL = SUPABASE_URL + '/storage/v1/object/public/audios';

    var TIMEOUT_CATALOGO_MS = 8000;
    var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    var CONFIG = {
        PROVIDER: 'supabase',
        BUCKET: 'videos',
        CARPETA_BORRADORES: 'borradores',
        MAX_VIDEO_MB: 100,
        MAX_VIDEO_MB_R2: 500,
        VIDEO_TYPES: [
            'video/mp4',
            'video/webm',
            'video/quicktime'
        ],
        IMAGE_TYPES: [
            'image/jpeg',
            'image/png',
            'image/webp'
        ],
        PORTADA_TIMEOUT_MS: 4000,
        MAX_BORRADORES_LISTA: 50
    };

    /* Estilo visual por género: degradado y glifo. Sin imágenes externas. */
    var GENEROS = {
        phonk: {
            label: 'Phonk',
            bg: 'linear-gradient(135deg,#ff2bd6,#3b0a4f 70%)',
            glyph: '◆'
        },
        epico: {
            label: 'Épico',
            bg: 'linear-gradient(135deg,#ffe600,#6b3d00 70%)',
            glyph: '✦'
        },
        comedia: {
            label: 'Comedia',
            bg: 'linear-gradient(135deg,#39ff14,#0b3d14 70%)',
            glyph: '◉'
        },
        trap: {
            label: 'Trap',
            bg: 'linear-gradient(135deg,#ff3d7f,#2a0010 70%)',
            glyph: '▲'
        },
        house: {
            label: 'House',
            bg: 'linear-gradient(135deg,#00f0ff,#03303d 70%)',
            glyph: '◈'
        },
        electro: {
            label: 'Electro',
            bg: 'linear-gradient(135deg,#b026ff,#00f0ff 120%)',
            glyph: '●'
        }
    };

    /* ----------------------------------------------------------------
       CATÁLOGOS
       ---------------------------------------------------------------- */

    var SONIDOS_SEED = {
        parati: [
            {
                id: 'sd-phonk',
                nombre: 'Phonk Bass Drop',
                artista: 'Echoes of Lumen',
                genero: 'phonk',
                url: SUPABASE_STORAGE_URL + '/echoes_of_lumen-phonk-bass-neon-aura-night-drive-588671.mp3',
                duracion: 128
            },
            {
                id: 'sd-suspenso',
                nombre: 'Suspenso Épico',
                artista: 'Absolute Sound',
                genero: 'epico',
                url: SUPABASE_STORAGE_URL + '/absolutesound-suspense-tense-atmosphere-514617.mp3',
                duracion: 137
            },
            {
                id: 'sd-comedia',
                nombre: 'Risa y Caos',
                artista: 'Alex Morgan',
                genero: 'comedia',
                url: SUPABASE_STORAGE_URL + '/alex-morgan-comedy-bgm-funny-background-music-583242.mp3',
                duracion: 62
            },
            {
                id: 'sd-n1',
                nombre: 'Brazilian Phonk',
                artista: 'Sub Clair',
                genero: 'phonk',
                url: SUPABASE_STORAGE_URL + '/sub_clair-brazilian-phonk-instrumental-585588.mp3',
                duracion: 120
            },
            {
                id: 'sd-n2',
                nombre: 'Sosin Phonk Music',
                artista: 'Sosin',
                genero: 'phonk',
                url: SUPABASE_STORAGE_URL + '/sosin-phonk-phonk-music-621003.mp3',
                duracion: 110
            },
            {
                id: 'sd-n3',
                nombre: 'Phonk No Copyright',
                artista: 'ARP Media',
                genero: 'phonk',
                url: SUPABASE_STORAGE_URL + '/arpmedia-phonk-no-copyright-music-588451.mp3',
                duracion: 95
            },
            {
                id: 'sd-n4',
                nombre: 'Gym Workout',
                artista: 'Echoes of Lumen',
                genero: 'trap',
                url: SUPABASE_STORAGE_URL + '/echoes_of_lumen-sport-phonk-gym-workout-586978.mp3',
                duracion: 105
            }
        ],

        populares: [
            {
                id: 'sd-trend1',
                nombre: 'Aesthetic Vibes',
                artista: 'Adrihuwu',
                genero: 'house',
                url: SUPABASE_STORAGE_URL + '/adrihuwu-adrihuwu-join-my-server-209103.mp3',
                duracion: 134
            },
            {
                id: 'sd-trend2',
                nombre: 'Corrido Bélico (Trap)',
                artista: 'LN Plus Music',
                genero: 'trap',
                url: SUPABASE_STORAGE_URL + '/lnplusmusic-cuban-latin-trap-beat-469610.mp3',
                duracion: 127
            },
            {
                id: 'sd-reward',
                nombre: 'Gancho de Éxito',
                artista: 'Freesound Community',
                genero: 'electro',
                url: SUPABASE_STORAGE_URL + '/freesound_community-victoria_claudia_baja_fidelidad_almacen_exito_cali-79564.mp3',
                duracion: 55
            },
            {
                id: 'sd-n5',
                nombre: 'Dark Aggressive Bass',
                artista: 'Watermelon Beats',
                genero: 'phonk',
                url: SUPABASE_STORAGE_URL + '/watermelon_beats-phonk-drift-dark-aggressive-bass-612474.mp3',
                duracion: 140
            },
            {
                id: 'sd-n6',
                nombre: 'House Phonk',
                artista: 'Alex Zavesa',
                genero: 'house',
                url: SUPABASE_STORAGE_URL + '/alexzavesa-house-phonk-short-version-613118.mp3',
                duracion: 85
            },
            {
                id: 'sd-n7',
                nombre: 'Phonk Instrumental',
                artista: 'Sub Clair',
                genero: 'phonk',
                url: SUPABASE_STORAGE_URL + '/sub_clair-phonk-instrumental-610091.mp3',
                duracion: 115
            },
            {
                id: 'sd-n8',
                nombre: 'Ultrakill',
                artista: 'Cloud System',
                genero: 'electro',
                url: SUPABASE_STORAGE_URL + '/cloudsystem-ultrakill-46s-621400.mp3',
                duracion: 46
            }
        ],

        favoritos: []
    };

    var UBICACIONES_SEED = [
        {
            id: 'pue-capital',
            nombre: 'Puebla Capital',
            pais: 'México',
            lat: 19.0414,
            lng: -98.2063
        },
        {
            id: 'pue-cholula',
            nombre: 'Cholula',
            pais: 'México',
            lat: 19.0621,
            lng: -98.3053
        },
        {
            id: 'pue-atlixco',
            nombre: 'Atlixco',
            pais: 'México',
            lat: 18.9083,
            lng: -98.4367
        },
        {
            id: 'pue-tehuacan',
            nombre: 'Tehuacán',
            pais: 'México',
            lat: 18.4611,
            lng: -97.3928
        },
        {
            id: 'pue-izucar',
            nombre: 'Izúcar de Matamoros',
            pais: 'México',
            lat: 18.6017,
            lng: -98.4646
        },
        {
            id: 'cdmx-centro',
            nombre: 'CDMX · Centro',
            pais: 'México',
            lat: 19.4326,
            lng: -99.1332
        },
        {
            id: 'gdl-centro',
            nombre: 'Guadalajara',
            pais: 'México',
            lat: 20.6597,
            lng: -103.3496
        },
        {
            id: 'mty-centro',
            nombre: 'Monterrey',
            pais: 'México',
            lat: 25.6866,
            lng: -100.3161
        },
        {
            id: 'cancun',
            nombre: 'Cancún',
            pais: 'México',
            lat: 21.1619,
            lng: -86.8515
        },
        {
            id: 'veracruz',
            nombre: 'Veracruz',
            pais: 'México',
            lat: 19.1738,
            lng: -96.1342
        },
        {
            id: 'oaxaca',
            nombre: 'Oaxaca de Juárez',
            pais: 'México',
            lat: 17.0732,
            lng: -96.7266
        },
        {
            id: 'queretaro',
            nombre: 'Querétaro',
            pais: 'México',
            lat: 20.5888,
            lng: -100.3899
        }
    ];

    /* ----------------------------------------------------------------
       ESTADO COMPARTIDO
       Solo se modifica a través de los módulos; nunca reasignar el objeto.
       ---------------------------------------------------------------- */

    var state = {
        sonidoSeleccionado: null,
        ubicacionSeleccionada: null,
        archivoVideo: null,
        archivoConAudioMezclado: false,
        previewURL: null,
        portadaURL: null,
        portadaBlob: null,
        tabSonidosActiva: 'parati',
        sbCliente: null,
        borradorEditandoId: null,
        guardandoBorrador: false,
        archivoPathRemoto: null,
        portadaPathRemoto: null,
        borradorPaths: null,
        subiendo: false,

        /* Ajustes de publicación. Los lee cola/subida al encolar. */
        temaId: null,
        idiomaId: null,
        permitirDescarga: true,
        esSensible: false,
        permiteMeme: false,
        idiomaManual: false,

        /* Catálogos de tema e idioma. */
        catalogos: {
            temas: [],
            idiomas: [],
            cargado: false,
            error: false
        }
    };

    /* URLs de objeto creadas (para liberarlas al salir). */
    var objectURLsActivas = new Set();

    /* ----------------------------------------------------------------
       UTILIDADES
       ---------------------------------------------------------------- */

    function $(id) {
        return document.getElementById(id);
    }

    function esc(v) {
        var d = document.createElement('div');
        d.textContent = v == null ? '' : String(v);
        return d.innerHTML;
    }

    function log() {
        var args = Array.prototype.slice.call(arguments);
        console.log.apply(console, ['[VideosPublicar]'].concat(args));
    }

    function warn() {
        var args = Array.prototype.slice.call(arguments);
        console.warn.apply(console, ['[VideosPublicar]'].concat(args));
    }

    function vt(clave, respaldo) {
        if (typeof window.tConFallback === 'function') {
            return window.tConFallback(clave, respaldo);
        }

        return respaldo !== undefined ? respaldo : clave;
    }

    function setTexto(el, texto) {
        if (el) el.textContent = texto;
    }

    function setTextoLinea(contenedor, texto) {
        if (!contenedor) return;

        var txt = contenedor.querySelector('.cs-preview-txt');
        if (txt) txt.textContent = texto;
    }

    function debouncer(fn, ms) {
        var t = null;

        return function () {
            var self = this;
            var args = arguments;

            clearTimeout(t);

            t = setTimeout(function () {
                fn.apply(self, args);
            }, ms);
        };
    }

    function fmtDuracion(seg) {
        var s = Math.max(0, Math.floor(Number(seg) || 0));
        var m = Math.floor(s / 60);
        var r = s % 60;

        return m + ':' + (r < 10 ? '0' : '') + r;
    }

    function formatearEspacio(mb) {
        var n = Number(mb) || 0;

        return n >= 1024
            ? (Math.round((n / 1024) * 10) / 10) + ' GB'
            : Math.round(n) + ' MB';
    }

    function generoDe(s) {
        return GENEROS[s && s.genero] || GENEROS.phonk;
    }

    function crearObjectURL(blob) {
        var url = URL.createObjectURL(blob);
        objectURLsActivas.add(url);
        return url;
    }

    function revocarObjectURL(url) {
        if (!url) return;

        try {
            URL.revokeObjectURL(url);
        } catch (e) {}

        objectURLsActivas.delete(url);
    }

    function limpiarTodasLasURLs() {
        objectURLsActivas.forEach(function (url) {
            try {
                URL.revokeObjectURL(url);
            } catch (e) {}
        });

        objectURLsActivas.clear();

        state.previewURL = null;
        state.portadaURL = null;
    }

    function textoUbicacion(u) {
        return u ? u.nombre + ', ' + u.pais : null;
    }

    function urlSonidoValida(url) {
        if (typeof url !== 'string') return false;

        try {
            var u = new URL(url);

            if (u.origin !== SUPABASE_URL) return false;

            var prefijoPath = '/storage/v1/object/public/audios/';

            return u.pathname.indexOf(prefijoPath) === 0 &&
                u.pathname.length > prefijoPath.length;
        } catch (e) {
            return false;
        }
    }

    function urlPublicaBorrador(path) {
        if (!path) return null;

        return SUPABASE_URL +
            '/storage/v1/object/public/' +
            CONFIG.BUCKET +
            '/' +
            path;
    }

    function getSupabaseClient() {
        if (state.sbCliente) return state.sbCliente;

        try {
            if (
                window.sbVideos &&
                typeof window.sbVideos.from === 'function'
            ) {
                state.sbCliente = window.sbVideos;
                return state.sbCliente;
            }

            if (
                window.supabaseClient &&
                typeof window.supabaseClient.from === 'function'
            ) {
                state.sbCliente = window.supabaseClient;
                return state.sbCliente;
            }
        } catch (e) {}

        return null;
    }

    async function obtenerSesion() {
        var sb = getSupabaseClient();

        if (!sb || !sb.auth || typeof sb.auth.getSession !== 'function') {
            return null;
        }

        var r = await sb.auth.getSession();

        return (r && r.data && r.data.session) || null;
    }

    function buscarSonidoPorId(id) {
        var todas = []
            .concat(SONIDOS_SEED.parati)
            .concat(SONIDOS_SEED.populares);

        for (var i = 0; i < todas.length; i++) {
            if (todas[i].id === id) return todas[i];
        }

        return null;
    }

    function conTimeout(promesa, ms) {
        var id = null;

        var limite = new Promise(function (_, reject) {
            id = setTimeout(function () {
                reject(new Error('timeout'));
            }, ms);
        });

        return Promise.race([
            Promise.resolve(promesa),
            limite
        ]).finally(function () {
            clearTimeout(id);
        });
    }

    /* ----------------------------------------------------------------
       AJUSTES DE PUBLICACIÓN
       ---------------------------------------------------------------- */

    function esUuid(valor) {
        return typeof valor === 'string' && UUID_RE.test(valor);
    }

    /*
       Consulta compatible con esquemas donde temas solo tiene:
       id, nombre, orden y activo.

       No solicita emoji, slug ni descripcion, por lo que su ausencia
       en Supabase no provoca errores de columna inexistente.
    */
    async function cargarCatalogos() {
        var sb = getSupabaseClient();
        var temas = [];
        var idiomas = [];
        var error = false;

        if (!sb) {
            error = true;
        } else {
            try {
                var rt = await conTimeout(
                    sb.from('temas')
                        .select('id, nombre, orden')
                        .eq('activo', true)
                        .order('orden', { ascending: true }),
                    TIMEOUT_CATALOGO_MS
                );

                if (rt.error) throw rt.error;

                temas = (rt.data || []).filter(function (t) {
                    return t &&
                        esUuid(t.id) &&
                        typeof t.nombre === 'string' &&
                        t.nombre.trim() !== '';
                }).map(function (t) {
                    return {
                        id: t.id,
                        nombre: t.nombre,
                        orden: t.orden
                    };
                });

            } catch (e) {
                error = true;
                warn(
                    'Temas no disponibles:',
                    e && e.message ? e.message : e
                );
            }

            try {
                var ri = await conTimeout(
                    sb.from('idiomas_sistema')
                        .select('id, codigo, nombre, nombre_nativo, bandera')
                        .eq('activo', true)
                        .order('nombre', { ascending: true }),
                    TIMEOUT_CATALOGO_MS
                );

                if (ri.error) throw ri.error;

                idiomas = (ri.data || []).filter(function (i) {
                    return i &&
                        esUuid(i.id) &&
                        typeof i.codigo === 'string' &&
                        i.codigo.trim() !== '';
                });

            } catch (e2) {
                error = true;
                warn(
                    'Idiomas no disponibles:',
                    e2 && e2.message ? e2.message : e2
                );
            }
        }

        state.catalogos = {
            temas: temas,
            idiomas: idiomas,
            cargado: true,
            error: error
        };

        return state.catalogos;
    }

    async function idiomaPredeterminado() {
        var idiomas = state.catalogos.idiomas || [];

        if (!idiomas.length) return null;

        var ids = idiomas.map(function (i) {
            return i.id;
        });

        try {
            var sesion = await obtenerSesion();
            var sb = getSupabaseClient();

            if (sesion && sb) {
                var r = await conTimeout(
                    sb.from('usuarios_idiomas_contenido')
                        .select('idioma_id')
                        .eq('usuario_id', sesion.user.id)
                        .limit(10),
                    TIMEOUT_CATALOGO_MS
                );

                var filas = (r && r.data) || [];

                for (var i = 0; i < filas.length; i++) {
                    var candidato = filas[i] && filas[i].idioma_id;

                    if (ids.indexOf(candidato) !== -1) {
                        return candidato;
                    }
                }
            }
        } catch (e) {
            warn(
                'Idioma del usuario no disponible:',
                e && e.message ? e.message : e
            );
        }

        var es = idiomas.find(function (x) {
            return x.codigo === 'es';
        });

        return es ? es.id : null;
    }

    function setAjuste(clave, valor, manual) {
        switch (clave) {
            case 'temaId': {
                if (
                    valor === null ||
                    valor === undefined ||
                    valor === ''
                ) {
                    state.temaId = null;
                    return true;
                }

                if (!esUuid(valor)) return false;

                var tema = state.catalogos.temas.find(function (t) {
                    return t.id === valor;
                });

                if (!tema) return false;

                state.temaId = valor;
                return true;
            }

            case 'idiomaId': {
                if (
                    valor === null ||
                    valor === undefined ||
                    valor === ''
                ) {
                    state.idiomaId = null;

                    if (manual) state.idiomaManual = true;

                    return true;
                }

                if (!esUuid(valor)) return false;

                var idioma = state.catalogos.idiomas.find(function (i) {
                    return i.id === valor;
                });

                if (!idioma) return false;

                state.idiomaId = valor;

                if (manual) state.idiomaManual = true;

                return true;
            }

            case 'permitirDescarga':
                state.permitirDescarga = valor !== false;
                return true;

            case 'esSensible':
                state.esSensible = valor === true;
                return true;

            case 'permiteMeme':
                state.permiteMeme = valor === true;
                return true;

            default:
                return false;
        }
    }

    function ajustesActuales() {
        return {
            temaId: state.temaId,
            idiomaId: state.idiomaId,
            permitirDescarga: state.permitirDescarga,
            esSensible: state.esSensible,
            permiteMeme: state.permiteMeme
        };
    }

    function resetAjustes() {
        state.temaId = null;
        state.idiomaId = null;
        state.permitirDescarga = true;
        state.esSensible = false;
        state.permiteMeme = false;
        state.idiomaManual = false;
    }

    /* ----------------------------------------------------------------
       EXPOSICIÓN PÚBLICA
       No cambiar nombres ni firmas: contrato compartido entre módulos.
       ---------------------------------------------------------------- */

    NS.C = {
        Z: Z,
        FEED_UI: FEED_UI,
        MARCA_AGUA: MARCA_AGUA,
        EQ_COLORES: EQ_COLORES,
        IDB_NAME: IDB_NAME,
        IDB_STORE: IDB_STORE,
        KEY_META: KEY_META,
        KEY_FILE: KEY_FILE,
        MAX_FILE_SIZE_FOR_IDB: MAX_FILE_SIZE_FOR_IDB,
        FAV_KEY: FAV_KEY,
        DURACION_PREVIEW_MS: DURACION_PREVIEW_MS,
        LIMITE_BORRADORES: LIMITE_BORRADORES,
        RUTA_MEMBRESIA_PRO: RUTA_MEMBRESIA_PRO,
        SUPABASE_URL: SUPABASE_URL,
        SUPABASE_STORAGE_URL: SUPABASE_STORAGE_URL,
        CONFIG: CONFIG,
        GENEROS: GENEROS
    };

    NS.DATA = {
        SONIDOS_SEED: SONIDOS_SEED,
        UBICACIONES_SEED: UBICACIONES_SEED
    };

    NS.state = state;

    NS.u = {
        $: $,
        esc: esc,
        log: log,
        warn: warn,
        vt: vt,
        setTexto: setTexto,
        setTextoLinea: setTextoLinea,
        debouncer: debouncer,
        fmtDuracion: fmtDuracion,
        formatearEspacio: formatearEspacio,
        generoDe: generoDe,
        crearObjectURL: crearObjectURL,
        revocarObjectURL: revocarObjectURL,
        limpiarTodasLasURLs: limpiarTodasLasURLs,
        textoUbicacion: textoUbicacion,
        urlSonidoValida: urlSonidoValida,
        urlPublicaBorrador: urlPublicaBorrador,
        getSupabaseClient: getSupabaseClient,
        obtenerSesion: obtenerSesion,
        buscarSonidoPorId: buscarSonidoPorId,
        esUuid: esUuid
    };

    NS.ajustes = {
        cargarCatalogos: cargarCatalogos,
        idiomaPredeterminado: idiomaPredeterminado,
        setAjuste: setAjuste,
        ajustesActuales: ajustesActuales,
        resetAjustes: resetAjustes
    };

})();
