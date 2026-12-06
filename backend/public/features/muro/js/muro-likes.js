// ================================================================
// MURO · LIKES Y COMENTARIOS
// ================================================================
// Toggle likes, cargar/enviar/eliminar comentarios, eliminar posts,
// compartir, reportar.
// Depende de: muro-config.js, muro-utils.js, muro-publicaciones.js
//
// CAMBIOS (UI únicamente):
// - Botón "Eliminar" de comentarios: icono de papelera + estilo plano
//   (se mantiene la clase btn-eliminar-comentario y el onclick).
// - eliminarComentario() usa un modal propio (muroConfirmarModal)
//   en lugar del confirm() nativo del navegador.
// - Los estilos del botón y del modal se inyectan desde este archivo
//   (no hace falta tocar ningún CSS).
// ================================================================

// ================================================================
// UI · ESTILOS (botón Eliminar de comentarios + modal de confirmación)
// ================================================================
var MURO_CONFIRM_STYLE_ID = 'csConfirmEstilos';

var MURO_ICONO_PAPELERA =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/>' +
        '<path d="M6 7l.9 11.2A2 2 0 0 0 8.9 20h6.2a2 2 0 0 0 2-1.8L18 7"/>' +
        '<path d="M9.5 7V4.8c0-.9.7-1.6 1.6-1.6h1.8c.9 0 1.6.7 1.6 1.6V7"/>' +
    '</svg>';

