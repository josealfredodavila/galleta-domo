// ================================================================
// MENSAJES · ESTADOS (HISTORIAS) v4.8.1 · MÓDULO 5 DE 8
// Ruta: backend/public/features/mensajes/js/mensajes-estados.js
// Depende de: mensajes-core.js
//
// ACTUALIZACIÓN v4.8.1:
// - Ruta actualizada en urlPerfil hacia /features/perfil-publico/perfil-publico.html.
//
// ACTUALIZACIÓN v4.8:
// - Auto-ocultado en 2 segundos de la barra de progreso/tiempo/volumen
//   y acciones inferiores (Vistas / Eliminar / Comentar) al iniciar
//   la reproducción; reaparecen al tocar y reinician su temporizador.
// - Botón central compacto de Play/Pausa centrado (no ocupa toda la
//   pantalla) sincronizado con la reproducción del video.
// - Se mantiene todo lo demás intacto: vistas, comentarios,
//   publicación, borrado, nombres reales y gestos del visor.
// ================================================================

'use strict';

const ESTADOS_LIMITE = {
    videos: 5,
    imagenes: 10,
    videoMB: 25,
    imagenMB: 10,
    videoSeg: 60,
    imagenSeg: 5
};

const ESTADOS_MIME_IMAGEN = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif'
];

const ESTADOS_MIME_VIDEO = [
    'video/mp4',
    'video/webm',
    'video/quicktime'
];

const ESTADOS_ACCEPT = ESTADOS_MIME_IMAGEN
    .concat(ESTADOS_MIME_VIDEO)
    .join(',');

const ESTADOS_VIGENCIA_MS =
    (typeof ESTADOS_TTL_MS === 'number' && ESTADOS_TTL_MS > 0)
        ? ESTADOS_TTL_MS
        : 86400000;

const ESTADOS_AUTO_HIDE_MS = 2000;

const ICO_PLAY = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z"/></svg>';

const ICO_PAUSA = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';

const ICO_VOLUMEN = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';

const ICO_SILENCIO = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><line x1="16" y1="9" x2="22" y2="15"/><line x1="22" y1="9" x2="16" y2="15"/></svg>';

let estadosCache = [];
let estadoActualUserId = null;
let estadoActualIndex = 0;
let estadoTimer = null;
let estadoAutoOcultarTimer = null;
let estadoControlesVisibles = true;
let estadoProgresoActual = 0;
let estadoPausado = false;
let estadoVisorGen = 0;
let estadoVideoActivo = false;
let estadoVideoPausadoPorUsuario = false;
let estadoArchivos = [];
let estadoPublicando = false;
let estadoEliminando = false;
let estadoEliminandoId = null;
let estadoGestosListos = false;
let estadoVisorListo = false;
let estadoAccionesListas = false;
let estadoComentarListo = false;

/* ================================================================
   UTILIDADES
================================================================ */

function ocultar(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
}

function mostrar(id) {
    const el = $(id);
    if (el) el.classList.remove('hidden');
}

function aviso(mensaje, tipo) {
    toast(mensaje, tipo || '');
}

function estadoURL(e) {
    return e ? (e.media_url || e.imagen_url || '') : '';
}

function estadoEsVideo(e) {
    if (!e) return false;

    if (e.media_tipo === 'video') return true;

    return /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(estadoURL(e));
}

function estadoEsNuevo(e) {
    return !(window.__estadosVistosIds &&
        window.__estadosVistosIds.has(e.id));
}

function estadosDe(uid) {
    return estadosCache
        .filter(e => String(e.usuario_id) === String(uid))
        .sort((a, b) =>
            new Date(a.created_at || 0) -
            new Date(b.created_at || 0)
        );
}

function ultimoEstadoDe(uid) {
    const lista = estadosDe(uid);

    return lista.length
        ? lista[lista.length - 1]
        : null;
}

