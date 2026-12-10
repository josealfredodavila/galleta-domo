// ================================================================
// PERFIL · PUBLICACIONES
// v19 — los errores de subida muestran el mensaje para la persona
//        (campo "mensaje" del servidor) en lugar del código interno.
// Ruta: backend/public/features/perfil/js/perfil-publicaciones.js
//
// CAMBIOS v19:
//  - subirArchivoConModeracion: usa data.mensaje cuando existe. Antes
//    mostraba códigos como "cuota_excedida" o "cuota_en_curso".
//  - Resto igual a v18.
//
// CAMBIOS v18 (se conservan):
//  - Eliminar publicación: modal propio en lugar de confirm().
//  - Cada tarjeta guarda data-owner-id (usado por el menú de acciones).
//
// CAMBIOS v17 (se conservan):
//  - Memoria: al re-renderizar el feed se desconecta el observer,
//    se destruyen los controles de video y se libera el src de los
//    videos retirados. Las URLs temporales de vista previa también
//    se revocan al ocultar la página.
//  - Video: solo reproduce automáticamente el video más visible;
//    pausa los que salen de pantalla y al ocultar la pestaña;
//    recuerda si el usuario pausó a mano (no lo reanuda solo);
//    respeta "ahorro de datos" y la preferencia de autoplay.
//  - Carga: skeleton mientras se descarga el feed, estado de error
//    con botón "Reintentar" y reintento automático al volver la red.
//  - Publicar: progreso de subida en el botón, aviso si no hay red,
//    mensajes de error claros y aviso al cerrar la página mientras
//    se sube un archivo.
//  - Historial: si el visor se cierra con su propio botón, se limpia
//    la entrada de historial para evitar un "atrás" muerto.
//  - Accesibilidad: imágenes del feed abribles con teclado.
//  - Ruta del perfil público alineada con el resto del ecosistema
//    (/features/perfil-publico/perfil-publico.html).
//
// MARCA DE AGUA: este archivo NO crea ni estiliza ninguna marca de
// agua. El contenido multimedia se monta en .pub-media-container
// (img / video). Si la marca se superpone, la define el CSS global
// o el visor (VisorMediaGlobal) o VideoControlGlobal.
// ================================================================

window.listaMultimediaPerfil = [];

var PUB_RUTA_PERFIL_PUBLICO = '/features/perfil-publico/perfil-publico.html';
var PUB_RUTA_PERFIL_PROPIO = '/features/perfil/perfil.html';

// Tiempo máximo de una subida (10 minutos).
var PUB_TIMEOUT_SUBIDA_MS = 10 * 60 * 1000;

if (typeof window.archivosSeleccionados === 'undefined') {
    window.archivosSeleccionados = { imagen: null, video: null };
}

var archivosSeleccionados = window.archivosSeleccionados;

var pubPreviewObjectUrls = {};

// Candado contra dobles envíos concurrentes de publicaciones.
var pubPublicandoEnCurso = false;

// Indica que la última carga del feed falló (para reintentar al volver la red).
var pubUltimaCargaFallida = false;

// Control unificado: se monta sobre cada video del perfil.
var pubControlesVideo = new WeakMap();

// Lista de controles activos, para poder destruirlos al re-renderizar.
var pubControlesActivos = [];

// ================================================================
// ESTILOS MÍNIMOS (skeleton, botón Reintentar y modal de confirmación)
// ================================================================

function pubInstalarEstilos() {
    if (document.getElementById('pub-ux-css')) return;

    var style = document.createElement('style');
    style.id = 'pub-ux-css';
    style.textContent =
        '.pub-skel{padding:14px 0;}' +
        '.pub-skel-head{display:flex;align-items:center;gap:10px;margin-bottom:10px;}' +
        '.pub-skel-avatar,.pub-skel-linea,.pub-skel-bloque{display:block;' +
            'background:var(--line,rgba(128,128,128,.18));border-radius:8px;' +
            'animation:pubSkelPulso 1.4s ease-in-out infinite;}' +
        '.pub-skel-avatar{width:40px;height:40px;border-radius:50%;}' +
        '.pub-skel-l1{width:38%;height:12px;}' +
        '.pub-skel-l2{width:80%;height:12px;margin-bottom:10px;}' +
        '.pub-skel-bloque{width:100%;height:160px;border-radius:14px;}' +
        '@keyframes pubSkelPulso{0%,100%{opacity:.5;}50%{opacity:1;}}' +
        '.pub-reintentar{margin-top:12px;padding:8px 18px;border-radius:999px;' +
            'background:transparent;color:inherit;cursor:pointer;font:inherit;' +
            'border:1px solid var(--line-strong,rgba(128,128,128,.4));}' +
        '.pub-reintentar:focus-visible{outline:2px solid var(--focus,currentColor);outline-offset:2px;}' +
        '.pub-modal-fondo{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.6);' +
            'display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;}' +
        '.pub-modal{width:100%;max-width:320px;background:#0b1410;border:1px solid rgba(0,229,255,.3);' +
            'border-radius:16px;padding:20px;box-shadow:0 12px 40px rgba(0,0,0,.6);box-sizing:border-box;}' +
        '.pub-modal-texto{margin:0 0 18px;font-size:.95rem;line-height:1.45;color:#f0f4f8;}' +
        '.pub-modal-acciones{display:flex;gap:10px;justify-content:flex-end;}' +
        '.pub-modal-btn{padding:9px 16px;border-radius:10px;font:inherit;font-size:.85rem;font-weight:700;' +
            'cursor:pointer;border:1px solid transparent;}' +
        '.pub-modal-btn.cancelar{background:transparent;border-color:rgba(255,255,255,.18);color:#c0d8e8;}' +
        '.pub-modal-btn.aceptar{background:rgba(0,229,255,.15);border-color:rgba(0,229,255,.55);color:#00e5ff;}' +
        '.pub-modal-btn.peligro{background:rgba(255,51,102,.15);border-color:rgba(255,51,102,.55);color:#ff3366;}' +
        '@media (prefers-reduced-motion:reduce){' +
            '.pub-skel-avatar,.pub-skel-linea,.pub-skel-bloque{animation:none;}' +
        '}';

    (document.head || document.documentElement).appendChild(style);
}

pubInstalarEstilos();

function pubHtmlSkeleton() {
    var html = '';

    for (var i = 0; i < 2; i++) {
        html +=
            '<div class="pub-skel" aria-hidden="true">' +
                '<div class="pub-skel-head">' +
                    '<span class="pub-skel-avatar"></span>' +
                    '<span class="pub-skel-linea pub-skel-l1"></span>' +
                '</div>' +
                '<span class="pub-skel-linea pub-skel-l2"></span>' +
                '<span class="pub-skel-bloque"></span>' +
            '</div>';
    }

    return html;
}

