// ================================================================
// CSARIEL'S · VIDEOS · CONTROLES (v3)
// ================================================================
// Controles visibles de cada tarjeta del carrusel.
// - Oculta sidebar, overlay y barra inferior tras unos segundos sin
//   interacción, mientras el video se reproduce.
// - Los muestra de nuevo al tocar la tarjeta.
// - Respeta arrastre de barra y menús de reacción abiertos.
// - Gestiona el menú de reacciones: cerrar y alternar.
//
// v3:
// - El menú de reacciones lo monta ReaccionesGlobal (clases rg-*).
//   Se abre y cierra con la clase rg-menu-abierto en el .rg-wrap,
//   no con .reac-barra.show. El respaldo .reac-barra se mantiene.
// - alternarBarraReacciones acepta el id de video y también el
//   elemento de la tarjeta.
//
// Expuesto en window.VideosApp.controles.
// Requiere: config, utils.
// ================================================================

(function () {
    'use strict';

    var VA = window.VideosApp;
    if (!VA || !VA.__config || !VA.utils) {
        console.error('[Videos] videos-controles.js requiere videos-config.js y videos-utils.js.');
        return;
    }
    if (VA.controles) return;

    var CONFIG = VA.CONFIG;
    var S = VA.state;

    if (!S.timersOcultar || typeof S.timersOcultar.get !== 'function') {
        S.timersOcultar = new Map();
    }

    /* ---------------- Utilidades internas ---------------- */

    /* ¿La tarjeta está siendo arrastrada en la barra de tiempo? */
    function estaArrastrando(card) {
        if (!card) return false;
        if (card.dataset && card.dataset.scrubbing === '1') return true;
        if (typeof card.querySelector === 'function') {
            var barra = card.querySelector('.barra-inferior, .barra-prog');
            if (barra && barra.dataset && barra.dataset.arrastrando === '1') return true;
        }
        return false;
    }

    /* ¿Hay algún menú de reacciones abierto dentro de esta tarjeta?
       Cubre el módulo compartido (rg-menu-abierto) y el respaldo (.reac-barra.show). */
    function tieneMenuAbierto(card) {
        if (!card || typeof card.querySelector !== 'function') return false;
        if (card.querySelector('.rg-wrap.rg-menu-abierto')) return true;
        return !!card.querySelector('.reac-barra.show');
    }

    function limpiarTimer(card) {
        if (!card) return;
        var t = S.timersOcultar.get(card);
        if (t) {
            clearTimeout(t);
            S.timersOcultar.delete(card);
        }
    }

    /* ---------------- Mostrar / ocultar ---------------- */

    function mostrarControles(card) {
        if (!card) return;
        if (card.isConnected === false) return;

        card.classList.remove('controles-ocultos');
        limpiarTimer(card);

        var video = card.querySelector('video');
        if (!video) return;

        if (!video.paused && !video.ended) {
            var timer = setTimeout(function () {
                S.timersOcultar.delete(card);
                if (!card.isConnected) return;
                if (estaArrastrando(card)) return;
                if (tieneMenuAbierto(card)) return;
                card.classList.add('controles-ocultos');
                cerrarMenusReacciones();
            }, CONFIG.OCULTAR_CONTROLES_MS);
            S.timersOcultar.set(card, timer);
        }
    }

    function ocultarControlesYa(card) {
        if (!card) return;
        limpiarTimer(card);
        if (card.isConnected === false) return;
        card.classList.add('controles-ocultos');
    }

    /* ---------------- Limpieza global ---------------- */

    function limpiarTodo() {
        if (S.timersOcultar && typeof S.timersOcultar.forEach === 'function') {
            S.timersOcultar.forEach(function (timer) {
                if (timer) clearTimeout(timer);
            });
            S.timersOcultar.clear();
        }
        cerrarMenusReacciones();
    }

    /* ---------------- Menús de reacciones ---------------- */

    /* Cierra todos los menús abiertos: el compartido y el respaldo. */
    function cerrarMenusReacciones() {
        if (window.ReaccionesGlobal && typeof window.ReaccionesGlobal.cerrarTodos === 'function') {
            window.ReaccionesGlobal.cerrarTodos();
        }
        document.querySelectorAll('.rg-wrap.rg-menu-abierto').forEach(function (w) {
            w.classList.remove('rg-menu-abierto');
        });
        document.querySelectorAll('.reac-barra.show').forEach(function (b) {
            b.classList.remove('show');
        });
    }

    /* Alterna el menú de reacciones de un video.
       Acepta el id del video o el elemento de la tarjeta. */
    function alternarBarraReacciones(refVideo) {
        var card = null;

        if (refVideo && typeof refVideo === 'object' && refVideo.nodeType === 1) {
            card = refVideo.classList && refVideo.classList.contains('video-card')
                ? refVideo
                : refVideo.closest('.video-card');
        } else if (refVideo) {
            card = document.querySelector('.video-card[data-video-id="' + refVideo + '"]');
        }

        if (!card) return;

        var wrap = card.querySelector('.rg-wrap');
        if (wrap) {
            var abrir = !wrap.classList.contains('rg-menu-abierto');
            cerrarMenusReacciones();
            if (abrir) {
                wrap.classList.add('rg-menu-abierto');
                var menu = wrap.querySelector('.rg-menu');
                if (menu) menu.hidden = false;
            }
            return;
        }

        var barra = card.querySelector('.reac-barra');
        if (!barra) return;

        var abrirRespaldo = !barra.classList.contains('show');
        cerrarMenusReacciones();
        if (abrirRespaldo) barra.classList.add('show');
    }

    /* ¿Hay algún menú de reacciones abierto? */
    function hayBarraAbierta() {
        return !!(
            document.querySelector('.rg-wrap.rg-menu-abierto') ||
            document.querySelector('.reac-barra.show')
        );
    }

    /* ---------------- Listeners globales ---------------- */

    window.addEventListener('cs:camara-abrir', limpiarTodo);
    window.addEventListener('cs:grabacion-iniciar', limpiarTodo);

    document.addEventListener('visibilitychange', function () {
        if (document.hidden) limpiarTodo();
    });
    window.addEventListener('pagehide', limpiarTodo);

    /* ---------------- Contrato público ---------------- */

    VA.controles = {
        mostrarControles: mostrarControles,
        ocultarControlesYa: ocultarControlesYa,
        cerrarBarrasReacciones: cerrarMenusReacciones,
        alternarBarraReacciones: alternarBarraReacciones,
        hayBarraAbierta: hayBarraAbierta
    };
})();