function estadoPath(url) {
    if (!url) return null;

    const m = String(url).match(
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/[^/]+\/([^?#]+)/
    );

    if (m) {
        try {
            return decodeURIComponent(m[1]);
        } catch (e) {
            return m[1];
        }
    }

    if (!/^https?:/i.test(url) &&
        String(url).indexOf('/') !== -1) {
        return String(url).split('?')[0];
    }

    return null;
}

async function borrarArchivoStorage(url) {
    const path = estadoPath(url);

    if (!path) {
        console.warn('[Estados] No se pudo identificar la ruta del archivo.');
        return false;
    }

    try {
        const r = await db.storage
            .from(ESTADOS_BUCKET)
            .remove([path]);

        if (r.error) {
            console.warn('[Estados] No se pudo borrar el archivo:', r.error);
            return false;
        }

        return true;

    } catch (e) {
        console.warn('[Estados] Error limpiando Storage:', e);
        return false;
    }
}

function estadoFechaExpiracion() {
    return new Date(Date.now() + ESTADOS_VIGENCIA_MS).toISOString();
}

function formatoTiempo(seg) {
    const t = Math.max(0, Math.floor(seg || 0));

    return Math.floor(t / 60) +
        ':' + String(t % 60).padStart(2, '0');
}

function haceTiempo(fecha) {
    if (!fecha) return '';

    const t = new Date(fecha).getTime();

    if (!isFinite(t)) return '';

    const min = Math.max(
        0,
        Math.floor((Date.now() - t) / 60000)
    );

    if (min < 1) return 'ahora';
    if (min < 60) return 'hace ' + min + ' min';

    const h = Math.floor(min / 60);

    if (h < 24) return 'hace ' + h + ' h';

    return 'hace ' + Math.floor(h / 24) + ' d';
}

function avatarHTML(nombre, url) {
    if (url) {
        return '<img src="' + esc(url) + '" alt="">';
    }

    return esc(
        String(nombre || 'U').charAt(0).toUpperCase()
    );
}

function urlPerfil(handle, uid) {
    if (handle) {
        return '/features/perfil-publico/perfil-publico.html?u=' +
            encodeURIComponent(handle);
    }

    if (uid) {
        return '/features/perfil-publico/perfil-publico.html?id=' +
            encodeURIComponent(uid);
    }

    return null;
}

/* Traduce los errores de las funciones de la base a mensajes claros. */
function mensajeErrorEstado(e, contexto) {
    const msg = String((e && (e.message || e.details || e.hint)) || '');

    const mapa = {
        no_autenticado: 'Inicia sesión para continuar.',
        historia_no_existe: 'Esta historia ya no está disponible.',
        no_puedes_comentar_tu_historia: 'No puedes comentar tu propia historia.',
        no_permitido: 'No puedes comentar en esta historia.',
        texto_vacio: 'Escribe un comentario.'
    };

    const llave = Object.keys(mapa).find(k => msg.indexOf(k) !== -1);
    if (llave) return mapa[llave];

    return msg || (contexto || 'Ocurrió un error.');
}

/* ================================================================
   CONTROLES COMPACTOS CENTRADOS Y AUTO-OCULTADO (2s)
================================================================ */

function cancelarAutoOcultarControles() {
    if (estadoAutoOcultarTimer) {
        clearTimeout(estadoAutoOcultarTimer);
        estadoAutoOcultarTimer = null;
    }
}

function estaVideoRealmentePausado() {
    const v = $('evVideo');
    if (!estadoVideoActivo || !v) return estadoPausado;
    return !!(v.paused || estadoVideoPausadoPorUsuario || estadoPausado);
}

function asegurarBotonCentroPlayPausa() {
    const visor = $('estadoViewer');
    if (!visor) return null;

    let btn = $('evCenterPlayBtn');
    if (!btn) {
        btn = document.createElement('button');
        btn.id = 'evCenterPlayBtn';
        btn.type = 'button';
        btn.className = 'ev-center-play-btn';
        btn.setAttribute('aria-label', 'Reproducir o pausar');

        btn.style.position = 'absolute';
        btn.style.left = '50%';
        btn.style.top = '50%';
        btn.style.transform = 'translate(-50%, -50%)';
        btn.style.zIndex = '25';
        btn.style.width = '50px';
        btn.style.height = '50px';
        btn.style.minWidth = '50px';
        btn.style.maxWidth = '50px';
        btn.style.minHeight = '50px';
        btn.style.maxHeight = '50px';
        btn.style.borderRadius = '999px';
        btn.style.display = 'inline-flex';
        btn.style.alignItems = 'center';
        btn.style.justifyContent = 'center';
        btn.style.padding = '0';
        btn.style.border = '1px solid rgba(255,255,255,0.28)';
        btn.style.background = 'rgba(15, 18, 26, 0.68)';
        btn.style.color = '#ffffff';
        btn.style.backdropFilter = 'blur(8px)';
        btn.style.boxShadow = '0 6px 20px rgba(0,0,0,0.35)';
        btn.style.cursor = 'pointer';
        btn.style.transition = 'opacity 0.2s ease, transform 0.15s ease';

        btn.addEventListener('click', e => {
            e.preventDefault();
            e.stopPropagation();

            if (!estadoVideoActivo) return;

            const v = $('evVideo');
            const estabaPausado = !!(v && v.paused);

            alternarVideo();

            if (estabaPausado) {
                mostrarControlesVisor(true);
            } else {
                mostrarControlesVisor(false);
            }
        });

        visor.appendChild(btn);
    }

    return btn;
}

function sincronizarBotonCentroPlayPausa() {
    const btn = asegurarBotonCentroPlayPausa();
    if (!btn) return;

    if (!estadoVideoActivo) {
        btn.style.display = 'none';
        btn.style.opacity = '0';
        btn.style.pointerEvents = 'none';
        return;
    }

    const v = $('evVideo');
    const pausado = !!(v && v.paused);

    btn.innerHTML = pausado ? ICO_PLAY : ICO_PAUSA;
    btn.setAttribute(
        'aria-label',
        pausado ? 'Reproducir video' : 'Pausar video'
    );

    const visible = estadoControlesVisibles || pausado;

    btn.style.display = 'inline-flex';
    btn.style.opacity = visible ? '1' : '0';
    btn.style.pointerEvents = visible ? 'auto' : 'none';
}

function aplicarVisibilidadControlesInferiores(visible) {
    estadoControlesVisibles = !!visible;

    const elementosInferiores = [
        $('evVideoBar'),
        $('evVistas'),
        $('evEliminar'),
        $('evComentar')
    ];

    elementosInferiores.forEach(el => {
        if (!el) return;
        if (el.classList.contains('hidden')) {
            el.style.opacity = '';
            el.style.pointerEvents = '';
            el.style.visibility = '';
            return;
        }
        el.style.transition = 'opacity 0.22s ease';
        el.style.opacity = visible ? '1' : '0';
        el.style.pointerEvents = visible ? 'auto' : 'none';
        el.style.visibility = visible ? 'visible' : 'hidden';
    });

    const foot = document.querySelector('#estadoViewer .estado-viewer-foot');
    if (foot) {
        const tieneAccionVisible = !!(
            ($('evVistas') && !$('evVistas').classList.contains('hidden')) ||
            ($('evEliminar') && !$('evEliminar').classList.contains('hidden')) ||
            ($('evComentar') && !$('evComentar').classList.contains('hidden'))
        );
        if (tieneAccionVisible) {
            foot.style.transition = 'opacity 0.22s ease';
            foot.style.opacity = visible ? '1' : '0';
            foot.style.pointerEvents = visible ? 'auto' : 'none';
        }
    }

    sincronizarBotonCentroPlayPausa();
}

function programarAutoOcultarControles(delayMs) {
    cancelarAutoOcultarControles();

    const espera = (typeof delayMs === 'number' && delayMs >= 0)
        ? delayMs
        : ESTADOS_AUTO_HIDE_MS;

    const genActual = estadoVisorGen;

    estadoAutoOcultarTimer = setTimeout(() => {
        if (genActual !== estadoVisorGen) return;

        const visor = $('estadoViewer');
        if (!visor || !visor.classList.contains('show')) return;

        if (estaVideoRealmentePausado()) {
            aplicarVisibilidadControlesInferiores(true);
            return;
        }

        aplicarVisibilidadControlesInferiores(false);
    }, espera);
}

function mostrarControlesVisor(autoOcultar) {
    aplicarVisibilidadControlesInferiores(true);

    if (autoOcultar !== false && !estaVideoRealmentePausado()) {
        programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
    } else {
        cancelarAutoOcultarControles();
    }
}

/* ================================================================
   IDENTIDAD REAL DEL USUARIO
================================================================ */

function normalizarIdEstado(uid) {
    if (uid === null || uid === undefined) return '';

    return String(uid).trim();
}

function esNombreValidoEstado(valor) {
    const limpio = String(valor || '').trim();
    if (!limpio) return false;
    const baja = limpio.toLowerCase();
    return (
        baja !== 'usuario' &&
        baja !== 'undefined' &&
        baja !== 'null'
    );
}

function nombreRealEstado(perfil) {
    if (!perfil) return 'Usuario';

    const candidatos = [
        perfil.nombre,
        perfil.usuario_nombre,
        perfil.nombre_completo,
        perfil.display_name,
        perfil.full_name,
        perfil.apodo
    ];

    for (let i = 0; i < candidatos.length; i++) {
        const nombre = String(candidatos[i] || '').trim();
        if (esNombreValidoEstado(nombre)) {
            return nombre;
        }
    }

    const handle = String(perfil.handle || perfil.usuario_handle || '')
        .replace(/^@+/, '')
        .trim();

    if (handle) {
        return '@' + handle;
    }

    return 'Usuario';
}

function obtenerPerfilCacheEstado(uid) {
    const id = normalizarIdEstado(uid);

    if (!id || typeof perfilCache === 'undefined') {
        return null;
    }

    const entrada = perfilCache.get(id);

    if (!entrada || !entrada.data) return null;

    return entrada.data;
}

function guardarPerfilCacheEstado(id, data) {
    if (
        !id ||
        !data ||
        typeof perfilCache === 'undefined' ||
        !perfilCache ||
        typeof perfilCache.set !== 'function'
    ) {
        return;
    }

    if (
        typeof PERFIL_CACHE_LIMITE === 'number' &&
        perfilCache.size >= PERFIL_CACHE_LIMITE &&
        !perfilCache.has(id)
    ) {
        const primera = perfilCache.keys().next().value;
        if (primera !== undefined) {
            perfilCache.delete(primera);
        }
    }

    perfilCache.set(id, {
        ts: Date.now(),
        data: data
    });
}

async function obtenerNombresRespaldoRPC(ids) {
    const mapa = {};
    if (!ids || !ids.length) return mapa;

    try {
        const rpc = await db.rpc('estados_activos_por_usuario');
        if (!rpc.error && Array.isArray(rpc.data)) {
            rpc.data.forEach(u => {
                const uid = normalizarIdEstado(u && u.usuario_id);
                if (!uid || !ids.includes(uid)) return;
                mapa[uid] = {
                    id: uid,
                    nombre: u.nombre || '',
                    handle: u.handle || '',
                    avatar_url: u.avatar_url || null
                };
            });
        }
    } catch (e) {}

    return mapa;
}

async function perfilDe(uid) {
    const id = normalizarIdEstado(uid);

    if (!id) {
        return {
            id: '',
            nombre: 'Usuario',
            handle: '',
            avatar_url: null
        };
    }

    const en = obtenerPerfilCacheEstado(id);

    const ttl = (typeof TTL_PERFIL_MS === 'number')
        ? TTL_PERFIL_MS
        : 300000;

    if (en) {
        const entrada = perfilCache.get(id);
        if (
            entrada &&
            Date.now() - entrada.ts < ttl &&
            nombreRealEstado(en) !== 'Usuario'
        ) {
            return en;
        }
    }

    try {
        const r = await db.from('perfiles_publicos')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        let data = (!r.error && r.data) ? r.data : null;

        if (!data || nombreRealEstado(data) === 'Usuario') {
            const respaldoRpc = await obtenerNombresRespaldoRPC([id]);
            if (respaldoRpc[id]) {
                data = Object.assign({}, data || {}, respaldoRpc[id]);
            }
        }

        if (!data && en) {
            data = en;
        }

        if (!data) {
            data = {
                id: id,
                nombre: 'Usuario',
                handle: '',
                avatar_url: null
            };
        }

        const combinado = Object.assign({}, en || {}, data, {
            id: id,
            nombre: nombreRealEstado(Object.assign({}, en || {}, data)),
            handle: data.handle || (en && en.handle) || '',
            avatar_url: data.avatar_url || (en && en.avatar_url) || null
        });

        guardarPerfilCacheEstado(id, combinado);
        return combinado;

    } catch (e) {
        console.warn('[Estados] Error obteniendo perfil real:', e);
        if (en) return en;

        return {
            id: id,
            nombre: 'Usuario',
            handle: '',
            avatar_url: null
        };
    }
}

async function resolverPerfilesEstados(ids) {
    const unicos = Array.from(
        new Set(
            (ids || [])
                .map(normalizarIdEstado)
                .filter(Boolean)
        )
    );

    if (!unicos.length) return {};

    const faltantes = unicos.filter(uid => {
        const c = obtenerPerfilCacheEstado(uid);
        return !c || nombreRealEstado(c) === 'Usuario';
    });

    if (faltantes.length) {
        const respaldo = await obtenerNombresRespaldoRPC(faltantes);
        Object.keys(respaldo).forEach(uid => {
            const previo = obtenerPerfilCacheEstado(uid) || {};
            const mezclado = Object.assign({}, previo, respaldo[uid], {
                id: uid,
                nombre: nombreRealEstado(Object.assign({}, previo, respaldo[uid]))
            });
            guardarPerfilCacheEstado(uid, mezclado);
        });
    }

    const resultado = {};
    await Promise.all(unicos.map(async uid => {
        resultado[uid] = await perfilDe(uid);
    }));

    return resultado;
}

/* ================================================================
   VISTAS
================================================================ */

async function registrarVistaEstado(id) {
    if (!user || !id) return;

    if (window.__estadosVistosIds &&
        window.__estadosVistosIds.has(id)) {
        return;
    }

    try {
        const r = await db.from('estados_vistas').upsert(
            {
                estado_id: id,
                usuario_id: user.id
            },
            {
                onConflict: 'estado_id,usuario_id',
                ignoreDuplicates: true
            }
        );

        if (!r.error) {
            window.__estadosVistosIds =
                window.__estadosVistosIds || new Set();

            window.__estadosVistosIds.add(id);
        }

    } catch (e) {}
}

async function obtenerVistasEstado(id) {
    try {
        const r = await db.from('estados_vistas')
            .select('id', {
                count: 'exact',
                head: true
            })
            .eq('estado_id', id);

        return r.error ? 0 : (r.count || 0);

    } catch (e) {
        return 0;
    }
}

/* ================================================================
   CARGAR HISTORIAS
================================================================ */

async function obtenerEstadosActivos() {
    let filas = [];

    const rpc = await db.rpc('estados_mensajes_activos');

    if (!rpc.error && Array.isArray(rpc.data)) {

        if (rpc.data.length &&
            Array.isArray(rpc.data[0].estados)) {

            rpc.data.forEach(g => {
                (g.estados || []).forEach(e => {
                    filas.push(
                        Object.assign({}, e, {
                            usuario_id: g.usuario_id,
                            nombre: e.nombre || g.nombre || '',
                            handle: e.handle || g.handle || '',
                            avatar_url: e.avatar_url || g.avatar_url || null,
                            origen: 'mensajes'
                        })
                    );
                });
            });

        } else {
            filas = rpc.data.slice();
        }

    } else {

        const q = await db.from('estados')
            .select(
                'id, usuario_id, imagen_url, media_url, media_tipo, duracion_segundos, caption, created_at, expires_at'
            )
            .eq('origen', 'mensajes')
            .gt('expires_at', new Date().toISOString())
            .order('created_at', {
                ascending: true
            });

        if (q.error) throw q.error;

        filas = q.data || [];
    }

    const ahora = Date.now();

    return filas
        .filter(e =>
            e &&
            e.id &&
            e.usuario_id &&
            estadoURL(e) &&
            (!e.expires_at ||
                new Date(e.expires_at).getTime() > ahora)
        )
        .sort((a, b) =>
            new Date(a.created_at || 0) -
            new Date(b.created_at || 0)
        );
}

async function obtenerVistasPropias(ids) {
    const set = new Set();

    if (!ids.length || !user) return set;

    try {
        const r = await db.from('estados_vistas')
            .select('estado_id')
            .eq('usuario_id', user.id)
            .in('estado_id', ids);

        (r.data || []).forEach(v => {
            set.add(v.estado_id);
        });

    } catch (e) {
        console.warn(
            '[Estados] No se cargaron vistas previas:',
            e
        );
    }

    return set;
}

async function cargarEstados() {
    const rueda = $('estadosScroll');

    if (!rueda || !user) return;

    try {

        estadosCache = await obtenerEstadosActivos();

        window.__estadosVistosIds =
            await obtenerVistasPropias(
                estadosCache.map(e => e.id)
            );

        const porUsuario = {};

        estadosCache.forEach(e => {

            const uid = normalizarIdEstado(e.usuario_id);

            if (!uid) return;

            if (!porUsuario[uid]) {
                porUsuario[uid] = [];
            }

            porUsuario[uid].push(e);

            const nombreSemilla = e.nombre || e.usuario_nombre || '';
            const handleSemilla = e.handle || e.usuario_handle || '';
            const avatarSemilla = e.avatar_url || e.usuario_avatar_url || null;

            if (nombreSemilla || handleSemilla || avatarSemilla) {
                const previo = obtenerPerfilCacheEstado(uid) || {};
                const combinado = Object.assign({}, previo, {
                    id: uid,
                    nombre: nombreRealEstado({
                        nombre: nombreSemilla || previo.nombre,
                        handle: handleSemilla || previo.handle
                    }),
                    handle: handleSemilla || previo.handle || '',
                    avatar_url: avatarSemilla || previo.avatar_url || null
                });

                guardarPerfilCacheEstado(uid, combinado);
            }
        });

        const otros = Object.keys(porUsuario)
            .filter(uid =>
                normalizarIdEstado(uid) !==
                normalizarIdEstado(user.id)
            );

        await resolverPerfilesEstados(
            Object.keys(porUsuario)
        );

        renderizarRueda(rueda, porUsuario, otros);

    } catch (e) {

        console.error(
            '[Estados] Error cargando historias:',
            e
        );

        rueda.innerHTML =
            '<div class="estados-vacio">No se pudieron cargar las historias.</div>';
    }
}

/* ================================================================
   RUEDA DE HISTORIAS
================================================================ */

function renderizarRueda(rueda, porUsuario, otros) {
    rueda.innerHTML = '';

    const mios = (porUsuario[user.id] || []).slice().sort(
        (a, b) =>
            new Date(a.created_at || 0) -
            new Date(b.created_at || 0)
    );

    if (mios.length) {

        const ultimo = mios[mios.length - 1];

        rueda.appendChild(
            crearItemRueda({
                titulo: 'Tu historia',
                esVideo: estadoEsVideo(ultimo),
                thumb: estadoURL(ultimo),
                nuevo: mios.some(estadoEsNuevo),
                onClick: () => abrirEstadoUsuario(user.id)
            })
        );

    } else {

        rueda.appendChild(
            crearItemRueda({
                titulo: 'Tu historia',
                crear: true,
                onClick: abrirModalEstado
            })
        );
    }

    otros.forEach(uid => {

        const perfil = obtenerPerfilCacheEstado(uid) || {
            nombre: 'Usuario',
            avatar_url: null,
            handle: ''
        };

        const lista = (porUsuario[uid] || []).slice().sort(
            (a, b) =>
                new Date(a.created_at || 0) -
                new Date(b.created_at || 0)
        );

        const ultimo = lista.length
            ? lista[lista.length - 1]
            : null;

        if (!ultimo) return;

        rueda.appendChild(
            crearItemRueda({
                titulo: nombreRealEstado(perfil),
                avatarUrl: perfil.avatar_url,
                avatarNombre: nombreRealEstado(perfil),
                thumb: estadoURL(ultimo),
                esVideo: estadoEsVideo(ultimo),
                nuevo: lista.some(estadoEsNuevo),
                onClick: () => abrirEstadoUsuario(uid)
            })
        );
    });

    if (!rueda.children.length) {
        rueda.innerHTML =
            '<div class="estados-vacio">Todavía no hay historias.</div>';
    }
}

function crearItemRueda(o) {
    const item = document.createElement('div');

    item.className = 'estado-item';
    item.tabIndex = 0;
    item.setAttribute('role', 'button');

    const circulo = document.createElement('div');

    circulo.className =
        'estado-circle' +
        (o.nuevo === false ? ' visto' : '');

    const inner = document.createElement('div');

    inner.className = 'estado-inner';

    if (o.crear) {

        inner.textContent = '+';

    } else if (o.thumb && o.esVideo) {

        const video = document.createElement('video');

        video.className = 'estado-thumb-video';
        video.src = o.thumb;
        video.muted = true;
        video.defaultMuted = true;
        video.playsInline = true;
        video.preload = 'metadata';
        video.autoplay = false;
        video.controls = false;

        video.setAttribute('muted', '');
        video.setAttribute('playsinline', '');
        video.setAttribute('aria-hidden', 'true');

        video.addEventListener('loadedmetadata', function() {
            try {
                if (video.duration > 0) {
                    video.currentTime = Math.min(0.1, video.duration);
                }
            } catch (e) {}
        }, { once: true });

        video.addEventListener('error', function() {
            video.classList.add('estado-thumb-error');
        });

        inner.appendChild(video);

        const indicador = document.createElement('span');

        indicador.className = 'estado-thumb-play';
        indicador.innerHTML = ICO_PLAY;
        indicador.setAttribute('aria-hidden', 'true');

        inner.appendChild(indicador);

    } else if (o.thumb) {

        const img = document.createElement('img');

        img.className = 'estado-thumb-imagen';
        img.src = o.thumb;
        img.alt = 'Última historia publicada';
        img.loading = 'lazy';

        img.onerror = function() {
            img.classList.add('estado-thumb-error');
        };

        inner.appendChild(img);

    } else {

        inner.innerHTML = avatarHTML(
            o.avatarNombre,
            o.avatarUrl
        );
    }

    circulo.appendChild(inner);
    item.appendChild(circulo);

    const nombre = document.createElement('div');

    nombre.className = 'estado-name';
    nombre.textContent = o.titulo || 'Usuario';

    item.appendChild(nombre);

    item.addEventListener('click', o.onClick);

    item.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            o.onClick();
        }
    });

    return item;
}