// ================================================================
// MODAL DE CONFIRMACIÓN PROPIO (reemplaza confirm() nativo)
// ================================================================

function pubConfirmarModal(texto, opciones) {
    opciones = opciones || {};

    return new Promise(function (resolve) {
        var fondo = document.createElement('div');
        fondo.className = 'pub-modal-fondo';
        fondo.setAttribute('role', 'dialog');
        fondo.setAttribute('aria-modal', 'true');

        var caja = document.createElement('div');
        caja.className = 'pub-modal';

        var p = document.createElement('p');
        p.className = 'pub-modal-texto';
        p.textContent = texto;

        var acciones = document.createElement('div');
        acciones.className = 'pub-modal-acciones';

        var cancelar = document.createElement('button');
        cancelar.type = 'button';
        cancelar.className = 'pub-modal-btn cancelar';
        cancelar.textContent = opciones.textoCancelar || 'Cancelar';

        var aceptar = document.createElement('button');
        aceptar.type = 'button';
        aceptar.className = 'pub-modal-btn ' + (opciones.peligro ? 'peligro' : 'aceptar');
        aceptar.textContent = opciones.textoOk || 'Aceptar';

        acciones.appendChild(cancelar);
        acciones.appendChild(aceptar);
        caja.appendChild(p);
        caja.appendChild(acciones);
        fondo.appendChild(caja);
        document.body.appendChild(fondo);

        function cerrar(valor) {
            document.removeEventListener('keydown', onTecla);
            fondo.remove();
            resolve(valor);
        }

        function onTecla(e) {
            if (e.key === 'Escape') cerrar(false);
        }

        cancelar.addEventListener('click', function () { cerrar(false); });
        aceptar.addEventListener('click', function () { cerrar(true); });
        fondo.addEventListener('click', function (e) {
            if (e.target === fondo) cerrar(false);
        });
        document.addEventListener('keydown', onTecla);

        aceptar.focus();
    });
}

// ================================================================
// UTILIDADES DE ALMACENAMIENTO / TOAST SEGUROS
// ================================================================

function pubPrefAutoReproducir() {
    try {
        var valor = localStorage.getItem('contenido_auto_reproducir');
        return valor === null ? 'true' : String(valor);
    } catch (e) {
        return 'true';
    }
}

// Autoplay permitido: preferencia del usuario y sin "ahorro de datos".
function pubAutoplayPermitido() {
    if (pubPrefAutoReproducir() === 'false') return false;

    try {
        var con = navigator.connection;
        if (con && con.saveData) return false;
    } catch (e) {}

    return true;
}

function pubToastSeguro(mensaje, tipo, duracion) {
    try {
        if (typeof window.showToast === 'function') {
            if (typeof duracion === 'number') {
                window.showToast(mensaje, tipo || 'info', duracion);
            } else {
                window.showToast(mensaje, tipo || 'info');
            }
        }
    } catch (e) {
        // Silencioso: el toast es cosmético.
    }
}

// ================================================================
// UTILIDADES
// ================================================================

function pubEscapeHtml(valor) {
    if (typeof window.escapeHtmlPerfil === 'function') {
        return window.escapeHtmlPerfil(valor);
    }

    return String(valor == null ? '' : valor).replace(/[&<>"']/g, function (c) {
        return {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[c];
    });
}

function pubEsUrlSegura(url) {
    if (typeof url !== 'string' || !url || url.length > 2000) return false;

    try {
        var parsed = new URL(url);
        return parsed.protocol === 'https:' && Boolean(parsed.hostname);
    } catch (e) {
        return false;
    }
}

function pubCrearAvatar(nombre, url) {
    var avatar = document.createElement('div');
    avatar.className = 'avatar-placeholder';
    avatar.textContent = String(nombre || '?').trim().charAt(0).toUpperCase() || '?';

    if (url && pubEsUrlSegura(url)) {
        var imagen = document.createElement('img');
        imagen.src = url;
        imagen.alt = '';
        imagen.loading = 'lazy';
        imagen.decoding = 'async';
        imagen.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;';

        imagen.onerror = function () {
            if (imagen.parentNode) imagen.parentNode.removeChild(imagen);
        };

        avatar.textContent = '';
        avatar.appendChild(imagen);
    }

    return avatar;
}

function pubCodigoIdioma() {
    try {
        if (typeof window.obtenerCodigoIdiomaActual === 'function') {
            return window.obtenerCodigoIdiomaActual();
        }
    } catch (e) {}

    return 'es-MX';
}

function pubUrlPerfilAutor(handle, usuarioId, miId) {
    if (miId && usuarioId && String(usuarioId) === String(miId)) {
        return PUB_RUTA_PERFIL_PROPIO;
    }

    var h = String(handle || '').trim();

    if (!/^[A-Za-z0-9_]{1,40}$/.test(h)) return null;

    return PUB_RUTA_PERFIL_PUBLICO + '?u=' + encodeURIComponent(h);
}

// Espera (máx. maxMs) a que exista el cliente de Supabase compartido.
function pubObtenerCliente(maxMs) {
    return new Promise(function (resolve) {
        if (window.supabaseClient) {
            resolve(window.supabaseClient);
            return;
        }

        var espera = 0;

        var timer = setInterval(function () {
            espera += 100;

            if (window.supabaseClient) {
                clearInterval(timer);
                resolve(window.supabaseClient);
            } else if (espera >= (maxMs || 3000)) {
                clearInterval(timer);
                resolve(null);
            }
        }, 100);
    });
}

// Mensaje de error claro para el usuario.
function pubMensajeError(error, porDefecto) {
    if (esErrorModeracionPerfil(error)) return 'Contenido no permitido';

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return 'Sin conexión. Revisa tu internet e inténtalo de nuevo.';
    }

    var msg = error && error.message ? String(error.message) : '';

    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
        return 'No se pudo conectar con el servidor. Inténtalo de nuevo.';
    }

    if (error && error.status === 401) {
        return 'Tu sesión expiró. Vuelve a iniciar sesión.';
    }

    return msg || porDefecto;
}

// ================================================================
// BACK SEGURO (history / popstate)
// ================================================================

var pubCapasHistorial = [];
var pubHistorialListenerActivo = false;
var pubConsumiendoHistorial = false;

function pubHistorialDisponible() {
    try {
        return Boolean(window.history && typeof window.history.pushState === 'function');
    } catch (e) {
        return false;
    }
}

function pubRegistrarCapaHistorial(tipo, cerrarFn) {
    if (!pubHistorialDisponible()) return null;

    var capa = {
        tipo: tipo,
        cerrar: typeof cerrarFn === 'function' ? cerrarFn : function () {},
        t: Date.now()
    };

    pubCapasHistorial.push(capa);

    try {
        window.history.pushState(
            { csarielCapa: tipo, csarielId: pubCapasHistorial.length },
            ''
        );
    } catch (e) {
        pubCapasHistorial.pop();
        return null;
    }

    if (!pubHistorialListenerActivo) {
        pubHistorialListenerActivo = true;

        try {
            window.addEventListener('popstate', pubManejarPopstate);
        } catch (e) {}
    }

    return capa;
}

