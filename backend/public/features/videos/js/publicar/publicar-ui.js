/* ================================================================
   CSARIEL'S · VIDEOS · PUBLICAR · INTERFAZ COMÚN (v3)
   ================================================================
   - Toast propio y confirmaciones.
   - Marca de agua.
   - Estilos del compositor.
   - Botones de sonido y ubicación.
   - Panel de ajustes de publicación.
   - Selector de temas personalizado Bottom Sheet.
   - Iconografía SVG vectorial por tema.
   - Compatible con Android, móvil y escritorio.
   - Conserva los contratos de publicar-base.js.
   ================================================================ */

(function () {
    'use strict';

    var NS = window.VideosPublicarNS;
    if (!NS || !NS.C || !NS.u || !NS.state) {
        console.error('[VideosPublicar] publicar-ui.js requiere publicar-base.js.');
        return;
    }
    if (NS.ui) return;

    var C = NS.C;
    var U = NS.u;
    var Z = C.Z;
    var $ = U.$;
    var esc = U.esc;
    var vt = U.vt;

    /* ================================================================
       TOAST PROPIO
       ================================================================ */

    function csToast(mensaje, tipo, duracion) {
        var t = document.createElement('div');
        t.className = 'cs-toast cs-toast-' + (tipo || 'info');

        var iconos = {
            info: '◈',
            success: '✓',
            warning: '⚠',
            error: '✕'
        };

        t.innerHTML =
            '<span class="cs-toast-ico">' + (iconos[tipo] || iconos.info) + '</span>' +
            '<span class="cs-toast-txt">' + esc(mensaje) + '</span>';

        t.style.setProperty('z-index', String(Z.TOAST), 'important');
        document.body.appendChild(t);

        requestAnimationFrame(function () {
            t.classList.add('show');
        });

        setTimeout(function () {
            t.classList.remove('show');
            setTimeout(function () {
                t.remove();
            }, 400);
        }, duracion || 3200);
    }

    /* ================================================================
       CONFIRMACIÓN
       ================================================================ */

    function csConfirm(opts) {
        return new Promise(function (resolve) {
            var o = opts || {};
            var overlay = document.createElement('div');

            overlay.className = 'cs-confirm-overlay';
            overlay.style.setProperty('z-index', String(Z.CONFIRM), 'important');

            overlay.innerHTML =
                '<div class="cs-confirm-modal" role="dialog" aria-modal="true">' +
                    '<div class="cs-confirm-ico">' + (o.peligroso ? '⚠' : '◈') + '</div>' +
                    '<div class="cs-confirm-titulo">' + esc(o.titulo || 'Confirmar') + '</div>' +
                    '<div class="cs-confirm-mensaje">' + esc(o.mensaje || '') + '</div>' +
                    '<div class="cs-confirm-acciones">' +
                        '<button type="button" class="cs-confirm-btn cs-confirm-cancel" data-res="0">' +
                            esc(o.textoCancelar || vt('cfg_cancelar', 'Cancelar')) +
                        '</button>' +
                        '<button type="button" class="cs-confirm-btn ' +
                            (o.peligroso ? 'cs-confirm-danger' : 'cs-confirm-ok') +
                            '" data-res="1">' +
                            esc(o.textoOk || 'Aceptar') +
                        '</button>' +
                    '</div>' +
                '</div>';

            document.body.appendChild(overlay);

            requestAnimationFrame(function () {
                overlay.classList.add('show');
            });

            function cerrar(res) {
                overlay.classList.remove('show');

                setTimeout(function () {
                    overlay.remove();
                }, 250);

                document.removeEventListener('keydown', onKey);
                resolve(res);
            }

            function onKey(e) {
                if (e.key === 'Escape') cerrar(false);
            }

            overlay.addEventListener('click', function (e) {
                if (e.target === overlay) {
                    return cerrar(false);
                }

                var btn = e.target.closest('[data-res]');
                if (!btn) return;

                cerrar(btn.dataset.res === '1');
            });

            document.addEventListener('keydown', onKey);
        });
    }

    window.csToast = csToast;
    window.csConfirm = csConfirm;

    /* ================================================================
       MARCA DE AGUA
       ================================================================ */

    function marcaHTML() {
        return '<span class="cs-marca" aria-hidden="true" style="opacity:' +
            C.MARCA_AGUA.OPACIDAD + '">' +
            '<svg viewBox="0 0 60 80" xmlns="http://www.w3.org/2000/svg">' +
                '<rect x="2" y="2" width="56" height="76" rx="8" fill="none" stroke="#D4AF37" stroke-width="3"/>' +
                '<text x="30" y="58" text-anchor="middle" font-family="Georgia, serif" font-style="italic" font-size="50" fill="#D4AF37">C</text>' +
            '</svg>' +
        '</span>';
    }

    function asegurarMarca(contenedor) {
        if (!C.MARCA_AGUA.ACTIVA || !contenedor) return;
        if (contenedor.querySelector(':scope > .cs-marca')) return;

        contenedor.insertAdjacentHTML('beforeend', marcaHTML());
    }

    function iniciarMarcaFeed() {
        if (!C.MARCA_AGUA.ACTIVA) return;

        var cont = $('videosContainer');
        if (!cont) return;

        function aplicar() {
            cont.querySelectorAll('.video-card .thumbnail').forEach(asegurarMarca);
        }

        aplicar();

        new MutationObserver(aplicar).observe(cont, {
            childList: true
        });
    }

    /* ================================================================
       ESTILOS DEL FEED
       ================================================================ */

    function inyectarEstilosFeed() {
        if ($('cs-feed-ui')) return;

        var ocultar = [];

        if (C.FEED_UI.ocultarLikes) ocultar.push('.video-card .like-btn');
        if (C.FEED_UI.ocultarCompartir) ocultar.push('.video-card .btn-compartir-premium');
        if (C.FEED_UI.ocultarReacciones) ocultar.push('.video-card .reaccion-picker');

        var st = document.createElement('style');
        st.id = 'cs-feed-ui';

        st.textContent = ocultar.length
            ? ocultar.join(',') + ' { display: none !important; }'
            : '';

        document.head.appendChild(st);
    }

    /* ================================================================
       ESTILOS DEL COMPOSITOR
       ================================================================ */

    function inyectarEstilosExtra() {
        if ($('cs-videos-publicar-inline')) return;

        var st = document.createElement('style');
        st.id = 'cs-videos-publicar-inline';

        st.textContent = `
            .cs-sheet-backdrop {
                z-index: ${Z.SHEET_BACKDROP} !important;
                touch-action: manipulation;
            }

            .cs-sheet {
                z-index: ${Z.SHEET} !important;
                touch-action: manipulation;
            }

            .cs-confirm-overlay { z-index: ${Z.CONFIRM} !important; }
            .cs-toast { z-index: ${Z.TOAST} !important; }

            .cs-sheet button,
            .cs-sheet [role="button"],
            .cs-sheet .cs-sonido-item,
            .cs-sheet .cs-ubicacion-item,
            .cs-sheet .cs-tab {
                pointer-events: auto !important;
                touch-action: manipulation;
                -webkit-tap-highlight-color: transparent;
            }

            .cs-btn-header.cs-activo {
                background: rgba(212,175,55,.12);
                border-color: #D4AF37;
            }

            .cs-btn-ubicacion.cs-activo {
                background: rgba(0,229,255,.10);
                border-color: #00E5FF;
            }

            @keyframes cs-spin-inline {
                to { transform: rotate(360deg); }
            }

            /* MARCA DE AGUA */

            .cs-marca {
                position: absolute;
                top: 12px;
                left: 12px;
                z-index: 7;
                width: 56px;
                height: 75px;
                pointer-events: none;
                filter: drop-shadow(0 2px 6px rgba(0,0,0,.65));
            }

            .cs-marca svg {
                width: 100%;
                height: 100%;
                display: block;
            }

            .cs-prev-stage .cs-marca {
                top: 70px;
                left: 14px;
                width: 60px;
                height: 80px;
            }

            .cs-preview-video .cs-marca {
                top: 12px;
                left: 12px;
                width: 48px;
                height: 64px;
            }

            @media (max-width: 480px) {
                .cs-marca {
                    width: 56px;
                    height: 75px;
                }
            }

            /* VISTA PREVIA */

            .cs-preview-video {
                position: relative;
                width: 100%;
                height: min(78vh, 720px);
                background: #000;
                border-radius: 14px;
                overflow: hidden;
                box-shadow: 0 0 18px rgba(255,43,214,.18);
                aspect-ratio: 9 / 16;
            }

            #csPreviewVideo {
                position: absolute;
                inset: 0;
                width: 100%;
                height: 100%;
                object-fit: cover;
                background: #000;
                display: block;
                z-index: 1;
            }

            #csPreviewPortada {
                position: absolute;
                inset: 0;
                width: 100%;
                height: 100%;
                object-fit: cover;
                background: #000;
                display: none;
                z-index: 2;
                pointer-events: none;
            }

            #csPreviewBadge {
                position: absolute;
                top: 12px;
                left: 12px;
                z-index: 3;
                background: linear-gradient(90deg,#ff2bd6,#00f0ff) !important;
                color: #05020a !important;
                font-weight: 800;
                box-shadow: 0 0 14px rgba(255,43,214,.6);
                padding: 5px 10px;
                border-radius: 999px;
                font-size: .7rem;
                animation: cs-badge-latido 1.6s ease-in-out infinite;
            }

            @keyframes cs-badge-latido {
                0%,100% { box-shadow: 0 0 10px rgba(255,43,214,.5); }
                50% { box-shadow: 0 0 22px rgba(0,240,255,.8); }
            }

            #csQuitarVideo {
                position: absolute;
                top: 10px;
                right: 10px;
                z-index: 4;
                width: 36px;
                height: 36px;
                border-radius: 50%;
                display: none;
                align-items: center;
                justify-content: center;
                background: rgba(0,0,0,.65);
                border: 1px solid rgba(255,51,102,.7);
                color: #ff3366;
                font-size: 1rem;
                cursor: pointer;
                padding: 0;
            }

            #csQuitarVideo:active { transform: scale(.92); }

            /* VISTA PREVIA COMPLETA */

            .cs-prev-modal {
                position: fixed;
                inset: 0;
                z-index: ${Z.PREVIEW};
                background: #000;
                display: none;
                flex-direction: column;
                color: #fff;
            }

            .cs-prev-modal.show { display: flex; }

            .cs-prev-top {
                position: absolute;
                top: 0;
                left: 0;
                right: 0;
                z-index: 5;
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: max(12px, env(safe-area-inset-top)) 14px 10px;
                background: linear-gradient(to bottom, rgba(0,0,0,.6), transparent);
            }

            .cs-prev-titulo {
                font-size: .8rem;
                font-weight: 700;
                color: #00f0ff;
                text-shadow: 0 0 8px rgba(0,240,255,.5);
            }

            .cs-prev-spacer { width: 38px; }

            .cs-prev-close {
                background: rgba(0,0,0,.45);
                border: none;
                color: #fff;
                width: 38px;
                height: 38px;
                border-radius: 50%;
                font-size: 1rem;
                cursor: pointer;
            }

            .cs-prev-stage {
                position: relative;
                flex: 1;
                min-height: 0;
                background: #000;
            }

            #csPrevVideo {
                position: absolute;
                inset: 0;
                width: 100%;
                height: 100%;
                object-fit: cover;
                background: #000;
            }

            .cs-prev-sonido {
                position: absolute;
                left: 12px;
                bottom: 14px;
                z-index: 4;
                font-size: .78rem;
                background: rgba(0,0,0,.45);
                padding: 6px 12px;
                border-radius: 999px;
                color: #00f0ff;
                max-width: 80%;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            .cs-prev-acciones {
                display: flex;
                gap: 10px;
                padding: 12px 14px max(16px, env(safe-area-inset-bottom));
                background: #000;
            }

            .cs-prev-acciones button {
                flex: 1;
                padding: 14px;
                border-radius: 14px;
                font-weight: 700;
                cursor: pointer;
            }

            /* SHEETS */

            .cs-sheet .cs-sheet-body {
                flex: 1;
                min-height: 0;
                overflow: hidden;
                display: flex;
                flex-direction: column;
                padding: 0 14px;
            }

            .cs-sheet-fijo {
                flex-shrink: 0;
                padding: 12px 0 6px;
                background: #0b1410;
                position: relative;
                z-index: 2;
            }

            .cs-sonidos-lista,
            .cs-ubicaciones-lista {
                flex: 1;
                min-height: 0;
                overflow-y: auto;
                overscroll-behavior: contain;
                -webkit-overflow-scrolling: touch;
                padding-bottom: 12px;
            }

            /* PESTAÑAS */

            .cs-tabs {
                display: flex;
                gap: 4px;
                padding: 10px 14px 0;
                border-bottom: 1px solid var(--glass-border);
                flex-shrink: 0;
            }

            .cs-tab {
                flex: 1;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 6px;
                padding: 8px 10px;
                background: transparent;
                border: none;
                border-bottom: 2px solid transparent;
                color: #9fb4c8;
                font-size: .72rem;
                font-weight: 700;
                cursor: pointer;
                transition: color .2s ease, border-color .2s ease;
            }

            .cs-tab.active {
                color: #fff;
                border-bottom-color: #ff2bd6;
                text-shadow: 0 0 10px rgba(255,43,214,.6);
            }

            .cs-tab-count {
                display: none;
                align-items: center;
                justify-content: center;
                min-width: 18px;
                height: 18px;
                padding: 0 5px;
                border-radius: 999px;
                background: rgba(255,43,214,.2);
                color: #ff2bd6;
                font-size: .6rem;
                font-weight: 800;
            }

            /* SONIDOS */

            .cs-sonido-item {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 10px 4px;
                border-bottom: 1px solid rgba(255,255,255,.05);
                cursor: pointer;
                position: relative;
                transition: background .2s ease, transform .15s ease;
                animation: cs-fila-in .28s ease both;
                animation-delay: calc(var(--i, 0) * 18ms);
                outline: none;
            }

            .cs-sonido-item:hover { background: rgba(255,255,255,.025); }

            .cs-sonido-item:focus-visible {
                box-shadow: inset 0 0 0 1px #00f0ff;
            }

            .cs-sonido-item:active { transform: scale(.985); }

            .cs-sonido-item.activo {
                background: linear-gradient(90deg, rgba(255,43,214,.10), rgba(0,240,255,.06));
            }

            @keyframes cs-fila-in {
                from { opacity: 0; transform: translateY(6px); }
                to { opacity: 1; transform: none; }
            }

            .cs-sonido-art {
                position: relative;
                width: 46px;
                height: 46px;
                flex: 0 0 46px;
                border-radius: 12px;
                overflow: hidden;
                display: grid;
                place-items: center;
                box-shadow: inset 0 0 0 1px rgba(255,255,255,.12), 0 4px 12px rgba(0,0,0,.4);
                cursor: pointer;
            }

            .cs-sonido-glyph {
                font-size: 1rem;
                color: rgba(255,255,255,.88);
                text-shadow: 0 0 10px rgba(255,255,255,.35);
                transition: opacity .2s ease;
            }

            .cs-sonido-play-ico {
                position: absolute;
                font-size: .9rem;
                color: #fff;
                opacity: 0;
                text-shadow: 0 0 8px rgba(0,0,0,.7);
                transition: opacity .2s ease;
            }

            .cs-sonido-art:hover .cs-sonido-play-ico { opacity: 1; }
            .cs-sonido-art:hover .cs-sonido-glyph { opacity: 0; }

            .cs-eq {
                position: absolute;
                inset: 0;
                display: none;
                align-items: flex-end;
                justify-content: center;
                gap: 3px;
                padding-bottom: 9px;
                background: rgba(0,0,0,.38);
                pointer-events: none;
            }

            .cs-eq-bar {
                width: 3px;
                height: 5px;
                border-radius: 3px;
                background: var(--eq-c, #ff2bd6);
                box-shadow: 0 0 6px var(--eq-c, #ff2bd6);
            }

            .cs-eq.cs-eq-live .cs-eq-bar {
                animation: none;
                transition: height .08s linear, opacity .08s linear;
            }

            .cs-eq:not(.cs-eq-live) .cs-eq-bar {
                animation: cs-eq-bounce .8s ease-in-out infinite;
            }

            .cs-eq-bar:nth-child(2) { animation-delay: .12s !important; }
            .cs-eq-bar:nth-child(3) { animation-delay: .24s !important; }
            .cs-eq-bar:nth-child(4) { animation-delay: .36s !important; }
            .cs-eq-bar:nth-child(5) { animation-delay: .48s !important; }
            .cs-eq-bar:nth-child(6) { animation-delay: .6s !important; }

            @keyframes cs-eq-bounce {
                0%,100% { height: 5px; }
                50% { height: 22px; }
            }

            .cs-sonido-info {
                display: flex;
                flex-direction: column;
                flex: 1;
                min-width: 0;
                gap: 2px;
            }

            .cs-sonido-nombre {
                color: #fff;
                font-weight: 700;
                font-size: .86rem;
                letter-spacing: .2px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .cs-sonido-artista {
                color: #9fb4c8;
                font-size: .7rem;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .cs-sonido-genero { color: #c9b6ff; }

            .cs-fav-btn {
                flex: 0 0 34px;
                width: 34px;
                height: 34px;
                border-radius: 50%;
                border: 1px solid rgba(255,255,255,.12);
                background: transparent;
                color: #8fa1b3;
                font-size: 1rem;
                cursor: pointer;
                display: grid;
                place-items: center;
                padding: 0;
                transition: color .2s ease, border-color .2s ease, box-shadow .2s ease, transform .15s ease;
            }

            .cs-fav-btn:active { transform: scale(.88); }

            .cs-fav-btn.on {
                color: #ff2bd6;
                border-color: rgba(255,43,214,.6);
                text-shadow: 0 0 8px #ff2bd6;
                box-shadow: 0 0 12px rgba(255,43,214,.35);
                animation: cs-fav-pop .3s ease;
            }

            @keyframes cs-fav-pop {
                0% { transform: scale(.8); }
                60% { transform: scale(1.18); }
                100% { transform: scale(1); }
            }

            .cs-sonido-check {
                color: #ff2bd6;
                text-shadow: 0 0 8px #ff2bd6;
                opacity: 0;
                font-size: .85rem;
                flex-shrink: 0;
            }

            .cs-sonido-item.activo .cs-sonido-check { opacity: 1; }

            .cs-sonido-item.cs-sonando {
                background: linear-gradient(90deg, rgba(255,43,214,.14), rgba(0,240,255,.10));
            }

            .cs-sonido-item.cs-sonando .cs-sonido-art {
                box-shadow: 0 0 0 2px #00f0ff, 0 0 18px rgba(255,43,214,.55);
            }

            .cs-sonido-item.cs-sonando .cs-sonido-glyph,
            .cs-sonido-item.cs-sonando .cs-sonido-play-ico {
                display: none;
            }

            .cs-sonido-item.cs-sonando .cs-eq { display: flex; }

            .cs-sonido-item.cs-sonando .cs-sonido-nombre {
                background: linear-gradient(90deg,#ff2bd6,#00f0ff,#39ff14);
                -webkit-background-clip: text;
                background-clip: text;
                color: transparent;
            }

            .cs-sonido-item.cs-cargando .cs-sonido-glyph { opacity: 0; }

            .cs-sonido-item.cs-cargando .cs-sonido-play-ico {
                opacity: 1;
                color: #00f0ff;
                text-shadow: 0 0 8px #00f0ff;
                animation: cs-spin-inline .8s linear infinite;
            }

            .cs-sonido-item.cs-pausado .cs-sonido-glyph { opacity: 0; }

            .cs-sonido-item.cs-pausado .cs-sonido-play-ico {
                opacity: 1;
                color: #ffe600;
                text-shadow: 0 0 8px #ffe600;
            }

            .cs-sonido-item.cs-error .cs-sonido-glyph { opacity: 0; }

            .cs-sonido-item.cs-error .cs-sonido-play-ico {
                opacity: 1;
                color: #ff3d7f;
                text-shadow: 0 0 8px #ff3d7f;
            }

            .cs-vacio-favs {
                text-align: center;
                padding: 34px 18px;
                color: #9fb4c8;
            }

            .cs-vacio-favs .cs-vacio-ico {
                display: block;
                font-size: 2rem;
                color: #ff2bd6;
                text-shadow: 0 0 10px #ff2bd6;
                margin-bottom: 10px;
            }

            .cs-vacio-favs p {
                font-size: .8rem;
                line-height: 1.5;
                margin: 0;
            }

            .cs-footer-sonido { align-items: center; gap: 12px; }
            .cs-footer-info {
                flex: 1;
                min-width: 0;
                display: flex;
                flex-direction: column;
                gap: 4px;
            }

            .cs-sonido-actual {
                color: #00f0ff;
                text-shadow: 0 0 8px rgba(0,240,255,.4);
                font-size: .76rem;
                font-weight: 600;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .cs-sonido-meta {
                display: flex;
                align-items: center;
                gap: 8px;
            }

            .cs-sonido-tiempo {
                font-size: .66rem;
                color: #9fb4c8;
                font-variant-numeric: tabular-nums;
                white-space: nowrap;
            }

            .cs-sonido-prog {
                flex: 1;
                height: 3px;
                border-radius: 3px;
                background: rgba(255,255,255,.12);
                overflow: hidden;
            }

            .cs-sonido-prog > span {
                display: block;
                height: 100%;
                width: 0%;
                background: linear-gradient(90deg,#ff2bd6,#00f0ff);
                transition: width .25s linear;
            }

            .cs-footer-sonido .cs-btn-primary { flex-shrink: 0; }

            /* UBICACIONES */

            .cs-ubicacion-item {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 12px 4px;
                background: transparent;
                border: none;
                border-bottom: 1px solid rgba(255,255,255,.05);
                cursor: pointer;
                text-align: left;
                color: var(--text-primary);
            }

            .cs-ubicacion-item:hover { background: rgba(255,255,255,.025); }
            .cs-ubicacion-item.activo { background: rgba(0,229,255,.06); }
            .cs-ubicacion-ico { font-size: .8rem; color: var(--cyan); }

            .cs-ubicacion-info {
                display: flex;
                flex-direction: column;
                flex: 1;
                min-width: 0;
            }

            .cs-ubicacion-nombre {
                color: var(--text-primary);
                font-weight: 600;
                font-size: .85rem;
            }

            .cs-ubicacion-pais {
                color: var(--text-muted);
                font-size: .7rem;
            }

            .cs-ubicacion-check {
                color: var(--cyan);
                font-size: .9rem;
                opacity: 0;
            }

            .cs-ubicacion-item.activo .cs-ubicacion-check { opacity: 1; }

            .cs-ubicacion-actual {
                flex: 1;
                min-width: 0;
                font-size: .76rem;
                color: var(--text-muted);
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            /* BORRADORES */

            .cs-borrador-item {
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 10px;
                border: 1px solid rgba(255,43,214,0.35);
                border-radius: 12px;
                background: linear-gradient(120deg, rgba(255,43,214,.08), rgba(0,240,255,.06));
                margin-bottom: 8px;
                box-shadow: 0 0 14px rgba(255,43,214,.12);
            }

            .cs-borrador-portada {
                width: 48px;
                height: 64px;
                border-radius: 8px;
                overflow: hidden;
                background: #000;
                display: flex;
                align-items: center;
                justify-content: center;
                color: #00f0ff;
                flex-shrink: 0;
                box-shadow: 0 0 10px rgba(0,240,255,.35);
            }

            .cs-borrador-portada img {
                width: 100%;
                height: 100%;
                object-fit: cover;
            }

            .cs-borrador-info { flex: 1; min-width: 0; }

            .cs-borrador-titulo {
                color: #fff;
                font-weight: 700;
                font-size: .82rem;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .cs-borrador-meta {
                color: #9fb4c8;
                font-size: .66rem;
                margin-top: 3px;
            }

            .cs-borrador-acciones {
                display: flex;
                flex-direction: column;
                gap: 6px;
            }

            .cs-borrador-acciones .cs-btn-ghost {
                padding: 6px 10px;
                font-size: .6rem;
            }

            .cs-btn-peligro {
                border-color: rgba(255,61,127,.6) !important;
                color: #ff3d7f !important;
            }

            .cs-btn-primary:not(:disabled):active { transform: scale(.97); }

            /* ========================================================
               PANEL DE AJUSTES
               ======================================================== */

            .cs-ajustes {
                display: flex;
                flex-direction: column;
                gap: 10px;
                margin: 10px 0 12px;
                padding: 12px;
                background: rgba(255,255,255,.03);
                border: 1px solid rgba(255,255,255,.08);
                border-radius: 12px;
            }

            .cs-aj-titulo {
                font-size: .66rem;
                letter-spacing: .12em;
                text-transform: uppercase;
                color: #7fdcff;
                font-weight: 700;
            }

            .cs-aj-fila {
                display: flex;
                flex-direction: column;
                gap: 6px;
            }

            .cs-aj-fila label {
                font-size: .7rem;
                color: #9fb4c8;
            }

            /* ========================================================
               SELECTOR PERSONALIZADO DE TEMAS
               ======================================================== */

            .cs-aj-tema-control {
                position: relative;
                width: 100%;
            }

            .cs-aj-tema-trigger {
                width: 100%;
                min-height: 50px;
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 9px 12px;
                background: #060d14;
                border: 1px solid rgba(0,229,255,.20);
                border-radius: 11px;
                color: #f0f6fc;
                font-family: inherit;
                font-size: .85rem;
                text-align: left;
                cursor: pointer;
                transition: border-color .2s ease, background .2s ease, box-shadow .2s ease;
                -webkit-tap-highlight-color: transparent;
            }

            .cs-aj-tema-trigger:hover {
                border-color: rgba(0,229,255,.55);
                background: #091521;
            }

            .cs-aj-tema-trigger:focus-visible {
                outline: 2px solid #00e5ff;
                outline-offset: 3px;
            }

            .cs-aj-tema-trigger:disabled {
                opacity: .45;
                cursor: not-allowed;
            }

            .cs-aj-tema-icono {
                width: 32px;
                height: 32px;
                flex: 0 0 32px;
                display: grid;
                place-items: center;
                border-radius: 9px;
                background: rgba(0,229,255,.08);
                border: 1px solid rgba(0,229,255,.16);
            }

            .cs-aj-tema-icono svg {
                width: 19px;
                height: 19px;
                display: block;
            }

            .cs-aj-tema-textos {
                display: flex;
                flex: 1;
                min-width: 0;
                flex-direction: column;
                gap: 3px;
            }

            .cs-aj-tema-nombre {
                font-size: .84rem;
                font-weight: 650;
                color: #f0f6fc;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .cs-aj-tema-descripcion {
                font-size: .65rem;
                color: #71899b;
            }

            .cs-aj-tema-chevron {
                width: 19px;
                height: 19px;
                flex: 0 0 19px;
                color: #00e5ff;
                transition: transform .25s ease;
            }

            .cs-aj-tema-trigger[aria-expanded="true"] .cs-aj-tema-chevron {
                transform: rotate(180deg);
            }

            /* Fondo del Bottom Sheet */

            .cs-tema-overlay {
                position: fixed;
                inset: 0;
                z-index: 2147483000;
                display: flex;
                align-items: flex-end;
                justify-content: center;
                padding: 0;
                background: rgba(0,0,0,.72);
                backdrop-filter: blur(7px);
                -webkit-backdrop-filter: blur(7px);
                opacity: 0;
                visibility: hidden;
                pointer-events: none;
                transition: opacity .22s ease, visibility .22s ease;
                overscroll-behavior: contain;
            }

            .cs-tema-overlay.cs-tema-visible {
                opacity: 1;
                visibility: visible;
                pointer-events: auto;
            }

            .cs-tema-sheet {
                position: relative;
                width: 100%;
                max-width: 560px;
                max-height: min(78dvh, 680px);
                display: flex;
                flex-direction: column;
                overflow: hidden;
                background: #060d14;
                border: 1px solid rgba(0,229,255,.17);
                border-bottom: 0;
                border-radius: 23px 23px 0 0;
                box-shadow: 0 -12px 55px rgba(0,0,0,.65), 0 -2px 24px rgba(0,229,255,.07);
                padding-bottom: env(safe-area-inset-bottom);
                transform: translateY(35px);
                transition: transform .28s cubic-bezier(.2,.8,.2,1);
            }

            .cs-tema-visible .cs-tema-sheet {
                transform: translateY(0);
            }

            .cs-tema-handle {
                width: 38px;
                height: 4px;
                flex-shrink: 0;
                margin: 10px auto 13px;
                border-radius: 10px;
                background: rgba(255,255,255,.22);
            }

            .cs-tema-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                padding: 0 19px 16px;
                border-bottom: 1px solid rgba(255,255,255,.07);
            }

            .cs-tema-header-info {
                display: flex;
                flex-direction: column;
                gap: 5px;
                min-width: 0;
            }

            .cs-tema-titulo {
                color: #f3f8fc;
                font-size: 1rem;
                font-weight: 750;
                letter-spacing: -.02em;
            }

            .cs-tema-subtitulo {
                color: #8195a8;
                font-size: .72rem;
                line-height: 1.4;
            }

            .cs-tema-cerrar {
                width: 36px;
                height: 36px;
                flex: 0 0 36px;
                display: grid;
                place-items: center;
                border: 1px solid rgba(255,255,255,.11);
                border-radius: 50%;
                background: rgba(255,255,255,.045);
                color: #b7c8d7;
                cursor: pointer;
                padding: 0;
            }

            .cs-tema-cerrar svg {
                width: 18px;
                height: 18px;
            }

            .cs-tema-lista {
                flex: 1;
                min-height: 0;
                overflow-y: auto;
                overscroll-behavior: contain;
                -webkit-overflow-scrolling: touch;
                padding: 9px 13px 18px;
            }

            .cs-tema-opcion {
                width: 100%;
                min-height: 61px;
                display: flex;
                align-items: center;
                gap: 12px;
                padding: 9px 10px;
                margin: 3px 0;
                border: 1px solid transparent;
                border-radius: 12px;
                background: transparent;
                color: #e8f0f7;
                text-align: left;
                cursor: pointer;
                transition: background .16s ease, border-color .16s ease;
                -webkit-tap-highlight-color: transparent;
            }

            .cs-tema-opcion:hover {
                background: rgba(0,229,255,.055);
            }

            .cs-tema-opcion:active {
                background: rgba(0,229,255,.11);
            }

            .cs-tema-opcion:focus-visible {
                outline: 2px solid #00e5ff;
                outline-offset: 2px;
            }

            .cs-tema-opcion.cs-tema-seleccionado {
                background: linear-gradient(100deg,rgba(0,229,255,.105),rgba(255,43,214,.055));
                border-color: rgba(0,229,255,.32);
            }

            .cs-tema-opcion-icono {
                width: 39px;
                height: 39px;
                flex: 0 0 39px;
                display: grid;
                place-items: center;
                border-radius: 11px;
                background: rgba(0,229,255,.075);
                border: 1px solid rgba(0,229,255,.15);
            }

            .cs-tema-opcion-icono svg {
                width: 22px;
                height: 22px;
                display: block;
            }

            .cs-tema-opcion.cs-tema-seleccionado .cs-tema-opcion-icono {
                background: rgba(0,229,255,.13);
                border-color: rgba(0,229,255,.35);
                box-shadow: 0 0 14px rgba(0,229,255,.09);
            }

            .cs-tema-opcion-info {
                flex: 1;
                min-width: 0;
                display: flex;
                flex-direction: column;
                gap: 3px;
            }

            .cs-tema-opcion-nombre {
                font-size: .84rem;
                font-weight: 650;
                color: #edf5fc;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }

            .cs-tema-opcion-descripcion {
                color: #71899b;
                font-size: .67rem;
            }

            .cs-tema-check {
                width: 21px;
                height: 21px;
                flex: 0 0 21px;
                display: grid;
                place-items: center;
                color: #00e5ff;
                opacity: 0;
            }

            .cs-tema-check svg {
                width: 19px;
                height: 19px;
            }

            .cs-tema-seleccionado .cs-tema-check {
                opacity: 1;
            }

            .cs-tema-sin-resultados {
                padding: 24px 12px;
                text-align: center;
                color: #8296a8;
                font-size: .78rem;
            }

            @media (min-width: 700px) {
                .cs-tema-overlay {
                    align-items: center;
                    padding: 20px;
                }

                .cs-tema-sheet {
                    border-bottom: 1px solid rgba(0,229,255,.17);
                    border-radius: 20px;
                    max-height: min(75dvh, 620px);
                }

                .cs-tema-handle { margin-top: 13px; }
            }

            @media (prefers-reduced-motion: reduce) {
                .cs-sonido-item,
                .cs-fav-btn.on,
                #csPreviewBadge {
                    animation: none !important;
                }

                .cs-eq:not(.cs-eq-live) .cs-eq-bar {
                    animation: none !important;
                    height: 14px;
                }

                .cs-sonido-item.cs-cargando .cs-sonido-play-ico {
                    animation: none !important;
                }

                .cs-aj-pista,
                .cs-aj-pista::after,
                .cs-tema-sheet,
                .cs-tema-overlay {
                    transition: none !important;
                }
            }

            /* SWITCHES */

            .cs-aj-switch {
                position: relative;
                display: flex;
                align-items: center;
                gap: 10px;
                cursor: pointer;
                font-size: .8rem;
                color: #e6eef5;
            }

            .cs-aj-switch input {
                position: absolute;
                opacity: 0;
                width: 0;
                height: 0;
                margin: 0;
            }

            .cs-aj-pista {
                width: 38px;
                height: 22px;
                border-radius: 999px;
                flex-shrink: 0;
                background: rgba(255,255,255,.15);
                position: relative;
                transition: background .2s ease;
            }

            .cs-aj-pista::after {
                content: '';
                position: absolute;
                top: 3px;
                left: 3px;
                width: 16px;
                height: 16px;
                border-radius: 50%;
                background: #fff;
                transition: transform .2s ease;
            }

            .cs-aj-switch input:checked + .cs-aj-pista {
                background: linear-gradient(90deg,#ff2bd6,#00f0ff);
            }

            .cs-aj-switch input:checked + .cs-aj-pista::after {
                transform: translateX(16px);
            }

            .cs-aj-switch input:focus-visible + .cs-aj-pista {
                outline: 2px solid #00f0ff;
                outline-offset: 2px;
            }

            .cs-aj-nota {
                font-size: .66rem;
                color: #7d8f9f;
                line-height: 1.4;
            }
        `;

        document.head.appendChild(st);
    }

    /* ================================================================
       BOTONES DEL HEADER
       ================================================================ */

    function actualizarBotonesSonidoUbicacion() {
        var bS = $('csBtnAgregarSonido');
        var bU = $('csBtnUbicacion');

        if (bS) {
            bS.classList.toggle('cs-activo', !!NS.state.sonidoSeleccionado);
        }

        if (bU) {
            bU.classList.toggle('cs-activo', !!NS.state.ubicacionSeleccionada);
        }
    }

    function inyectarBotonesHeader() {
        var header = document.querySelector('.header .header-actions');

        if (!header) {
            U.warn('Header no encontrado');
            return;
        }

        if ($('csBtnAgregarSonido')) return;

        var btnSonido = document.createElement('button');
        btnSonido.id = 'csBtnAgregarSonido';
        btnSonido.type = 'button';
        btnSonido.className = 'cs-btn-header cs-btn-sonido';

        btnSonido.innerHTML =
            '<span class="cs-ico">♪</span>' +
            '<span class="cs-btn-txt" data-clave="videos_agregar_sonido">Agregar sonido</span>';

        btnSonido.addEventListener('click', function () {
            if (NS.sheets) NS.sheets.abrirModalSonidos();
        });

        var btnUbic = document.createElement('button');
        btnUbic.id = 'csBtnUbicacion';
        btnUbic.type = 'button';
        btnUbic.className = 'cs-btn-header cs-btn-ubicacion';

        btnUbic.innerHTML =
            '<span class="cs-ico">◆</span>' +
            '<span class="cs-btn-txt" data-clave="videos_ubicacion_btn">Ubicación</span>';

        btnUbic.addEventListener('click', function () {
            if (NS.sheets) NS.sheets.abrirModalUbicacion();
        });

        header.insertBefore(btnSonido, header.firstChild);
        header.insertBefore(btnUbic, btnSonido.nextSibling);
    }

    /* ================================================================
       SELECTOR SVG DE TEMAS
       ================================================================ */

    function svgTema(tipo) {
        var inicio =
            '<svg viewBox="0 0 24 24" fill="none" ' +
            'xmlns="http://www.w3.org/2000/svg" ' +
            'stroke="url(#csTemaGradient)" stroke-width="1.65" ' +
            'stroke-linecap="round" stroke-linejoin="round">' +
            '<defs>' +
                '<linearGradient id="csTemaGradient" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">' +
                    '<stop stop-color="#00E5FF"/>' +
                    '<stop offset="1" stop-color="#FF2BD6"/>' +
                '</linearGradient>' +
            '</defs>';

        var iconos = {
            tecnologia:
                '<rect x="3" y="4" width="18" height="13" rx="2"/>' +
                '<path d="M8 21h8M12 17v4M9 10l2 2 4-4"/>',

            gaming:
                '<path d="M6 10h12a3 3 0 0 1 2.8 3.9l-1.1 3.3a2 2 0 0 1-3.3.8L14 15H10l-2.4 3a2 2 0 0 1-3.3-.8l-1.1-3.3A3 3 0 0 1 6 10Z"/>' +
                '<path d="M7 12v4M5 14h4M16 13h.01M18 15h.01"/>',

            musica:
                '<path d="M9 18V5l12-2v13"/>' +
                '<circle cx="6" cy="18" r="3"/>' +
                '<circle cx="18" cy="16" r="3"/>',

            deportes:
                '<circle cx="12" cy="12" r="9"/>' +
                '<path d="m12 3 3 6-3 6-3-6 3-6ZM3 12h6l3 9 3-9h6"/>',

            educacion:
                '<path d="m3 9 9-5 9 5-9 5-9-5Z"/>' +
                '<path d="M7 11v5c3 3 7 3 10 0v-5M21 9v7"/>',

            ciencia:
                '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>' +
                '<path d="M8 15h8M10 18h4"/>',

            arte:
                '<path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.5-3.3 1.5 1.5 0 0 1 1.1-2.5H18a3 3 0 0 0 3-3c0-5.1-4-9.2-9-9.2Z"/>' +
                '<circle cx="7.5" cy="11" r=".8"/>' +
                '<circle cx="10" cy="7.5" r=".8"/>' +
                '<circle cx="15" cy="8" r=".8"/>',

            cocina:
                '<path d="M4 12h16M6 12v7h12v-7M8 12V7a4 4 0 0 1 8 0v5"/>' +
                '<path d="M12 3v2M3 21h18"/>',

            viajes:
                '<path d="m21 3-7 18-4-8-8-4 19-6Z"/>' +
                '<path d="M21 3 10 13"/>',

            naturaleza:
                '<path d="M20 4c-9 0-15 4-15 11a5 5 0 0 0 5 5c7 0 11-6 10-16Z"/>' +
                '<path d="M4 21c3-5 7-8 12-11"/>',

            animales:
                '<path d="M8 10c-1-2-3-3-4-2-2 2 0 5 2 6M16 10c1-2 3-3 4-2 2 2 0 5-2 6"/>' +
                '<path d="M7 15c0-3 2-5 5-5s5 2 5 5c0 3-2 5-5 5s-5-2-5-5Z"/>' +
                '<path d="M10 15h.01M14 15h.01M12 17v.01"/>',

            humor:
                '<circle cx="12" cy="12" r="9"/>' +
                '<path d="M8 14s1.5 3 4 3 4-3 4-3M9 9h.01M15 9h.01"/>',

            noticias:
                '<path d="M5 4h14v16H5z"/>' +
                '<path d="M8 8h8M8 12h8M8 16h5"/>',

            negocios:
                '<rect x="3" y="7" width="18" height="14" rx="2"/>' +
                '<path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 12h18M10 12v2h4v-2"/>',

            moda:
                '<path d="m8 4 4 2 4-2 5 4-3 4-2-2v11H8V10l-2 2-3-4 5-4Z"/>',

            belleza:
                '<path d="M8 3h8v4H8zM7 7h10l2 14H5L7 7Z"/>' +
                '<path d="M9 11h6"/>',

            salud:
                '<path d="M12 21s-9-5.5-9-12a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6.5-9 12-9 12Z"/>' +
                '<path d="M8 12h8M12 8v8"/>',

            fotografia:
                '<rect x="3" y="6" width="18" height="14" rx="2"/>' +
                '<circle cx="12" cy="13" r="4"/>' +
                '<path d="m8 6 1.5-3h5L16 6"/>',

            cine:
                '<rect x="3" y="5" width="18" height="14" rx="2"/>' +
                '<path d="m10 9 5 3-5 3V9Z"/>',

            familia:
                '<circle cx="12" cy="8" r="3"/>' +
                '<path d="M5 21v-2a7 7 0 0 1 14 0v2M5 8a3 3 0 0 0 0 6M19 8a3 3 0 0 1 0 6"/>',

            comunidad:
                '<circle cx="9" cy="8" r="3"/>' +
                '<circle cx="17" cy="9" r="2.5"/>' +
                '<path d="M3 21v-2a6 6 0 0 1 12 0v2M15 16a5 5 0 0 1 6 5"/>',

            ciencia_social:
                '<circle cx="12" cy="12" r="9"/>' +
                '<path d="M12 7v5l3 2M8 3l-2 2M16 3l2 2"/>',

            mascotas:
                '<path d="M12 20c-4 0-7-2-7-5 0-2 2-4 4-4l3 1 3-1c2 0 4 2 4 4 0 3-3 5-7 5Z"/>' +
                '<circle cx="6" cy="8" r="1.5"/>' +
                '<circle cx="10" cy="5" r="1.5"/>' +
                '<circle cx="14" cy="5" r="1.5"/>' +
                '<circle cx="18" cy="8" r="1.5"/>',

            default:
                '<path d="M12 3 20 8v8l-8 5-8-5V8l8-5Z"/>' +
                '<path d="m8 12 2.5 2.5L16 9"/>'
        };

        return inicio + (iconos[tipo] || iconos.default) + '</svg>';
    }

    /* Identifica temas por nombre o slug. */
    function identificarIconoTema(tema) {
        if (!tema) return 'default';

        var texto = [
            tema.slug || '',
            tema.nombre || '',
            tema.nombre_nativo || '',
            tema.codigo || ''
        ].join(' ').toLowerCase();

        texto = texto.normalize
            ? texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            : texto;

        var mapa = [
            ['tecnologia', /tecnolog|technology|tech|informatica|software|programacion|digital/],
            ['gaming', /gaming|videojuego|video game|juego|game|esports|e-sport/],
            ['musica', /musica|music|audio|cancion|canto|instrument/],
            ['deportes', /deporte|sport|futbol|football|soccer|basquet|basket|fitness/],
            ['educacion', /educacion|education|escuela|school|aprendizaje|learning|estudio/],
            ['ciencia', /ciencia|science|investigacion|research|fisica|quimica/],
            ['arte', /arte|art|dibujo|pintura|ilustracion|creatividad/],
            ['cocina', /cocina|cooking|gastronomia|gastronomy|receta|food|comida/],
            ['viajes', /viaje|travel|turismo|tourism|aventura|adventure/],
            ['naturaleza', /naturaleza|nature|medio ambiente|environment|ecologia|ecology/],
            ['animales', /animal|fauna|wildlife/],
            ['humor', /humor|comedia|comedy|meme|chiste|funny/],
            ['noticias', /noticia|news|actualidad|periodismo/],
            ['negocios', /negocio|business|emprend|empresa|economia|finanza/],
            ['moda', /moda|fashion|ropa|style|estilo/],
            ['belleza', /belleza|beauty|maquillaje|makeup|cosmet/],
            ['salud', /salud|health|bienestar|wellness|medicina/],
            ['fotografia', /fotografia|photography|foto|camera|camara/],
            ['cine', /cine|cinema|film|pelicula|movie|series/],
            ['familia', /familia|family|infancia|parent/],
            ['comunidad', /comunidad|community|social|sociedad/],
            ['ciencia_social', /historia|history|cultura|culture|filosofia|politica/],
            ['mascotas', /mascota|pet|perro|gato/]
        ];

        for (var i = 0; i < mapa.length; i++) {
            if (mapa[i][1].test(texto)) {
                return mapa[i][0];
            }
        }

        return 'default';
    }

    function obtenerNombreTema(tema) {
        if (!tema) return vt('videos_ajustes_sin_tema', 'Sin tema');
        return tema.nombre || tema.nombre_nativo || tema.codigo || 'Tema';
    }

    function obtenerDescripcionTema(tema) {
        if (!tema) return 'Selecciona una categoría para tu video';

        return tema.descripcion || tema.descripcion_corta || 'Categoría de publicación';
    }

    var temaOverlay = null;
    var temaTrigger = null;
    var temaHidden = null;
    var temaLista = null;
    var temaActual = null;
    var temaSheetAbierto = false;

    function obtenerCatalogoTemas() {
        var cat = NS.state.catalogos || {};
        return Array.isArray(cat.temas) ? cat.temas : [];
    }

    function obtenerTemaSeleccionado() {
        var lista = obtenerCatalogoTemas();
        var id = NS.state.temaId;

        if (!id) return null;

        for (var i = 0; i < lista.length; i++) {
            if (String(lista[i].id) === String(id)) {
                return lista[i];
            }
        }

        return null;
    }

    function actualizarVistaTema() {
        temaHidden = $('csAjTema');
        temaTrigger = $('csAjTemaTrigger');

        if (!temaHidden || !temaTrigger) return;

        var tema = obtenerTemaSeleccionado();
        var nombre = obtenerNombreTema(tema);
        var icono = identificarIconoTema(tema);

        var iconoCont = temaTrigger.querySelector('.cs-aj-tema-icono');
        var nombreCont = temaTrigger.querySelector('.cs-aj-tema-nombre');
        var descCont = temaTrigger.querySelector('.cs-aj-tema-descripcion');

        if (iconoCont) iconoCont.innerHTML = svgTema(icono);
        if (nombreCont) nombreCont.textContent = nombre;

        if (descCont) {
            descCont.textContent = tema
                ? obtenerDescripcionTema(tema)
                : 'Selecciona una categoría para tu video';
        }

        var sinTemas = obtenerCatalogoTemas().length === 0;

        temaTrigger.disabled = sinTemas;
        temaTrigger.setAttribute('aria-expanded', temaSheetAbierto ? 'true' : 'false');

        if (temaOverlay && temaLista) {
            pintarOpcionesTemas();
        }
    }

    function crearOpcionTema(tema, seleccionado) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cs-tema-opcion';

        if (seleccionado) {
            btn.classList.add('cs-tema-seleccionado');
        }

        btn.setAttribute('data-tema-id', String(tema.id));
        btn.setAttribute('aria-pressed', seleccionado ? 'true' : 'false');

        var icono = document.createElement('span');
        icono.className = 'cs-tema-opcion-icono';
        icono.innerHTML = svgTema(identificarIconoTema(tema));

        var info = document.createElement('span');
        info.className = 'cs-tema-opcion-info';

        var nombre = document.createElement('span');
        nombre.className = 'cs-tema-opcion-nombre';
        nombre.textContent = obtenerNombreTema(tema);

        var descripcion = document.createElement('span');
        descripcion.className = 'cs-tema-opcion-descripcion';
        descripcion.textContent = obtenerDescripcionTema(tema);

        var check = document.createElement('span');
        check.className = 'cs-tema-check';
        check.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
            'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="m5 12 4 4L19 6"/>' +
            '</svg>';

        info.appendChild(nombre);
        info.appendChild(descripcion);

        btn.appendChild(icono);
        btn.appendChild(info);
        btn.appendChild(check);

        btn.addEventListener('click', function () {
            seleccionarTema(tema.id);
        });

        return btn;
    }

    function pintarOpcionesTemas() {
        if (!temaLista) return;

        temaLista.innerHTML = '';

        var lista = obtenerCatalogoTemas();
        var idActual = NS.state.temaId;

        var sinTema = document.createElement('button');
        sinTema.type = 'button';
        sinTema.className = 'cs-tema-opcion';

        var sinTemaSeleccionado = !idActual;

        if (sinTemaSeleccionado) {
            sinTema.classList.add('cs-tema-seleccionado');
        }

        sinTema.setAttribute('aria-pressed', sinTemaSeleccionado ? 'true' : 'false');

        var iconoSinTema = document.createElement('span');
        iconoSinTema.className = 'cs-tema-opcion-icono';
        iconoSinTema.innerHTML = svgTema('default');

        var infoSinTema = document.createElement('span');
        infoSinTema.className = 'cs-tema-opcion-info';

        var nombreSinTema = document.createElement('span');
        nombreSinTema.className = 'cs-tema-opcion-nombre';
        nombreSinTema.textContent = vt('videos_ajustes_sin_tema', 'Sin tema');

        var descSinTema = document.createElement('span');
        descSinTema.className = 'cs-tema-opcion-descripcion';
        descSinTema.textContent = 'Publicar sin una categoría específica';

        var checkSinTema = document.createElement('span');
        checkSinTema.className = 'cs-tema-check';
        checkSinTema.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
            'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="m5 12 4 4L19 6"/>' +
            '</svg>';

        infoSinTema.appendChild(nombreSinTema);
        infoSinTema.appendChild(descSinTema);

        sinTema.appendChild(iconoSinTema);
        sinTema.appendChild(infoSinTema);
        sinTema.appendChild(checkSinTema);

        sinTema.addEventListener('click', function () {
            seleccionarTema(null);
        });

        temaLista.appendChild(sinTema);

        if (!lista.length) {
            var vacio = document.createElement('div');
            vacio.className = 'cs-tema-sin-resultados';
            vacio.textContent = 'No hay categorías disponibles por el momento.';
            temaLista.appendChild(vacio);
            return;
        }

        lista.forEach(function (tema) {
            temaLista.appendChild(
                crearOpcionTema(
                    tema,
                    !!idActual && String(tema.id) === String(idActual)
                )
            );
        });
    }

    function crearTemaSheet() {
        if (temaOverlay) return temaOverlay;

        var overlay = document.createElement('div');
        overlay.className = 'cs-tema-overlay';
        overlay.setAttribute('aria-hidden', 'true');

        var sheet = document.createElement('section');
        sheet.className = 'cs-tema-sheet';
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-modal', 'true');
        sheet.setAttribute('aria-labelledby', 'csTemaTitulo');

        var handle = document.createElement('div');
        handle.className = 'cs-tema-handle';
        handle.setAttribute('aria-hidden', 'true');

        var header = document.createElement('div');
        header.className = 'cs-tema-header';

        var headerInfo = document.createElement('div');
        headerInfo.className = 'cs-tema-header-info';

        var titulo = document.createElement('div');
        titulo.id = 'csTemaTitulo';
        titulo.className = 'cs-tema-titulo';
        titulo.textContent = 'Selecciona un tema';

        var subtitulo = document.createElement('div');
        subtitulo.className = 'cs-tema-subtitulo';
        subtitulo.textContent = 'Elige la categoría que mejor representa tu video';

        headerInfo.appendChild(titulo);
        headerInfo.appendChild(subtitulo);

        var cerrar = document.createElement('button');
        cerrar.type = 'button';
        cerrar.className = 'cs-tema-cerrar';
        cerrar.setAttribute('aria-label', 'Cerrar selector');

        cerrar.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
            'stroke-width="2" stroke-linecap="round">' +
            '<path d="m18 6-12 12M6 6l12 12"/>' +
            '</svg>';

        cerrar.addEventListener('click', cerrarTemaSheet);

        header.appendChild(headerInfo);
        header.appendChild(cerrar);

        var lista = document.createElement('div');
        lista.className = 'cs-tema-lista';
        lista.setAttribute('role', 'listbox');
        lista.setAttribute('aria-label', 'Categorías disponibles');

        sheet.appendChild(handle);
        sheet.appendChild(header);
        sheet.appendChild(lista);

        overlay.appendChild(sheet);

        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) {
                cerrarTemaSheet();
            }
        });

        temaOverlay = overlay;
        temaLista = lista;

        document.body.appendChild(overlay);

        return overlay;
    }

    function abrirTemaSheet() {
        if (!temaTrigger || temaTrigger.disabled) return;

        crearTemaSheet();
        pintarOpcionesTemas();

        temaSheetAbierto = true;

        temaOverlay.setAttribute('aria-hidden', 'false');
        temaTrigger.setAttribute('aria-expanded', 'true');

        document.body.appendChild(temaOverlay);

        requestAnimationFrame(function () {
            temaOverlay.classList.add('cs-tema-visible');
        });

        document.addEventListener('keydown', manejarTecladoTema);

        document.body.style.overflow = 'hidden';

        var seleccionada = temaLista.querySelector('.cs-tema-seleccionado');

        if (seleccionada) {
            seleccionada.focus({ preventScroll: true });
        }
    }

    function cerrarTemaSheet() {
        if (!temaOverlay || !temaSheetAbierto) return;

        temaSheetAbierto = false;

        temaOverlay.classList.remove('cs-tema-visible');
        temaOverlay.setAttribute('aria-hidden', 'true');

        if (temaTrigger) {
            temaTrigger.setAttribute('aria-expanded', 'false');
        }

        document.removeEventListener('keydown', manejarTecladoTema);

        document.body.style.overflow = '';

        if (temaTrigger) {
            temaTrigger.focus({ preventScroll: true });
        }
    }

    function manejarTecladoTema(e) {
        if (!temaSheetAbierto) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            cerrarTemaSheet();
            return;
        }

        if (e.key === 'Tab') {
            var botones = temaLista.querySelectorAll('button:not(:disabled)');
            if (!botones.length) return;

            var primero = botones[0];
            var ultimo = botones[botones.length - 1];

            if (e.shiftKey && document.activeElement === primero) {
                e.preventDefault();
                ultimo.focus();
            } else if (!e.shiftKey && document.activeElement === ultimo) {
                e.preventDefault();
                primero.focus();
            }
        }
    }

    function seleccionarTema(id) {
        var lista = obtenerCatalogoTemas();
        var valido = id === null || id === '';

        if (!valido) {
            valido = lista.some(function (tema) {
                return String(tema.id) === String(id);
            });
        }

        if (!valido) return;

        var valor = id || null;

        if (NS.state.temaId !== valor) {
            NS.ajustes.setAjuste('temaId', valor);
        }

        temaHidden = $('csAjTema');

        if (temaHidden) {
            temaHidden.value = valor === null ? '' : String(valor);

            temaHidden.dispatchEvent(new Event('change', {
                bubbles: true
            }));
        }

        actualizarVistaTema();
        cerrarTemaSheet();
    }

    /* ================================================================
       PANEL DE AJUSTES
       ================================================================ */

    var ajustesListeners = false;
    var ajustesIntentos = 0;
    var MAX_INTENTOS_AJUSTES = 40;

    function crearSwitch(id, texto) {
        var label = document.createElement('label');
        label.className = 'cs-aj-switch';
        label.setAttribute('for', id);

        var input = document.createElement('input');
        input.type = 'checkbox';
        input.id = id;

        var pista = document.createElement('span');
        pista.className = 'cs-aj-pista';
        pista.setAttribute('aria-hidden', 'true');

        var txt = document.createElement('span');
        txt.className = 'cs-aj-txt';
        txt.textContent = texto;

        label.appendChild(input);
        label.appendChild(pista);
        label.appendChild(txt);

        return label;
    }

    function construirPanelAjustes() {
        var panel = document.createElement('div');
        panel.id = 'csAjustes';
        panel.className = 'cs-ajustes';

        var titulo = document.createElement('div');
        titulo.className = 'cs-aj-titulo';
        titulo.textContent = vt('videos_ajustes_titulo', 'Ajustes de publicación');

        panel.appendChild(titulo);

        /* SELECTOR DE TEMA PERSONALIZADO */

        var filaTema = document.createElement('div');
        filaTema.className = 'cs-aj-fila';

        var lblTema = document.createElement('label');
        lblTema.setAttribute('for', 'csAjTemaTrigger');
        lblTema.textContent = vt('videos_ajustes_tema', 'Tema');

        var controlTema = document.createElement('div');
        controlTema.className = 'cs-aj-tema-control';

        /*
         * Se conserva #csAjTema como input oculto.
         * Los módulos existentes pueden continuar leyendo su valor.
         */

        var inputTema = document.createElement('input');
        inputTema.type = 'hidden';
        inputTema.id = 'csAjTema';
        inputTema.name = 'temaId';

        var trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.id = 'csAjTemaTrigger';
        trigger.className = 'cs-aj-tema-trigger';
        trigger.setAttribute('aria-haspopup', 'dialog');
        trigger.setAttribute('aria-expanded', 'false');

        trigger.innerHTML =
            '<span class="cs-aj-tema-icono">' + svgTema('default') + '</span>' +
            '<span class="cs-aj-tema-textos">' +
                '<span class="cs-aj-tema-nombre">Sin tema</span>' +
                '<span class="cs-aj-tema-descripcion">Selecciona una categoría para tu video</span>' +
            '</span>' +
            '<svg class="cs-aj-tema-chevron" viewBox="0 0 24 24" fill="none" ' +
            'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="m6 9 6 6 6-6"/>' +
            '</svg>';

        trigger.addEventListener('click', abrirTemaSheet);

        controlTema.appendChild(inputTema);
        controlTema.appendChild(trigger);

        filaTema.appendChild(lblTema);
        filaTema.appendChild(controlTema);

        panel.appendChild(filaTema);

        /* IDIOMA */

        var filaIdioma = document.createElement('div');
        filaIdioma.className = 'cs-aj-fila';

        var lblIdioma = document.createElement('label');
        lblIdioma.setAttribute('for', 'csAjIdioma');
        lblIdioma.textContent = vt('videos_ajustes_idioma', 'Idioma');

        var selIdioma = document.createElement('select');
        selIdioma.id = 'csAjIdioma';

        filaIdioma.appendChild(lblIdioma);
        filaIdioma.appendChild(selIdioma);

        panel.appendChild(filaIdioma);

        panel.appendChild(
            crearSwitch(
                'csAjDescarga',
                vt('videos_ajustes_descarga', 'Permitir descargar')
            )
        );

        panel.appendChild(
            crearSwitch(
                'csAjSensible',
                vt('videos_ajustes_sensible', 'Contenido sensible')
            )
        );

        panel.appendChild(
            crearSwitch(
                'csAjMeme',
                vt('videos_ajustes_meme', 'Permitir usar como meme')
            )
        );

        var nota = document.createElement('div');
        nota.id = 'csAjNota';
        nota.className = 'cs-aj-nota';

        panel.appendChild(nota);

        return panel;
    }

    /* ================================================================
       SELECTOR DE IDIOMAS
       ================================================================ */

    function llenarSelect(sel, opcionVacia, lista, textoDe, valorActual) {
        sel.innerHTML = '';

        var vacia = document.createElement('option');
        vacia.value = '';
        vacia.textContent = opcionVacia;

        sel.appendChild(vacia);

        lista.forEach(function (item) {
            var op = document.createElement('option');
            op.value = item.id;
            op.textContent = textoDe(item);
            sel.appendChild(op);
        });

        sel.value = valorActual && lista.some(function (x) {
            return String(x.id) === String(valorActual);
        }) ? valorActual : '';
    }

    /* ================================================================
       SINCRONIZACIÓN DE AJUSTES
       ================================================================ */

    function sincronizarAjustes() {
        var cat = NS.state.catalogos || {
            temas: [],
            idiomas: [],
            error: false
        };

        var selIdioma = $('csAjIdioma');

        temaHidden = $('csAjTema');
        temaTrigger = $('csAjTemaTrigger');

        if (temaHidden) {
            temaHidden.value = NS.state.temaId || '';
        }

        if (temaTrigger) {
            actualizarVistaTema();
        }

        if (selIdioma) {
            llenarSelect(
                selIdioma,
                vt('videos_ajustes_sin_idioma', 'Sin idioma'),
                Array.isArray(cat.idiomas) ? cat.idiomas : [],
                function (i) {
                    return i.nombre_nativo || i.nombre || i.codigo;
                },
                NS.state.idiomaId
            );

            selIdioma.disabled = !cat.idiomas || cat.idiomas.length === 0;
        }

        var d = $('csAjDescarga');
        var s = $('csAjSensible');
        var m = $('csAjMeme');

        if (d) d.checked = NS.state.permitirDescarga !== false;
        if (s) s.checked = NS.state.esSensible === true;
        if (m) m.checked = NS.state.permiteMeme === true;

        var nota = $('csAjNota');

        if (nota) {
            var texto = '';

            if (cat.error) {
                texto = 'No se pudieron cargar algunas opciones. Puedes publicar igual.';
            } else if (cat.cargado && (!cat.temas || cat.temas.length === 0)) {
                texto = 'Aún no hay temas disponibles. Puedes publicar sin tema.';
            } else if (NS.state.permiteMeme) {
                texto = 'Otros podrán usar tu video como meme.';
            } else {
                texto = 'Si permites el meme, otros podrán usar tu video en sus propias publicaciones.';
            }

            nota.textContent = texto;
        }
    }

    /* ================================================================
       EVENTOS DE AJUSTES
       ================================================================ */

    function engancharAjustes() {
        if (ajustesListeners) return;

        var panel = $('csAjustes');
        if (!panel) return;

        ajustesListeners = true;

        panel.addEventListener('change', function (e) {
            var t = e.target;
            if (!t) return;

            if (t.id === 'csAjTema') {
                /*
                 * Contrato original conservado.
                 * El selector visual actualiza este mismo input.
                 */
                NS.ajustes.setAjuste('temaId', t.value || null);

            } else if (t.id === 'csAjIdioma') {
                NS.ajustes.setAjuste('idiomaId', t.value || null, true);

            } else if (t.id === 'csAjDescarga') {
                NS.ajustes.setAjuste('permitirDescarga', t.checked);

            } else if (t.id === 'csAjSensible') {
                NS.ajustes.setAjuste('esSensible', t.checked);

            } else if (t.id === 'csAjMeme') {
                NS.ajustes.setAjuste('permiteMeme', t.checked);

            } else {
                return;
            }

            sincronizarAjustes();

            document.dispatchEvent(new CustomEvent('csariels:publicacion:ajustes', {
                detail: NS.ajustes.ajustesActuales()
            }));
        });
    }

    /* ================================================================
       INYECCIÓN DEL PANEL
       ================================================================ */

    async function inyectarAjustesPublicacion() {
        if (!NS.ajustes) return false;

        var form = $('formSubirVideo');
        if (!form) return false;

        if (!$('csAjustes')) {
            var panel = construirPanelAjustes();
            var barra = form.querySelector('.pf-composer-barra');

            if (barra && barra.parentNode) {
                barra.parentNode.insertBefore(panel, barra);
            } else {
                form.appendChild(panel);
            }
        }

        if (!NS.state.catalogos || !NS.state.catalogos.cargado) {
            await NS.ajustes.cargarCatalogos();
        }

        if (!NS.state.idiomaManual && !NS.state.idiomaId) {
            var idioma = await NS.ajustes.idiomaPredeterminado();

            if (idioma) {
                NS.ajustes.setAjuste('idiomaId', idioma);
            }
        }

        engancharAjustes();
        sincronizarAjustes();

        return true;
    }

    /* ================================================================
       REINTENTO DE INICIALIZACIÓN
       ================================================================ */

    function iniciarAjustesCuandoListo() {
        inyectarAjustesPublicacion().then(function (ok) {
            if (!ok && ajustesIntentos++ < MAX_INTENTOS_AJUSTES) {
                setTimeout(iniciarAjustesCuandoListo, 250);
            }
        }).catch(function (e) {
            U.warn(
                'Ajustes de publicación no disponibles:',
                e && e.message ? e.message : e
            );
        });
    }

    /* ================================================================
       CAMBIO DE SESIÓN
       ================================================================ */

    function engancharCambioSesion() {
        var sb = U.getSupabaseClient();

        if (!sb || !sb.auth || typeof sb.auth.onAuthStateChange !== 'function') {
            return;
        }

        sb.auth.onAuthStateChange(function (evento) {
            if (evento !== 'SIGNED_IN') return;
            if (NS.state.idiomaManual) return;

            NS.ajustes.idiomaPredeterminado().then(function (idioma) {
                if (idioma && !NS.state.idiomaManual) {
                    NS.ajustes.setAjuste('idiomaId', idioma);
                    sincronizarAjustes();
                }
            });
        });
    }

    /* ================================================================
       ARRANQUE
       ================================================================ */

    function arrancarAjustes() {
        inyectarEstilosExtra();
        iniciarAjustesCuandoListo();
        engancharCambioSesion();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arrancarAjustes, {
            once: true
        });
    } else {
        arrancarAjustes();
    }

    /* ================================================================
       EXPOSICIÓN PÚBLICA
       ================================================================ */

    NS.ui = {
        csToast: csToast,
        csConfirm: csConfirm,

        marcaHTML: marcaHTML,
        asegurarMarca: asegurarMarca,
        iniciarMarcaFeed: iniciarMarcaFeed,

        inyectarEstilosFeed: inyectarEstilosFeed,
        inyectarEstilosExtra: inyectarEstilosExtra,

        inyectarBotonesHeader: inyectarBotonesHeader,
        actualizarBotonesSonidoUbicacion: actualizarBotonesSonidoUbicacion,

        inyectarAjustesPublicacion: inyectarAjustesPublicacion,
        sincronizarAjustes: sincronizarAjustes,

        abrirTemaSheet: abrirTemaSheet,
        cerrarTemaSheet: cerrarTemaSheet
    };

})();