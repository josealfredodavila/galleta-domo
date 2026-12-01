// ================================================================
// CSARIEL'S · VIDEOS · FEED (v8)
// ================================================================
// Carga y render del carrusel de videos.
//
// v8 · Autores del video:
// - Ya no se usa el embed usuarios:usuario_id (solo deja ver la fila
//   propia). Los autores se leen de perfiles_publicos en un solo lote.
//   Así cada tarjeta muestra el nombre, el handle y el avatar reales.
//
// v7 · Reproducción, menú y comentarios:
// - Al cambiar de tarjeta (scroll del carrusel) se pausan todos los
//   videos que no son el activo: el anterior deja de sonar solo.
// - Botón ⋯ (data-accion="menu") abre el menú del video: usa VA.menu
//   si existe; si no, emite el evento cs:menu-abrir.
// - Botón comentarios (.com-btn) abre la hoja con VA.comentarios.
// - Control unificado VideoControlGlobal en cada tarjeta.
//
// v6 · Control de reproducción unificado.
// v5 · Reacciones con ReaccionesGlobal.
// v4 · Explorando conectado a recomendación.
// Requiere: config, utils, sesion. Recomendado: video-control-global.js.
// ================================================================

(function () {
    'use strict';

    var VA = window.VideosApp;
    if (!VA || !VA.__config || !VA.utils || !VA.sesion) {
        console.error('[Videos] videos-feed.js requiere config, utils y sesion.');
        return;
    }
    if (VA.feed) return;

    var CONFIG = VA.CONFIG;
    var U = VA.utils;
    var S = VA.state;
    var ICONO = U.ICONO;
    var RG = window.ReaccionesGlobal;
    var VCG = window.VideoControlGlobal;

    /* ---------------- Endpoints y tablas ---------------- */

    var ENDPOINT_FEED_REC = '/api/recomendacion/feed';
    var ENDPOINT_EVENTOS = '/api/recomendacion/eventos';
    var ENDPOINT_INTERES = '/api/recomendacion/interes';
    var TABLA_INTERES = 'recomendacion_interes';
    var TABLA_PERFILES = 'perfiles_publicos';
    var LIMITE_FEED_REC = 20;
    var TIMEOUT_REC_MS = 8000;

    /* ---------------- Eventos de recomendación ---------------- */

    var EVENTOS_FLUSH_MS = 4000;
    var EVENTOS_MAX_COLA = 10;
    var EVENTOS_LOTE_MAX = 50;
    var EVENTOS_COLA_TOPE = 200;
    var IMPRESION_MS = 1000;
    var UMBRAL_VISIBLE = 0.6;
    var UMBRAL_PROGRESO = 0.5;

    /* ---------------- Columnas de consulta ---------------- */

    var COLUMNAS_VIDEO_COMPLETAS = 'id, titulo, descripcion, url_video, url_miniatura, usuario_id, reproducciones, likes, comentarios, created_at, sonido_id, sonido_nombre, ubicacion_nombre, latitud, longitud';
    var COLUMNAS_VIDEO_BASICAS = 'id, titulo, descripcion, url_video, url_miniatura, usuario_id, reproducciones, likes, comentarios, created_at';

    /* ---------------- Estado interno (no público) ---------------- */

    var pausadoPorCamara = false;
    var MAX_REINTENTOS_RED = 2;
    var reintentosPorVideo = new WeakMap();

    var cargaEnCurso = null;
    var cargaPendiente = false;

    var renderPromise = Promise.resolve();
    var renderResolve = null;

    var ultimoIndiceVentana = -1;
    var TAM_LOTE_RENDER = 5;

    var feedExplorandoRec = [];
    var fuenteExplorando = 'bandeja';   // 'rec' | 'bandeja'
    var explorandoListo = false;
    var requestIdRec = null;
    var rankingRec = null;
    var votosInteres = new Map();       // publicacion_id → 'interesa' | 'no_interesa'

    var sesionEventosId = generarUuid();
    var tokenCache = null;
    var colaEventos = [];
    var flushTimer = null;
    var enviandoEventos = false;
    var observadorImpresion = null;
    var impresionTimers = new Map();
    var impresionEnviada = new Set();
    var viewStartEnviado = new Set();
    var progresoEnviado = new Set();
    var completadoEnviado = new Set();

    /* ---------------- Utilidades de programación ---------------- */

    function programar(fn) {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fn);
        else setTimeout(fn, 0);
    }

    function nuevoCicloRender() {
        if (renderResolve) renderResolve();
        var resolver = null;
        renderPromise = new Promise(function (r) { resolver = r; });
        renderResolve = resolver;
        return resolver;
    }

    function generarUuid() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
            return window.crypto.randomUUID();
        }
        return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    }

    function fetchConTimeout(url, opts, ms) {
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var temporizador = ctrl ? setTimeout(function () { ctrl.abort(); }, ms) : null;
        var o = Object.assign({}, opts || {});
        if (ctrl) o.signal = ctrl.signal;
        return fetch(url, o).finally(function () {
            if (temporizador) clearTimeout(temporizador);
        });
    }

    /* ---------------- Sesión y token ---------------- */

    async function sesionActual() {
        var sb = VA.cliente();
        if (!sb) return null;
        try {
            var r = await sb.auth.getSession();
            return (r && r.data && r.data.session) || null;
        } catch (e) {
            return null;
        }
    }

    async function tokenSesion() {
        var s = await sesionActual();
        tokenCache = s ? s.access_token : null;
        return tokenCache;
    }

    /* ---------------- Autores (perfiles_publicos, en lote) ---------------- */

    /* Rellena v.usuarios con nombre, handle y avatar desde perfiles_publicos.
       Una sola consulta por lote. Solo toca los videos que aún no tienen nombre. */
    async function adjuntarAutores(lista) {
        var sb = VA.cliente();
        if (!sb || !lista || !lista.length) return;

        var pendientes = lista.filter(function (v) {
            return v && v.usuario_id && !(v.usuarios && v.usuarios.nombre);
        });
        if (!pendientes.length) return;

        var ids = Array.from(new Set(pendientes.map(function (v) { return String(v.usuario_id); })));

        try {
            var r = await sb.from(TABLA_PERFILES)
                .select('id, nombre, handle, avatar_url')
                .in('id', ids);
            if (r.error) throw r.error;

            var mapa = new Map();
            (r.data || []).forEach(function (p) {
                mapa.set(String(p.id), {
                    id: p.id,
                    nombre: p.nombre || null,
                    handle: p.handle || null,
                    avatar_url: p.avatar_url || null
                });
            });

            pendientes.forEach(function (v) {
                var p = mapa.get(String(v.usuario_id));
                if (p) v.usuarios = p;
            });
        } catch (e) {
            console.warn('[Videos] Autores no disponibles:', e && e.message ? e.message : e);
        }
    }

    /* ---------------- Reacciones: cache de lectura ---------------- */

    function animarEmoji(el, emoji) {
        if (RG && el) RG.aplicarMotor(el, emoji);
    }

    async function cargarReaccionesDeVideos(videoIds) {
        var sb = VA.cliente();
        if (!videoIds || videoIds.length === 0 || !sb) return;

        try {
            var result = await sb.from(CONFIG.TABLA_VIDEOS_LIKES)
                .select('video_id, usuario_id, tipo')
                .in('video_id', videoIds);
            if (result.error) return;

            S.likeCache.clear();
            S.reaccionesCache.clear();

            (result.data || []).forEach(function (r) {
                var tipo = RG ? RG.normalizar(r.tipo) : (r.tipo || VA.reaccionPorDefecto());
                S.likeCache.set(r.video_id + '_' + r.usuario_id, tipo);

                if (!S.reaccionesCache.has(r.video_id)) {
                    S.reaccionesCache.set(r.video_id, { totales: {} });
                }
                var obj = S.reaccionesCache.get(r.video_id);
                obj.totales[tipo] = (obj.totales[tipo] || 0) + 1;
            });
        } catch (e) {
            console.warn('[Videos] Error cargando reacciones:', e);
        }
    }

    function contarReacciones(videoId, respaldo) {
        var r = S.reaccionesCache.get(videoId);
        if (!r) return respaldo || 0;
        var total = 0;
        Object.keys(r.totales).forEach(function (k) { total += r.totales[k]; });
        return total;
    }

    function miReaccion(videoId) {
        if (!S.sessionUser) return null;
        return S.likeCache.get(videoId + '_' + S.sessionUser.id) || null;
    }

    function refrescarReacciones() {
        document.querySelectorAll('#videosContainer .video-card').forEach(function (card) {
            var id = card.dataset.videoId;
            if (!id) return;

            var miTipo = miReaccion(id);
            var total = contarReacciones(id, 0);

            var cont = document.getElementById('likeCount-' + id);
            if (cont) cont.textContent = U.formatContador(total);

            var montada = card._rgBarra;
            if (montada && typeof montada.actualizar === 'function') {
                montada.actualizar(resumenDeCache(id));
                return;
            }

            var btn = card.querySelector('.reac-btn');
            if (btn) {
                var actual = btn.querySelector('.reac-emoji');
                var actualTxt = actual ? actual.textContent : '';
                if ((miTipo || '') !== actualTxt) {
                    btn.innerHTML = miTipo
                        ? '<span class="reac-emoji emoji-actual">' + U.escapeHTML(miTipo) + '</span>'
                        : ICONO.corazon;
                    var nuevo = btn.querySelector('.reac-emoji');
                    if (nuevo && miTipo) animarEmoji(nuevo, miTipo);
                }
            }

            card.querySelectorAll('.reac-op').forEach(function (op) {
                op.classList.toggle('activa', op.dataset.e === miTipo);
            });
        });
    }

    function resumenDeCache(videoId) {
        var r = S.reaccionesCache.get(videoId);
        var totales = (r && r.totales) || {};
        var total = 0;
        Object.keys(totales).forEach(function (k) { total += totales[k] || 0; });
        return { totales: totales, total: total, miTipo: miReaccion(videoId) };
    }

    /* ---------------- Carga de videos ---------------- */

    function cargarVideos() {
        if (cargaEnCurso) {
            cargaPendiente = true;
            return cargaEnCurso;
        }

        cargaEnCurso = (async function () {
            await Promise.all([
                cargarBandeja().then(function () {
                    if (!esExplorando()) renderFeed();
                }),
                cargarExplorando()
            ]);

            renderFeed();

            var ids = idsParaReacciones();
            cargarReaccionesDeVideos(ids).then(function () {
                refrescarReacciones();
            });
        })().then(function () {
            cargaEnCurso = null;
            if (cargaPendiente) {
                cargaPendiente = false;
                cargarVideos();
            }
        });

        return cargaEnCurso;
    }

    async function cargarBandeja() {
        var sb = VA.cliente();
        if (!sb) {
            S.errorCarga = !S.videosPublicados.length;
            return;
        }

        try {
            /* Sin embed contra usuarios: los autores llegan por adjuntarAutores. */
            var result = await sb.from(CONFIG.TABLA_VIDEOS)
                .select(COLUMNAS_VIDEO_COMPLETAS)
                .eq('estado', 'publicado')
                .eq('es_borrador', false)
                .order('created_at', { ascending: false })
                .limit(CONFIG.LIMITE_VIDEOS_FEED);

            var data;
            if (result.error) {
                var respaldo = await sb.from(CONFIG.TABLA_VIDEOS)
                    .select(COLUMNAS_VIDEO_BASICAS)
                    .eq('estado', 'publicado')
                    .eq('es_borrador', false)
                    .order('created_at', { ascending: false })
                    .limit(CONFIG.LIMITE_VIDEOS_FEED);
                if (respaldo.error) throw respaldo.error;
                data = respaldo.data;
            } else {
                data = result.data;
            }

            S.videosPublicados = data || [];
            await adjuntarAutores(S.videosPublicados);
            S.errorCarga = false;
        } catch (e) {
            console.error('[Videos] Error al cargar:', e);
            S.errorCarga = !S.videosPublicados.length;
        }
    }

    async function buscarVideosPorUrl(urls) {
        var sb = VA.cliente();
        if (!sb || !urls.length) return [];

        var r = await sb.from(CONFIG.TABLA_VIDEOS)
            .select(COLUMNAS_VIDEO_COMPLETAS)
            .in('url_video', urls)
            .eq('estado', 'publicado')
            .eq('es_borrador', false);

        if (r.error) {
            r = await sb.from(CONFIG.TABLA_VIDEOS)
                .select(COLUMNAS_VIDEO_BASICAS)
                .in('url_video', urls)
                .eq('estado', 'publicado')
                .eq('es_borrador', false);
        }
        if (r.error) throw r.error;
        return r.data || [];
    }

    function tarjetaDesdeRecomendacion(row, item) {
        return Object.assign({}, row, {
            usuarios: {
                id: row.usuario_id,
                nombre: item.usuario_nombre || null,
                handle: item.usuario_handle || null,
                avatar_url: item.usuario_avatar_url || null
            },
            permitir_descarga: item.permitir_descarga !== false,
            _recId: item.id,
            _fuente: item.fuente || null
        });
    }

    async function pedirFeedRecomendacion() {
        var token = await tokenSesion();
        if (!token) throw new Error('sin sesión');

        var r = await fetchConTimeout(ENDPOINT_FEED_REC + '?limite=' + LIMITE_FEED_REC, {
            headers: { 'Authorization': 'Bearer ' + token }
        }, TIMEOUT_REC_MS);

        if (!r.ok) throw new Error('HTTP ' + r.status);

        var d = await r.json();
        if (!d || d.ok !== true || !Array.isArray(d.items)) {
            throw new Error('respuesta inválida');
        }

        var items = d.items.filter(function (i) {
            return i && i.id && i.media_url;
        });

        if (!items.length) {
            return { lista: [], requestId: d.request_id || null, ranking: d.ranking_version || null };
        }

        var filas = await buscarVideosPorUrl(items.map(function (i) { return i.media_url; }));
        var porUrl = new Map();
        filas.forEach(function (f) { porUrl.set(f.url_video, f); });

        var lista = [];
        items.forEach(function (it) {
            var row = porUrl.get(it.media_url);
            if (row) lista.push(tarjetaDesdeRecomendacion(row, it));
        });

        /* Si la API no trajo autor, se completa desde perfiles_publicos. */
        await adjuntarAutores(lista);

        return {
            lista: lista,
            requestId: d.request_id || null,
            ranking: d.ranking_version || null
        };
    }

    async function cargarVotosInteres(recIds) {
        if (!recIds.length) return;
        var s = await sesionActual();
        var sb = VA.cliente();
        if (!s || !sb) return;

        try {
            var r = await sb.from(TABLA_INTERES)
                .select('item_id, voto')
                .eq('usuario_id', s.user.id)
                .in('item_id', recIds);
            if (r.error) return;
            (r.data || []).forEach(function (v) {
                votosInteres.set(String(v.item_id), v.voto);
            });
        } catch (e) {
            console.warn('[Videos] Votos no disponibles:', e && e.message ? e.message : e);
        }
    }

    async function cargarExplorando() {
        try {
            var res = await pedirFeedRecomendacion();

            if (res.lista.length) {
                feedExplorandoRec = res.lista;
                fuenteExplorando = 'rec';
                requestIdRec = res.requestId;
                rankingRec = res.ranking;
                cargarVotosInteres(res.lista.map(function (v) { return v._recId; }));
            } else {
                usarRespaldoExplorando();
            }
        } catch (e) {
            console.warn('[Videos] Recomendación no disponible, uso respaldo:', e && e.message ? e.message : e);
            usarRespaldoExplorando();
        }
        explorandoListo = true;
    }

    function usarRespaldoExplorando() {
        feedExplorandoRec = [];
        fuenteExplorando = 'bandeja';
        requestIdRec = null;
        rankingRec = null;
    }

    function idsParaReacciones() {
        var vistos = new Set();
        var ids = [];
        feedExplorandoRec.concat(S.videosPublicados).forEach(function (v) {
            if (v && v.id && !vistos.has(v.id)) {
                vistos.add(v.id);
                ids.push(v.id);
            }
        });
        return ids;
    }

    /* ---------------- Filtros / pestañas ---------------- */

    function normalizarPestana(p) {
        switch (p) {
            case 'para_ti':
            case 'explorando':
                return 'explorando';
            case 'siguiendo':
            case 'comunidad':
                return 'comunidad';
            case 'puebla':
                return 'puebla';
            default:
                return p || 'explorando';
        }
    }

    function esExplorando() {
        return normalizarPestana(S.pestanaActiva) === 'explorando';
    }

    function filtrarVideos() {
        var pestana = normalizarPestana(S.pestanaActiva);
        var lista;

        if (pestana === 'explorando') {
            lista = (fuenteExplorando === 'rec' ? feedExplorandoRec : S.videosPublicados).slice();
        } else {
            lista = S.videosPublicados.slice();
        }

        if (pestana === 'comunidad') {
            lista = lista.filter(function (v) { return VA.sesion.sigoAlAutor(v.usuario_id); });
        } else if (pestana === 'puebla') {
            lista = lista.filter(function (v) {
                var lugar = U.normalizarTexto(v.ubicacion_nombre);
                return CONFIG.PUEBLA_LUGARES.some(function (p) { return lugar.indexOf(p) !== -1; });
            });
        }

        if (S.textoBusqueda) {
            var t = U.normalizarTexto(S.textoBusqueda);
            lista = lista.filter(function (v) {
                var autor = v.usuarios || {};
                var campos = [v.titulo, v.descripcion, autor.handle, autor.nombre]
                    .map(U.normalizarTexto).join(' ');
                return campos.indexOf(t) !== -1;
            });
        }
        return lista;
    }

    function mensajeVacio() {
        if (S.textoBusqueda) return 'Sin resultados para tu búsqueda.';
        var pestana = normalizarPestana(S.pestanaActiva);
        if (pestana === 'comunidad') {
            return 'Aún no tienes contactos activos. Cuando te conectes con alguien, sus videos aparecerán aquí.';
        }
        if (pestana === 'puebla') {
            return 'Todavía no hay videos publicados desde Puebla.';
        }
        return "Sé el primero en compartir un video en Csariel's.";
    }

    function setPestana(nueva) {
        var norm = normalizarPestana(nueva);
        if (norm === normalizarPestana(S.pestanaActiva)) return;
        S.pestanaActiva = norm;
        renderFeed();
    }

    function setBusqueda(texto) {
        S.textoBusqueda = String(texto || '').trim();
        renderFeed();
    }

    /* ---------------- Estados visibles del carrusel ---------------- */

    function obtenerContenedor() {
        return document.getElementById('videosContainer');
    }

    function mostrarCargando() {
        var c = obtenerContenedor();
        if (!c || c.querySelector('.video-card')) return;
        c.classList.add('vacio');
        c.innerHTML = '<div class="empty-state"><span class="icon">◈</span><h3>Cargando videos…</h3></div>';
        pintarIndicador(0);
    }

    function pintarError() {
        var c = obtenerContenedor();
        if (!c) return;
        c.classList.add('vacio');
        c.innerHTML = '';

        var caja = document.createElement('div');
        caja.className = 'empty-state';
        caja.innerHTML = '<span class="icon">◈</span><h3>No se pudieron cargar los videos</h3>' +
            '<p>Revisa tu conexión e intenta de nuevo.</p>';

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Reintentar';
        btn.style.cssText = 'margin-top:12px;padding:8px 16px;border-radius:999px;' +
            'border:1px solid rgba(212,175,55,.5);background:transparent;color:#D4AF37;' +
            'font-family:Orbitron,monospace;font-size:.7rem;cursor:pointer;';
        btn.addEventListener('click', function () { cargarVideos(); });

        caja.appendChild(btn);
        c.appendChild(caja);
        pintarIndicador(0);
    }

    /* ---------------- Indicador de posición ---------------- */

    function pintarIndicador(total) {
        var ind = document.getElementById('vfIndicador');
        if (!ind) return;
        if (total <= 1) { ind.innerHTML = ''; return; }

        var html = '';
        for (var i = 0; i < total; i++) {
            html += '<span class="vf-punto" data-i="' + i + '" style="width:' + (i === 0 ? 18 : 6) +
                'px;height:4px;border-radius:4px;background:' + (i === 0 ? '#fff' : 'rgba(255,255,255,.35)') + ';"></span>';
        }
        ind.innerHTML = html;
    }

    function actualizarIndicador() {
        document.querySelectorAll('#vfIndicador .vf-punto').forEach(function (p, i) {
            var activo = i === S.indiceActivo;
            p.style.width = (activo ? 18 : 6) + 'px';
            p.style.background = activo ? '#fff' : 'rgba(255,255,255,.35)';
        });
    }

    /* ---------------- Precarga por ventana ---------------- */

    function asegurarSrcLigero(video) {
        if (video.getAttribute('src')) return;
        var ds = video.getAttribute('data-src');
        if (ds) video.src = ds;
    }

    function aplicarVentanaPrecarga(indiceActivo) {
        document.querySelectorAll('#videosContainer .video-card').forEach(function (card, i) {
            var video = card.querySelector('video');
            if (!video) return;

            var dist = Math.abs(i - indiceActivo);

            if (dist === 0) {
                video.preload = 'auto';
                asegurarSrcLigero(video);
            } else if (dist === 1) {
                video.preload = 'metadata';
                asegurarSrcLigero(video);
            } else {
                if (!video.paused) {
                    try { video.pause(); } catch (_) {}
                }
                video.preload = 'none';
                if (video.getAttribute('src')) {
                    video.removeAttribute('src');
                    try { video.load(); } catch (_) {}
                }
            }
        });
    }

    /* Pausa todos los videos del carrusel que no son la tarjeta activa. */
    function pausarVideosNoActivos(indiceActivo) {
        document.querySelectorAll('#videosContainer .video-card').forEach(function (card, i) {
            if (i === indiceActivo) return;
            var v = card.querySelector('video');
            if (v && !v.paused) {
                try { v.pause(); } catch (_) {}
            }
            card.classList.remove('playing');
        });
    }

    function engancharVentanaPrecarga() {
        var c = obtenerContenedor();
        if (!c || c.dataset.precargaEnganchada === '1') return;
        c.dataset.precargaEnganchada = '1';

        var ticking = false;
        c.addEventListener('scroll', function () {
            if (ticking) return;
            ticking = true;
            programar(function () {
                ticking = false;
                var ancho = c.clientWidth || 1;
                var idx = Math.round(c.scrollLeft / ancho);
                if (idx !== ultimoIndiceVentana) {
                    ultimoIndiceVentana = idx;
                    S.indiceActivo = idx;
                    S.cardActiva = c.querySelectorAll('.video-card')[idx] || null;
                    aplicarVentanaPrecarga(idx);
                    pausarVideosNoActivos(idx);
                    actualizarIndicador();
                }
            });
        }, { passive: true });
    }

    /* ---------------- Tarjeta ---------------- */

    function chipsDeVideo(v) {
        var chipSonido = v.sonido_nombre
            ? '<span class="chip chip-sonido">♪ ' + U.escapeHTML(v.sonido_nombre) + '</span>'
            : '';

        var chipUbic = '';
        if (v.ubicacion_nombre) {
            var lat = Number(v.latitud);
            var lng = Number(v.longitud);
            if (Number.isFinite(lat) && Number.isFinite(lng)) {
                chipUbic = '<button type="button" class="chip chip-ubic btn-abrir-mapa" data-lat="' + lat +
                    '" data-lng="' + lng + '" data-nombre="' + U.escapeHTML(v.ubicacion_nombre) + '">◆ ' +
                    U.escapeHTML(v.ubicacion_nombre) + '</button>';
            } else {
                chipUbic = '<span class="chip chip-ubic" style="opacity:0.6;cursor:default;">◆ ' +
                    U.escapeHTML(v.ubicacion_nombre) + '</span>';
            }
        }
        return chipSonido + chipUbic;
    }

    function botonReaccionRespaldo(videoId, miTipo) {
        var id = U.escapeHTML(videoId);
        return '<button type="button" class="acc-btn reac-btn" data-video-id="' + id + '" aria-label="Reaccionar">' +
            (miTipo ? '<span class="reac-emoji emoji-actual">' + U.escapeHTML(miTipo) + '</span>' : ICONO.corazon) +
            '</button>';
    }

    function montarBarraReacciones(card, v) {
        if (!RG || typeof RG.crearBarra !== 'function') return null;

        var barra = RG.crearBarra({
            client: VA.cliente(),
            publicacionId: v._recId || null,
            usuarioId: S.sessionUser ? S.sessionUser.id : null,
            resumen: resumenDeCache(v.id),
            onCambio: function (nuevoResumen) {
                var obj = { totales: nuevoResumen.totales || {} };
                S.reaccionesCache.set(v.id, obj);
                if (S.sessionUser) {
                    var clave = v.id + '_' + S.sessionUser.id;
                    if (nuevoResumen.miTipo) S.likeCache.set(clave, nuevoResumen.miTipo);
                    else S.likeCache.delete(clave);
                }
                var cont = document.getElementById('likeCount-' + v.id);
                if (cont) cont.textContent = U.formatContador(nuevoResumen.total || 0);
            }
        });

        card._rgBarra = barra;
        return barra.el;
    }

    function crearVideoCard(v, indice) {
        var autor = v.usuarios || {};
        var id = U.escapeHTML(v.id);
        var miTipo = miReaccion(v.id);
        var total = contarReacciones(v.id, v.likes);
        var videoUrl = U.escapeHTML(U.safeAttr(v.url_video));
        var poster = (typeof v.url_miniatura === 'string' && v.url_miniatura.indexOf('https://') === 0)
            ? U.escapeHTML(v.url_miniatura) : '';
        var autorHandle = U.escapeHTML(autor.handle || 'usuario');
        var avatar = autor.avatar_url
            ? '<img src="' + U.safeAttr(autor.avatar_url) + '" alt="">'
            : U.escapeHTML((autor.nombre || autor.handle || '◈').charAt(0).toUpperCase());
        var titulo = U.escapeHTML(v.titulo || '');
        var desc = U.escapeHTML((v.descripcion || '').substring(0, 140));

        var preload = indice < 2 ? 'metadata' : 'none';

        var html = '';

        html += '<div class="thumbnail"><video preload="' + preload + '" playsinline webkit-playsinline data-src="' +
            videoUrl + '" data-cs-autoplay-ignorar="true"' + (poster ? ' poster="' + poster + '"' : '') + '></video></div>';

        html += '<div class="overlay-info">';
        html += '<div class="autor-row"><div class="autor-avatar">' + avatar + '</div>' +
            '<div class="autor-nombre">' + (autor.nombre ? U.escapeHTML(autor.nombre) + ' · ' : '') + '@' + autorHandle + '</div></div>';
        if (titulo) html += '<div class="titulo">' + titulo + '</div>';
        if (desc) html += '<div class="descripcion-corta">' + desc + '</div>';
        var chips = chipsDeVideo(v);
        if (chips) html += '<div class="chips">' + chips + '</div>';
        html += '</div>';

        html += '<div class="sidebar-acciones">';
        html += '<div class="acc-grupo" data-zona="reacciones">';
        if (!RG) html += botonReaccionRespaldo(v.id, miTipo);
        html += '<span class="acc-n" id="likeCount-' + id + '">' + U.formatContador(total) + '</span>';
        if (!RG) {
            html += '<div class="reac-barra" id="reac-' + id + '">';
            VA.reacciones().forEach(function (e) {
                html += '<button type="button" class="reac-op' + (miTipo === e ? ' activa' : '') +
                    '" data-e="' + e + '">' + e + '</button>';
            });
            html += '</div>';
        }
        html += '</div>';

        html += '<div class="acc-grupo"><button type="button" class="acc-btn com-btn" data-video-id="' + id +
            '" aria-label="Comentarios">' + ICONO.comentario + '</button>';
        html += '<span class="acc-n" id="comentCount-' + id + '">' + U.formatContador(v.comentarios || 0) + '</span></div>';

        html += '<div class="acc-grupo"><button type="button" class="acc-btn" data-accion="menu" data-video-id="' + id +
            '" aria-label="Más opciones">' + ICONO.mas + '</button></div>';
        html += '</div>';

        var card = document.createElement('div');
        card.className = 'video-card';
        card.dataset.videoId = v.id;
        card.dataset.indice = String(indice);
        card.dataset.csDecorada = '1';
        if (v._recId) card.dataset.recId = v._recId;
        card.innerHTML = html;

        if (RG) {
            var zona = card.querySelector('[data-zona="reacciones"]');
            var nodoBarra = montarBarraReacciones(card, v);
            if (zona && nodoBarra) zona.insertBefore(nodoBarra, zona.firstChild);
        }

        enlazarAccionesTarjeta(card, v);
        enlazarMedios(card, v);
        montarControl(card);
        return card;
    }

    /* Conecta comentarios y menú ⋯ de la tarjeta. */
    function enlazarAccionesTarjeta(card, v) {
        var btnCom = card.querySelector('.com-btn');
        if (btnCom) {
            btnCom.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                if (VA.comentarios && typeof VA.comentarios.abrirComentarios === 'function') {
                    VA.comentarios.abrirComentarios(v.id);
                } else if (typeof window.abrirComentarios === 'function') {
                    window.abrirComentarios(v.id);
                }
            });
        }

        var btnMenu = card.querySelector('[data-accion="menu"]');
        if (btnMenu) {
            btnMenu.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                var detalle = { videoId: v.id, video: v, esDueno: !!(S.sessionUser && v.usuario_id === S.sessionUser.id) };
                if (VA.menu && typeof VA.menu.abrirMenu === 'function') {
                    VA.menu.abrirMenu(v.id, detalle);
                } else {
                    window.dispatchEvent(new CustomEvent('cs:menu-abrir', { detail: detalle }));
                }
            });
        }
    }

    /* Monta el control unificado sobre el video de la tarjeta. */
    function montarControl(card) {
        var videoEl = card.querySelector('video');
        var thumb = card.querySelector('.thumbnail');
        if (!videoEl || !thumb || !VCG) return;

        var ctrl = VCG.montar(videoEl, {
            contenedor: thumb,
            onCambio: function () {}
        });
        card._vcg = ctrl;
    }

    /* ---------------- Eventos del <video> ---------------- */

    function enlazarMedios(card, v) {
        if (!RG) {
            card.querySelectorAll('.reac-op').forEach(function (op) { animarEmoji(op, op.dataset.e); });
            var emojiBtn = card.querySelector('.reac-emoji');
            if (emojiBtn) animarEmoji(emojiBtn, miReaccion(v.id));
        }

        var videoEl = card.querySelector('video');
        videoEl.muted = false;
        videoEl.volume = 1;
        videoEl.removeAttribute('muted');

        videoEl.addEventListener('playing', function () {
            card.classList.add('playing');
            if (VA.controles) VA.controles.mostrarControles(card);
            emitirSenal('playing', v.id);
        });

        videoEl.addEventListener('play', function () {
            card.classList.add('playing');
            emitirSenal('play', v.id);
        });

        videoEl.addEventListener('pause', function () {
            card.classList.remove('playing');
            emitirSenal('pause', v.id);
        });

        videoEl.addEventListener('ended', function () {
            card.classList.remove('playing');
            emitirSenal('ended', v.id);
            if (!VA.audio || !VA.audio.autoplayActivo()) return;
            irATarjeta(S.indiceActivo + 1);
        });

        videoEl.addEventListener('error', function () {
            emitirSenal('error', v.id);
            intentarRecuperarVideo(videoEl, card, v);
        });

        videoEl.addEventListener('stalled', function () {
            emitirSenal('stalled', v.id);
            intentarRecuperarVideo(videoEl, card, v);
        });

        videoEl.addEventListener('loadedmetadata', function () {
            reintentosPorVideo.set(videoEl, 0);
        });

        if (v._recId) enlazarEventosRecomendacion(card, v, videoEl);
    }

    /* Desplaza el carrusel a una tarjeta por índice (siguiente automático). */
    function irATarjeta(indice) {
        var c = obtenerContenedor();
        if (!c) return;
        var tarjetas = c.querySelectorAll('.video-card');
        if (indice < 0 || indice >= tarjetas.length) return;
        c.scrollTo({ left: indice * c.clientWidth, behavior: 'smooth' });
    }

    function emitirSenal(tipo, videoId) {
        try {
            var detalle = { tipo: tipo, videoId: videoId, t: Date.now() };
            var ev;
            if (typeof CustomEvent === 'function') {
                ev = new CustomEvent('cs:video-senal', { detail: detalle });
            } else {
                ev = document.createEvent('CustomEvent');
                ev.initCustomEvent('cs:video-senal', false, false, detalle);
            }
            window.dispatchEvent(ev);
        } catch (_) { }
    }

    function intentarRecuperarVideo(videoEl, card, v) {
        var intentos = reintentosPorVideo.get(videoEl) || 0;
        if (intentos >= MAX_REINTENTOS_RED) return;

        var t = videoEl.currentTime || 0;
        var src = videoEl.getAttribute('data-src') || v.url_video;
        if (!src) return;

        reintentosPorVideo.set(videoEl, intentos + 1);

        setTimeout(function () {
            try {
                videoEl.src = src;
                videoEl.load();
                var reanudarEn = function () {
                    try { videoEl.currentTime = t; } catch (_) {}
                    videoEl.removeEventListener('loadedmetadata', reanudarEn);
                };
                videoEl.addEventListener('loadedmetadata', reanudarEn);
            } catch (e) {
                console.warn('[Videos] No se pudo reintentar carga:', e);
            }
        }, 500 + intentos * 700);
    }

    /* ---------------- Eventos de recomendación ---------------- */

    function enlazarEventosRecomendacion(card, v, videoEl) {
        var rid = v._recId;

        videoEl.addEventListener('play', function () {
            if (viewStartEnviado.has(rid)) return;
            viewStartEnviado.add(rid);
            encolarEventoRec(v, 'view_start', 1, posicionDe(card));
        });

        videoEl.addEventListener('timeupdate', function () {
            if (progresoEnviado.has(rid) || !videoEl.duration) return;
            if (videoEl.currentTime / videoEl.duration >= UMBRAL_PROGRESO) {
                progresoEnviado.add(rid);
                encolarEventoRec(v, 'progress', UMBRAL_PROGRESO, posicionDe(card));
            }
        });

        videoEl.addEventListener('ended', function () {
            if (completadoEnviado.has(rid)) return;
            completadoEnviado.add(rid);
            encolarEventoRec(v, 'complete', 1, posicionDe(card));
        });
    }

    function posicionDe(card) {
        return Number(card.dataset.indice) || 0;
    }

    function encolarEventoRec(v, tipo, valor, posicion) {
        if (!v || !v._recId || fuenteExplorando !== 'rec') return;

        colaEventos.push({
            event_id: generarUuid(),
            item_id: v._recId,
            item_tipo: 'publicacion',
            tipo_evento: tipo,
            valor: typeof valor === 'number' ? valor : null,
            posicion: Number.isInteger(posicion) ? posicion : null,
            session_id: sesionEventosId,
            request_id: requestIdRec,
            ranking_version: rankingRec,
            fuente: v._fuente || null,
            contexto: { entrada: 'explorando' }
        });

        if (colaEventos.length > EVENTOS_COLA_TOPE) {
            colaEventos.splice(0, colaEventos.length - EVENTOS_COLA_TOPE);
        }

        if (colaEventos.length >= EVENTOS_MAX_COLA) {
            flushEventos(false);
        } else {
            programarFlush();
        }
    }

    function programarFlush() {
        if (flushTimer) return;
        flushTimer = setTimeout(function () {
            flushTimer = null;
            flushEventos(false);
        }, EVENTOS_FLUSH_MS);
    }

    async function flushEventos(keepalive) {
        clearTimeout(flushTimer);
        flushTimer = null;

        if (!colaEventos.length) return;
        if (enviandoEventos && !keepalive) {
            programarFlush();
            return;
        }

        var lote = colaEventos.splice(0, EVENTOS_LOTE_MAX);
        var token = keepalive ? tokenCache : await tokenSesion();

        if (!token) {
            colaEventos = [];
            return;
        }

        enviandoEventos = true;
        try {
            var r = await fetch(ENDPOINT_EVENTOS, {
                method: 'POST',
                keepalive: !!keepalive,
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ eventos: lote })
            });
            if (!r.ok) throw new Error('HTTP ' + r.status);
        } catch (e) {
            if (!keepalive) {
                colaEventos = lote.concat(colaEventos).slice(-EVENTOS_COLA_TOPE);
                programarFlush();
            }
        } finally {
            enviandoEventos = false;
        }
    }

    function observarImpresiones(contenedor) {
        if (!('IntersectionObserver' in window)) return;

        if (observadorImpresion) observadorImpresion.disconnect();
        else observadorImpresion = new IntersectionObserver(manejarVisibilidad, {
            root: contenedor,
            threshold: [0, UMBRAL_VISIBLE]
        });

        if (!esExplorando() || fuenteExplorando !== 'rec') return;

        contenedor.querySelectorAll('.video-card[data-rec-id]').forEach(function (card) {
            observadorImpresion.observe(card);
        });
    }

    function manejarVisibilidad(entradas) {
        entradas.forEach(function (en) {
            var card = en.target;
            var rid = card.dataset.recId;
            if (!rid || impresionEnviada.has(rid)) return;

            if (en.isIntersecting && en.intersectionRatio >= UMBRAL_VISIBLE) {
                if (impresionTimers.has(rid)) return;
                impresionTimers.set(rid, setTimeout(function () {
                    impresionTimers.delete(rid);
                    if (impresionEnviada.has(rid) || document.hidden) return;
                    var v = feedExplorandoRec.find(function (x) { return x._recId === rid; });
                    if (!v) return;
                    impresionEnviada.add(rid);
                    encolarEventoRec(v, 'impression', 1, posicionDe(card));
                }, IMPRESION_MS));
            } else {
                clearTimeout(impresionTimers.get(rid));
                impresionTimers.delete(rid);
            }
        });
    }

    function limpiarImpresiones() {
        impresionTimers.forEach(function (t) { clearTimeout(t); });
        impresionTimers.clear();
    }

    /* ---------------- Votos «¿Te interesa?» ---------------- */

    function votoDe(recId) {
        return votosInteres.get(String(recId)) || null;
    }

    async function votarInteres(recId, voto) {
        if (!recId) return false;
        var token = await tokenSesion();
        if (!token) return false;

        try {
            var r = await fetchConTimeout(ENDPOINT_INTERES, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ item_id: recId, item_tipo: 'publicacion', voto: voto })
            }, TIMEOUT_REC_MS);

            if (!r.ok) return false;

            if (voto) votosInteres.set(String(recId), voto);
            else votosInteres.delete(String(recId));
            return true;
        } catch (e) {
            return false;
        }
    }

    /* ---------------- Render del carrusel ---------------- */

    function finalizarRender(lista, contenedor, version, resolver) {
        if (version !== S.renderVersion) {
            resolver();
            return;
        }
        contenedor.scrollLeft = 0;
        ultimoIndiceVentana = 0;
        S.indiceActivo = 0;
        S.cardActiva = contenedor.querySelector('.video-card');
        aplicarVentanaPrecarga(0);
        engancharVentanaPrecarga();
        U.aplicarI18N(contenedor);
        if (VA.navegacion) VA.navegacion.observarCarrusel();
        observarImpresiones(contenedor);
        pintarIndicador(lista.length);
        resolver();
    }

    function renderFeed() {
        var version = ++S.renderVersion;
        var resolver = nuevoCicloRender();
        var contenedor = obtenerContenedor();
        if (!contenedor) { resolver(); return; }

        if (S.observerCarrusel) {
            S.observerCarrusel.disconnect();
            S.observerCarrusel = null;
        }
        limpiarImpresiones();
        S.cardActiva = null;
        S.indiceActivo = 0;
        ultimoIndiceVentana = -1;

        if (esExplorando() && !explorandoListo && !S.textoBusqueda) {
            mostrarCargando();
            resolver();
            return;
        }

        if (normalizarPestana(S.pestanaActiva) === 'comunidad' && !S.contactosListos && !S.textoBusqueda) {
            mostrarCargando();
            resolver();
            return;
        }

        var lista = filtrarVideos();

        if (S.errorCarga && !lista.length && !S.textoBusqueda) {
            pintarError();
            resolver();
            return;
        }

        contenedor.querySelectorAll('.video-card').forEach(function (card) {
            if (card._vcg && typeof card._vcg.destruir === 'function') card._vcg.destruir();
        });

        contenedor.innerHTML = '';

        if (!lista.length) {
            contenedor.classList.add('vacio');
            contenedor.innerHTML = '<div class="empty-state"><span class="icon">◈</span><h3>' +
                U.escapeHTML(mensajeVacio()) + '</h3></div>';
            pintarIndicador(0);
            resolver();
            return;
        }

        contenedor.classList.remove('vacio');

        contenedor.appendChild(crearVideoCard(lista[0], 0));

        if (lista.length === 1) {
            finalizarRender(lista, contenedor, version, resolver);
            return;
        }

        var i = 1;
        function pintarLote() {
            if (version !== S.renderVersion) { resolver(); return; }
            var fin = Math.min(i + TAM_LOTE_RENDER, lista.length);
            for (; i < fin; i++) {
                contenedor.appendChild(crearVideoCard(lista[i], i));
            }
            if (i < lista.length) {
                programar(pintarLote);
            } else {
                finalizarRender(lista, contenedor, version, resolver);
            }
        }
        programar(pintarLote);
    }

    function esperarRender() {
        return renderPromise;
    }

    function buscarVideoPorId(id) {
        var fuentes = fuenteExplorando === 'rec'
            ? feedExplorandoRec.concat(S.videosPublicados)
            : S.videosPublicados;
        return fuentes.find(function (x) { return x.id === id; }) || null;
    }

    async function insertarVideoArriba(nuevoVideo) {
        if (!nuevoVideo || !nuevoVideo.id) return;
        await adjuntarAutores([nuevoVideo]);
        var existente = S.videosPublicados.findIndex(function (x) { return x.id === nuevoVideo.id; });
        if (existente !== -1) S.videosPublicados.splice(existente, 1);
        S.videosPublicados.unshift(nuevoVideo);
        renderFeed();
    }

    /* ---------------- Pausa/reanudación automática ---------------- */

    function videoActivo() {
        var card = S.cardActiva;
        if (card && card.querySelector) {
            var v = card.querySelector('video');
            if (v) return v;
        }
        return null;
    }

    function pausarPorCamara() {
        var video = videoActivo();
        if (!video) return;
        if (!video.paused && !video.ended) {
            pausadoPorCamara = true;
            try { video.pause(); } catch (_) {}
        }
    }

    function reanudarPorCamara() {
        if (!pausadoPorCamara) return;
        var video = videoActivo();
        pausadoPorCamara = false;
        if (!video) return;
        if (video.paused) {
            var p = video.play();
            if (p && typeof p.catch === 'function') p.catch(function () {});
        }
    }

    function marcarPausaManual() {
        pausadoPorCamara = false;
    }

    /* ---------------- Listeners globales de visibilidad/cámara ---------------- */

    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) {
                pausarPorCamara();
                limpiarImpresiones();
                flushEventos(true);
            } else {
                reanudarPorCamara();
            }
        });
    }

    window.addEventListener('pagehide', function () {
        pausarPorCamara();
        flushEventos(true);
    });
    window.addEventListener('pageshow', function () { reanudarPorCamara(); });

    window.addEventListener('cs:camara-abrir', function () { pausarPorCamara(); });
    window.addEventListener('cs:camara-cerrar', function () { reanudarPorCamara(); });
    window.addEventListener('cs:grabacion-iniciar', function () { pausarPorCamara(); });
    window.addEventListener('cs:grabacion-detener', function () { reanudarPorCamara(); });

    /* ---------------- API pública ---------------- */

    VA.feed = {
        cargarVideos: cargarVideos,
        renderFeed: renderFeed,
        filtrarVideos: filtrarVideos,
        setPestana: setPestana,
        setBusqueda: setBusqueda,
        pestanaActual: function () { return normalizarPestana(S.pestanaActiva); },
        fuenteExplorando: function () { return fuenteExplorando; },
        requestRecomendacion: function () { return requestIdRec; },
        contarReacciones: contarReacciones,
        miReaccion: miReaccion,
        cargarReaccionesDeVideos: cargarReaccionesDeVideos,
        refrescarReacciones: refrescarReacciones,
        mostrarCargando: mostrarCargando,
        esperarRender: esperarRender,
        aplicarVentanaPrecarga: aplicarVentanaPrecarga,
        pintarIndicador: pintarIndicador,
        actualizarIndicador: actualizarIndicador,
        crearVideoCard: crearVideoCard,
        buscarVideoPorId: buscarVideoPorId,
        insertarVideoArriba: insertarVideoArriba,
        adjuntarAutores: adjuntarAutores,
        votoDe: votoDe,
        votarInteres: votarInteres,
        flushEventos: flushEventos,
        pausarPorCamara: pausarPorCamara,
        reanudarPorCamara: reanudarPorCamara,
        marcarPausaManual: marcarPausaManual,
        irATarjeta: irATarjeta
    };

    window.cargarVideos = cargarVideos;
})();