/* ================================================================
   VISOR: APERTURA Y CIERRE
================================================================ */

function actualizarBarra(p) {
    const val = Math.max(0, Math.min(100, p)) + '%';

    const barra = $('estadoProgress');

    if (barra) barra.style.width = val;

    const seek = $('evSeekFill');

    if (seek) seek.style.width = val;
}

function detenerTemporizador() {
    if (estadoTimer) {
        clearInterval(estadoTimer);
        estadoTimer = null;
    }
}

function detenerVideo() {
    const v = $('evVideo');

    estadoVideoActivo = false;

    if (!v) return;

    try {
        v.pause();
        v.removeAttribute('src');
        v.load();
    } catch (e) {}
}

function forzarCierreVisor() {
    estadoVisorGen++;

    detenerTemporizador();
    cancelarAutoOcultarControles();
    detenerVideo();

    const visor = $('estadoViewer');

    if (visor) visor.classList.remove('show');

    estadoPausado = false;
    estadoVideoPausadoPorUsuario = false;
    estadoControlesVisibles = true;
    estadoActualUserId = null;
    estadoActualIndex = 0;
    estadoProgresoActual = 0;

    sincronizarBotonCentroPlayPausa();
    actualizarBarra(0);
}

function cerrarEstadoViewer() {
    forzarCierreVisor();

    cargarEstados().catch(() => {});
}