function pubQuitarCapaHistorial(capa) {
    if (!capa) return;

    var idx = pubCapasHistorial.indexOf(capa);

    if (idx !== -1) {
        pubCapasHistorial.splice(idx, 1);
    }
}

// Quita todas las capas de un tipo. Devuelve true si había alguna.
function pubLimpiarCapasPorTipo(tipo) {
    var habia = false;

    for (var i = pubCapasHistorial.length - 1; i >= 0; i--) {
        if (pubCapasHistorial[i].tipo === tipo) {
            pubCapasHistorial.splice(i, 1);
            habia = true;
        }
    }

    return habia;
}

function pubHayCapaActiva() {
    return pubCapasHistorial.length > 0;
}

// Consume la entrada de historial que se agregó al abrir el visor,
// solo si la entrada actual es una de las nuestras.
function pubConsumirEntradaHistorial() {
    if (!pubHistorialDisponible()) return;

    try {
        var estado = window.history.state;

        if (estado && estado.csarielCapa) {
            pubConsumiendoHistorial = true;

            setTimeout(function () {
                pubConsumiendoHistorial = false;
            }, 600);

            window.history.back();
        }
    } catch (e) {
        pubConsumiendoHistorial = false;
    }
}

function pubManejarPopstate() {
    // El "atrás" lo provocamos nosotros al limpiar una capa: se ignora.
    if (pubConsumiendoHistorial) {
        pubConsumiendoHistorial = false;
        return;
    }

    if (!pubHayCapaActiva()) {
        return;
    }

    var capa = pubCapasHistorial.pop();

    try {
        capa.cerrar();
    } catch (e) {}

    if (pubHistorialDisponible() && pubCapasHistorial.length > 0) {
        try {
            window.history.pushState(
                { csarielCapa: 'cojin', csarielId: pubCapasHistorial.length },
                ''
            );
        } catch (e) {}
    }
}

// ================================================================
// CONTROL UNIFICADO DE VIDEO (VideoControlGlobal)
// ================================================================

function pubMontarControl(videoEl, contenedor) {
    if (!videoEl || !contenedor) return;
    if (!window.VideoControlGlobal || typeof window.VideoControlGlobal.montar !== 'function') return;

    var previo = pubControlesVideo.get(videoEl);
    if (previo && typeof previo.destruir === 'function') previo.destruir();

    var ctrl = window.VideoControlGlobal.montar(videoEl, {
        contenedor: contenedor
    });

    pubControlesVideo.set(videoEl, ctrl);

    if (ctrl) pubControlesActivos.push(ctrl);
}

// ================================================================
// MOTOR DE REPRODUCCIÓN
// ================================================================

var pubMotorVideo = {
    videoActivo: null,
    velocidadRecordada: 1
};

// Distingue pausas hechas por el sistema (scroll, visor, pestaña oculta)
// de pausas hechas por la persona (para no reanudar lo que ella pausó).
var pubVideosPausadosPorSistema = new WeakSet();
var pubVideosPausadosPorUsuario = new WeakSet();

// Proporción visible de cada video del feed (video -> 0..1).
var pubRatiosVideo = new Map();

function pubEsVideoDelVisor(video) {
    return Boolean(window.VisorMediaGlobal && typeof window.VisorMediaGlobal.contieneVideo === 'function' && window.VisorMediaGlobal.contieneVideo(video));
}

function pubEsVideoFlotante(video) {
    return Boolean(video && document.pictureInPictureElement === video);
}

function pubVisorEstaAbierto() {
    return Boolean(window.VisorMediaGlobal && typeof window.VisorMediaGlobal.estaAbierto === 'function' && window.VisorMediaGlobal.estaAbierto());
}

function pubReproducirVideo(video) {
    if (!video || !video.isConnected) return;

    var resultado = video.play();

    if (resultado && typeof resultado.catch === 'function') {
        resultado.catch(function (error) {
            if (error && error.name !== 'AbortError' && error.name !== 'NotAllowedError') {
                console.warn('No se pudo reproducir el vídeo:', error);
            }
        });
    }
}

// Pausa un video marcándolo como pausa del sistema.
function pubPausarSistema(video) {
    if (!video || video.paused) return;

    pubVideosPausadosPorSistema.add(video);

    try {
        video.pause();
    } catch (e) {}
}

function pubLimpiarVideoActivo(video) {
    if (!video) return;

    if (pubMotorVideo.videoActivo === video) {
        pubMotorVideo.videoActivo = null;
    }
}

function pubPausarOtrosVideos(videoActual) {
    var anterior = pubMotorVideo.videoActivo;

    if (!anterior || anterior === videoActual) return;

    if (!anterior.isConnected) {
        pubLimpiarVideoActivo(anterior);
        return;
    }

    if (pubEsVideoDelVisor(anterior) || pubEsVideoFlotante(anterior)) return;

    pubPausarSistema(anterior);
}

function pubPausarTodosLosVideosDelFeed(excepto) {
    try {
        var videos = document.querySelectorAll('#misPublicacionesList video');

        for (var i = 0; i < videos.length; i++) {
            var v = videos[i];

            if (!v || v === excepto) continue;
            if (!v.isConnected) continue;
            if (pubEsVideoDelVisor(v)) continue;
            if (pubEsVideoFlotante(v)) continue;

            pubPausarSistema(v);
        }
    } catch (e) {}

    pubMotorVideo.videoActivo = null;
}

// Decide qué video del feed debe reproducirse: el más visible (>= 50 %).
// Los que salen de pantalla (< 25 %) se pausan.
function pubEvaluarVideosFeed() {
    if (document.hidden || pubVisorEstaAbierto()) return;

    var autoplay = pubAutoplayPermitido();
    var mejor = null;
    var mejorRatio = 0;
    var obsoletos = [];

    pubRatiosVideo.forEach(function (ratio, video) {
        if (!video.isConnected) {
            obsoletos.push(video);
            return;
        }

        if (pubEsVideoDelVisor(video) || pubEsVideoFlotante(video)) return;

        if (ratio < 0.25) {
            pubPausarSistema(video);
            return;
        }

        if (
            autoplay &&
            ratio >= 0.5 &&
            ratio > mejorRatio &&
            !pubVideosPausadosPorUsuario.has(video)
        ) {
            mejor = video;
            mejorRatio = ratio;
        }
    });

    obsoletos.forEach(function (v) {
        pubRatiosVideo.delete(v);
        pubLimpiarVideoActivo(v);
    });

    if (mejor && mejor.paused) {
        mejor.muted = true;
        pubReproducirVideo(mejor);
    }
}