function muroInyectarEstilosConfirmacion() {
    if (document.getElementById(MURO_CONFIRM_STYLE_ID)) return;
    var head = document.head || document.getElementsByTagName('head')[0];
    if (!head) return;

    var css = [
        '/* ===== Botón Eliminar de comentarios ===== */',
        '.post-card .comentario .texto .btn-eliminar-comentario.cs-del-btn,',
        '.comentario .texto .btn-eliminar-comentario.cs-del-btn {',
        '  position: static;',
        '  float: none;',
        '  display: inline-flex;',
        '  align-items: center;',
        '  gap: 6px;',
        '  height: 28px;',
        '  margin: 6px 0 0 -6px;',
        '  padding: 0 10px 0 6px;',
        '  border: 0;',
        '  border-radius: 999px;',
        '  background: transparent;',
        '  box-shadow: none;',
        '  color: rgb(139, 168, 184);',
        '  font-family: inherit;',
        '  font-size: 0.74rem;',
        '  font-weight: 600;',
        '  line-height: 1;',
        '  cursor: pointer;',
        '  -webkit-tap-highlight-color: transparent;',
        '  transition: background 0.18s ease, color 0.18s ease;',
        '}',
        '.post-card .comentario .texto .btn-eliminar-comentario.cs-del-btn svg,',
        '.comentario .texto .btn-eliminar-comentario.cs-del-btn svg {',
        '  width: 15px;',
        '  height: 15px;',
        '  flex-shrink: 0;',
        '  stroke: currentColor;',
        '  fill: none;',
        '  stroke-width: 1.8;',
        '  stroke-linecap: round;',
        '  stroke-linejoin: round;',
        '  transition: transform 0.15s ease;',
        '}',
        '@media (hover: hover) {',
        '  .post-card .comentario .texto .btn-eliminar-comentario.cs-del-btn:hover,',
        '  .comentario .texto .btn-eliminar-comentario.cs-del-btn:hover {',
        '    color: rgb(255, 77, 109);',
        '    background: rgba(255, 77, 109, 0.1);',
        '  }',
        '}',
        '.post-card .comentario .texto .btn-eliminar-comentario.cs-del-btn:active,',
        '.comentario .texto .btn-eliminar-comentario.cs-del-btn:active {',
        '  color: rgb(255, 77, 109);',
        '  background: rgba(255, 77, 109, 0.16);',
        '}',
        '.comentario .texto .btn-eliminar-comentario.cs-del-btn:active svg {',
        '  transform: scale(0.88);',
        '}',
        '.comentario .texto .btn-eliminar-comentario.cs-del-btn:focus-visible {',
        '  outline: 2px solid #00e5ff;',
        '  outline-offset: 1px;',
        '}',

        '/* ===== Modal de confirmación ===== */',
        '.cs-confirm-overlay {',
        '  position: fixed;',
        '  inset: 0;',
        '  z-index: 10000;',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: center;',
        '  padding: 16px;',
        '  background: rgba(0, 0, 0, 0.72);',
        '  backdrop-filter: blur(6px);',
        '  -webkit-backdrop-filter: blur(6px);',
        '  overscroll-behavior: contain;',
        '  animation: csConfirmFade 0.16s ease-out;',
        '}',
        '.cs-confirm-caja {',
        '  width: 100%;',
        '  max-width: 340px;',
        '  box-sizing: border-box;',
        '  padding: 22px 20px 18px;',
        '  text-align: center;',
        '  font-family: "Inter", system-ui, sans-serif;',
        '  background: #0b0f17;',
        '  border: 1px solid rgba(0, 229, 255, 0.22);',
        '  border-radius: 20px;',
        '  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.75), 0 0 0 1px rgba(212, 175, 55, 0.08), 0 0 28px rgba(0, 229, 255, 0.08);',
        '  animation: csConfirmPop 0.18s ease-out;',
        '}',
        '.cs-confirm-icono {',
        '  display: flex;',
        '  align-items: center;',
        '  justify-content: center;',
        '  width: 46px;',
        '  height: 46px;',
        '  margin: 0 auto 12px;',
        '  border-radius: 50%;',
        '  color: #D4AF37;',
        '  background: rgba(212, 175, 55, 0.1);',
        '  border: 1px solid rgba(212, 175, 55, 0.35);',
        '}',
        '.cs-confirm-icono svg {',
        '  width: 22px;',
        '  height: 22px;',
        '  stroke: currentColor;',
        '  fill: none;',
        '  stroke-width: 1.8;',
        '  stroke-linecap: round;',
        '  stroke-linejoin: round;',
        '}',
        '.cs-confirm-titulo {',
        '  margin: 0 0 6px;',
        '  color: #ffffff;',
        '  font-size: 1rem;',
        '  font-weight: 700;',
        '  line-height: 1.3;',
        '}',
        '.cs-confirm-mensaje {',
        '  margin: 0 0 18px;',
        '  color: rgba(255, 255, 255, 0.68);',
        '  font-size: 0.88rem;',
        '  line-height: 1.4;',
        '}',
        '.cs-confirm-acciones {',
        '  display: flex;',
        '  gap: 10px;',
        '}',
        '.cs-confirm-btn {',
        '  flex: 1;',
        '  height: 42px;',
        '  padding: 0 14px;',
        '  border-radius: 999px;',
        '  font-family: inherit;',
        '  font-size: 0.86rem;',
        '  font-weight: 700;',
        '  cursor: pointer;',
        '  -webkit-tap-highlight-color: transparent;',
        '  transition: background 0.18s ease, color 0.18s ease, transform 0.12s ease, filter 0.18s ease;',
        '}',
        '.cs-confirm-btn:active { transform: scale(0.97); }',
        '.cs-confirm-btn:focus-visible { outline: 2px solid #00e5ff; outline-offset: 2px; }',
        '.cs-confirm-cancelar {',
        '  color: #00e5ff;',
        '  background: transparent;',
        '  border: 1px solid rgba(0, 229, 255, 0.4);',
        '}',
        '.cs-confirm-aceptar {',
        '  color: #1a1204;',
        '  background: linear-gradient(135deg, #f7d98a, #D4AF37);',
        '  border: 0;',
        '}',
        '@media (hover: hover) {',
        '  .cs-confirm-cancelar:hover { background: rgba(0, 229, 255, 0.1); }',
        '  .cs-confirm-aceptar:hover { filter: brightness(1.08); }',
        '}',
        '.cs-confirm-cancelar:active { background: rgba(0, 229, 255, 0.16); }',
        '@keyframes csConfirmFade { from { opacity: 0; } to { opacity: 1; } }',
        '@keyframes csConfirmPop { from { opacity: 0; transform: translateY(8px) scale(0.96); } to { opacity: 1; transform: none; } }',
        '@media (prefers-reduced-motion: reduce) {',
        '  .cs-confirm-overlay, .cs-confirm-caja { animation: none; }',
        '  .cs-confirm-btn, .comentario .texto .btn-eliminar-comentario.cs-del-btn,',
        '  .comentario .texto .btn-eliminar-comentario.cs-del-btn svg { transition: none; }',
        '}'
    ].join('\n');

    var style = document.createElement('style');
    style.id = MURO_CONFIRM_STYLE_ID;
    style.textContent = css;
    head.appendChild(style);
}