function reproducirVideo() {
    const v = $('evVideo');

    if (!v) return;

    const p = v.play();

    if (p && p.catch) {
        p.catch(() => {

            v.muted = true;

            const p2 = v.play();

            if (p2 && p2.catch) {
                p2.catch(() => {});
            }
        });
    }
}

function alternarVideo() {
    const v = $('evVideo');

    if (!estadoVideoActivo || !v) return;

    if (v.paused) {

        estadoVideoPausadoPorUsuario = false;
        estadoPausado = false;
        reproducirVideo();
        sincronizarBotonCentroPlayPausa();
        programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);

    } else {

        estadoVideoPausadoPorUsuario = true;
        v.pause();
        cancelarAutoOcultarControles();
        mostrarControlesVisor(false);
    }
}

function abrirEstadoUsuario(uid) {
    if (!user) return;

    const lista = estadosDe(uid);

    if (!lista.length) {
        aviso(
            'Este usuario no tiene historias activas.',
            'warning'
        );
        return;
    }

    forzarCierreVisor();

    estadoActualUserId = uid;
    estadoActualIndex = 0;

    const visor = $('estadoViewer');

    if (visor) visor.classList.add('show');

    asegurarBotonCentroPlayPausa();

    mostrarEstadoActual();
}

async function pintarCabecera(estado, mio, gen) {
    const av = $('evAvatar');
    const nom = $('evName');
    const tm = $('evTime');

    if (tm) {
        tm.textContent = haceTiempo(estado.created_at);
    }

    if (mio) {

        if (av) {
            av.innerHTML = avatarHTML(
                currentUserProfile && currentUserProfile.nombre,
                currentUserProfile && currentUserProfile.avatar_url
            );
        }

        if (nom) {
            nom.textContent =
                nombreRealEstado(currentUserProfile) === 'Usuario'
                    ? 'Tu historia'
                    : nombreRealEstado(currentUserProfile);
        }

        return;
    }

    const p = await perfilDe(estado.usuario_id);

    if (gen !== estadoVisorGen) return;

    if (av) {
        av.innerHTML = avatarHTML(
            nombreRealEstado(p),
            p.avatar_url
        );
    }

    if (nom) {
        nom.textContent = nombreRealEstado(p);
    }
}

/* ================================================================
   VISOR: MOSTRAR HISTORIA
================================================================ */

async function mostrarEstadoActual() {
    const gen = ++estadoVisorGen;

    detenerTemporizador();
    cancelarAutoOcultarControles();
    detenerVideo();

    try {
        const lista = estadosDe(estadoActualUserId);

        if (!user ||
            !lista.length ||
            estadoActualIndex < 0 ||
            estadoActualIndex >= lista.length) {

            forzarCierreVisor();
            return;
        }

        const estado = lista[estadoActualIndex];

        const mio =
            normalizarIdEstado(estado.usuario_id) ===
            normalizarIdEstado(user.id);

        const esVideo = estadoEsVideo(estado);

        const img = $('evImage');
        const vid = $('evVideo');

        pintarCabecera(
            estado,
            mio,
            gen
        ).catch(() => {});

        if (esVideo && vid) {

            if (img) {
                img.classList.add('hidden');
                img.removeAttribute('src');
            }

            vid.classList.remove('hidden');

            mostrar('evVideoBar');

            estadoVideoActivo = true;
            estadoVideoPausadoPorUsuario = false;

            vid.muted = false;
            vid.src = estadoURL(estado);
            vid.load();

            reproducirVideo();

        } else {

            if (vid) {
                vid.classList.add('hidden');
            }

            ocultar('evVideoBar');

            if (img) {
                img.classList.remove('hidden');
                img.src = estadoURL(estado);
            }
        }

        estadoProgresoActual = 0;

        actualizarBarra(0);

        const cap = $('evCaption');

        if (cap) {
            if (estado.caption) {
                cap.textContent = estado.caption;
                cap.classList.remove('hidden');
            } else {
                cap.textContent = '';
                cap.classList.add('hidden');
            }
        }

        const prev = $('evPrev');

        if (prev) {
            prev.classList.toggle(
                'hidden',
                estadoActualIndex === 0
            );
        }

        const next = $('evNext');

        if (next) {
            next.classList.remove('hidden');
        }

        const hayOtros = estadosCache.some(
            e =>
                normalizarIdEstado(e.usuario_id) !==
                normalizarIdEstado(estadoActualUserId)
        );

        const skip = $('evSkip');

        if (skip) {
            skip.classList.toggle('hidden', !hayOtros);
        }

        const vistas = $('evVistas');
        const eliminar = $('evEliminar');
        const comentar = $('evComentar');

        if (mio) {

            if (vistas) {
                vistas.classList.remove('hidden');
                vistas.dataset.estadoId = estado.id;
            }

            if (eliminar) {
                eliminar.classList.remove('hidden');
                eliminar.dataset.estadoId = estado.id;
                eliminar.disabled = false;
            }

            ocultar('evComentar');

            obtenerVistasEstado(estado.id)
                .then(total => {

                    if (gen !== estadoVisorGen) return;

                    const c = $('evVistasCount');

                    if (c) {
                        c.textContent = String(total);
                    }
                })
                .catch(() => {});

        } else {

            ocultar('evVistas');
            ocultar('evEliminar');

            if (comentar) {
                comentar.classList.remove('hidden');
                comentar.dataset.estadoId = estado.id;
            }

            registrarVistaEstado(estado.id);
        }

        /* Oculta barra de progreso/tiempo/volumen/acciones en 2 segundos */
        mostrarControlesVisor(true);

        if (!esVideo) {
            iniciarTemporizadorImagen(gen);
        }

    } catch (e) {

        console.error(
            '[Estados] Error mostrando la historia:',
            e
        );

        forzarCierreVisor();

        aviso(
            'No se pudo mostrar la historia.',
            'error'
        );
    }
}

