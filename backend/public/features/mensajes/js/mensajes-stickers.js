// ================================================================
// MENSAJES · STICKERS v2.0
// Ruta: backend/public/features/mensajes/js/mensajes-stickers.js
// Reemplaza por completo a v1.1. Mismas clases CSS (mensajes-stickers.css)
// y mismas dependencias (cargar después de mensajes-chats.js):
//   core: db, user, current, auth, toast, esc, enviarMensajeChat,
//         generarClientMessageId, subirViaBackend, esErrorContenidoNoPermitido,
//         NeonModal
//   chats: append, recargarBandeja
//
// Cambios v2.0:
//  - CAUSA DE "Archivo no disponible": los stickers creados cuando los
//    adjuntos aún iban a R2 guardaron path_chat = "chat-attachments/<uid>/…".
//    Al enviarlos se armaba bucket://chat-attachments/chat-attachments/…,
//    una ruta que no existe en Supabase. Ahora, al enviar un sticker con
//    ruta legada, se vuelve a subir su copia de biblioteca (una sola vez)
//    y se actualiza path_chat. Los mensajes viejos ya enviados se arreglan
//    con POST /api/media/admin/adjuntos-r2 (ver instrucciones aparte).
//  - Caché con TTL: URLs firmadas 50 min (vencen a los 60), lista de BD
//    5 min. Abrir el panel dentro de esa ventana no hace ninguna petición.
//  - Firmado en LOTE (createSignedUrls): 1 petición en vez de hasta 30.
//  - Peticiones duplicadas colapsadas (una sola carga en vuelo).
//  - Guardar: biblioteca y copia de chat se suben EN PARALELO; el sticker
//    nuevo aparece al instante con su imagen local (sin recargar ni firmar).
//  - Eliminar: optimista, con reversión si falla.
//  - Enviar: el panel se cierra al tocar; se evita adjuntar el sticker a
//    otro chat si el usuario cambió de conversación mientras se enviaba.
//  - Todas las esperas de red tienen límite de tiempo y botón Reintentar:
//    el panel ya no puede quedarse en "Cargando…".
//  - Recorte/edición: redibujo agrupado por frame, Escape cierra, y no se
//    abre el teclado solo en pantallas táctiles.
// ================================================================
(function () {
    'use strict';

    if (window.__csStickersLoaded) return;
    window.__csStickersLoaded = true;

    const STK_MAX = 30;
    const STK_BUCKET = 'stickers';
    const STK_TAM_SALIDA = 512;
    const STK_MAX_ORIGEN_MB = 8;
    const STK_URL_TTL_S = 3600;
    const STK_URL_VIDA_MS = 50 * 60 * 1000;
    const STK_LISTA_VIDA_MS = 5 * 60 * 1000;
    const STK_RED_MS = 15000;
    const STK_SUBIDA_MS = 45000;
    const STK_MIN_PX = 60;

    const STK_TEXTO_MAX = 40;
    const STK_COLORES = ['#ffffff', '#000000', '#d4af37', '#00e5ff', '#ff3366', '#35c88a'];
    const STK_TAMANOS = { s: 0.10, m: 0.16, l: 0.24 };

    /* Elemento de la lista: { id, path_biblioteca, path_chat, url, urlTs, local } */
    let stkLista = [];
    let stkListaTs = 0;
    let stkUid = null;
    let stkCargando = null;
    let stkGuardando = false;
    let stkEnviando = false;
    let stkPanel = null;
    let stkBtn = null;
    let stkEstiloListo = false;
    const stkSanados = new Map();

    /* ---------------- Utilidades ---------------- */

    function stkConLimite(promesa, ms) {
        return new Promise(function (resolve, reject) {
            const t = setTimeout(function () { reject(new Error('timeout')); }, ms);
            Promise.resolve(promesa).then(
                function (v) { clearTimeout(t); resolve(v); },
                function (e) { clearTimeout(t); reject(e); }
            );
        });
    }

    function stkClamp(v, min, max) {
        return Math.max(min, Math.min(max, v));
    }

    function stkMensajeError(e, porDefecto) {
        if (e && e.message === 'timeout') return 'La operación tardó demasiado. Revisa tu conexión.';
        return (e && e.message) || porDefecto;
    }

    function stkUrlVigente(s) {
        return !!(s && s.url && (s.local || Date.now() - s.urlTs < STK_URL_VIDA_MS));
    }

    function stkLiberarLocal(s) {
        if (s && s.local && s.url) {
            try { URL.revokeObjectURL(s.url); } catch (_) { /* sin efecto */ }
        }
    }

    function stkLimpiarCache() {
        stkLista.forEach(stkLiberarLocal);
        stkLista = [];
        stkListaTs = 0;
        stkSanados.clear();
    }

    function stkConEscape(cerrar) {
        const h = function (e) {
            if (e.key === 'Escape') { e.stopPropagation(); cerrar(); }
        };
        document.addEventListener('keydown', h, true);
        return function () { document.removeEventListener('keydown', h, true); };
    }

    /* ---------------- Estilos propios del editor ---------------- */

    function stkInstalarEstilos() {
        if (stkEstiloListo) return;
        stkEstiloListo = true;
        const s = document.createElement('style');
        s.id = 'cs-stk-editor-styles';
        s.textContent = `
            .cs-stk-ed-stage {
                flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center;
                padding: 10px; overflow: hidden;
            }
            .cs-stk-ed-stage canvas {
                max-width: 100%; max-height: 100%; touch-action: none; cursor: grab;
                background: repeating-conic-gradient(#1a2330 0% 25%, #0c131b 0% 50%) 50% / 16px 16px;
                border-radius: 10px;
            }
            .cs-stk-ed-tools {
                padding: 10px 14px calc(12px + env(safe-area-inset-bottom, 0px));
                display: flex; flex-direction: column; gap: 10px; color: #f3f5f7;
            }
            .cs-stk-ed-input {
                width: 100%; padding: 10px 12px; border-radius: 10px; outline: 0;
                border: 1px solid rgba(255,255,255,.16); background: #121b25; color: #f3f5f7;
                font-size: .95rem;
            }
            .cs-stk-ed-input:focus { border-color: #d4af37; }
            .cs-stk-ed-row { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
            .cs-stk-ed-color {
                width: 30px; height: 30px; border-radius: 50%; cursor: pointer;
                border: 2px solid rgba(255,255,255,.2); padding: 0;
            }
            .cs-stk-ed-color.activo { border-color: #fff; box-shadow: 0 0 0 2px #d4af37; }
            .cs-stk-ed-tam {
                min-width: 40px; height: 34px; padding: 0 12px; border-radius: 9px; cursor: pointer;
                border: 1px solid rgba(255,255,255,.16); background: #121b25; color: #f3f5f7; font-weight: 700;
            }
            .cs-stk-ed-tam.activo { background: #d4af37; color: #0c131b; border-color: #d4af37; }
            .cs-stk-ed-sin {
                border: 0; background: transparent; color: #8b98a7; font-size: .85rem; cursor: pointer; padding: 6px 4px;
            }
            .cs-stk-ed-hint { font-size: .72rem; color: #8b98a7; text-align: center; }
            .cs-stk-retry {
                margin-left: 8px; padding: 6px 12px; border-radius: 8px; cursor: pointer;
                border: 1px solid rgba(212,175,55,.5); background: transparent; color: #d4af37; font-weight: 600;
            }
        `;
        document.head.appendChild(s);
    }

    /* ---------------- Botón en el composer ---------------- */

    function stkCrearBoton() {
        if (document.getElementById('stickerBtn')) return;
        const audioBtn = document.getElementById('audio');
        if (!audioBtn || !audioBtn.parentNode) return;

        stkBtn = document.createElement('button');
        stkBtn.type = 'button';
        stkBtn.id = 'stickerBtn';
        stkBtn.className = 'btn-stk';
        stkBtn.setAttribute('aria-label', 'Stickers');
        stkBtn.innerHTML = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3H6a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3V9z"/><path d="M15 3v6h6"/></svg>';
        stkBtn.addEventListener('click', stkAbrirPanel);
        audioBtn.parentNode.insertBefore(stkBtn, audioBtn);

        stkSincronizarVisibilidad();
        const vb = document.getElementById('voiceBot');
        if (vb) {
            new MutationObserver(stkSincronizarVisibilidad).observe(vb, { attributes: true, attributeFilter: ['hidden'] });
        }
    }

    /* Los stickers no aplican a Marquinhos: se oculta cuando su botón de voz está visible. */
    function stkSincronizarVisibilidad() {
        if (!stkBtn) return;
        const vb = document.getElementById('voiceBot');
        stkBtn.hidden = vb ? !vb.hidden : false;
    }

    /* ---------------- Panel de biblioteca ---------------- */

    function stkAsegurarPanel() {
        if (stkPanel) return stkPanel;
        stkPanel = document.createElement('div');
        stkPanel.id = 'csStkBackdrop';
        stkPanel.innerHTML = `
            <div class="cs-stk-sheet" role="dialog" aria-modal="true" aria-label="Stickers">
                <div class="cs-stk-head">
                    <span class="cs-stk-title">Stickers</span>
                    <button type="button" class="cs-stk-close" aria-label="Cerrar">×</button>
                </div>
                <div class="cs-stk-grid" id="csStkGrid"></div>
                <div class="cs-stk-hint" id="csStkHint"></div>
            </div>`;
        document.body.appendChild(stkPanel);

        stkPanel.addEventListener('click', function (e) {
            if (e.target === stkPanel) stkCerrarPanel();
        });
        stkPanel.querySelector('.cs-stk-close').addEventListener('click', stkCerrarPanel);
        stkPanel.querySelector('#csStkGrid').addEventListener('click', stkClickGrid);
        stkPanel.querySelector('#csStkGrid').addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const item = e.target.closest('[data-stk-id]');
            if (item && e.target === item) { e.preventDefault(); stkEnviar(item.getAttribute('data-stk-id')); }
        });
        stkPanel.querySelector('#csStkHint').addEventListener('click', function (e) {
            if (e.target.closest('[data-stk-retry]')) stkRecargarPanel(true);
        });
        return stkPanel;
    }

    async function stkAbrirPanel() {
        if (!current || current.bot) {
            toast('Los stickers no están disponibles aquí.', 'warning');
            return;
        }
        if (current.bloqueo && (current.bloqueo.yo === true || current.bloqueo.el === true)) {
            toast('No puedes enviar mensajes a este contacto.', 'warning');
            return;
        }
        if (!await auth()) return;

        stkAsegurarPanel().classList.add('show');
        stkRecargarPanel(false);
    }

    /* Pinta de inmediato lo que haya en caché y actualiza solo si hace falta. */
    async function stkRecargarPanel(forzar) {
        if (stkUid !== (user && user.id)) stkLimpiarCache();

        if (stkLista.some(stkUrlVigente)) stkRenderGrid();
        else stkRenderHint('Cargando tus stickers…');

        try {
            await stkCargarLista(forzar);
            stkRenderGrid();
        } catch (e) {
            console.error('[Stickers] Lista:', e);
            stkRenderError(stkMensajeError(e, 'No se pudieron cargar tus stickers.'));
        }
    }

    function stkCerrarPanel() {
        if (stkPanel) stkPanel.classList.remove('show');
    }

    function stkClickGrid(e) {
        const borrar = e.target.closest('[data-stk-del]');
        if (borrar) {
            e.stopPropagation();
            stkEliminar(borrar.getAttribute('data-stk-del'));
            return;
        }
        if (e.target.closest('[data-stk-crear]')) {
            stkElegirArchivo();
            return;
        }
        const item = e.target.closest('[data-stk-id]');
        if (item) stkEnviar(item.getAttribute('data-stk-id'));
    }

    function stkRenderHint(texto) {
        const h = document.getElementById('csStkHint');
        if (h) h.textContent = texto;
    }

    function stkRenderError(texto) {
        const h = document.getElementById('csStkHint');
        if (!h) return;
        h.textContent = texto;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cs-stk-retry';
        b.setAttribute('data-stk-retry', '1');
        b.textContent = 'Reintentar';
        h.appendChild(b);
    }

    function stkRenderGrid() {
        const grid = document.getElementById('csStkGrid');
        if (!grid) return;
        const visibles = stkLista.filter(stkUrlVigente);
        let html = '<button type="button" class="cs-stk-tile cs-stk-crear" data-stk-crear="1" aria-label="Crear sticker">' +
            '<span class="cs-stk-mas">+</span><span class="cs-stk-lbl">Crear</span></button>';
        visibles.forEach(function (s) {
            html += '<div class="cs-stk-tile" data-stk-id="' + esc(s.id) + '" role="button" tabindex="0" aria-label="Enviar sticker">' +
                '<img src="' + esc(s.url) + '" alt="" loading="lazy" decoding="async" draggable="false">' +
                '<button type="button" class="cs-stk-del" data-stk-del="' + esc(s.id) + '" aria-label="Eliminar sticker">×</button>' +
                '</div>';
        });
        grid.innerHTML = html;
        stkRenderHint(visibles.length
            ? visibles.length + ' de ' + STK_MAX + ' stickers'
            : 'Crea tu primer sticker desde tu galería.');
    }

    /* ---------------- Carga con caché, lote y sin duplicados ---------------- */

    /* Firma en UNA petición todas las URLs que falten o estén por vencer. */
    async function stkFirmarFaltantes(items) {
        const pendientes = items.filter(function (s) { return !stkUrlVigente(s); });
        if (!pendientes.length) return;

        const r = await stkConLimite(
            db.storage.from(STK_BUCKET).createSignedUrls(pendientes.map(function (s) { return s.path_biblioteca; }), STK_URL_TTL_S),
            STK_RED_MS
        );
        if (r.error) throw r.error;

        const porRuta = new Map((r.data || []).map(function (x) { return [x.path, x.signedUrl]; }));
        const ahora = Date.now();
        pendientes.forEach(function (s) {
            const u = porRuta.get(s.path_biblioteca);
            if (u) { s.url = u; s.urlTs = ahora; s.local = false; }
        });
    }

    function stkCargarLista(forzar) {
        const uid = user && user.id;
        if (stkUid !== uid) { stkLimpiarCache(); stkUid = uid; }

        const fresca = stkListaTs && Date.now() - stkListaTs < STK_LISTA_VIDA_MS && stkLista.every(stkUrlVigente);
        if (!forzar && fresca) return Promise.resolve(true);
        if (stkCargando) return stkCargando;

        stkCargando = (async function () {
            try {
                const { data, error } = await stkConLimite(
                    db.from('stickers_usuario')
                        .select('id, path_biblioteca, path_chat')
                        .eq('usuario_id', uid)
                        .order('created_at', { ascending: false })
                        .limit(STK_MAX),
                    STK_RED_MS
                );
                if (error) throw error;

                const previos = new Map(stkLista.map(function (s) { return [s.id, s]; }));
                const nuevos = (data || []).map(function (f) {
                    const p = previos.get(String(f.id));
                    return {
                        id: String(f.id),
                        path_biblioteca: f.path_biblioteca,
                        path_chat: f.path_chat,
                        url: p ? p.url : null,
                        urlTs: p ? p.urlTs : 0,
                        local: p ? !!p.local : false
                    };
                });

                /* Libera las imágenes locales de lo que ya no existe. */
                const idsNuevos = new Set(nuevos.map(function (s) { return s.id; }));
                previos.forEach(function (p, id) { if (!idsNuevos.has(id)) stkLiberarLocal(p); });

                await stkFirmarFaltantes(nuevos);

                stkLista = nuevos.filter(function (s) { return !!s.url; });
                stkListaTs = Date.now();
                return true;
            } finally {
                stkCargando = null;
            }
        })();

        return stkCargando;
    }

    /* ---------------- Crear desde galería ---------------- */

    function stkElegirArchivo() {
        if (stkLista.length >= STK_MAX) {
            toast('Llegaste al límite de ' + STK_MAX + ' stickers. Elimina uno para crear otro.', 'warning');
            return;
        }
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', function () {
            const f = input.files && input.files[0];
            if (!f) return;
            if (!f.type.startsWith('image/')) { toast('Elige una imagen.', 'error'); return; }
            if (f.size > STK_MAX_ORIGEN_MB * 1024 * 1024) {
                toast('La imagen supera ' + STK_MAX_ORIGEN_MB + ' MB.', 'error');
                return;
            }
            stkAbrirRecorte(f);
        });
        input.click();
    }

    function stkAbrirRecorte(archivo) {
        stkInstalarEstilos();
        const urlObj = URL.createObjectURL(archivo);
        const ov = document.createElement('div');
        ov.className = 'cs-stk-crop-backdrop';
        ov.innerHTML = `
            <div class="cs-stk-crop">
                <div class="cs-stk-crop-head">
                    <button type="button" class="cs-stk-x" data-c="cancel">Cancelar</button>
                    <span>Recorta tu sticker</span>
                    <button type="button" class="cs-stk-ok" data-c="ok">Siguiente</button>
                </div>
                <div class="cs-stk-stage">
                    <img alt="" draggable="false">
                    <div class="cs-stk-box"><span class="cs-stk-handle"></span></div>
                </div>
                <div class="cs-stk-crop-hint">Arrastra el recuadro y ajusta la esquina inferior.</div>
            </div>`;
        document.body.appendChild(ov);

        const stage = ov.querySelector('.cs-stk-stage');
        const img = ov.querySelector('.cs-stk-stage img');
        const box = ov.querySelector('.cs-stk-box');
        const handle = ov.querySelector('.cs-stk-handle');
        const geo = { ix: 0, iy: 0, iw: 0, ih: 0, scale: 1, nw: 0, nh: 0 };
        let r = { x: 0, y: 0, w: 0, h: 0 };
        let modo = null;
        let ini = null;
        let rafPintar = 0;

        const quitarEscape = stkConEscape(cerrar);

        function pintar() {
            if (rafPintar) return;
            rafPintar = requestAnimationFrame(function () {
                rafPintar = 0;
                box.style.left = r.x + 'px';
                box.style.top = r.y + 'px';
                box.style.width = r.w + 'px';
                box.style.height = r.h + 'px';
            });
        }

        function cerrar() {
            quitarEscape();
            if (rafPintar) cancelAnimationFrame(rafPintar);
            URL.revokeObjectURL(urlObj);
            ov.remove();
        }

        function iniciarGeometria(intentos) {
            const sw = stage.clientWidth;
            const sh = stage.clientHeight;
            if ((!sw || !sh) && intentos < 30) {
                requestAnimationFrame(function () { iniciarGeometria(intentos + 1); });
                return;
            }
            geo.nw = img.naturalWidth;
            geo.nh = img.naturalHeight;
            geo.scale = Math.min(sw / geo.nw, sh / geo.nh);
            geo.iw = geo.nw * geo.scale;
            geo.ih = geo.nh * geo.scale;
            geo.ix = (sw - geo.iw) / 2;
            geo.iy = (sh - geo.ih) / 2;
            img.style.width = geo.iw + 'px';
            img.style.height = geo.ih + 'px';
            img.style.left = geo.ix + 'px';
            img.style.top = geo.iy + 'px';
            r = {
                x: geo.ix + geo.iw * 0.15,
                y: geo.iy + geo.ih * 0.15,
                w: geo.iw * 0.7,
                h: geo.ih * 0.7
            };
            pintar();
        }

        img.onload = function () { iniciarGeometria(0); };
        img.onerror = function () {
            cerrar();
            toast('No se pudo abrir la imagen.', 'error');
        };
        img.src = urlObj;

        function bajar(e, m) {
            e.preventDefault();
            modo = m;
            ini = { px: e.clientX, py: e.clientY, r: Object.assign({}, r) };
            try { e.target.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
        }

        box.addEventListener('pointerdown', function (e) {
            if (e.target === handle) return;
            bajar(e, 'mover');
        });
        handle.addEventListener('pointerdown', function (e) {
            e.stopPropagation();
            bajar(e, 'redim');
        });

        stage.addEventListener('pointermove', function (e) {
            if (!modo || !ini || !geo.iw) return;
            const dx = e.clientX - ini.px;
            const dy = e.clientY - ini.py;
            if (modo === 'mover') {
                r.x = stkClamp(ini.r.x + dx, geo.ix, geo.ix + geo.iw - r.w);
                r.y = stkClamp(ini.r.y + dy, geo.iy, geo.iy + geo.ih - r.h);
            } else {
                r.w = stkClamp(ini.r.w + dx, STK_MIN_PX, geo.ix + geo.iw - r.x);
                r.h = stkClamp(ini.r.h + dy, STK_MIN_PX, geo.iy + geo.ih - r.y);
            }
            pintar();
        });

        function soltar() { modo = null; ini = null; }
        stage.addEventListener('pointerup', soltar);
        stage.addEventListener('pointercancel', soltar);

        ov.addEventListener('click', async function (e) {
            const b = e.target.closest('[data-c]');
            if (!b) return;
            if (b.dataset.c === 'cancel') { cerrar(); return; }
            b.disabled = true;
            try {
                const blob = await stkRecortarABlob(img, geo, r);
                cerrar();
                stkAbrirEditor(blob, function (final) { stkGuardar(final); });
            } catch (err) {
                console.error('[Stickers] Recorte:', err);
                toast('No se pudo crear el sticker.', 'error');
                b.disabled = false;
            }
        });
    }

    function stkRecortarABlob(img, geo, r) {
        return new Promise(function (resolve, reject) {
            const sx = (r.x - geo.ix) / geo.scale;
            const sy = (r.y - geo.iy) / geo.scale;
            const sw = r.w / geo.scale;
            const sh = r.h / geo.scale;
            const f = Math.min(1, STK_TAM_SALIDA / Math.max(sw, sh));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(sw * f));
            c.height = Math.max(1, Math.round(sh * f));
            c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
            c.toBlob(function (b) {
                if (b) resolve(b);
                else reject(new Error('No se generó la imagen'));
            }, 'image/png');
        });
    }

    /* ---------------- Editor: texto sobre el sticker ---------------- */

    function stkDibujar(ctx, w, h, base, st) {
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(base, 0, 0, w, h);
        if (!st.txt) return;

        let px = h * (STK_TAMANOS[st.tam] || STK_TAMANOS.m);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.font = '900 ' + px + 'px Arial, Helvetica, sans-serif';
        while (ctx.measureText(st.txt).width > w * 0.9 && px > 10) {
            px = Math.floor(px * 0.9);
            ctx.font = '900 ' + px + 'px Arial, Helvetica, sans-serif';
        }
        const x = st.x * w;
        const y = st.y * h;
        ctx.lineWidth = Math.max(2, px * 0.18);
        ctx.strokeStyle = '#000000';
        ctx.strokeText(st.txt, x, y);
        ctx.fillStyle = st.color;
        ctx.fillText(st.txt, x, y);
    }

    function stkAbrirEditor(baseBlob, alGuardar) {
        stkInstalarEstilos();
        const urlBase = URL.createObjectURL(baseBlob);
        const st = { txt: '', color: '#ffffff', tam: 'm', x: 0.5, y: 0.5 };

        const ov = document.createElement('div');
        ov.className = 'cs-stk-crop-backdrop';
        ov.innerHTML = `
            <div class="cs-stk-crop">
                <div class="cs-stk-crop-head">
                    <button type="button" class="cs-stk-x" data-e="cancelar">Cancelar</button>
                    <span>Agrega texto</span>
                    <button type="button" class="cs-stk-ok" data-e="guardar">Guardar</button>
                </div>
                <div class="cs-stk-ed-stage"><canvas></canvas></div>
                <div class="cs-stk-ed-tools">
                    <input type="text" class="cs-stk-ed-input" maxlength="${STK_TEXTO_MAX}" placeholder="Escribe tu texto (opcional)" autocomplete="off">
                    <div class="cs-stk-ed-row">
                        <div class="cs-stk-ed-colores">${STK_COLORES.map(function (c, i) {
                            return '<button type="button" class="cs-stk-ed-color' + (i === 0 ? ' activo' : '') + '" data-color="' + c + '" style="background:' + c + '" aria-label="Color ' + c + '"></button>';
                        }).join('')}</div>
                        <div class="cs-stk-ed-tamanos">
                            <button type="button" class="cs-stk-ed-tam" data-tam="s">A</button>
                            <button type="button" class="cs-stk-ed-tam activo" data-tam="m">A</button>
                            <button type="button" class="cs-stk-ed-tam" data-tam="l">A</button>
                        </div>
                    </div>
                    <div class="cs-stk-ed-row">
                        <button type="button" class="cs-stk-ed-sin" data-e="sin">Sin texto</button>
                    </div>
                    <div class="cs-stk-ed-hint">Arrastra el texto sobre la imagen para moverlo.</div>
                </div>
            </div>`;
        document.body.appendChild(ov);

        const canvas = ov.querySelector('.cs-stk-ed-stage canvas');
        const ctx = canvas.getContext('2d');
        const input = ov.querySelector('.cs-stk-ed-input');
        const base = new Image();
        let listo = false;
        let rafDibujo = 0;

        const quitarEscape = stkConEscape(cerrar);

        function cerrar() {
            quitarEscape();
            if (rafDibujo) cancelAnimationFrame(rafDibujo);
            URL.revokeObjectURL(urlBase);
            ov.remove();
        }

        /* Un solo redibujo por frame, aunque lleguen muchos eventos de puntero. */
        function redibujar() {
            if (!listo || rafDibujo) return;
            rafDibujo = requestAnimationFrame(function () {
                rafDibujo = 0;
                stkDibujar(ctx, canvas.width, canvas.height, base, st);
            });
        }

        base.onload = function () {
            const nw = base.naturalWidth;
            const nh = base.naturalHeight;
            canvas.width = Math.min(STK_TAM_SALIDA, nw);
            canvas.height = Math.round(canvas.width * (nh / nw));
            if (canvas.height > STK_TAM_SALIDA) {
                canvas.height = STK_TAM_SALIDA;
                canvas.width = Math.round(canvas.height * (nw / nh));
            }
            const stage = ov.querySelector('.cs-stk-ed-stage');
            const maxW = Math.max(40, stage.clientWidth - 20);
            const maxH = Math.max(40, stage.clientHeight - 20);
            const k = Math.min(maxW / canvas.width, maxH / canvas.height, 1);
            canvas.style.width = Math.round(canvas.width * k) + 'px';
            canvas.style.height = Math.round(canvas.height * k) + 'px';
            listo = true;
            redibujar();
        };
        base.onerror = function () {
            cerrar();
            toast('No se pudo abrir la imagen.', 'error');
        };
        base.src = urlBase;

        input.addEventListener('input', function () {
            st.txt = input.value.slice(0, STK_TEXTO_MAX);
            redibujar();
        });

        ov.addEventListener('click', function (e) {
            const color = e.target.closest('[data-color]');
            if (color) {
                st.color = color.getAttribute('data-color');
                ov.querySelectorAll('[data-color]').forEach(function (b) { b.classList.toggle('activo', b === color); });
                redibujar();
                return;
            }
            const tam = e.target.closest('[data-tam]');
            if (tam) {
                st.tam = tam.getAttribute('data-tam');
                ov.querySelectorAll('[data-tam]').forEach(function (b) { b.classList.toggle('activo', b === tam); });
                redibujar();
                return;
            }
            const acc = e.target.closest('[data-e]');
            if (!acc) return;
            const a = acc.getAttribute('data-e');
            if (a === 'cancelar') { cerrar(); return; }
            if (a === 'sin') {
                st.txt = '';
                input.value = '';
                redibujar();
                return;
            }
            if (a === 'guardar') {
                if (!listo) return;
                acc.disabled = true;
                /* Dibujo síncrono final: el blob siempre refleja el último estado. */
                stkDibujar(ctx, canvas.width, canvas.height, base, st);
                canvas.toBlob(function (blob) {
                    cerrar();
                    if (blob) alGuardar(blob);
                    else toast('No se pudo preparar el sticker.', 'error');
                }, 'image/png');
            }
        });

        let arrastrando = false;
        function puntoNormal(e) {
            const rect = canvas.getBoundingClientRect();
            return {
                x: stkClamp((e.clientX - rect.left) / rect.width, 0, 1),
                y: stkClamp((e.clientY - rect.top) / rect.height, 0, 1)
            };
        }
        canvas.addEventListener('pointerdown', function (e) {
            if (!st.txt) return;
            arrastrando = true;
            try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* sin captura */ }
            const p = puntoNormal(e);
            st.x = p.x;
            st.y = p.y;
            redibujar();
        });
        canvas.addEventListener('pointermove', function (e) {
            if (!arrastrando) return;
            const p = puntoNormal(e);
            st.x = p.x;
            st.y = p.y;
            redibujar();
        });
        function soltarTexto() { arrastrando = false; }
        canvas.addEventListener('pointerup', soltarTexto);
        canvas.addEventListener('pointercancel', soltarTexto);

        /* En pantallas táctiles no se abre el teclado solo: taparía el lienzo. */
        if (!window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) {
            setTimeout(function () { input.focus(); }, 60);
        }
    }

    /* ---------------- Guardar ---------------- */

    async function stkGuardar(blob) {
        if (stkGuardando) return;
        stkGuardando = true;
        stkRenderHint('Guardando sticker…');

        let pathBiblio = null;
        let biblioSubida = false;
        try {
            if (!await auth()) throw new Error('Inicia sesión.');
            if (navigator.onLine === false) throw new Error('Sin conexión a internet.');

            const uid = user.id;
            const rnd = Math.random().toString(36).slice(2, 8);
            pathBiblio = uid + '/' + Date.now() + '_' + rnd + '.png';
            const archivo = new File([blob], 'sticker.png', { type: 'image/png' });

            /* Biblioteca y copia de chat en paralelo: la mitad de espera que en v1.1. */
            const resultados = await Promise.allSettled([
                stkConLimite(db.storage.from(STK_BUCKET).upload(pathBiblio, blob, {
                    contentType: 'image/png',
                    cacheControl: '3600',
                    upsert: false
                }), STK_SUBIDA_MS),
                stkConLimite(subirViaBackend(archivo, 'chat-attachments', 'imagen'), STK_SUBIDA_MS)
            ]);
            const rBiblio = resultados[0];
            const rChat = resultados[1];

            biblioSubida = rBiblio.status === 'fulfilled' && !rBiblio.value.error;
            if (!biblioSubida) {
                throw rBiblio.status === 'rejected' ? rBiblio.reason : rBiblio.value.error;
            }
            if (rChat.status === 'rejected') throw rChat.reason;

            const pathChat = rChat.value && rChat.value.path;
            if (!pathChat) throw new Error('El servidor no devolvió la ruta del archivo.');

            const ins = await stkConLimite(
                db.from('stickers_usuario')
                    .insert({ usuario_id: uid, path_biblioteca: pathBiblio, path_chat: pathChat })
                    .select('id')
                    .single(),
                STK_RED_MS
            );
            if (ins.error) throw ins.error;

            /* Aparece al instante con su imagen local: sin recargar ni firmar. */
            stkLista.unshift({
                id: String(ins.data.id),
                path_biblioteca: pathBiblio,
                path_chat: pathChat,
                url: URL.createObjectURL(blob),
                urlTs: Date.now(),
                local: true
            });
            while (stkLista.length > STK_MAX) stkLiberarLocal(stkLista.pop());
            stkListaTs = Date.now();
            stkUid = uid;

            stkRenderGrid();
            toast('Sticker guardado.', 'success');
        } catch (e) {
            console.error('[Stickers] Guardar:', e);
            if (pathBiblio && biblioSubida) {
                try { await db.storage.from(STK_BUCKET).remove([pathBiblio]); } catch (_) { /* sin efecto */ }
            }
            toast(stkMensajeError(e, 'No se pudo guardar el sticker.'), 'error');
            stkRenderGrid();
        } finally {
            stkGuardando = false;
        }
    }

    /* ---------------- Eliminar (optimista) ---------------- */

    async function stkEliminar(id) {
        const idx = stkLista.findIndex(function (x) { return x.id === String(id); });
        if (idx === -1) return;
        const s = stkLista[idx];

        const ok = await NeonModal.confirm({
            title: 'Eliminar sticker',
            message: '¿Eliminar este sticker de tu biblioteca? Los mensajes ya enviados con él se conservan.',
            confirmText: 'Eliminar',
            cancelText: 'Cancelar',
            danger: true
        });
        if (!ok) return;

        /* Se quita de la vista al instante y se revierte si el servidor falla. */
        const pos = stkLista.findIndex(function (x) { return x.id === s.id; });
        if (pos !== -1) stkLista.splice(pos, 1);
        stkRenderGrid();

        let fallo = false;
        try {
            const r = await stkConLimite(db.from('stickers_usuario').delete({ count: 'exact' }).eq('id', s.id), STK_RED_MS);
            if (r.error || !r.count) fallo = true;
        } catch (e) {
            console.error('[Stickers] Eliminar:', e);
            fallo = true;
        }

        if (fallo) {
            stkLista.splice(Math.min(pos === -1 ? 0 : pos, stkLista.length), 0, s);
            stkRenderGrid();
            toast('No se pudo eliminar. Intenta de nuevo.', 'error');
            return;
        }

        stkLiberarLocal(s);
        stkSanados.delete(s.id);
        try { await db.storage.from(STK_BUCKET).remove([s.path_biblioteca]); } catch (_) { /* sin efecto */ }
    }

    /* ---------------- Enviar ---------------- */

    /* Devuelve una ruta de chat válida en Supabase. Si el sticker es anterior a
       los adjuntos privados (ruta "chat-attachments/…" de R2), vuelve a subir su
       copia de biblioteca una sola vez y actualiza path_chat. */
    async function stkRutaChat(s) {
        if (stkSanados.has(s.id)) return stkSanados.get(s.id);

        const legada = !s.path_chat || /^chat-attachments\//.test(s.path_chat);
        if (!legada) return s.path_chat;

        const dl = await stkConLimite(db.storage.from(STK_BUCKET).download(s.path_biblioteca), STK_RED_MS);
        if (dl.error || !dl.data) throw new Error('No se pudo preparar el sticker.');

        const archivo = new File([dl.data], 'sticker.png', { type: 'image/png' });
        const d = await stkConLimite(subirViaBackend(archivo, 'chat-attachments', 'imagen'), STK_SUBIDA_MS);
        if (!d || !d.path) throw new Error('El servidor no devolvió la ruta del archivo.');

        stkSanados.set(s.id, d.path);
        s.path_chat = d.path;

        /* Persistir es opcional: si la política de la tabla no permite actualizar,
           el sticker sigue funcionando y se reparará de nuevo en la próxima sesión. */
        Promise.resolve(db.from('stickers_usuario').update({ path_chat: d.path }).eq('id', s.id))
            .then(function (r) { if (r && r.error) console.warn('[Stickers] No se guardó path_chat:', r.error.message); })
            .catch(function () { /* sin efecto */ });

        return d.path;
    }

    async function stkEnviar(id) {
        if (stkEnviando) return;
        const s = stkLista.find(function (x) { return x.id === String(id); });
        const destino = current && !current.bot ? current.id : null;
        if (!s || !destino) return;

        if (current.bloqueo && (current.bloqueo.yo === true || current.bloqueo.el === true)) {
            toast('No puedes enviar mensajes a este contacto.', 'warning');
            return;
        }
        if (navigator.onLine === false) {
            toast('Sin conexión a internet.', 'warning');
            return;
        }

        stkEnviando = true;
        stkCerrarPanel();

        try {
            if (!await auth()) return;

            const ruta = await stkRutaChat(s);
            const resp = await enviarMensajeChat(
                destino,
                'Sticker',
                'imagen',
                'bucket://chat-attachments/' + ruta,
                'sticker-' + s.id,
                { clientMessageId: generarClientMessageId() }
            );

            if (resp.estado === 'entregado' && resp.mensaje) {
                if (current && current.id === destino) await append(resp.mensaje, true);
                else toast('Sticker enviado.', 'success');
                recargarBandeja();
            } else if (resp.estado === 'solicitud') {
                toast('Tu sticker se envió como solicitud.', 'success');
                recargarBandeja();
            } else if (resp.estado === 'solicitud_en_espera') {
                toast('Ya tienes una solicitud pendiente con esta persona.', 'warning');
            } else {
                toast('No se pudo enviar el sticker.', 'error');
            }
        } catch (e) {
            console.error('[Stickers] Enviar:', e);
            if (esErrorContenidoNoPermitido(e)) {
                toast('Contenido no permitido por las normas de la comunidad.', 'error');
            } else {
                toast(stkMensajeError(e, 'No se pudo enviar el sticker.'), 'error');
            }
        } finally {
            stkEnviando = false;
        }
    }

    /* ---------------- Inicio ---------------- */

    function stkIniciar() {
        stkCrearBoton();
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') stkCerrarPanel();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', stkIniciar, { once: true });
    } else {
        stkIniciar();
    }
})();
