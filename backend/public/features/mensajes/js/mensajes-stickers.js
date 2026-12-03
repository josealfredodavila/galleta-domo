// ================================================================
// MENSAJES · STICKERS v1.0
// Ruta: backend/public/features/mensajes/js/mensajes-stickers.js
// Depende de (cargar después de mensajes-chats.js):
//   core: db, user, current, auth, toast, esc, enviarMensajeChat,
//         generarClientMessageId, subirViaBackend, esErrorContenidoNoPermitido,
//         NeonModal
//   chats: append, recargarBandeja
// Qué hace:
//   - Botón de stickers en el composer (oculto en Marquinhos).
//   - Biblioteca del usuario (máximo 30), con sus stickers.
//   - Crear sticker desde la galería con recorte libre (rectángulo).
//   - Enviar un sticker como imagen del chat.
// Nota: sin quitar fondo por ahora. Los stickers se guardan como PNG.
// La lista "Sugerencias" son los stickers del usuario. Para sumar
// stickers oficiales después, basta con agregar otra fuente en stkCargarLista.
// ================================================================
(function () {
    'use strict';

    if (window.__csStickersLoaded) return;
    window.__csStickersLoaded = true;

    const STK_MAX = 30;
    const STK_BUCKET = 'stickers';
    const STK_TAM_SALIDA = 512;
    const STK_MAX_ORIGEN_MB = 8;
    const STK_URL_TTL = 3600;
    const STK_MIN_PX = 60;

    let stkLista = [];
    let stkCargada = false;
    let stkBusy = false;
    let stkPanel = null;
    let stkBtn = null;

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

    /* Los stickers no aplican a Marquinhos: el botón se oculta cuando el botón de voz de Marquinhos está visible. */
    function stkSincronizarVisibilidad() {
        if (!stkBtn) return;
        const vb = document.getElementById('voiceBot');
        const esBot = vb ? !vb.hidden : false;
        stkBtn.hidden = esBot;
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
        stkRenderHint('Cargando tus stickers…');
        await stkCargarLista(false);
        stkRenderGrid();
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
        const crear = e.target.closest('[data-stk-crear]');
        if (crear) {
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

    function stkRenderGrid() {
        const grid = document.getElementById('csStkGrid');
        if (!grid) return;
        let html = '<button type="button" class="cs-stk-tile cs-stk-crear" data-stk-crear="1" aria-label="Crear sticker">' +
            '<span class="cs-stk-mas">+</span><span class="cs-stk-lbl">Crear</span></button>';
        stkLista.forEach(function (s) {
            html += '<div class="cs-stk-tile" data-stk-id="' + esc(s.id) + '" role="button" tabindex="0" aria-label="Enviar sticker">' +
                '<img src="' + esc(s.url) + '" alt="" loading="lazy" draggable="false">' +
                '<button type="button" class="cs-stk-del" data-stk-del="' + esc(s.id) + '" aria-label="Eliminar sticker">×</button>' +
                '</div>';
        });
        grid.innerHTML = html;
        stkRenderHint(stkLista.length
            ? stkLista.length + ' de ' + STK_MAX + ' stickers'
            : 'Crea tu primer sticker desde tu galería.');
    }

    async function stkCargarLista(forzar) {
        if (stkCargada && !forzar) return;
        const { data, error } = await db
            .from('stickers_usuario')
            .select('id, path_biblioteca, path_chat')
            .order('created_at', { ascending: false })
            .limit(STK_MAX);
        if (error) {
            console.error('[Stickers] Lista:', error);
            stkLista = [];
            stkRenderHint('No se pudieron cargar tus stickers.');
            return;
        }
        const filas = data || [];
        const urls = await Promise.all(filas.map(function (f) {
            return db.storage.from(STK_BUCKET).createSignedUrl(f.path_biblioteca, STK_URL_TTL)
                .then(function (r) { return r.data ? r.data.signedUrl : null; }, function () { return null; });
        }));
        stkLista = filas.map(function (f, i) {
            return { id: String(f.id), path_biblioteca: f.path_biblioteca, path_chat: f.path_chat, url: urls[i] };
        }).filter(function (s) { return !!s.url; });
        stkCargada = true;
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

    function stkClamp(v, min, max) {
        return Math.max(min, Math.min(max, v));
    }

    function stkAbrirRecorte(archivo) {
        const urlObj = URL.createObjectURL(archivo);
        const ov = document.createElement('div');
        ov.className = 'cs-stk-crop-backdrop';
        ov.innerHTML = `
            <div class="cs-stk-crop">
                <div class="cs-stk-crop-head">
                    <button type="button" class="cs-stk-x" data-c="cancel">Cancelar</button>
                    <span>Recorta tu sticker</span>
                    <button type="button" class="cs-stk-ok" data-c="ok">Guardar</button>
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

        function pintar() {
            box.style.left = r.x + 'px';
            box.style.top = r.y + 'px';
            box.style.width = r.w + 'px';
            box.style.height = r.h + 'px';
        }

        function cerrar() {
            URL.revokeObjectURL(urlObj);
            ov.remove();
        }

        img.onload = function () {
            geo.nw = img.naturalWidth;
            geo.nh = img.naturalHeight;
            const sw = stage.clientWidth;
            const sh = stage.clientHeight;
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
        };
        img.src = urlObj;

        function bajar(e, m) {
            e.preventDefault();
            modo = m;
            ini = { px: e.clientX, py: e.clientY, r: Object.assign({}, r) };
            e.target.setPointerCapture(e.pointerId);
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
                await stkGuardar(blob);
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

    async function stkGuardar(blob) {
        if (stkBusy) return;
        stkBusy = true;
        stkRenderHint('Guardando sticker…');
        let pathBiblio = null;
        try {
            if (!await auth()) throw new Error('Inicia sesión.');
            const uid = user.id;
            const rnd = Math.random().toString(36).slice(2, 8);
            pathBiblio = uid + '/' + Date.now() + '_' + rnd + '.png';

            const up = await db.storage.from(STK_BUCKET).upload(pathBiblio, blob, {
                contentType: 'image/png',
                cacheControl: '3600',
                upsert: false
            });
            if (up.error) throw up.error;

            /* Copia para el chat: el destinatario la ve por el backend, como cualquier imagen. */
            const archivo = new File([blob], 'sticker.png', { type: 'image/png' });
            const d = await subirViaBackend(archivo, 'chat-attachments', 'imagen');

            const ins = await db.from('stickers_usuario')
                .insert({ usuario_id: uid, path_biblioteca: pathBiblio, path_chat: d.path })
                .select('id')
                .single();
            if (ins.error) throw ins.error;

            await stkCargarLista(true);
            stkRenderGrid();
            toast('Sticker guardado.', 'success');
        } catch (e) {
            console.error('[Stickers] Guardar:', e);
            if (pathBiblio) {
                try { await db.storage.from(STK_BUCKET).remove([pathBiblio]); } catch (_) {}
            }
            toast((e && e.message) || 'No se pudo guardar el sticker.', 'error');
            stkRenderGrid();
        } finally {
            stkBusy = false;
        }
    }

    async function stkEliminar(id) {
        const s = stkLista.find(function (x) { return x.id === String(id); });
        if (!s) return;
        const ok = await NeonModal.confirm({
            title: 'Eliminar sticker',
            message: '¿Eliminar este sticker de tu biblioteca? Los mensajes ya enviados con él se conservan.',
            confirmText: 'Eliminar',
            cancelText: 'Cancelar',
            danger: true
        });
        if (!ok) return;
        const r = await db.from('stickers_usuario').delete().eq('id', s.id);
        if (r.error) { toast('No se pudo eliminar.', 'error'); return; }
        try { await db.storage.from(STK_BUCKET).remove([s.path_biblioteca]); } catch (_) {}
        stkLista = stkLista.filter(function (x) { return x.id !== s.id; });
        stkRenderGrid();
    }

    /* ---------------- Enviar ---------------- */

    async function stkEnviar(id) {
        if (stkBusy) return;
        const s = stkLista.find(function (x) { return x.id === String(id); });
        if (!s || !current || current.bot) return;
        if (current.bloqueo && (current.bloqueo.yo === true || current.bloqueo.el === true)) {
            toast('No puedes enviar mensajes a este contacto.', 'warning');
            return;
        }
        if (!await auth()) return;

        stkBusy = true;
        try {
            const resp = await enviarMensajeChat(
                current.id,
                'Sticker',
                'imagen',
                'bucket://chat-attachments/' + s.path_chat,
                'sticker-' + s.id,
                { clientMessageId: generarClientMessageId() }
            );
            stkCerrarPanel();
            if (resp.estado === 'entregado' && resp.mensaje) {
                await append(resp.mensaje, true);
                recargarBandeja();
            } else if (resp.estado === 'solicitud') {
                toast('Tu sticker se envió como solicitud.', 'success');
            } else {
                toast('No se pudo enviar el sticker.', 'error');
            }
        } catch (e) {
            console.error('[Stickers] Enviar:', e);
            if (esErrorContenidoNoPermitido(e)) {
                toast('Contenido no permitido por las normas de la comunidad.', 'error');
            } else {
                toast((e && e.message) || 'No se pudo enviar el sticker.', 'error');
            }
        } finally {
            stkBusy = false;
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