function iniciarTemporizadorImagen(gen) {
    const total = ESTADOS_LIMITE.imagenSeg * 1000;
    const paso = 50;
    const incremento = paso / total * 100;

    estadoTimer = setInterval(() => {

        if (gen !== estadoVisorGen) {
            detenerTemporizador();
            return;
        }

        if (estadoPausado) return;

        estadoProgresoActual = Math.min(
            100,
            estadoProgresoActual + incremento
        );

        actualizarBarra(estadoProgresoActual);

        if (estadoProgresoActual >= 100) {
            detenerTemporizador();
            siguienteEstado();
        }

    }, paso);
}

/* ================================================================
   NAVEGACIÓN ENTRE HISTORIAS
================================================================ */

function siguienteEstado() {
    const lista = estadosDe(estadoActualUserId);

    if (estadoActualIndex < lista.length - 1) {

        estadoActualIndex++;
        estadoPausado = false;

        mostrarEstadoActual();

    } else {

        saltarGrupoMensajes();
    }
}

function anteriorEstado() {
    if (estadoActualIndex <= 0) return;

    estadoActualIndex--;
    estadoPausado = false;

    mostrarEstadoActual();
}

function saltarGrupoMensajes() {
    if (!estadoActualUserId) {
        forzarCierreVisor();
        return;
    }

    const orden = [];

    estadosCache.forEach(e => {

        const uid = normalizarIdEstado(e.usuario_id);

        if (uid && !orden.includes(uid)) {
            orden.push(uid);
        }
    });

    for (
        let i = orden.indexOf(
            normalizarIdEstado(estadoActualUserId)
        ) + 1;
        i < orden.length;
        i++
    ) {

        if (estadosDe(orden[i]).length) {

            forzarCierreVisor();

            const visor = $('estadoViewer');

            if (visor) {
                visor.classList.add('show');
            }

            estadoActualUserId = orden[i];
            estadoActualIndex = 0;

            mostrarEstadoActual();

            return;
        }
    }

    cerrarEstadoViewer();
}

function activarPausaEstado() {
    const visor = $('estadoViewer');

    if (!visor || !visor.classList.contains('show')) return;

    estadoPausado = true;
    cancelarAutoOcultarControles();

    const v = $('evVideo');

    if (estadoVideoActivo && v && !v.paused) {
        v.pause();
    }

    mostrarControlesVisor(false);
}

function desactivarPausaEstado() {
    const visor = $('estadoViewer');

    if (!visor || !visor.classList.contains('show')) return;

    estadoPausado = false;

    if (estadoVideoActivo &&
        !estadoVideoPausadoPorUsuario) {

        reproducirVideo();
    }

    sincronizarBotonCentroPlayPausa();
    programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
}

/* ================================================================
   GESTOS
================================================================ */

function ignorarGesto(target) {
    return !!(
        target &&
        target.closest &&
        target.closest(
            'button, #evSeek, #evCenterPlayBtn, .estado-viewer-header, .estado-viewer-foot, .estado-viewer-videobar, .estado-viewer-nav'
        )
    );
}

function instalarGestos() {
    const visor = $('estadoViewer');

    if (!visor || estadoGestosListos) return;

    estadoGestosListos = true;

    asegurarBotonCentroPlayPausa();

    let x0 = 0;
    let y0 = 0;
    let t0 = 0;
    let activo = false;

    visor.addEventListener('pointerdown', e => {

        activo = !ignorarGesto(e.target);

        x0 = e.clientX;
        y0 = e.clientY;
        t0 = Date.now();
    });

    visor.addEventListener('pointercancel', () => {
        activo = false;
    });

    visor.addEventListener('pointerup', e => {

        if (!activo) return;

        activo = false;

        const dx = e.clientX - x0;
        const dy = e.clientY - y0;
        const dt = Date.now() - t0;

        if (
            Math.abs(dx) > 60 &&
            Math.abs(dx) > Math.abs(dy) * 1.3
        ) {

            if (dx < 0) {
                siguienteEstado();
            } else {
                anteriorEstado();
            }

            return;
        }

        if (
            Math.abs(dx) < 12 &&
            Math.abs(dy) < 12 &&
            dt < 450
        ) {

            /* Al tocar el visor, se muestran los controles y se reinicia
               su temporizador de 2 segundos para volver a ocultarse. */
            mostrarControlesVisor(true);

            const ancho = visor.clientWidth ||
                window.innerWidth;

            const rel = (
                e.clientX -
                visor.getBoundingClientRect().left
            ) / ancho;

            if (rel < 0.32) {
                anteriorEstado();
            } else if (rel > 0.68) {
                siguienteEstado();
            }
        }
    });
}

/* ================================================================
   CONTROLES DEL VIDEO
================================================================ */

function pintarIconoPlay() {
    const v = $('evVideo');
    const b = $('evPlay');

    if (v && b) {
        b.innerHTML = v.paused
            ? ICO_PLAY
            : ICO_PAUSA;
    }

    sincronizarBotonCentroPlayPausa();
}

function pintarIconoVolumen() {
    const v = $('evVideo');
    const b = $('evMute');

    if (v && b) {
        b.innerHTML = v.muted
            ? ICO_SILENCIO
            : ICO_VOLUMEN;
    }
}

function pintarTiempoVideo() {
    const v = $('evVideo');
    const t = $('evTiempoVideo');

    if (!v || !t) return;

    const total = isFinite(v.duration)
        ? formatoTiempo(v.duration)
        : '0:00';

    t.textContent =
        formatoTiempo(v.currentTime) +
        ' / ' +
        total;
}

function instalarControlesVideo() {
    const v = $('evVideo');

    if (!v || estadoVisorListo) return;

    estadoVisorListo = true;

    v.controls = false;
    v.playsInline = true;
    v.preload = 'auto';

    asegurarBotonCentroPlayPausa();

    v.addEventListener('timeupdate', () => {

        if (
            !estadoVideoActivo ||
            !isFinite(v.duration) ||
            v.duration <= 0
        ) return;

        estadoProgresoActual =
            v.currentTime / v.duration * 100;

        actualizarBarra(estadoProgresoActual);

        pintarTiempoVideo();
    });

    v.addEventListener(
        'loadedmetadata',
        pintarTiempoVideo
    );

    v.addEventListener('ended', () => {

        if (!estadoVideoActivo) return;

        actualizarBarra(100);

        siguienteEstado();
    });

    v.addEventListener('play', () => {
        pintarIconoPlay();
        if (!estadoVideoPausadoPorUsuario && !estadoPausado) {
            programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
        }
    });

    v.addEventListener('pause', () => {
        pintarIconoPlay();
        cancelarAutoOcultarControles();
        mostrarControlesVisor(false);
    });

    v.addEventListener('volumechange', () => {
        pintarIconoVolumen();
        mostrarControlesVisor(true);
    });

    const play = $('evPlay');

    if (play) {
        play.addEventListener('click', e => {
            e.stopPropagation();
            alternarVideo();
        });
    }

    const mute = $('evMute');

    if (mute) {
        mute.addEventListener('click', e => {
            e.stopPropagation();
            v.muted = !v.muted;
            mostrarControlesVisor(true);
        });
    }

    const seek = $('evSeek');

    if (seek) {

        let arrastrando = false;

        const buscar = e => {

            if (
                !isFinite(v.duration) ||
                v.duration <= 0
            ) return;

            const r = seek.getBoundingClientRect();

            if (!r.width) return;

            const ratio = Math.min(
                1,
                Math.max(
                    0,
                    (e.clientX - r.left) / r.width
                )
            );

            v.currentTime = ratio * v.duration;

            estadoProgresoActual = ratio * 100;

            actualizarBarra(estadoProgresoActual);
        };

        seek.addEventListener('pointerdown', e => {

            e.stopPropagation();

            arrastrando = true;
            cancelarAutoOcultarControles();
            aplicarVisibilidadControlesInferiores(true);

            try {
                seek.setPointerCapture(e.pointerId);
            } catch (err) {}

            buscar(e);
        });

        seek.addEventListener('pointermove', e => {

            if (arrastrando) {
                buscar(e);
            }
        });

        seek.addEventListener('pointerup', () => {
            arrastrando = false;
            programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
        });

        seek.addEventListener('pointercancel', () => {
            arrastrando = false;
            programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
        });
    }
}