// Se inyectan al cargar el script (o cuando el DOM esté listo).
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', muroInyectarEstilosConfirmacion);
} else {
    muroInyectarEstilosConfirmacion();
}

// ================================================================
// UI · MODAL DE CONFIRMACIÓN PROPIO
// ================================================================
// Devuelve una Promise<boolean>: true = Aceptar, false = Cancelar,
// Escape o toque fuera del cuadro.
// Si algo fallara al construirlo, cae al confirm() nativo para no
// bloquear la acción.
var muroConfirmActivo = null;

function muroConfirmarModal(opciones) {
    opciones = opciones || {};
    var titulo = opciones.titulo || 'Confirmar';
    var mensaje = opciones.mensaje || '¿Continuar?';
    var textoAceptar = opciones.textoAceptar || 'Aceptar';
    var textoCancelar = opciones.textoCancelar || 'Cancelar';

    return new Promise(function (resolve) {
        try {
            if (!document.body) {
                resolve(window.confirm(mensaje));
                return;
            }

            muroInyectarEstilosConfirmacion();

            // Si ya hay un modal abierto, se cancela el anterior.
            if (muroConfirmActivo) muroConfirmActivo(false);

            var previo = document.activeElement;
            var cerrado = false;

            var overlay = document.createElement('div');
            overlay.className = 'cs-confirm-overlay';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-labelledby', 'csConfirmTitulo');
            overlay.setAttribute('aria-describedby', 'csConfirmMensaje');

            var caja = document.createElement('div');
            caja.className = 'cs-confirm-caja';

            var icono = document.createElement('div');
            icono.className = 'cs-confirm-icono';
            icono.innerHTML = MURO_ICONO_PAPELERA;

            var h = document.createElement('h3');
            h.className = 'cs-confirm-titulo';
            h.id = 'csConfirmTitulo';
            h.textContent = titulo;

            var p = document.createElement('p');
            p.className = 'cs-confirm-mensaje';
            p.id = 'csConfirmMensaje';
            p.textContent = mensaje;

            var acciones = document.createElement('div');
            acciones.className = 'cs-confirm-acciones';

            var btnCancelar = document.createElement('button');
            btnCancelar.type = 'button';
            btnCancelar.className = 'cs-confirm-btn cs-confirm-cancelar';
            btnCancelar.textContent = textoCancelar;

            var btnAceptar = document.createElement('button');
            btnAceptar.type = 'button';
            btnAceptar.className = 'cs-confirm-btn cs-confirm-aceptar';
            btnAceptar.textContent = textoAceptar;

            acciones.appendChild(btnCancelar);
            acciones.appendChild(btnAceptar);
            caja.appendChild(icono);
            caja.appendChild(h);
            caja.appendChild(p);
            caja.appendChild(acciones);
            overlay.appendChild(caja);

            var onKey = null;

            var cerrar = function (resultado) {
                if (cerrado) return;
                cerrado = true;
                muroConfirmActivo = null;
                if (onKey) document.removeEventListener('keydown', onKey, true);
                if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
                if (previo && typeof previo.focus === 'function') {
                    try { previo.focus(); } catch (errFoco) { /* sin acción */ }
                }
                resolve(resultado);
            };

            onKey = function (e) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    cerrar(false);
                    return;
                }
                if (e.key === 'Tab') {
                    var activo = document.activeElement;
                    if (e.shiftKey) {
                        if (activo === btnCancelar || !overlay.contains(activo)) {
                            e.preventDefault();
                            btnAceptar.focus();
                        }
                    } else {
                        if (activo === btnAceptar || !overlay.contains(activo)) {
                            e.preventDefault();
                            btnCancelar.focus();
                        }
                    }
                }
            };

            btnCancelar.addEventListener('click', function () { cerrar(false); });
            btnAceptar.addEventListener('click', function () { cerrar(true); });
            overlay.addEventListener('click', function (e) {
                if (e.target === overlay) cerrar(false);
            });
            document.addEventListener('keydown', onKey, true);

            muroConfirmActivo = cerrar;
            document.body.appendChild(overlay);

            // Foco inicial en Cancelar (acción segura por defecto).
            btnCancelar.focus();
        } catch (err) {
            console.error('Error mostrando modal de confirmación:', err);
            resolve(window.confirm(mensaje));
        }
    });
}
window.muroConfirmarModal = muroConfirmarModal;