// Libera todo lo asociado a los videos y controles del feed actual.
function pubLimpiarFeed(container) {
    if (videoObserverPerfil) {
        try {
            videoObserverPerfil.disconnect();
        } catch (e) {}
    }

    pubRatiosVideo.clear();

    pubControlesActivos.forEach(function (ctrl) {
        try {
            if (ctrl && typeof ctrl.destruir === 'function') ctrl.destruir();
        } catch (e) {}
    });

    pubControlesActivos = [];

    if (container) {
        var videos = container.querySelectorAll('video');

        for (var i = 0; i < videos.length; i++) {
            var v = videos[i];

            if (pubEsVideoDelVisor(v) || pubEsVideoFlotante(v)) continue;

            try {
                v.pause();
                v.removeAttribute('src');
                v.load();
            } catch (e) {}
        }
    }

    pubMotorVideo.videoActivo = null;
}

// ================================================================
// VISOR ÚNICO (VisorMediaGlobal)
// ================================================================

function pubAbrirVisor(indice, postId, esDueno) {
    var lista = Array.isArray(window.listaMultimediaPerfil) ? window.listaMultimediaPerfil : [];

    if (!lista[indice]) return;

    if (!window.VisorMediaGlobal || typeof window.VisorMediaGlobal.abrir !== 'function') {
        pubToastSeguro('El visor no está disponible. Recarga la página.', 'error');
        return;
    }

    // Si quedó una capa huérfana de un visor ya cerrado, se descarta.
    if (!pubVisorEstaAbierto()) {
        pubLimpiarCapasPorTipo('visor');
    }

    pubPausarTodosLosVideosDelFeed(null);

    var capa = pubRegistrarCapaHistorial('visor', function () {
        if (window.VisorMediaGlobal) window.VisorMediaGlobal.cerrar();
    });

    try {
        window.VisorMediaGlobal.abrir({
            items: lista,
            indice: indice,
            playbackRate: pubMotorVideo.velocidadRecordada || 1,
            onEliminar: function (item) {
                eliminarMiPublicacion(item.postId || postId, null);
            },
            onOcultar: function (item) {
                var card = document.querySelector('.publicacion-card[data-id="' + item.postId + '"]');
                if (card) card.remove();
            }
        });
    } catch (error) {
        pubQuitarCapaHistorial(capa);
        if (capa) pubConsumirEntradaHistorial();
        pubToastSeguro('No se pudo abrir el visor', 'error');
    }
}

function pubCerrarVisor() {
    var habia = pubLimpiarCapasPorTipo('visor');

    if (window.VisorMediaGlobal && typeof window.VisorMediaGlobal.cerrar === 'function') {
        window.VisorMediaGlobal.cerrar();
    }

    if (habia) pubConsumirEntradaHistorial();
}

// Si el visor se cierra con su propio botón, se limpia la capa de
// historial y se retoma la reproducción del feed. Se detecta con el
// cambio de clase de <html> que ya aplica apariencia-global.js.
var pubObservadorVisor = null;

function pubSincronizarEstadoVisor() {
    if (pubVisorEstaAbierto()) return;

    var huerfanas = false;

    for (var i = pubCapasHistorial.length - 1; i >= 0; i--) {
        var capa = pubCapasHistorial[i];

        // Margen para no descartar una capa recién abierta.
        if (capa.tipo === 'visor' && (Date.now() - capa.t) > 500) {
            pubCapasHistorial.splice(i, 1);
            huerfanas = true;
        }
    }

    if (huerfanas) pubConsumirEntradaHistorial();

    pubEvaluarVideosFeed();
}

function pubVigilarVisor() {
    if (pubObservadorVisor || typeof MutationObserver === 'undefined') return;

    try {
        pubObservadorVisor = new MutationObserver(pubSincronizarEstadoVisor);

        pubObservadorVisor.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class']
        });
    } catch (e) {
        pubObservadorVisor = null;
    }
}

pubVigilarVisor();

// ================================================================
// MODERACIÓN
// ================================================================

function esErrorModeracionPerfil(error) {
    var msg = '';

    if (error) {
        msg = String(error.message || '') + ' ' + String(error.code || '');
    }

    return msg.indexOf('contenido_no_permitido') !== -1;
}

function htmlAvisoModeracionPerfil() {
    var aviso = document.createElement('div');
    aviso.className = 'perfil-aviso-moderacion';

    var icono = document.createElement('span');
    icono.className = 'perfil-aviso-moderacion-icono';
    icono.textContent = '⚠️';

    var texto = document.createElement('span');
    texto.textContent = 'Este mensaje contiene lenguaje inapropiado. Considera expresarte con respeto.';

    aviso.appendChild(icono);
    aviso.appendChild(texto);

    return aviso;
}

// ================================================================
// SUBIDA DE ARCHIVOS
// ================================================================

// Sube el archivo a /api/media/upload con progreso (onProgress recibe 0..1).
// Mantiene el mismo contrato: resuelve con { ok, url, ... } o rechaza con
// un Error que incluye .status.
// v19: el mensaje de error es el que el servidor envía para la persona
// (campo "mensaje"); si no existe, se usa el texto genérico "error".
function subirArchivoConModeracion(archivo, destino, tipo, token, onProgress) {
    return new Promise(function (resolve, reject) {
        var fd = new FormData();

        fd.append('file', archivo);
        fd.append('destino', destino);
        fd.append('tipo', tipo);

        var xhr = new XMLHttpRequest();

        xhr.open('POST', '/api/media/upload', true);
        xhr.setRequestHeader('Authorization', 'Bearer ' + token);
        xhr.timeout = PUB_TIMEOUT_SUBIDA_MS;

        if (xhr.upload && typeof onProgress === 'function') {
            xhr.upload.onprogress = function (e) {
                if (e.lengthComputable && e.total > 0) {
                    onProgress(e.loaded / e.total);
                }
            };
        }

        xhr.onload = function () {
            var data = null;

            try {
                data = JSON.parse(xhr.responseText || '{}');
            } catch (e) {
                data = {};
            }

            if (xhr.status < 200 || xhr.status >= 300 || !data || !data.ok) {
                var mensajeServidor = (data && data.mensaje) ||
                    (data && data.error && data.error.indexOf('_') === -1 ? data.error : null) ||
                    'No se pudo subir el archivo';

                var error = new Error(mensajeServidor);

                error.status = xhr.status;
                error.codigo = data && data.error ? String(data.error) : '';
                reject(error);
                return;
            }

            if (!data.url || !pubEsUrlSegura(data.url)) {
                reject(new Error('El servidor no devolvió una URL válida para el archivo.'));
                return;
            }

            resolve(data);
        };

        xhr.onerror = function () {
            var error = new Error('No se pudo conectar con el servidor. Inténtalo de nuevo.');
            error.status = 0;
            reject(error);
        };

        xhr.ontimeout = function () {
            var error = new Error('La subida tardó demasiado. Inténtalo de nuevo.');
            error.status = 0;
            reject(error);
        };

        xhr.onabort = function () {
            var error = new Error('La subida fue cancelada.');
            error.status = 0;
            reject(error);
        };

        xhr.send(fd);
    });
}

