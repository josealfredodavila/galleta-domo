/* ================================================================
   VIDEO-CONTROL-GLOBAL.JS · Csariel's · v1.1
   Control de reproducción compartido para todo el ecosistema.

   CAMBIOS v1.1:
   · montar() ya no exige que el video esté en el DOM. Antes, las
     tarjetas del feed se montaban antes de insertarse en la página y
     el control nunca aparecía.
   · Sin otros cambios de comportamiento.

   Primera etapa (ligera):
   · Botón central transparente: reproduce o pausa.
   · Barra de progreso y tiempo.
   · Solo el botón central pausa o reproduce. Tocar el resto del
     video solo muestra el control.
   · El botón se desvanece tras unos segundos reproduciendo y vuelve
     al tocar la pantalla del video.

   Uso:
     var ctrl = VideoControlGlobal.montar(videoEl, {
         contenedor: tarjetaOVisorEl,   // elemento que envuelve el video
         onCambio: function (estado) {} // opcional: 'ended'
     });
     ctrl.destruir();                   // al quitar el video del DOM

   API:
     VideoControlGlobal.montar(video, opciones) -> { destruir, mostrar, ocultar }
     VideoControlGlobal.version
   ================================================================ */
(function () {
    'use strict';

    var VERSION = '1.1';

    if (window.VideoControlGlobal && window.VideoControlGlobal.version === VERSION) return;

    var CSS_PATH = '/features/shared/css/video-control-global.css';
    var OCULTAR_MS = 2500;

    var ICONO_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" width="34" height="34" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
    var ICONO_PAUSA = '<svg viewBox="0 0 24 24" fill="currentColor" width="34" height="34" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';

    function asegurarCss() {
        if (document.querySelector('link[href="' + CSS_PATH + '"]')) return;
        var link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = CSS_PATH;
        document.head.appendChild(link);
    }

    function formato(seg) {
        if (!isFinite(seg) || seg < 0) seg = 0;
        var s = Math.floor(seg);
        var m = Math.floor(s / 60);
        var r = s % 60;
        return m + ':' + (r < 10 ? '0' : '') + r;
    }

    function crearDom(contenedor) {
        var wrap = document.createElement('div');
        wrap.className = 'vcg-control';
        wrap.innerHTML =
            '<button type="button" class="vcg-centro" aria-label="Reproducir">' + ICONO_PLAY + '</button>' +
            '<div class="vcg-barra" role="slider" aria-label="Progreso">' +
                '<div class="vcg-progreso"></div>' +
            '</div>' +
            '<span class="vcg-tiempo">0:00 / 0:00</span>';
        contenedor.appendChild(wrap);
        return wrap;
    }

    function noop() {
        return { destruir: function () {}, mostrar: function () {}, ocultar: function () {} };
    }

    /* Monta el control sobre un <video>. No exige que el video esté
       todavía en el DOM: el control se crea dentro del contenedor. */
    function montar(video, opciones) {
        if (!video) return noop();

        asegurarCss();

        var opts = opciones || {};
        var contenedor = opts.contenedor || video.parentElement;
        if (!contenedor) return noop();

        /* Evita montar dos veces sobre el mismo contenedor. */
        var previo = contenedor.querySelector(':scope > .vcg-control');
        if (previo) previo.remove();

        var wrap = crearDom(contenedor);
        var btnCentro = wrap.querySelector('.vcg-centro');
        var barra = wrap.querySelector('.vcg-barra');
        var progreso = wrap.querySelector('.vcg-progreso');
        var tiempo = wrap.querySelector('.vcg-tiempo');

        var timer = null;
        var arrastrando = false;
        var ptrId = null;
        var destruido = false;
        var listeners = [];

        function on(el, ev, fn, opt) {
            el.addEventListener(ev, fn, opt);
            listeners.push([el, ev, fn, opt]);
        }

        function estaReproduciendo() {
            return !video.paused && !video.ended;
        }

        function pintar() {
            if (destruido) return;
            var reproduciendo = estaReproduciendo();
            btnCentro.innerHTML = reproduciendo ? ICONO_PAUSA : ICONO_PLAY;
            btnCentro.setAttribute('aria-label', reproduciendo ? 'Pausar' : 'Reproducir');
            wrap.classList.toggle('vcg-reproduciendo', reproduciendo);
        }

        function pintarProgreso() {
            if (destruido) return;
            var dur = isFinite(video.duration) ? video.duration : 0;
            var cur = video.currentTime || 0;
            progreso.style.width = (dur > 0 ? Math.min(100, (cur / dur) * 100) : 0) + '%';
            tiempo.textContent = formato(cur) + ' / ' + formato(dur);
        }

        function mostrar() {
            if (destruido) return;
            wrap.classList.remove('vcg-oculto');
            clearTimeout(timer);
            timer = null;
            if (estaReproduciendo()) {
                timer = setTimeout(function () {
                    if (!arrastrando) wrap.classList.add('vcg-oculto');
                }, OCULTAR_MS);
            }
        }

        function ocultar() {
            if (destruido) return;
            clearTimeout(timer);
            timer = null;
            wrap.classList.add('vcg-oculto');
        }

        function alternar() {
            if (video.paused) {
                var p = video.play();
                if (p && typeof p.catch === 'function') p.catch(function () {});
            } else {
                video.pause();
            }
        }

        /* Solo el botón central reproduce o pausa. */
        function alTocarCentro(e) {
            e.preventDefault();
            e.stopPropagation();
            alternar();
            mostrar();
        }

        /* Buscar en la barra de progreso sin pausar. */
        function buscar(e) {
            var dur = video.duration;
            if (!isFinite(dur) || dur <= 0) return;
            var rect = barra.getBoundingClientRect();
            if (!rect.width) return;
            var ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
            try { video.currentTime = ratio * dur; } catch (_) {}
            pintarProgreso();
        }

        function alPresionarBarra(e) {
            e.stopPropagation();
            arrastrando = true;
            ptrId = e.pointerId;
            try { barra.setPointerCapture(ptrId); } catch (_) {}
            buscar(e);
            mostrar();
        }

        function alMoverBarra(e) {
            if (!arrastrando || e.pointerId !== ptrId) return;
            buscar(e);
        }

        function alSoltarBarra(e) {
            if (e.pointerId !== ptrId) return;
            arrastrando = false;
            ptrId = null;
            try { barra.releasePointerCapture(e.pointerId); } catch (_) {}
            mostrar();
        }

        on(btnCentro, 'click', alTocarCentro);
        on(barra, 'pointerdown', alPresionarBarra);
        on(barra, 'pointermove', alMoverBarra);
        on(barra, 'pointerup', alSoltarBarra);
        on(barra, 'pointercancel', alSoltarBarra);

        on(video, 'play', function () { pintar(); mostrar(); });
        on(video, 'playing', function () { pintar(); mostrar(); });
        on(video, 'pause', function () { pintar(); mostrar(); });
        on(video, 'ended', function () {
            pintar();
            ocultar();
            if (typeof opts.onCambio === 'function') opts.onCambio('ended');
        });
        on(video, 'timeupdate', pintarProgreso);
        on(video, 'loadedmetadata', pintarProgreso);
        on(video, 'durationchange', pintarProgreso);

        /* Tocar el área del video (no el control) solo muestra el control. */
        on(contenedor, 'click', function (e) {
            if (wrap.contains(e.target)) return;
            mostrar();
        });

        pintar();
        pintarProgreso();

        return {
            destruir: function () {
                if (destruido) return;
                destruido = true;
                clearTimeout(timer);
                listeners.forEach(function (l) { l[0].removeEventListener(l[1], l[2], l[3]); });
                listeners = [];
                wrap.remove();
            },
            mostrar: mostrar,
            ocultar: ocultar
        };
    }

    window.VideoControlGlobal = {
        version: VERSION,
        montar: montar
    };
})();