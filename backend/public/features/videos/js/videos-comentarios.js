// ================================================================
// CSARIEL'S · VIDEOS · COMENTARIOS (v4)
// ================================================================
// Hoja de comentarios de un video.
// - Abrir: muestra la hoja y carga los comentarios del video.
// - Autores: se leen desde perfiles_publicos en una sola consulta por
//   lote (no con embed contra usuarios, que solo deja ver la fila propia).
// - Enviar: inserta un comentario propio (RLS: usuario_id = auth.uid()),
//   protegido contra dobles envíos por toques rápidos o Enter repetido.
// - Menú ⋯ por comentario:
//     · Eliminar comentario → solo autor del comentario o dueño del video.
//     · Denunciar video → inserta en videos_reportes con un motivo de
//       CONFIG.MOTIVOS_REPORTE.
// - Actualiza el contador de la tarjeta sin recargar el feed.
// Expuesto en window.VideosApp.comentarios y window.abrirComentarios.
// Requiere: config, utils, feed, hojas.
// ================================================================

(function () {
    'use strict';

    var VA = window.VideosApp;
    if (!VA || !VA.__config || !VA.utils || !VA.feed || !VA.hojas) {
        console.error('[Videos] videos-comentarios.js requiere config, utils, feed y hojas.');
        return;
    }
    if (VA.comentarios) return;

    var CONFIG = VA.CONFIG;
    var U = VA.utils;
    var S = VA.state;

    // Bandera anti-doble-envío.
    var enviandoComentario = false;
    // Token para descartar cargas viejas si el usuario cambia de video.
    var tokenCarga = 0;
    // Comentarios de la hoja actual, indexados por id (para el menú).
    var comentariosActuales = {};
    // Popover del menú ⋯ abierto (solo uno a la vez).
    var popoverActual = null;

    var ICONO_MAS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">' +
        '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

    /* Fecha corta en español de México para cada comentario. */
    function formatearFecha(iso) {
        if (!iso) return '';
        return new Date(iso).toLocaleString('es-MX', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    /* Suma o resta uno al contador de comentarios de la tarjeta. */
    function ajustarContadorTarjeta(videoId, delta) {
        if (!videoId) return;
        var contEl = document.getElementById('comentCount-' + videoId);
        if (!contEl) return;
        var actual = U.leerContadorMostrado(contEl.textContent);
        contEl.textContent = U.formatContador(Math.max(0, actual + delta));
    }

    /* Autores de comentarios desde perfiles_publicos (una consulta por lote).
       Devuelve un Map: usuario_id → { id, nombre, handle, avatar_url }. */
    async function cargarAutores(sb, usuarioIds) {
        var mapa = new Map();
        var ids = Array.from(new Set((usuarioIds || []).filter(Boolean).map(String)));
        if (!ids.length) return mapa;

        try {
            var r = await sb.from('perfiles_publicos')
                .select('id, nombre, handle, avatar_url')
                .in('id', ids);
            if (r.error) throw r.error;
            (r.data || []).forEach(function (p) {
                mapa.set(String(p.id), {
                    id: p.id,
                    nombre: p.nombre || null,
                    handle: p.handle || null,
                    avatar_url: p.avatar_url || null
                });
            });
        } catch (e) {
            console.warn('[Videos] Error cargando autores de comentarios:', e && e.message ? e.message : e);
        }
        return mapa;
    }

    /* ---------------- Popover del menú ⋯ ---------------- */

    function cerrarPopover() {
        if (popoverActual && popoverActual.parentNode) popoverActual.parentNode.removeChild(popoverActual);
        popoverActual = null;
    }

    /* Abre un menú flotante junto al botón. opciones: [{ texto, accion, peligro }] */
    function abrirPopover(btn, opciones) {
        cerrarPopover();
        var r = btn.getBoundingClientRect();
        var pop = document.createElement('div');
        pop.className = 'cs-cm-pop';
        pop.setAttribute('role', 'menu');
        pop.style.cssText =
            'position:fixed;z-index:100040;min-width:210px;padding:6px;' +
            'background:#0d1117;border:1px solid #1f2733;border-radius:14px;' +
            'box-shadow:0 14px 34px rgba(0,0,0,.6);' +
            'top:' + Math.round(r.bottom + 6) + 'px;' +
            'right:' + Math.max(8, Math.round(window.innerWidth - r.right)) + 'px;';

        opciones.forEach(function (o) {
            var item = document.createElement('button');
            item.type = 'button';
            item.setAttribute('role', 'menuitem');
            item.textContent = o.texto;
            item.style.cssText =
                'display:block;width:100%;text-align:left;background:none;border:0;' +
                'padding:12px 14px;font-size:.95rem;border-radius:10px;cursor:pointer;' +
                'color:' + (o.peligro ? '#ff4d6d' : '#e7ecf3') + ';';
            item.addEventListener('click', function (e) {
                e.stopPropagation();
                cerrarPopover();
                o.accion();
            });
            pop.appendChild(item);
        });

        document.body.appendChild(pop);
        popoverActual = pop;
    }

    /* Cierra el menú al tocar fuera de él. */
    document.addEventListener('click', function (e) {
        if (popoverActual && !popoverActual.contains(e.target)) cerrarPopover();
    }, true);

    /* ---------------- Denuncias (videos_reportes) ---------------- */

    async function enviarReporte(videoId, motivo) {
        if (!S.sessionUser) {
            U.showToast('Inicia sesión para denunciar', 'error');
            return;
        }
        try {
            var sb = VA.cliente();
            var r = await sb.from(CONFIG.TABLA_VIDEOS_REPORTES).insert({
                usuario_id: S.sessionUser.id,
                video_id: videoId,
                motivo: motivo
            });
            if (r.error) throw r.error;
            U.showToast('Gracias, revisaremos la denuncia', 'info');
        } catch (e) {
            console.warn('[Videos] Error enviando denuncia:', e && e.message ? e.message : e);
            U.showToast('No se pudo enviar la denuncia', 'error');
        }
    }

    /* Muestra los motivos de denuncia como un segundo menú. */
    function abrirMotivosReporte(btn, videoId) {
        var motivos = CONFIG.MOTIVOS_REPORTE || ['Otro'];
        abrirPopover(btn, motivos.map(function (m) {
            return { texto: m, accion: function () { enviarReporte(videoId, m); } };
        }));
    }

    /* ---------------- Hoja de comentarios ---------------- */

    /* Abre la hoja de comentarios y carga los del video. */
    function abrirComentarios(videoId) {
        if (!videoId) return;
        S.videoIdComentariosActual = videoId;

        var lista = document.getElementById('comentariosLista');
        if (lista) lista.innerHTML = '<div class="vacio">Cargando…</div>';

        var contador = document.getElementById('sheetContador');
        if (contador) contador.textContent = '0';

        VA.hojas.abrirHoja('hojaComentarios');
        cargarComentarios(videoId);
    }

    /* Consulta los comentarios, luego sus autores, y los pinta en la hoja. */
    async function cargarComentarios(videoId) {
        if (!videoId) return;
        var lista = document.getElementById('comentariosLista');
        if (!lista) return;

        var miToken = ++tokenCarga;
        var sb = VA.cliente();
        if (!sb) return;

        try {
            var result = await sb.from(CONFIG.TABLA_VIDEOS_COMENTARIOS)
                .select('*')
                .eq('video_id', videoId)
                .order('created_at', { ascending: true });
            if (result.error) throw result.error;

            // Descartar resultados si el usuario cambió de video mientras se cargaba.
            if (miToken !== tokenCarga) return;
            if (S.videoIdComentariosActual && S.videoIdComentariosActual !== videoId) return;

            var data = result.data || [];

            // Autores desde perfiles_publicos (visible para todos los viewers).
            var autores = await cargarAutores(sb, data.map(function (c) { return c.usuario_id; }));
            if (miToken !== tokenCarga) return;
            if (S.videoIdComentariosActual && S.videoIdComentariosActual !== videoId) return;

            data.forEach(function (c) {
                c.usuarios = autores.get(String(c.usuario_id)) || null;
            });

            lista = document.getElementById('comentariosLista');
            if (!lista) return;

            var contador = document.getElementById('sheetContador');
            if (contador) contador.textContent = data.length;

            if (data.length === 0) {
                comentariosActuales = {};
                lista.innerHTML = '<div class="vacio">Sin comentarios todavía.</div>';
                return;
            }

            // ¿Soy el dueño del video? Puedo borrar cualquier comentario de mi video.
            var videoData = S.videosPublicados.find(function (x) { return x.id === videoId; });
            var soyDuenoDelVideo = !!(S.sessionUser && videoData && videoData.usuario_id === S.sessionUser.id);

            comentariosActuales = {};
            var html = '';
            data.forEach(function (c) {
                comentariosActuales[c.id] = c;
                var u = c.usuarios || {};
                var nombre = u.nombre || u.handle || 'Miembro';
                var avatar = u.avatar_url
                    ? '<img src="' + U.safeAttr(u.avatar_url) + '" alt="">'
                    : U.escapeHTML(nombre.charAt(0).toUpperCase());

                html += '<div class="comentario">';
                html += '<div class="avatar">' + avatar + '</div>';
                html += '<div class="cuerpo">';
                html += '<div class="nombre">' + U.escapeHTML(nombre) +
                    (u.handle ? '<span class="handle">@' + U.escapeHTML(u.handle) + '</span>' : '') + '</div>';
                html += '<div class="texto">' + U.escapeHTML(c.contenido || '') + '</div>';
                html += '<div class="fecha">' + U.escapeHTML(formatearFecha(c.created_at)) + '</div>';
                html += '</div>';
                html += '<button type="button" class="cs-cm-mas" data-cm-id="' + U.escapeHTML(c.id) +
                    '" aria-label="Más opciones del comentario">' + ICONO_MAS + '</button>';
                html += '</div>';
            });

            lista.innerHTML = html;

            // Menú ⋯ por comentario. Las opciones dependen de quién mira.
            lista.querySelectorAll('.cs-cm-mas').forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    var c = comentariosActuales[btn.dataset.cmId];
                    if (!c) return;
                    var puedoEliminar = !!(S.sessionUser &&
                        (c.usuario_id === S.sessionUser.id || soyDuenoDelVideo));

                    var opciones = [];
                    if (puedoEliminar) {
                        opciones.push({
                            texto: 'Eliminar comentario',
                            peligro: true,
                            accion: function () { eliminarComentario(c.id, videoId); }
                        });
                    }
                    opciones.push({
                        texto: 'Denunciar video',
                        peligro: false,
                        accion: function () { abrirMotivosReporte(btn, videoId); }
                    });
                    abrirPopover(btn, opciones);
                });
            });

            // Scroll al final con revalidación del token para evitar timers colgados.
            setTimeout(function () {
                if (miToken !== tokenCarga) return;
                var listaActual = document.getElementById('comentariosLista');
                if (!listaActual || !listaActual.isConnected) return;
                if (S.videoIdComentariosActual && S.videoIdComentariosActual !== videoId) return;
                listaActual.scrollTop = listaActual.scrollHeight;
            }, 80);
        } catch (e) {
            if (miToken !== tokenCarga) return;
            console.warn('[Videos] Error cargando comentarios:', e && e.message ? e.message : e);
            var listaErr = document.getElementById('comentariosLista');
            if (listaErr) listaErr.innerHTML = '<div class="vacio">No se pudieron cargar los comentarios.</div>';
        }
    }

    /* Envía el texto del campo de la hoja como comentario del video abierto. */
    async function enviarComentario() {
        var videoId = S.videoIdComentariosActual;
        if (!videoId || !S.sessionUser) {
            U.showToast('Inicia sesión para comentar', 'error');
            return;
        }

        var input = document.getElementById('inputComentarioSheet');
        var btn = document.getElementById('btnEnviarComentarioSheet');
        if (!input) return;

        var texto = input.value.trim();
        if (!texto) return;

        if (texto.length > CONFIG.MAX_CARACTERES_DESCRIPCION) {
            U.showToast('El comentario es demasiado largo', 'warning');
            return;
        }

        // Evitar envíos simultáneos por toques rápidos o Enter repetido.
        if (enviandoComentario) return;
        enviandoComentario = true;
        if (btn) btn.disabled = true;

        try {
            var sb = VA.cliente();
            var ins = await sb.from(CONFIG.TABLA_VIDEOS_COMENTARIOS).insert({
                video_id: videoId,
                usuario_id: S.sessionUser.id,
                contenido: texto
            });
            if (ins.error) throw ins.error;

            input.value = '';
            ajustarContadorTarjeta(videoId, 1);

            if (S.videoIdComentariosActual === videoId) {
                await cargarComentarios(videoId);
            }
        } catch (e) {
            console.warn('[Videos] Error enviando comentario:', e && e.message ? e.message : e);
            U.showToast('No se pudo enviar el comentario', 'error');
        } finally {
            enviandoComentario = false;
            if (btn) btn.disabled = false;
        }
    }

    /* Borra un comentario. Supabase decide si el usuario tiene permiso;
       aquí se confirma con el usuario, se verifica el borrado y se refresca la lista. */
    async function eliminarComentario(comentarioId, videoId) {
        if (!S.sessionUser) return;
        if (!comentarioId || !videoId) return;
        if (!confirm('¿Eliminar este comentario?')) return;

        try {
            var sb = VA.cliente();
            if (!sb) return;

            var del = await sb.from(CONFIG.TABLA_VIDEOS_COMENTARIOS)
                .delete()
                .eq('id', comentarioId);
            if (del.error) throw del.error;

            // Comprobación: si el comentario sigue existiendo, Supabase no lo permitió.
            var verifica = await sb.from(CONFIG.TABLA_VIDEOS_COMENTARIOS)
                .select('id')
                .eq('id', comentarioId)
                .maybeSingle();
            if (verifica.data) {
                U.showToast('No tienes permiso para eliminar este comentario', 'error');
                return;
            }

            ajustarContadorTarjeta(videoId, -1);

            if (S.videoIdComentariosActual === videoId) {
                await cargarComentarios(videoId);
            }
        } catch (e) {
            console.warn('[Videos] Error eliminando comentario:', e && e.message ? e.message : e);
            U.showToast('No se pudo eliminar', 'error');
        }
    }

    VA.comentarios = {
        abrirComentarios: abrirComentarios,
        cargarComentarios: cargarComentarios,
        enviarComentario: enviarComentario,
        eliminarComentario: eliminarComentario,
        enviarReporte: enviarReporte
    };

    /* Contrato global: los usa el HTML y videos-init.js. */
    window.abrirComentarios = abrirComentarios;
})();