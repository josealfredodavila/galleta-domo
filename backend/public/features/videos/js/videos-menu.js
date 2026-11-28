// ================================================================
// CSARIEL'S · VIDEOS · MENÚ DEL VIDEO (v2.1)
// ================================================================
// Menú de opciones de cada video (hoja inferior #hojaMenu).
// - Descargar el video (solo si el autor permite la descarga).
// - Compartir enlace (Web Share o copiar al portapapeles).
// - «Me interesa» / «No me interesa» en videos de Explorando.
//   Se puede quitar el voto. Usa POST /api/recomendacion/interes.
// - Reportar: guarda en videos_reportes (RLS: usuario_id = auth.uid()).
//   Un usuario solo puede reportar un video una vez (restricción única).
// - Eliminar: solo el dueño del video. Borra la fila de videos y la
//   publicación vinculada en publicaciones (misma media_url y autor).
//   La política "Usuarios pueden eliminar sus propias publicaciones"
//   permite ese borrado con el token del propio usuario.
//
// v2.1:
// - Al eliminar, también se borra la publicación vinculada. Si ese
//   borrado falla, el video ya quedó eliminado y se avisa en consola;
//   el feed deja de mostrarla porque ya no tiene fila en videos.
//
// v2:
// - Descarga bloqueada cuando permitir_descarga === false.
// - Opciones de interés para items de recomendación (_recId).
//
// Expuesto en window.VideosApp.menu.
// Requiere: config, utils, feed, hojas.
// ================================================================