// ================================================================
// DESCARGAS
// ================================================================

var PUB_MIME_MAP = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/tiff': 'tiff',
    'image/x-icon': 'ico',
    'image/vnd.microsoft.icon': 'ico',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/x-quicktime': 'mov',
    'video/x-m4v': 'm4v',
    'video/ogg': 'ogv',
    'video/x-matroska': 'mkv',
    'video/x-msvideo': 'avi',
    'video/3gpp': '3gp',
    'video/3gpp2': '3g2',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'audio/webm': 'weba',
    'application/pdf': 'pdf',
    'application/zip': 'zip',
    'application/json': 'json',
    'text/plain': 'txt',
    'text/html': 'html',
    'text/css': 'css',
    'application/javascript': 'js'
};

// Extensión tomada de la ruta de una URL (sin parámetros), o ''.
function pubExtensionDeUrl(url) {
    try {
        var ruta = new URL(url).pathname;
        var punto = ruta.lastIndexOf('.');

        if (punto === -1) return '';

        var ext = ruta.substring(punto + 1).toLowerCase();

        return /^[a-z0-9]{1,5}$/.test(ext) ? ext : '';
    } catch (e) {
        return '';
    }
}

async function descargarArchivoForzado(url, nombreOriginal) {
    var blobUrl = null;

    try {
        if (!pubEsUrlSegura(url)) {
            throw new Error('La dirección del archivo no es válida.');
        }

        pubToastSeguro('Preparando descarga...', 'info', 2000);

        var response = await fetch(url);

        if (!response.ok) {
            throw new Error('Error al descargar el archivo');
        }

        var blob = await response.blob();
        var extension = '';

        if (nombreOriginal && nombreOriginal.indexOf('.') !== -1) {
            extension = nombreOriginal.split('.').pop().split('?')[0].toLowerCase();
        } else if (blob.type && PUB_MIME_MAP[blob.type]) {
            extension = PUB_MIME_MAP[blob.type];
        } else {
            extension = pubExtensionDeUrl(url);
        }

        if (!extension) extension = 'file';

        var nombreDescarga = 'descarga_' + Date.now() + '.' + extension;

        blobUrl = URL.createObjectURL(blob);

        var a = document.createElement('a');

        a.href = blobUrl;
        a.download = nombreDescarga;
        a.style.display = 'none';

        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        pubToastSeguro('Descarga iniciada', 'success', 2000);

    } catch (error) {
        pubToastSeguro('Error al descargar el archivo', 'error');
    } finally {
        if (blobUrl) {
            setTimeout(function () {
                try {
                    URL.revokeObjectURL(blobUrl);
                } catch (e) {}
            }, 1000);
        }
    }
}

// ================================================================
// HASHTAGS
// ================================================================

function insertarHashtagPerfil() {
    var input = document.getElementById('inputNuevaPublicacion');

    if (!input) return;

    var start = input.selectionStart || 0;
    var end = input.selectionEnd || 0;
    var texto = input.value;

    input.value = texto.substring(0, start) + '#' + texto.substring(end);

    input.focus();
    input.selectionStart = start + 1;
    input.selectionEnd = start + 1;
}

// ================================================================
// SELECCIÓN DE ARCHIVOS
// ================================================================

function seleccionarArchivoPerfil(event, tipo) {
    var input = event && event.target ? event.target : null;
    var file = input && input.files ? input.files[0] : null;

    if (!file) return;

    if (tipo !== 'imagen' && tipo !== 'video') {
        pubToastSeguro('Tipo de archivo no válido', 'error');
        if (input) input.value = '';
        return;
    }

    var otroTipo = tipo === 'imagen' ? 'video' : 'imagen';

    if (archivosSeleccionados[otroTipo]) {
        pubToastSeguro('Por ahora puedes adjuntar una imagen o un video por publicación.', 'warning');
        if (input) input.value = '';
        return;
    }

    if (tipo === 'imagen') {
        if (file.size > 5 * 1024 * 1024) {
            pubToastSeguro('Imagen mayor a 5 MB', 'error');
            input.value = '';
            return;
        }

        if (!file.type || file.type.indexOf('image/') !== 0) {
            pubToastSeguro('Solo se permiten imágenes', 'error');
            input.value = '';
            return;
        }
    } else {
        if (file.size > 100 * 1024 * 1024) {
            pubToastSeguro('Video mayor a 100 MB', 'error');
            input.value = '';
            return;
        }

        if (!file.type || file.type.indexOf('video/') !== 0) {
            pubToastSeguro('Solo se permiten videos', 'error');
            input.value = '';
            return;
        }
    }

    archivosSeleccionados[tipo] = file;

    renderizarPreviewPerfil();
}

// ================================================================
// PREVISUALIZACIÓN
// ================================================================

var pubPreviewObjectUrlsRef = pubPreviewObjectUrls;

function pubRevocarUrlPreview(tipo) {
    if (pubPreviewObjectUrls[tipo]) {
        try {
            URL.revokeObjectURL(pubPreviewObjectUrls[tipo]);
        } catch (e) {}
        pubPreviewObjectUrls[tipo] = null;
    }
}

function renderizarPreviewPerfil() {
    var container = document.getElementById('previewArchivosPerfil');

    if (!container) return;

    container.innerHTML = '';

    Object.keys(pubPreviewObjectUrls).forEach(function (t) {
        pubRevocarUrlPreview(t);
    });

    Object.keys(archivosSeleccionados).forEach(function (tipo) {
        var file = archivosSeleccionados[tipo];

        if (!file) return;

        var wrapper = document.createElement('div');
        wrapper.className = 'preview-item';

        var media;

        if (tipo === 'imagen') {
            media = document.createElement('img');
            media.alt = 'Vista previa';
            media.decoding = 'async';
        } else {
            media = document.createElement('video');
            media.muted = true;
            media.controls = true;
            media.playsInline = true;
            media.preload = 'metadata';
        }

        var objectUrl = URL.createObjectURL(file);
        pubPreviewObjectUrls[tipo] = objectUrl;

        media.src = objectUrl;

        var quitar = document.createElement('button');

        quitar.type = 'button';
        quitar.className = 'remove-btn';
        quitar.textContent = '×';
        quitar.setAttribute('aria-label', 'Quitar archivo');

        quitar.addEventListener('click', function () {
            quitarArchivoPerfil(tipo);
        });

        wrapper.appendChild(media);
        wrapper.appendChild(quitar);

        container.appendChild(wrapper);
    });

    if (archivosSeleccionados.imagen || archivosSeleccionados.video) {
        var controlDiv = document.createElement('div');
        controlDiv.className = 'preview-download-control';

        var checkbox = document.createElement('input');

        checkbox.type = 'checkbox';
        checkbox.id = 'chkPermitirDescarga';
        checkbox.checked = true;

        var label = document.createElement('label');

        label.htmlFor = 'chkPermitirDescarga';
        label.textContent = 'Permitir que otros descarguen este archivo';

        controlDiv.appendChild(checkbox);
        controlDiv.appendChild(label);

        container.appendChild(controlDiv);
    }
}