// ================================================================
// TOGGLE LIKE
// ================================================================
async function toggleLike(postId) {
    if (!sessionUser) {
        showToast('Inicia sesión para dar like', 'error');
        return;
    }

    var likeBtn = document.querySelector('[data-post-id="' + postId + '"] .like-btn');
    var countSpan = likeBtn ? likeBtn.querySelector('.count') : null;
    var cacheKey = postId + '_' + sessionUser.id;

    try {
        var liked = await verificarLike(postId);

        if (liked) {
            var result = await supabaseClient
                .from('muro_likes')
                .delete()
                .eq('post_id', postId)
                .eq('usuario_id', sessionUser.id);
            if (result.error) throw result.error;

            likeCache.set(cacheKey, false);
            if (countSpan) countSpan.textContent = Math.max(0, parseInt(countSpan.textContent) - 1);
            if (likeBtn) likeBtn.dataset.liked = 'false';
        } else {
            var result2 = await supabaseClient
                .from('muro_likes')
                .insert({ post_id: postId, usuario_id: sessionUser.id });
            if (result2.error) {
                if (result2.error.code === '23505') {
                    showToast('Ya diste like a este post', 'warning');
                    return;
                }
                throw result2.error;
            }

            likeCache.set(cacheKey, true);
            if (countSpan) countSpan.textContent = parseInt(countSpan.textContent) + 1;
            if (likeBtn) likeBtn.dataset.liked = 'true';
        }
    } catch (e) {
        console.error('Error toggling like:', e);
        showToast('Error al procesar like', 'error');
    }
}

// ================================================================
// TOGGLE COMENTARIOS (mostrar/ocultar)
// ================================================================
function toggleComentarios(postId) {
    var container = document.getElementById('comentarios-' + postId);
    if (!container) return;

    var isVisible = container.style.display !== 'none';
    container.style.display = isVisible ? 'none' : 'block';

    if (!isVisible) {
        cargarComentarios(postId);
        setTimeout(function() {
            var input = document.getElementById('input-comentario-' + postId);
            if (input) input.focus();
        }, 200);
    }
}

// ================================================================
// CARGAR COMENTARIOS
// ================================================================
async function cargarComentarios(postId) {
    var lista = document.getElementById('comentarios-lista-' + postId);
    if (!lista) return;

    muroInyectarEstilosConfirmacion();

    try {
        var result = await supabaseClient
            .from('muro_comentarios_publicos')
            .select('*')
            .eq('post_id', postId)
            .order('created_at', { ascending: true });
        if (result.error) throw result.error;

        var data = result.data;
        if (!data || data.length === 0) {
            lista.innerHTML = '<div style="color:var(--text-muted);font-size:0.7rem;padding:8px 0;">Sin comentarios. Sé el primero.</div>';
            return;
        }

        lista.innerHTML = data.map(function(c) {
            var avatarUrl = c.usuario_avatar_url;
            var avatar = avatarUrl ? '<img src="' + escapeHTML(avatarUrl) + '">' : '◈';
            var nombre = escapeHTML(c.usuario_nombre || 'Usuario');
            var esPropietario = sessionUser && c.usuario_id === sessionUser.id;

            return '<div class="comentario">' +
                '<div class="avatar">' + avatar + '</div>' +
                '<div class="texto">' +
                    '<strong>' + nombre + '</strong> ' + sanitizarHTML(c.contenido || '') +
                    '<div class="fecha">' + new Date(c.created_at).toLocaleString() + '</div>' +
                    (esPropietario
                        ? '<button type="button" class="btn-eliminar-comentario cs-del-btn" aria-label="Eliminar comentario" onclick="eliminarComentario(\'' + c.id + '\', \'' + postId + '\')">' + MURO_ICONO_PAPELERA + '<span>Eliminar</span></button>'
                        : '') +
                '</div>' +
            '</div>';
        }).join('');
    } catch (e) {
        console.error('Error cargando comentarios:', e);
        lista.innerHTML = '<div style="color:var(--danger);font-size:0.7rem;">Error al cargar</div>';
    }
}