(function () {
    'use strict';

    var VA = window.VideosApp;
    if (!VA || !VA.__config || !VA.utils || !VA.feed || !VA.hojas) {
        console.error('[Videos] videos-menu.js requiere config, utils, feed y hojas.');
        return;
    }
    if (VA.menu) return;

    var CONFIG = VA.CONFIG;
    var U = VA.utils;
    var S = VA.state;
    var ICONO = U.ICONO;

    var SVG_INTERES =
        '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/>' +
        '<path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>';

    var SVG_NO_INTERES =
        '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>';

    /* Icono del catálogo compartido, o el de respaldo, o nada. */
    function iconoDe(nombre, respaldo) {
        return ICONO[nombre] || (respaldo ? ICONO[respaldo] : '') || '';
    }

    /* Agrega una opción a la lista de la hoja del menú. */
    function opcionMenu(lista, icono, texto, accion, peligro) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'hoja-op' + (peligro ? ' peligro' : '');
        b.innerHTML = icono + '<span>' + U.escapeHTML(texto) + '</span>';
        b.addEventListener('click', accion);
        lista.appendChild(b);
    }

    /* Abre el menú de un video. Pausa el video para que no siga sonando. */
    function abrirMenuVideo(videoId) {
        var v = VA.feed.buscarVideoPorId(videoId);
        if (!v) return;

        var card = document.querySelector('.video-card[data-video-id="' + videoId + '"]');
        var video = card ? card.querySelector('video') : null;
        if (video && !video.paused) video.pause();

        var titulo = document.getElementById('menuTitulo');
        if (titulo) titulo.textContent = 'Opciones';

        var lista = document.getElementById('menuLista');
        if (!lista) return;
        lista.innerHTML = '';

        // Descarga: solo si el autor no la desactivó.
        if (v.permitir_descarga !== false) {
            opcionMenu(lista, iconoDe('descargar'), 'Descargar video', function () {
                VA.hojas.cerrarHoja('hojaMenu');
                descargarVideo(videoId);
            });
        }

        opcionMenu(lista, iconoDe('compartirMenu'), 'Compartir', function () {
            VA.hojas.cerrarHoja('hojaMenu');
            compartirVideo(videoId);
        });

        // Interés: solo para videos que llegaron por recomendación.
        if (v._recId) {
            var voto = VA.feed.votoDe(v._recId);

            if (voto === 'interesa') {
                opcionMenu(lista, SVG_INTERES, 'Quitar voto «Me interesa»', function () {
                    votarDesdeMenu(v, null);
                });
            } else {
                opcionMenu(lista, SVG_INTERES, 'Me interesa', function () {
                    votarDesdeMenu(v, 'interesa');
                });
            }

            if (voto === 'no_interesa') {
                opcionMenu(lista, SVG_NO_INTERES, 'Quitar voto «No me interesa»', function () {
                    votarDesdeMenu(v, null);
                });
            } else {
                opcionMenu(lista, SVG_NO_INTERES, 'No me interesa', function () {
                    votarDesdeMenu(v, 'no_interesa');
                });
            }
        }

        opcionMenu(lista, iconoDe('reportar'), 'Reportar publicación', function () {
            mostrarMotivosReporte(videoId);
        });

        if (S.sessionUser && v.usuario_id === S.sessionUser.id) {
            opcionMenu(lista, iconoDe('eliminar'), 'Eliminar publicación', function () {
                VA.hojas.cerrarHoja('hojaMenu');
                eliminarMiVideo(videoId);
            }, true);
        }

        VA.hojas.abrirHoja('hojaMenu');
    }

    /* Guarda el voto (o lo quita) y avisa. */
    async function votarDesdeMenu(v, voto) {
        VA.hojas.cerrarHoja('hojaMenu');

        var ok = await VA.feed.votarInteres(v._recId, voto);

        if (!ok) {
            U.showToast('No se pudo guardar tu respuesta', 'error');
            return;
        }

        if (voto === 'interesa') {
            U.showToast('Gracias. Verás más contenido como este.', 'success');
        } else if (voto === 'no_interesa') {
            U.showToast('Entendido. Verás menos contenido como este.', 'success');
        } else {
            U.showToast('Voto quitado', 'success');
        }
    }

    /* Segunda pantalla del menú: elegir el motivo del reporte. */
    function mostrarMotivosReporte(videoId) {
        var titulo = document.getElementById('menuTitulo');
        if (titulo) titulo.textContent = 'Motivo del reporte';

        var lista = document.getElementById('menuLista');
        if (!lista) return;
        lista.innerHTML = '';

        CONFIG.MOTIVOS_REPORTE.forEach(function (motivo) {
            opcionMenu(lista, iconoDe('reportar'), motivo, function () {
                VA.hojas.cerrarHoja('hojaMenu');
                reportarVideo(videoId, motivo);
            });
        });
    }

    /* Guarda el reporte en videos_reportes. */
    async function reportarVideo(videoId, motivo) {
        if (!S.sessionUser) {
            U.showToast('Inicia sesión para reportar', 'error');
            return;
        }

        var sb = VA.cliente();
        try {
            // Revisa si ya reportó este video (RLS: solo veo mis reportes)
            var previo = await sb.from(CONFIG.TABLA_VIDEOS_REPORTES)
                .select('id')
                .eq('usuario_id', S.sessionUser.id)
                .eq('video_id', videoId)
                .maybeSingle();
            if (previo.data) {
                U.showToast('Ya reportaste esta publicación', 'warning');
                return;
            }

            var ins = await sb.from(CONFIG.TABLA_VIDEOS_REPORTES).insert({
                usuario_id: S.sessionUser.id,
                video_id: videoId,
                motivo: motivo,
                estado: 'pendiente'
            });
            if (ins.error) throw ins.error;

            U.showToast('Gracias. Revisaremos la publicación.', 'success');
        } catch (e) {
            console.warn('[Videos] Error reportando:', e && e.message ? e.message : e);
            U.showToast('No se pudo enviar el reporte', 'error');
        }
    }

    /* Descarga un enlace como archivo. */
    function descargarEnlace(href, nombre) {
        var a = document.createElement('a');
        a.href = href;
        a.download = nombre;
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    /* Descarga el video como blob; si falla (CORS u otro), abre el enlace directo. */
    async function descargarVideo(videoId) {
        var v = VA.feed.buscarVideoPorId(videoId);
        if (!v || !v.url_video) return;

        if (v.permitir_descarga === false) {
            U.showToast('El autor no permite descargar este video', 'warning');
            return;
        }

        var nombre = 'csariels-' + videoId + '.mp4';
        try {
            var r = await fetch(v.url_video);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            var blob = await r.blob();
            var url = URL.createObjectURL(blob);
            descargarEnlace(url, nombre);
            setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        } catch (e) {
            descargarEnlace(v.url_video, nombre);
        }
    }

    /* Comparte el enlace del video (?v=id). El feed abre ese video al llegar. */
    async function compartirVideo(videoId) {
        var url = window.location.origin + CONFIG.RUTA_VIDEO_COMPARTIR + videoId;
        try {
            if (navigator.share) {
                await navigator.share({ title: "Csariel's Video", url: url });
            } else {
                await navigator.clipboard.writeText(url);
                U.showToast('Enlace copiado', 'success');
            }
        } catch (e) {
            if (e.name !== 'AbortError') U.showToast('No se pudo compartir', 'warning');
        }
    }

    /* Borra la publicación vinculada al video (mismo autor y misma media_url).
       Es un paso aparte: si falla, no revierte el borrado del video. */
    async function borrarPublicacionVinculada(sb, usuarioId, urlVideo) {
        if (!sb || !usuarioId || !urlVideo) return false;

        try {
            var r = await sb.from('publicaciones')
                .delete()
                .eq('usuario_id', usuarioId)
                .eq('media_url', urlVideo);

            if (r.error) throw r.error;
            return true;
        } catch (e) {
            console.warn(
                '[Videos] No se borró la publicación vinculada:',
                e && e.message ? e.message : e
            );
            return false;
        }
    }

    /* Elimina mi video y la publicación vinculada. Supabase valida que sea el dueño. */
    async function eliminarMiVideo(videoId) {
        if (!videoId || !confirm('¿Eliminar este video?')) return;

        var session = await U.getSession();
        if (!session) {
            U.showToast('Inicia sesión', 'error');
            return;
        }

        var usuarioId = (session.user && session.user.id) ||
            (S.sessionUser && S.sessionUser.id) || null;

        // Se guarda la URL antes de borrar la fila de videos.
        var v = VA.feed.buscarVideoPorId(videoId);
        var urlVideo = v && v.url_video ? v.url_video : null;

        try {
            var sb = VA.cliente();
            var del = await sb.from(CONFIG.TABLA_VIDEOS)
                .delete()
                .eq('id', videoId);
            if (del.error) throw del.error;

            if (urlVideo) {
                await borrarPublicacionVinculada(sb, usuarioId, urlVideo);
            }

            U.showToast('Video eliminado', 'success');
            await VA.feed.cargarVideos();
        } catch (e) {
            console.warn('[Videos] Error eliminando video:', e && e.message ? e.message : e);
            U.showToast('No se pudo eliminar', 'error');
        }
    }

    VA.menu = {
        abrirMenuVideo: abrirMenuVideo,
        reportarVideo: reportarVideo,
        descargarVideo: descargarVideo,
        compartirVideo: compartirVideo,
        eliminarMiVideo: eliminarMiVideo,
        votarDesdeMenu: votarDesdeMenu
    };

    /* Contrato global: el HTML y otros módulos los pueden llamar. */
    window.compartirVideo = compartirVideo;
    window.eliminarMiVideo = eliminarMiVideo;
})();