function quitarArchivoPerfil(tipo) {
    if (tipo !== 'imagen' && tipo !== 'video') return;

    archivosSeleccionados[tipo] = null;

    pubRevocarUrlPreview(tipo);

    var inputId = tipo === 'imagen'
        ? 'inputFotoPerfilPost'
        : 'inputVideoPerfilPost';

    var input = document.getElementById(inputId);

    if (input) input.value = '';

    renderizarPreviewPerfil();
}

// ================================================================
// PUBLICAR
// ================================================================

async function publicarDesdePerfil() {
    if (pubPublicandoEnCurso) return;

    var btn = document.getElementById('btnPublicarPerfil');
    var input = document.getElementById('inputNuevaPublicacion');

    var contenido = input ? input.value.trim() : '';

    if (!contenido && !archivosSeleccionados.imagen && !archivosSeleccionados.video) {
        pubToastSeguro('Escribe algo o sube una foto/video', 'warning');
        return;
    }

    if (btn && btn.disabled) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        pubToastSeguro('Sin conexión. Revisa tu internet e inténtalo de nuevo.', 'error');
        return;
    }

    pubPublicandoEnCurso = true;

    var textoOriginalBtn = btn ? btn.innerHTML : null;

    if (btn) {
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        btn.textContent = 'Publicando...';
    }

    // Muestra el avance de la subida en el botón (solo cuando cambia el %).
    var ultimoPorcentaje = -1;

    function mostrarProgreso(fraccion) {
        if (!btn) return;

        var pct = Math.min(100, Math.round(fraccion * 100));

        if (pct === ultimoPorcentaje) return;
        ultimoPorcentaje = pct;

        btn.textContent = pct >= 100 ? 'Procesando...' : 'Subiendo ' + pct + '%';
    }

    try {
        var client = await pubObtenerCliente(1500);

        if (!client) throw new Error('Supabase no está listo.');

        var sessionResult = await client.auth.getSession();

        if (sessionResult.error) throw sessionResult.error;

        var session = sessionResult.data ? sessionResult.data.session : null;

        if (!session) {
            pubToastSeguro('Inicia sesión para publicar', 'error');
            return;
        }

        var token = session.access_token;
        var mediaUrl = null;
        var mediaType = null;

        var chkDescarga = document.getElementById('chkPermitirDescarga');
        var permitirDescarga = chkDescarga ? chkDescarga.checked : true;

        if (archivosSeleccionados.imagen) {
            var resImg = await subirArchivoConModeracion(
                archivosSeleccionados.imagen,
                'muro-videos',
                'imagen',
                token,
                mostrarProgreso
            );

            mediaUrl = resImg.url;
            mediaType = 'imagen';

        } else if (archivosSeleccionados.video) {
            var resVid = await subirArchivoConModeracion(
                archivosSeleccionados.video,
                'muro-videos',
                'video',
                token,
                mostrarProgreso
            );

            mediaUrl = resVid.url;
            mediaType = 'video';
        }

        if (btn) btn.textContent = 'Publicando...';

        var insertResult = await client.from('publicaciones').insert({
            usuario_id: session.user.id,
            contenido: contenido,
            media_url: mediaUrl,
            media_type: mediaType,
            estado: 'publicado',
            permitir_descarga: permitirDescarga
        }).select().single();

        if (insertResult.error) throw insertResult.error;

        pubToastSeguro('Publicación creada', 'success');

        if (input) {
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }

        archivosSeleccionados.imagen = null;
        archivosSeleccionados.video = null;

        pubRevocarUrlPreview('imagen');
        pubRevocarUrlPreview('video');

        var inputFoto = document.getElementById('inputFotoPerfilPost');
        var inputVideo = document.getElementById('inputVideoPerfilPost');

        if (inputFoto) inputFoto.value = '';
        if (inputVideo) inputVideo.value = '';

        renderizarPreviewPerfil();

        await cargarMisPublicaciones(true);

    } catch (error) {
        // El texto y los archivos se conservan para poder reintentar.
        pubToastSeguro(
            pubMensajeError(error, 'No se pudo crear la publicación'),
            'error'
        );
    } finally {
        pubPublicandoEnCurso = false;

        if (btn) {
            btn.disabled = false;
            btn.removeAttribute('aria-busy');

            if (textoOriginalBtn !== null) btn.innerHTML = textoOriginalBtn;
        }
    }
}

// Aviso al cerrar o recargar la página mientras se está publicando.
window.addEventListener('beforeunload', function (e) {
    if (!pubPublicandoEnCurso) return;

    e.preventDefault();
    e.returnValue = '';
});

// ================================================================
// OBSERVADOR DE VIDEOS DEL FEED
// ================================================================

var videoObserverPerfil = null;

if (typeof IntersectionObserver !== 'undefined') {
    videoObserverPerfil = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
            var video = entry.target;

            if (!video || !video.isConnected) {
                if (video) {
                    pubRatiosVideo.delete(video);
                    pubLimpiarVideoActivo(video);

                    try {
                        videoObserverPerfil.unobserve(video);
                    } catch (e) {}
                }

                return;
            }

            pubRatiosVideo.set(
                video,
                entry.isIntersecting ? entry.intersectionRatio : 0
            );
        });

        pubEvaluarVideosFeed();
    }, {
        threshold: [0, 0.25, 0.5, 0.75, 1]
    });
}

// ================================================================
// CARGA DE PUBLICACIONES
// ================================================================

var pubVersionRender = 0;

function pubMostrarEstadoError(container, mensaje) {
    pubLimpiarFeed(container);

    container.innerHTML = '';

    var caja = document.createElement('div');
    caja.className = 'empty-state';

    var titulo = document.createElement('h4');
    titulo.textContent = 'Error al cargar';

    var texto = document.createElement('p');
    texto.textContent = mensaje || 'Intenta nuevamente.';

    var reintentar = document.createElement('button');
    reintentar.type = 'button';
    reintentar.className = 'pub-reintentar';
    reintentar.textContent = 'Reintentar';

    reintentar.addEventListener('click', function () {
        cargarMisPublicaciones(true);
    });

    caja.appendChild(titulo);
    caja.appendChild(texto);
    caja.appendChild(reintentar);

    container.appendChild(caja);
}