/* ================================================================
   PANEL DE VISTAS Y COMENTARIOS (dueño)
================================================================ */

function pintarMensajePanel(lista, texto) {
    lista.innerHTML = '';

    const d = document.createElement('div');

    d.className = 'estado-panel-msg';
    d.textContent = texto;

    lista.appendChild(d);
}

async function abrirPanelEstado(estadoId, tab) {
    tab = tab || 'vistas';

    if (!estadoId) return;

    const modal = $('vistasModal');
    const lista = $('vistasList');
    const cont = $('vistasModalCount');

    if (!modal || !lista) return;

    estadoPausado = true;
    cancelarAutoOcultarControles();

    const v = $('evVideo');

    if (estadoVideoActivo && v && !v.paused) {
        v.pause();
    }

    modal.classList.add('show');

    pintarTabsPanel(estadoId, tab);

    if (cont) cont.textContent = '';

    pintarMensajePanel(lista, 'Cargando…');

    try {

        if (tab === 'vistas') {
            await pintarVistas(
                estadoId,
                lista,
                cont
            );
        } else {
            await pintarComentarios(
                estadoId,
                lista,
                cont
            );
        }

    } catch (e) {

        console.error(
            '[Estados] Error en el panel:',
            e
        );

        pintarMensajePanel(
            lista,
            'No se pudo cargar la información.'
        );
    }
}

function pintarTabsPanel(estadoId, activa) {
    const cont = $('vistasTabs');

    if (!cont) return;

    cont.innerHTML = '';

    [
        {
            id: 'vistas',
            texto: 'Vistas'
        },
        {
            id: 'comentarios',
            texto: 'Comentarios'
        }

    ].forEach(t => {

        const b = document.createElement('button');

        b.type = 'button';

        b.className =
            'estado-tab' +
            (t.id === activa ? ' active' : '');

        b.textContent = t.texto;

        b.addEventListener('click', () => {
            abrirPanelEstado(estadoId, t.id);
        });

        cont.appendChild(b);
    });
}

async function pintarVistas(estadoId, lista, cont) {

    const r = await db.from('estados_vistas')
        .select('usuario_id, visto_at')
        .eq('estado_id', estadoId)
        .order('visto_at', {
            ascending: false
        });

    if (r.error) throw r.error;

    const vistas = r.data || [];

    if (cont) {
        cont.textContent = '(' + vistas.length + ')';
    }

    if (!vistas.length) {
        pintarMensajePanel(
            lista,
            'Todavía no hay vistas.'
        );
        return;
    }

    const ids = vistas.map(v => v.usuario_id);

    const perf = await db.from('perfiles_publicos')
        .select('*')
        .in('id', ids);

    const mapa = {};

    (perf.data || []).forEach(p => {

        p.nombre = nombreRealEstado(p);

        mapa[normalizarIdEstado(p.id)] = p;

        guardarPerfilCacheEstado(normalizarIdEstado(p.id), p);
    });

    lista.innerHTML = '';

    await Promise.all(vistas.map(async v => {

        let p = mapa[normalizarIdEstado(v.usuario_id)];

        if (!p) {
            p = await perfilDe(v.usuario_id);
        }

        const nombre = nombreRealEstado(p);

        const url = urlPerfil(
            p.handle,
            v.usuario_id
        );

        const fila = document.createElement('div');

        fila.className = 'estado-result';

        fila.innerHTML =
            '<div class="avatar">' +
            avatarHTML(nombre, p.avatar_url) +
            '</div>' +
            '<div class="estado-result-info"><b>' +
            esc(nombre) +
            '</b>' +
            '<div class="estado-result-meta">@' +
            esc(p.handle || 'usuario') +
            ' · ' +
            esc(haceTiempo(v.visto_at)) +
            '</div></div>';

        if (url) {
            fila.addEventListener('click', () => {
                window.location.href = url;
            });
        }

        lista.appendChild(fila);
    }));
}

async function pintarComentarios(estadoId, lista, cont) {

    const r = await db.rpc(
        'estado_comentarios_lista',
        {
            p_estado_id: estadoId
        }
    );

    if (r.error) throw r.error;

    const arr = Array.isArray(r.data)
        ? r.data
        : (
            r.data &&
            Array.isArray(r.data.data)
                ? r.data.data
                : []
        );

    if (cont) {
        cont.textContent = '(' + arr.length + ')';
    }

    if (!arr.length) {
        pintarMensajePanel(
            lista,
            'Todavía no hay comentarios.'
        );
        return;
    }

    lista.innerHTML = '';

    arr.forEach(c => {

        const nombre = nombreRealEstado({
            nombre: c.nombre,
            handle: c.handle
        });

        const texto = c.texto || c.comentario || c.contenido || '';

        const fila = document.createElement('div');

        fila.className =
            'estado-result estado-result-top';

        fila.innerHTML =
            '<div class="avatar">' +
            avatarHTML(nombre, c.avatar_url) +
            '</div>' +
            '<div class="estado-result-info"><b>' +
            esc(nombre) +
            '</b>' +
            '<div class="estado-comentario">' +
            esc(texto) +
            '</div>' +
            (
                c.created_at
                    ? '<div class="estado-result-meta">' +
                        esc(haceTiempo(c.created_at)) +
                        '</div>'
                    : ''
            ) +
            '</div>';

        lista.appendChild(fila);
    });
}

function abrirVistasModal(estadoId) {
    return abrirPanelEstado(
        estadoId,
        'vistas'
    );
}

function cerrarVistasModal() {
    const m = $('vistasModal');

    if (m) {
        m.classList.remove('show');
    }

    estadoPausado = false;

    const v = $('evVideo');

    if (
        estadoVideoActivo &&
        v &&
        !estadoVideoPausadoPorUsuario
    ) {
        reproducirVideo();
    }

    sincronizarBotonCentroPlayPausa();
    programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
}

/* ================================================================
   COMENTAR HISTORIA (cualquier visor que no sea el dueño)
================================================================ */

function instalarAccionComentarEstado() {
    const btn = $('evComentar');

    if (!btn || estadoComentarListo) return;

    estadoComentarListo = true;

    btn.addEventListener('click', async e => {

        e.preventDefault();
        e.stopPropagation();

        const estadoId = btn.dataset.estadoId;

        if (!estadoId) {
            aviso(
                'No se pudo identificar la historia.',
                'error'
            );
            return;
        }

        /* Pausa la historia mientras el visor escribe el comentario. */
        estadoPausado = true;
        cancelarAutoOcultarControles();

        const v = $('evVideo');

        if (estadoVideoActivo && v && !v.paused) {
            v.pause();
        }

        try {
            await comentarHistoriaMensajes(estadoId);
        } finally {
            estadoPausado = false;

            if (estadoVideoActivo && !estadoVideoPausadoPorUsuario) {
                reproducirVideo();
            }

            sincronizarBotonCentroPlayPausa();
            programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
        }
    });
}

async function comentarHistoriaMensajes(estadoId) {
    if (!estadoId || !user) {
        aviso('Inicia sesión para comentar.', 'warning');
        return;
    }

    const texto = await NeonModal.prompt({
        title: 'Comentar historia',
        message: 'Escribe un comentario de hasta 200 caracteres.',
        placeholder: 'Escribe tu comentario',
        confirmText: 'Enviar',
        cancelText: 'Cancelar',
        maxlength: 200
    });

    if (!texto) return;

    const contenido = texto.trim().slice(0, 200);

    if (!contenido) return;

    try {

        const r = await db.rpc(
            'estado_enviar_comentario',
            {
                p_estado_id: estadoId,
                p_texto: contenido
            }
        );

        if (r.error) throw r.error;

        aviso(
            'Comentario enviado.',
            'success'
        );

    } catch (e) {

        console.error(
            '[Estados] Error comentando:',
            e
        );

        aviso(
            mensajeErrorEstado(e, 'No se pudo enviar el comentario.'),
            'error'
        );
    }
}

/* ================================================================
   ELIMINAR HISTORIA (dueño)
================================================================ */

function validarPropiedadHistoria(estadoId) {
    if (!user || !estadoId) return null;

    return estadosCache.find(e =>
        String(e.id) === String(estadoId) &&
        String(e.usuario_id) === String(user.id)
    ) || null;
}