// ================================================================
// ENVIAR COMENTARIO
// ================================================================
async function enviarComentario(postId) {
    var input = document.getElementById('input-comentario-' + postId);
    if (!input) return;

    var texto = input.value.trim();
    if (!texto) {
        showToast('Escribe un comentario', 'error');
        return;
    }
    if (texto.length > 2000) {
        showToast('Comentario muy largo', 'error');
        return;
    }
    if (!sessionUser) {
        showToast('Inicia sesión', 'error');
        return;
    }

    try {
        var result = await supabaseClient
            .from('muro_comentarios')
            .insert({ post_id: postId, usuario_id: sessionUser.id, contenido: texto });
        if (result.error) {
            console.error('Error insertando comentario:', result.error);
            throw new Error(result.error.message || 'Error al insertar');
        }

        input.value = '';
        showToast('Comentario agregado', 'success');
        cargarComentarios(postId);

        var countSpan = document.querySelector('[data-post-id="' + postId + '"] .post-stats span:nth-child(2) .count');
        if (countSpan) countSpan.textContent = parseInt(countSpan.textContent) + 1;
    } catch (e) {
        console.error('Error enviando comentario:', e);
        showToast('Error al comentar: ' + e.message, 'error');
    }
}

// ================================================================
// ELIMINAR COMENTARIO
// ================================================================
async function eliminarComentario(comentarioId, postId) {
    if (!sessionUser) return;

    var confirmado = await muroConfirmarModal({
        titulo: 'Eliminar comentario',
        mensaje: '¿Eliminar este comentario?',
        textoAceptar: 'Aceptar',
        textoCancelar: 'Cancelar'
    });
    if (!confirmado) return;

    try {
        var result = await supabaseClient
            .from('muro_comentarios')
            .delete()
            .eq('id', comentarioId)
            .eq('usuario_id', sessionUser.id);
        if (result.error) throw result.error;

        showToast('Comentario eliminado', 'success');
        if (postId) cargarComentarios(postId);
    } catch (e) {
        showToast('Error al eliminar', 'error');
    }
}

// ================================================================
// ELIMINAR PUBLICACIÓN
// ================================================================
async function eliminarPublicacion(postId) {
    if (!sessionUser) return;
    if (!confirm('¿Eliminar esta publicación?')) return;

    try {
        var result = await supabaseClient
            .from('muro_posts')
            .delete()
            .eq('id', postId)
            .eq('usuario_id', sessionUser.id);
        if (result.error) throw result.error;

        showToast('Publicación eliminada', 'success');
        var postCard = document.querySelector('[data-post-id="' + postId + '"]');
        if (postCard) postCard.remove();
    } catch (e) {
        showToast('Error al eliminar', 'error');
    }
}

// ================================================================
// COMPARTIR PUBLICACIÓN
// ================================================================
function compartirPublicacion(postId) {
    var url = window.location.origin + '/features/muro/muro.html?post=' + postId;
    if (navigator.share) {
        navigator.share({ title: 'Publicación en Sariel\'s', url: url }).catch(function() {});
    } else {
        navigator.clipboard.writeText(url)
            .then(function() { showToast('Enlace copiado', 'success'); })
            .catch(function() { showToast('Enlace copiado', 'success'); });
    }
}

// ================================================================
// REPORTAR PUBLICACIÓN
// ================================================================
async function reportarPublicacion(postId) {
    if (!sessionUser) {
        showToast('Inicia sesión', 'error');
        return;
    }
    var motivo = prompt('Motivo del reporte:', 'Contenido inapropiado');
    if (!motivo) return;

    try {
        var result = await supabaseClient
            .from('muro_reportes')
            .insert({ post_id: postId, usuario_id: sessionUser.id, motivo: motivo });
        if (result.error) throw result.error;
        showToast('Reporte enviado', 'success');
    } catch (e) {
        showToast('Error al reportar', 'error');
    }
}