// Construye la tarjeta de una publicación y registra su multimedia
// en window.listaMultimediaPerfil (el índice se usa para abrir el visor).
function pubConstruirTarjeta(p, miId) {
    var nombreReal = p.usuario_nombre || 'Explorador';
    var handleSeguro = p.usuario_handle || '';

    var urlAutor = pubUrlPerfilAutor(p.usuario_handle, p.usuario_id, miId);

    var esDueno = String(p.usuario_id) === String(miId);

    var card = document.createElement('div');

    card.className = 'publicacion-card';
    card.dataset.id = p.id;
    card.dataset.ownerId = String(p.usuario_id || '');

    var header = document.createElement('div');
    header.className = 'header';

    var avatarBox = document.createElement(urlAutor ? 'a' : 'div');

    avatarBox.className = 'avatar' + (urlAutor ? ' pub-autor-avatar-enlace' : '');

    if (urlAutor) {
        avatarBox.href = urlAutor;
    }

    avatarBox.appendChild(pubCrearAvatar(p.usuario_nombre, p.usuario_avatar_url));

    header.appendChild(avatarBox);

    var headerMeta = document.createElement('div');

    var nombreBloque = document.createElement(urlAutor ? 'a' : 'div');
    nombreBloque.className = urlAutor ? 'pub-autor-enlace' : 'nombre';
    nombreBloque.setAttribute('data-no-traducir', '1');

    if (urlAutor) {
        nombreBloque.href = urlAutor;
    }

    var spanNombre = document.createElement('span');
    spanNombre.className = urlAutor ? 'nombre' : 'pub-autor-nombre';
    spanNombre.setAttribute('data-no-traducir', '1');
    spanNombre.textContent = nombreReal;
    nombreBloque.appendChild(spanNombre);

    if (handleSeguro) {
        var spanHandle = document.createElement('span');
        spanHandle.className = 'pub-autor-handle web3-handle';
        spanHandle.textContent = '@' + handleSeguro;
        nombreBloque.appendChild(spanHandle);
    }

    var fechaDiv = document.createElement('div');
    fechaDiv.className = 'fecha';
    fechaDiv.setAttribute('data-no-traducir', '1');
    fechaDiv.textContent = p.created_at
        ? new Date(p.created_at).toLocaleString(pubCodigoIdioma())
        : '';

    headerMeta.appendChild(nombreBloque);
    headerMeta.appendChild(fechaDiv);

    header.appendChild(headerMeta);
    card.appendChild(header);

    if (p.aviso_moderacion === 'lenguaje_inapropiado') {
        card.appendChild(htmlAvisoModeracionPerfil());
    }

    var contenido = document.createElement('div');

    contenido.className = 'contenido';
    contenido.setAttribute('data-no-traducir', '1');

    if (p.contenido) {
        var texto = document.createElement('div');

        texto.textContent = p.contenido;

        contenido.appendChild(texto);
    }

    if (pubEsUrlSegura(p.media_url)) {
        var tipoMedia = p.media_type;

        if (tipoMedia === 'video' || tipoMedia === 'imagen') {
            var indexEnLista = window.listaMultimediaPerfil.length;

            window.listaMultimediaPerfil.push({
                url: p.media_url,
                tipo: tipoMedia,
                permiteDescarga: p.permitir_descarga !== false,
                postId: p.id,
                esDueno: esDueno
            });

            var wrapMedia = document.createElement('div');

            wrapMedia.className = 'pub-media-wrap';

            var mediaContainer = document.createElement('div');
            mediaContainer.className = 'pub-media-container';

            var mediaEl;

            if (tipoMedia === 'video') {
                mediaEl = document.createElement('video');

                mediaEl.controls = false;
                mediaEl.preload = 'metadata';
                mediaEl.src = p.media_url;
                mediaEl.playsInline = true;

                mediaEl.setAttribute('playsinline', '');
                mediaEl.setAttribute('aria-label', 'Video de la publicación');

                var autoplayInicial = pubPrefAutoReproducir();

                mediaEl.muted = autoplayInicial !== 'false';

                if (videoObserverPerfil) {
                    videoObserverPerfil.observe(mediaEl);
                }

                mediaEl.addEventListener('play', function () {
                    // Si vuelve a reproducir, deja de contar como pausado a mano.
                    pubVideosPausadosPorUsuario.delete(mediaEl);

                    pubPausarOtrosVideos(mediaEl);

                    if (pubEsVideoDelVisor(mediaEl) || pubEsVideoFlotante(mediaEl)) {
                        return;
                    }

                    pubMotorVideo.videoActivo = mediaEl;
                });

                mediaEl.addEventListener('pause', function () {
                    if (pubVideosPausadosPorSistema.has(mediaEl)) {
                        pubVideosPausadosPorSistema.delete(mediaEl);
                    } else if (
                        !mediaEl.ended &&
                        !document.hidden &&
                        !pubEsVideoFlotante(mediaEl) &&
                        !pubVisorEstaAbierto()
                    ) {
                        // Pausa hecha por la persona: no se reanuda sola.
                        pubVideosPausadosPorUsuario.add(mediaEl);
                    }

                    if (pubEsVideoFlotante(mediaEl)) return;

                    if (mediaEl.ended) {
                        pubLimpiarVideoActivo(mediaEl);
                        return;
                    }

                    var video = mediaEl;

                    setTimeout(function () {
                        if (!video.isConnected) return;

                        if (video.paused && !video.ended && pubMotorVideo.videoActivo === video) {
                            pubLimpiarVideoActivo(video);
                        }
                    }, 120);
                });

                mediaEl.addEventListener('ended', function () {
                    pubLimpiarVideoActivo(mediaEl);
                });

                mediaEl.addEventListener('emptied', function () {
                    pubLimpiarVideoActivo(mediaEl);
                });

                mediaEl.addEventListener('abort', function () {
                    pubLimpiarVideoActivo(mediaEl);
                });

                /* Tocar el video abre el visor. El control de play/pausa
                   es el botón central unificado, que sí actúa sin abrir el visor. */
                mediaEl.addEventListener('click', function (e) {
                    if (e.target.closest && e.target.closest('.vcg-control')) return;
                    e.stopPropagation();
                    pubAbrirVisor(indexEnLista, p.id, esDueno);
                });

            } else {
                mediaEl = document.createElement('img');

                mediaEl.alt = 'Imagen';
                mediaEl.loading = 'lazy';
                mediaEl.decoding = 'async';
                mediaEl.src = p.media_url;

                // Accesible con teclado.
                mediaEl.tabIndex = 0;
                mediaEl.setAttribute('role', 'button');
                mediaEl.setAttribute('aria-label', 'Ver imagen en pantalla completa');

                mediaEl.addEventListener('click', function (e) {
                    e.stopPropagation();
                    pubAbrirVisor(indexEnLista, p.id, esDueno);
                });

                mediaEl.addEventListener('keydown', function (e) {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        pubAbrirVisor(indexEnLista, p.id, esDueno);
                    }
                });
            }

            mediaContainer.appendChild(mediaEl);
            wrapMedia.appendChild(mediaContainer);
            contenido.appendChild(wrapMedia);

            if (tipoMedia === 'video') {
                pubMontarControl(mediaEl, mediaContainer);
            }
        }
    }

    card.appendChild(contenido);

    return card;
}