function instalarAccionEliminarEstado() {
    const btn = $('evEliminar');

    if (!btn || estadoAccionesListas) return;

    estadoAccionesListas = true;

    btn.addEventListener('click', async e => {

        e.preventDefault();
        e.stopPropagation();

        if (estadoEliminando) return;

        const estadoId = btn.dataset.estadoId;

        if (!estadoId) {
            aviso(
                'No se pudo identificar la historia.',
                'error'
            );
            return;
        }

        await eliminarHistoriaMensajes(estadoId);
    });
}

async function eliminarHistoriaMensajes(estadoId) {

    if (!estadoId || !user) {
        aviso(
            'Inicia sesión para eliminar una historia.',
            'warning'
        );
        return;
    }

    if (estadoEliminando) return;

    const estado = validarPropiedadHistoria(estadoId);

    if (!estado) {
        aviso(
            'Solo puedes eliminar tus propias historias.',
            'error'
        );
        return;
    }

    if (
        typeof NeonModal === 'undefined' ||
        !NeonModal ||
        typeof NeonModal.confirm !== 'function'
    ) {
        aviso(
            'No está disponible la confirmación de eliminación.',
            'error'
        );
        return;
    }

    estadoEliminando = true;
    estadoEliminandoId = estadoId;
    cancelarAutoOcultarControles();
    aplicarVisibilidadControlesInferiores(true);

    const btn = $('evEliminar');

    if (btn) {
        btn.disabled = true;
        btn.classList.add('is-loading');
    }

    try {

        const ok = await NeonModal.confirm({
            title: 'Eliminar historia',
            message: 'Esta historia dejará de estar disponible para todos.',
            confirmText: 'Eliminar',
            cancelText: 'Cancelar',
            danger: true
        });

        if (!ok) {
            programarAutoOcultarControles(ESTADOS_AUTO_HIDE_MS);
            return;
        }

        /* count: 'exact' confirma el borrado por número de filas, sin
           depender de leer la fila de vuelta. */
        const r = await db.from('estados')
            .delete({ count: 'exact' })
            .eq('id', estadoId)
            .eq('usuario_id', user.id);

        if (r.error) throw r.error;

        if (!r.count) {
            throw new Error(
                'La historia ya no existe o no se pudo eliminar. Actualiza la pantalla.'
            );
        }

        const urlArchivo = estadoURL(estado);

        const storageEliminado =
            await borrarArchivoStorage(urlArchivo);

        if (window.__estadosVistosIds) {
            window.__estadosVistosIds.delete(estadoId);
        }

        const indiceEliminado = estadosCache.findIndex(
            e => String(e.id) === String(estadoId)
        );

        estadosCache = estadosCache.filter(
            e => String(e.id) !== String(estadoId)
        );

        if (storageEliminado) {
            aviso(
                'Historia eliminada correctamente.',
                'success'
            );
        } else {
            aviso(
                'Historia eliminada. No se pudo limpiar el archivo de almacenamiento.',
                'warning'
            );
        }

        if (
            estadoActualUserId !== null &&
            normalizarIdEstado(estadoActualUserId) ===
            normalizarIdEstado(user.id)
        ) {

            const restantes = estadosDe(user.id);

            if (!restantes.length) {

                forzarCierreVisor();

            } else {

                if (indiceEliminado !== -1 &&
                    indiceEliminado <= estadoActualIndex) {

                    estadoActualIndex--;
                }

                if (estadoActualIndex < 0) {
                    estadoActualIndex = 0;
                }

                if (estadoActualIndex >= restantes.length) {
                    estadoActualIndex = restantes.length - 1;
                }

                mostrarEstadoActual();
            }
        }

        /* Una sola recarga de la rueda, sin bloquear la vista. */
        cargarEstados().catch(() => {});

    } catch (e) {

        console.error(
            '[Estados] Error eliminando historia:',
            e
        );

        aviso(
            mensajeErrorEstado(e, 'No se pudo eliminar la historia.'),
            'error'
        );

    } finally {

        estadoEliminando = false;
        estadoEliminandoId = null;

        const boton = $('evEliminar');

        if (boton) {
            boton.disabled = false;
            boton.classList.remove('is-loading');
        }
    }
}

/* ================================================================
   PUBLICAR: SELECCIÓN
================================================================ */

function limpiarArchivosSeleccion() {
    estadoArchivos.forEach(a => {
        try {
            URL.revokeObjectURL(a.url);
        } catch (e) {}
    });

    estadoArchivos = [];
}

function abrirModalEstado() {
    if (estadoPublicando) return;

    limpiarArchivosSeleccion();

    const input = $('estadoFileInput');

    if (input) {
        input.value = '';
        input.multiple = true;
        input.accept = ESTADOS_ACCEPT;
    }

    const cap = $('estadoCaption');

    if (cap) {
        cap.value = '';
    }

    pintarPreview();

    const m = $('estadoUploadModal');

    if (m) {
        m.classList.add('show');
    }
}

function cerrarModalEstado() {
    if (estadoPublicando) return;

    const m = $('estadoUploadModal');

    if (m) {
        m.classList.remove('show');
    }

    limpiarArchivosSeleccion();

    pintarPreview();
}

function seleccionarArchivoEstado() {
    if (estadoPublicando) return;

    const input = $('estadoFileInput');

    if (input) {
        input.click();
    }
}

function duracionVideo(file) {
    return new Promise((resolve, reject) => {

        const url = URL.createObjectURL(file);

        const v = document.createElement('video');

        v.preload = 'metadata';
        v.muted = true;

        v.onloadedmetadata = () => {

            const d = v.duration;

            URL.revokeObjectURL(url);

            if (!isFinite(d) || d <= 0) {
                reject(
                    new Error(
                        'No se pudo leer la duración del video.'
                    )
                );
            } else {
                resolve(d);
            }
        };

        v.onerror = () => {

            URL.revokeObjectURL(url);

            reject(
                new Error(
                    'No se pudo leer el video.'
                )
            );
        };

        v.src = url;
    });
}

function contarArchivos(tipo) {
    return estadoArchivos.filter(
        a => a.tipo === tipo
    ).length;
}

async function previewEstado(event) {
    const input = (event && event.target) ||
        $('estadoFileInput');

    if (!input || estadoPublicando) return;

    const nuevos = Array.from(input.files || []);

    input.value = '';

    if (!nuevos.length) return;

    let videos = contarArchivos('video');
    let imagenes = contarArchivos('imagen');

    for (const file of nuevos) {

        const tipo = ESTADOS_MIME_VIDEO.includes(file.type)
            ? 'video'
            : (
                ESTADOS_MIME_IMAGEN.includes(file.type)
                    ? 'imagen'
                    : null
            );

        if (!tipo) {
            aviso(
                'Formato no compatible: ' + file.name,
                'error'
            );
            continue;
        }

        if (
            tipo === 'video' &&
            file.size > ESTADOS_LIMITE.videoMB * 1048576
        ) {
            aviso(
                'Cada video puede pesar máximo ' +
                ESTADOS_LIMITE.videoMB +
                ' MB.',
                'error'
            );
            continue;
        }

        if (
            tipo === 'imagen' &&
            file.size > ESTADOS_LIMITE.imagenMB * 1048576
        ) {
            aviso(
                'Cada imagen puede pesar máximo ' +
                ESTADOS_LIMITE.imagenMB +
                ' MB.',
                'error'
            );
            continue;
        }

        if (
            tipo === 'video' &&
            videos >= ESTADOS_LIMITE.videos
        ) {
            aviso(
                'Puedes tener máximo ' +
                ESTADOS_LIMITE.videos +
                ' videos activos.',
                'error'
            );
            continue;
        }

        if (
            tipo === 'imagen' &&
            imagenes >= ESTADOS_LIMITE.imagenes
        ) {
            aviso(
                'Puedes tener máximo ' +
                ESTADOS_LIMITE.imagenes +
                ' fotos activas.',
                'error'
            );
            continue;
        }

        let duracion = 0;

        if (tipo === 'video') {

            try {
                duracion = await duracionVideo(file);

            } catch (e) {

                aviso(e.message, 'error');

                continue;
            }

            if (duracion > ESTADOS_LIMITE.videoSeg) {

                aviso(
                    'Cada video puede durar máximo ' +
                    ESTADOS_LIMITE.videoSeg +
                    ' segundos.',
                    'error'
                );

                continue;
            }

            videos++;

        } else {

            imagenes++;
        }

        estadoArchivos.push({
            file: file,
            tipo: tipo,
            duracion: duracion,
            url: URL.createObjectURL(file),
            publicado: false
        });
    }

    pintarPreview();
}