async function cargarMisPublicaciones(forzarRefresco) {
    var container = document.getElementById('misPublicacionesList');
    var contador = document.getElementById('misPostsCount');

    if (!container) return;

    var versionActual = ++pubVersionRender;

    container.setAttribute('aria-busy', 'true');

    try {
        // Skeleton solo si todavía no hay tarjetas en pantalla.
        if (!container.querySelector('.publicacion-card')) {
            container.innerHTML = pubHtmlSkeleton();
        }

        var client = await pubObtenerCliente(3000);

        if (versionActual !== pubVersionRender) return;

        if (!client) {
            pubUltimaCargaFallida = true;

            pubMostrarEstadoError(
                container,
                'No se pudo conectar. Revisa tu internet e inténtalo de nuevo.'
            );

            return;
        }

        var sessionResult = await client.auth.getSession();

        if (sessionResult.error) throw sessionResult.error;

        if (versionActual !== pubVersionRender) return;

        var session = sessionResult.data ? sessionResult.data.session : null;

        if (!session) {
            pubLimpiarFeed(container);

            container.innerHTML = '<div class="empty-state"><h4>Inicia sesión</h4></div>';

            window.listaMultimediaPerfil = [];

            if (contador) contador.textContent = '0';

            return;
        }

        var result = await client
            .from('publicaciones_publicas')
            .select('*')
            .eq('usuario_id', session.user.id)
            .order('created_at', { ascending: false })
            .limit(50);

        if (result.error) throw result.error;

        if (versionActual !== pubVersionRender) return;

        var publicaciones = result.data || [];

        if (contador) contador.textContent = publicaciones.length;

        pubUltimaCargaFallida = false;

        if (publicaciones.length === 0) {
            pubLimpiarFeed(container);

            container.innerHTML = '<div class="empty-state"><h4>Sin publicaciones aún</h4><p>Publica algo para verlo aquí</p></div>';

            window.listaMultimediaPerfil = [];

            return;
        }

        // Se libera lo anterior ANTES de crear lo nuevo (el observer
        // se desconecta aquí y las tarjetas nuevas se observan después).
        pubLimpiarFeed(container);

        container.innerHTML = '';
        window.listaMultimediaPerfil = [];

        var miId = session.user.id;
        var fragmento = document.createDocumentFragment();

        publicaciones.forEach(function (p) {
            fragmento.appendChild(pubConstruirTarjeta(p, miId));
        });

        container.appendChild(fragmento);

    } catch (error) {
        if (versionActual === pubVersionRender) {
            pubUltimaCargaFallida = true;

            pubMostrarEstadoError(
                container,
                pubMensajeError(error, 'Intenta nuevamente.')
            );
        }
    } finally {
        if (versionActual === pubVersionRender) {
            container.removeAttribute('aria-busy');
        }
    }
}

// Si la carga falló por falta de red, se reintenta al volver la conexión.
window.addEventListener('online', function () {
    if (pubUltimaCargaFallida) {
        cargarMisPublicaciones(true);
    }
});

// ================================================================
// LIBERAR ARCHIVO
// ================================================================

async function liberarArchivoPublicacion(mediaUrl) {
    if (!mediaUrl) return;

    try {
        var client = window.supabaseClient;

        var sessionResult = await client.auth.getSession();

        var token = sessionResult.data &&
            sessionResult.data.session
            ? sessionResult.data.session.access_token
            : null;

        if (!token) return;

        await fetch('/api/media/liberar', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token
            },
            body: JSON.stringify({
                url: mediaUrl
            })
        });

    } catch (e) {}
}

// ================================================================
// ELIMINAR PUBLICACIÓN (confirmación con modal propio)
// ================================================================

async function eliminarMiPublicacion(publicacionId, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }

    var confirmado = await pubConfirmarModal(
        '¿Seguro que quieres eliminar esta publicación?',
        { textoOk: 'Eliminar', peligro: true }
    );

    if (!confirmado) return;

    try {
        var client = window.supabaseClient;

        if (!client) throw new Error('Supabase no está disponible.');

        var pubRes = await client
            .from('publicaciones')
            .select('media_url')
            .eq('id', publicacionId)
            .maybeSingle();

        if (pubRes.error) throw pubRes.error;

        var mediaUrl = pubRes.data ? pubRes.data.media_url : null;

        var eliminar = await client
            .from('publicaciones')
            .delete()
            .eq('id', publicacionId);

        if (eliminar.error) throw eliminar.error;

        await liberarArchivoPublicacion(mediaUrl);

        await cargarMisPublicaciones(true);

    } catch (error) {
        pubToastSeguro('Error al eliminar publicación', 'error');
    }
}

// ================================================================
// CICLO DE VIDA DE LA PÁGINA
// ================================================================

// Al ocultar la pestaña se pausan los videos del feed; al volver,
// se retoma el que corresponda.
document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
        pubPausarTodosLosVideosDelFeed(null);
    } else {
        pubEvaluarVideosFeed();
    }
});

// Limpieza al descargar / enviar la página a segundo plano.
window.addEventListener('pagehide', function () {
    pubPausarTodosLosVideosDelFeed(null);

    pubMotorVideo.videoActivo = null;
    pubCapasHistorial = [];

    Object.keys(pubPreviewObjectUrls).forEach(function (t) {
        pubRevocarUrlPreview(t);
    });
});

// Si la página vuelve desde la caché de "atrás/adelante", se
// regeneran las vistas previas y se retoma el feed.
window.addEventListener('pageshow', function (e) {
    if (!e || !e.persisted) return;

    if (archivosSeleccionados.imagen || archivosSeleccionados.video) {
        renderizarPreviewPerfil();
    }

    pubEvaluarVideosFeed();
});

// ================================================================
// EXPORTAR FUNCIONES GLOBALES
// ================================================================

window.descargarArchivoForzado = descargarArchivoForzado;
window.publicarDesdePerfil = publicarDesdePerfil;
window.seleccionarArchivoPerfil = seleccionarArchivoPerfil;
window.quitarArchivoPerfil = quitarArchivoPerfil;
window.insertarHashtagPerfil = insertarHashtagPerfil;
window.cargarMisPublicaciones = cargarMisPublicaciones;
window.pubUrlPerfilAutor = pubUrlPerfilAutor;
window.pubAbrirVisor = pubAbrirVisor;
window.pubCerrarVisor = pubCerrarVisor;

// ================================================================
// FIN · PERFIL PUBLICACIONES v19
// ================================================================