function quitarArchivoSeleccion(indice) {
    if (estadoPublicando) return;

    const a = estadoArchivos[indice];

    if (a) {
        try {
            URL.revokeObjectURL(a.url);
        } catch (e) {}
    }

    estadoArchivos.splice(indice, 1);

    pintarPreview();
}

function pintarPreview() {
    const wrap = $('estadoPreviewWrap');
    const lista = $('estadoPreviewLista');
    const cont = $('estadoPreviewContador');

    if (wrap) {
        wrap.classList.toggle(
            'hidden',
            estadoArchivos.length === 0
        );
    }

    if (lista) {

        lista.innerHTML = '';

        estadoArchivos.forEach((a, i) => {

            const card = document.createElement('div');

            card.className = 'estado-preview-item';

            const media = a.tipo === 'video'
                ? document.createElement('video')
                : document.createElement('img');

            media.src = a.url;

            if (a.tipo === 'video') {

                media.muted = true;
                media.playsInline = true;
                media.preload = 'metadata';

            } else {

                media.alt = '';
            }

            card.appendChild(media);

            const num = document.createElement('span');

            num.className = 'estado-preview-numero';

            num.textContent =
                (i + 1) +
                ' / ' +
                estadoArchivos.length;

            card.appendChild(num);

            const quitar = document.createElement('button');

            quitar.type = 'button';
            quitar.className = 'estado-preview-quitar';

            quitar.setAttribute(
                'aria-label',
                'Quitar archivo'
            );

            quitar.textContent = '×';

            quitar.addEventListener('click', () => {
                quitarArchivoSeleccion(i);
            });

            card.appendChild(quitar);

            const info = document.createElement('span');

            info.className = 'estado-preview-info';

            info.textContent = a.tipo === 'video'
                ? 'Video · ' + formatoTiempo(a.duracion)
                : 'Foto';

            card.appendChild(info);

            lista.appendChild(card);
        });
    }

    if (cont) {

        cont.textContent =
            contarArchivos('video') +
            '/' +
            ESTADOS_LIMITE.videos +
            ' videos · ' +
            contarArchivos('imagen') +
            '/' +
            ESTADOS_LIMITE.imagenes +
            ' fotos';
    }

    pintarBotonPublicar(false);
}

function pintarBotonPublicar(enProceso) {
    const btn = $('btnPublicarEstado');

    if (!btn) return;

    btn.disabled =
        enProceso ||
        estadoArchivos.length === 0;

    btn.classList.toggle(
        'is-loading',
        enProceso
    );

    btn.textContent = enProceso
        ? 'Publicando…'
        : 'Publicar historia';
}

function pintarProgresoPublicacion(p) {
    const barra = $('estadoProgresoPublicacion');

    if (barra && barra.firstElementChild) {

        barra.firstElementChild.style.width =
            Math.max(0, Math.min(100, p)) + '%';
    }
}

/* ================================================================
   PUBLICAR: ENVÍO
================================================================ */

async function consultarCuotas() {
    const r = await db.from('estados')
        .select('id, media_tipo, media_url, imagen_url')
        .eq('usuario_id', user.id)
        .eq('origen', 'mensajes')
        .gt('expires_at', new Date().toISOString());

    if (r.error) throw r.error;

    const activos = r.data || [];

    const videos = activos.filter(
        estadoEsVideo
    ).length;

    return {
        videos: videos,
        imagenes: activos.length - videos
    };
}

async function publicarUno(a, caption) {
    const sub = await subirViaBackend(
        a.file,
        ESTADOS_BUCKET,
        a.tipo
    );

    if (!sub || !sub.url) {
        throw new Error(
            'El almacenamiento no devolvió la URL del archivo.'
        );
    }

    const duracion = a.tipo === 'video'
        ? Math.max(
            1,
            Math.min(
                ESTADOS_LIMITE.videoSeg,
                Math.ceil(a.duracion)
            )
        )
        : ESTADOS_LIMITE.imagenSeg;

    const ins = await db.from('estados').insert({
        usuario_id: user.id,
        imagen_url: sub.url,
        media_url: sub.url,
        media_tipo: a.tipo,
        duracion_segundos: duracion,
        caption: caption,
        origen: 'mensajes',
        expires_at: estadoFechaExpiracion()
    });

    if (ins.error) {

        await borrarArchivoStorage(sub.url);

        throw ins.error;
    }

    a.publicado = true;
}

async function publicarEstado() {
    if (estadoPublicando) return;

    if (!estadoArchivos.length) {

        aviso(
            'Selecciona al menos una foto o video.',
            'warning'
        );

        return;
    }

    if (!await auth()) return;

    estadoPublicando = true;

    pintarBotonPublicar(true);

    pintarProgresoPublicacion(0);

    const capInput = $('estadoCaption');

    const caption = capInput
        ? (capInput.value || '').trim().slice(0, 200) || null
        : null;

    const lote = estadoArchivos.slice();

    const fallidos = [];

    let ok = 0;

    try {

        const cuota = await consultarCuotas();

        const nuevosVideos = lote.filter(
            a => a.tipo === 'video'
        ).length;

        const nuevasFotos = lote.length - nuevosVideos;

        if (
            cuota.videos + nuevosVideos >
            ESTADOS_LIMITE.videos
        ) {
            throw new Error(
                'Ya tienes ' +
                cuota.videos +
                ' videos activos. El máximo es ' +
                ESTADOS_LIMITE.videos +
                '.'
            );
        }

        if (
            cuota.imagenes + nuevasFotos >
            ESTADOS_LIMITE.imagenes
        ) {
            throw new Error(
                'Ya tienes ' +
                cuota.imagenes +
                ' fotos activas. El máximo es ' +
                ESTADOS_LIMITE.imagenes +
                '.'
            );
        }

        for (let i = 0; i < lote.length; i++) {

            try {

                await publicarUno(
                    lote[i],
                    caption
                );

                ok++;

            } catch (e) {

                console.error(
                    '[Estados] Error publicando archivo ' +
                    (i + 1) +
                    ':',
                    e
                );

                fallidos.push(lote[i].file.name);
            }

            pintarProgresoPublicacion(
                (i + 1) / lote.length * 100
            );
        }

        if (ok === lote.length) {

            aviso(
                'Historias publicadas.',
                'success'
            );

        } else if (ok > 0) {

            aviso(
                ok +
                ' de ' +
                lote.length +
                ' historias publicadas.',
                'warning'
            );
        }

        if (fallidos.length) {

            aviso(
                'No se pudieron publicar ' +
                fallidos.length +
                ' archivo(s).',
                'error'
            );
        }

    } catch (e) {

        console.error(
            '[Estados] Error general de publicación:',
            e
        );

        aviso(
            e.message ||
            'No se pudieron publicar las historias.',
            'error'
        );

    } finally {

        estadoArchivos = estadoArchivos.filter(a => {

            if (a.publicado) {

                try {
                    URL.revokeObjectURL(a.url);
                } catch (e) {}

                return false;
            }

            return true;
        });

        estadoPublicando = false;

        pintarBotonPublicar(false);

        pintarPreview();

        if (ok > 0) {

            if (!estadoArchivos.length) {
                cerrarModalEstado();
            }

            await cargarEstados();
        }
    }
}

/* ================================================================
   INICIALIZACIÓN
================================================================ */

function inicializarEstados() {

    instalarGestos();

    instalarControlesVideo();

    instalarAccionEliminarEstado();

    instalarAccionComentarEstado();

    document.addEventListener(
        'visibilitychange',
        () => {

            if (document.hidden) {

                const v = $('evVideo');

                if (
                    estadoVideoActivo &&
                    v &&
                    !v.paused
                ) {
                    v.pause();
                }
            }
        }
    );
}

function reinicializarEstados() {

    instalarGestos();

    instalarControlesVideo();

    instalarAccionEliminarEstado();

    instalarAccionComentarEstado();
}

if (document.readyState === 'loading') {

    document.addEventListener(
        'DOMContentLoaded',
        inicializarEstados,
        { once: true }
    );

} else {

    inicializarEstados();
}

// ================================================================
// FIN · MENSAJES · ESTADOS v4.8.1
// ================================================================
