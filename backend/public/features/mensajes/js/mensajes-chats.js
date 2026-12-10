// ================================================================
// MENSAJES · CHATS v3.1 · MÓDULO 3 DE 8
// Ruta: frontend/features/mensajes/js/mensajes-chats.js
//
// ACTUALIZACIÓN v3.1 · NOTAS DE VOZ CON CUOTA
//  - Las notas de voz y los audios adjuntos se suben por /api/media/upload
//    (destino chat-audio, tipo audio) mediante subirViaBackend. Así cuentan
//    para la cuota del plan y reciben los mismos mensajes de error.
//  - Ya no se sube directamente a Storage desde el navegador.
//  - El flujo del bot (enviarVozAlBot) no cambia.
//
// ACTUALIZACIÓN v3.0 · SILENCIAR Y APODOS
//  - Silenciar: usa la misma lista que Contactos
//    (preferencias_usuario.prefs.silenciados). Silenciar aquí también
//    silencia en Contactos, y viceversa. La fila del chat muestra un
//    icono de silencio.
//  - Apodo: tabla apodos_contactos (solo tú lo ves). Reemplaza el nombre
//    en la lista, en el encabezado del chat y en la información.
//  - Se quitaron los avisos "próxima versión" de Silenciar y Apodo.
//
// ACTUALIZACIÓN v2.9 · CONTACTOS EN LA LISTA DE CHATS
//  - loadConversations() muestra también los contactos activos que
//    todavía no tienen mensajes (RPC obtener_contactos_con_estado).
//  - Si la RPC de contactos falla, la lista de chats se muestra igual.
//
// ACTUALIZACIÓN v2.8 · FICHA DE CONTACTO Y PRESENCIA REAL
// ACTUALIZACIÓN v2.7 · INTEGRACIÓN CON MENSAJES-CORE v2.3 (C-PME)
//  - Horas visibles, reconciliación, lectura por visibilidad,
//    actualización quirúrgica del DOM, idempotencia.
//
// Se conservan: conversaciones, bloqueo, ficha de contacto, multimedia,
// notas de voz, visor de estados (liberarInterfazChat), menú contextual,
// realtime, y stickers (messageHTML).
// ================================================================

'use strict';

const ICO_ESTRELLA_CHAT = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg>';
const ICO_SILENCIO_FILA = '<svg class="conv-mute-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8.7 3.2A6 6 0 0 1 18 8c0 7 3 9 3 9H6"/><path d="M18 8c0 2.4.4 4.3 1 5.8M3 3l18 18"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>';

let conversationFilter = '';
let aperturaSecuencia = 0;

const CHAT_PAGINA_INICIAL = 25;
const BANDEJA_CACHE_PREFIJO = 'cs_msg_bandeja_v1_';
const BANDEJA_CACHE_ULTIMO_UID = 'cs_msg_bandeja_ultimo_uid';
const BANDEJA_CACHE_MAX_FILAS = 60;
const APODO_MAX = 40;

// ================================================================
// RECONCILIACIÓN, LECTURA Y PRESENCIA · ESTADO
// ================================================================

/* Mensajes de la conversación activa, por id. Fuente para fusionar estados. */
const mensajesActivos = new Map();

/* Envío pendiente de reintento (mismo texto, mismo destino = mismo id). */
let envioPendiente = null;

/* Lectura por visibilidad */
let obsLectura = null;
const dwellLectura = new Map();
const pendientesLectura = new Set();
let timerLectura = null;
const DWELL_LECTURA_MS = 400;
const UMBRAL_LECTURA = 0.5;
const DEBOUNCE_LECTURA_MS = 300;
const LOTE_LECTURA_MAX = 50;

/* Presencia */
let presenciaTimer = null;
const PRESENCIA_REFRESH_MS = 20000;

/* Silencio y apodos (se cargan con la bandeja) */
let silenciadosSet = new Set();
let apodosMap = new Map();

// ================================================================
// NOTAS DE VOZ · ESTADO
// ================================================================

let vozStream = null;
let vozBlobPreparado = null;
let vozUrlPreview = null;
let vozMimeActual = '';
let vozDuracion = 0;
let vozIntervalo = null;
let vozAnimacion = null;
let vozAudioContext = null;
let vozAnalyzer = null;
let vozSource = null;
let vozMode = null;
let vozEstado = 'idle';
let vozCancelar = false;
let vozPreviewAudio = null;
let vozProcesando = false;
let vozGen = 0;
let vozClientId = null;

const VOZ_BARRAS = 36;
const VOZ_MAX_MB = 50;
const VOZ_VIGILANTE_MS = 4000;

let conversationFilterOriginal = '';

function etiquetaPreview(tipo, contenido) {
    if (!tipo) return 'Sin mensajes';
    if (tipo === 'texto') return (contenido || '').slice(0, 60) || 'Sin mensajes';
    const etiquetas = { imagen: 'Imagen', video: 'Video', audio: 'Nota de voz', archivo: 'Archivo' };
    return etiquetas[tipo] || (contenido || tipo);
}

function textoPresencia(p) {
    return p && p.online ? 'En línea' : 'Desconectado';
}

/* ---------------- Silencio y apodos ---------------- */

/* Nombre que ve el usuario: su apodo si existe, o el nombre real. */
function nombreMostrado(id, nombre) {
    const apodo = apodosMap.get(String(id));
    return apodo || nombre || 'Usuario';
}

function estaSilenciado(id) {
    return silenciadosSet.has(String(id));
}

/* Carga apodos y lista de silenciados. Si falla, se usan los nombres reales. */
async function cargarApodosYSilencio() {
    if (!user || !user.id) return;
    try {
        const [resAp, resPr] = await Promise.all([
            db.from('apodos_contactos').select('contacto_id, apodo').eq('usuario_id', user.id),
            db.from('preferencias_usuario').select('prefs').eq('usuario_id', user.id).maybeSingle()
        ]);
        if (!resAp.error && Array.isArray(resAp.data)) {
            apodosMap = new Map();
            resAp.data.forEach(a => { if (a && a.contacto_id && a.apodo) apodosMap.set(String(a.contacto_id), a.apodo); });
        }
        if (!resPr.error) {
            const prefs = (resPr.data && resPr.data.prefs) || {};
            silenciadosSet = new Set(Array.isArray(prefs.silenciados) ? prefs.silenciados.map(String) : []);
        }
    } catch (e) {
        console.warn('[Mensajes] No se cargaron apodos o silencios:', e);
    }
}

/* Activa o quita el silencio. Usa la misma lista que Contactos y conserva el resto de las preferencias. */
async function cambiarSilencio(id, activar) {
    if (!user || !user.id) return false;
    try {
        const { data, error } = await db.from('preferencias_usuario').select('prefs').eq('usuario_id', user.id).maybeSingle();
        if (error) throw error;
        const prefs = (data && data.prefs) || {};
        const set = new Set(Array.isArray(prefs.silenciados) ? prefs.silenciados.map(String) : []);
        if (activar) set.add(String(id)); else set.delete(String(id));
        const nuevo = Object.assign({}, prefs, { silenciados: Array.from(set) });
        const r = await db.from('preferencias_usuario').upsert({ usuario_id: user.id, prefs: nuevo }, { onConflict: 'usuario_id' });
        if (r.error) throw r.error;
        silenciadosSet = set;
        return true;
    } catch (e) {
        console.error('[Mensajes] Silencio:', e);
        return false;
    }
}

/* Guarda o borra el apodo de un contacto. Solo lo ve quien lo escribió. */
async function guardarApodo(contactoId, apodo) {
    if (!user || !user.id) return false;
    const limpio = String(apodo || '').trim().slice(0, APODO_MAX);
    try {
        if (!limpio) {
            const r = await db.from('apodos_contactos').delete().eq('usuario_id', user.id).eq('contacto_id', contactoId);
            if (r.error) throw r.error;
            apodosMap.delete(String(contactoId));
        } else {
            const r = await db.from('apodos_contactos').upsert(
                { usuario_id: user.id, contacto_id: contactoId, apodo: limpio, updated_at: new Date().toISOString() },
                { onConflict: 'usuario_id,contacto_id' }
            );
            if (r.error) throw r.error;
            apodosMap.set(String(contactoId), limpio);
        }
        return true;
    } catch (e) {
        console.error('[Mensajes] Apodo:', e);
        return false;
    }
}

/* ---------------- Bandeja: caché local y render inmediato ---------------- */

function bandejaLeerCache(uid) {
    try {
        if (!uid) return null;
        const raw = localStorage.getItem(BANDEJA_CACHE_PREFIJO + uid);
        if (!raw) return null;
        const d = JSON.parse(raw);
        return d && d.uid === uid ? d : null;
    } catch (e) { return null; }
}

/* Guarda solo lo necesario para pintar la bandeja. El texto del último mensaje se recorta. */
function bandejaGuardarCache(uid, conversaciones, contactos) {
    try {
        localStorage.setItem(BANDEJA_CACHE_PREFIJO + uid, JSON.stringify({
            uid: uid,
            ts: Date.now(),
            conversaciones: (conversaciones || []).slice(0, BANDEJA_CACHE_MAX_FILAS).map(c => ({
                otro_id: c.otro_id,
                nombre: c.nombre,
                handle: c.handle,
                avatar_url: c.avatar_url,
                ultimo_tipo: c.ultimo_tipo,
                ultimo_contenido: typeof c.ultimo_contenido === 'string' ? c.ultimo_contenido.slice(0, 60) : null,
                ultimo_at: c.ultimo_at,
                no_leidos: c.no_leidos
            })),
            contactos: (contactos || []).slice(0, BANDEJA_CACHE_MAX_FILAS).map(c => ({
                contacto_id: c.contacto_id,
                nombre: c.nombre,
                handle: c.handle,
                avatar_url: c.avatar_url
            }))
        }));
        localStorage.setItem(BANDEJA_CACHE_ULTIMO_UID, uid);
    } catch (e) { /* almacenamiento lleno o bloqueado: no afecta el funcionamiento */ }
}

function crearFilaBot() {
    const botEl = document.createElement('div');
    botEl.className = 'conv conv-bot' + (current?.id === BOT_ID ? ' active' : '');
    botEl.dataset.id = BOT_ID;
    botEl.dataset.name = 'marquinhos';
    botEl.innerHTML = `
        <div class="avatar avatar-bot">${ICO_ESTRELLA_CHAT}</div>
        <div class="convinfo">
            <div class="convname">Marquinhos</div>
            <div class="convmsg" id="botLastMsg">Tu asistente personal</div>
        </div>
        <div class="convtime" id="botBadge">IA</div>`;
    botEl.onclick = () => openConversation(BOT_ID);
    return botEl;
}

function filaConversacion(conv) {
    const otherId = conv.otro_id;
    const nombre = nombreMostrado(otherId, conv.nombre || 'Usuario');
    const handle = conv.handle || 'usuario';
    const noLeidos = Number(conv.no_leidos) || 0;
    const preview = etiquetaPreview(conv.ultimo_tipo, conv.ultimo_contenido);
    const hora = conv.ultimo_at ? new Date(conv.ultimo_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const silenciado = estaSilenciado(otherId);

    const el = document.createElement('div');
    el.className = 'conv' + (current?.id === otherId ? ' active' : '') + (silenciado ? ' silenciado' : '');
    el.dataset.id = otherId;
    el.dataset.name = ((nombre || '').toLowerCase() + ' ' + (handle || '').toLowerCase()).trim();
    el.innerHTML = avatar(nombre, conv.avatar_url || null) + `
        <div class="convinfo">
            <div class="convname">${esc(nombre)}</div>
            <div class="convmsg">${esc(preview)}</div>
        </div>
        <div class="convtime">
            ${esc(hora)}
            ${silenciado ? ICO_SILENCIO_FILA : ''}
            ${noLeidos > 0 ? `<span class="badge-unread">${noLeidos > 9 ? '9+' : noLeidos}</span>` : ''}
        </div>`;
    el.onclick = () => openConversation(otherId);
    return el;
}

function filaContactoSinChat(c) {
    const uid = String(c.contacto_id);
    const nombre = nombreMostrado(uid, c.nombre || 'Usuario');
    const handle = c.handle || '';
    const silenciado = estaSilenciado(uid);

    const el = document.createElement('div');
    el.className = 'conv conv-contacto' + (current?.id === uid ? ' active' : '') + (silenciado ? ' silenciado' : '');
    el.dataset.id = uid;
    el.dataset.name = ((nombre || '').toLowerCase() + ' ' + (handle || '').toLowerCase()).trim();
    el.innerHTML = avatar(nombre, c.avatar_url || null) + `
        <div class="convinfo">
            <div class="convname">${esc(nombre)}</div>
            <div class="convmsg">${c.online ? 'En línea · Escribe para empezar' : 'Escribe para empezar'}</div>
        </div>
        <div class="convtime">${silenciado ? ICO_SILENCIO_FILA : ''}</div>`;
    el.onclick = () => openConversation(uid);
    return el;
}

/* Reemplaza solo las filas de conversación y de contacto. La fila de Marquinhos se conserva. */
function pintarBandeja(list, conversaciones, contactos) {
    list.querySelectorAll('.conv:not(.conv-bot)').forEach(n => n.remove());

    const idsConChat = new Set();
    conversaciones.forEach(conv => {
        if (!conv || !conv.otro_id) return;
        idsConChat.add(String(conv.otro_id));
        list.appendChild(filaConversacion(conv));
    });

    (contactos || []).forEach(c => {
        const uid = c && c.contacto_id ? String(c.contacto_id) : '';
        if (!uid || uid === BOT_UUID || uid === String(user?.id) || idsConChat.has(uid)) return;
        list.appendChild(filaContactoSinChat(c));
    });

    aplicarFiltroConversaciones();
}

async function loadConversations() {
    const list = $('conversationList');
    if (!list) return;

    if (!list.querySelector('.conv-bot')) list.appendChild(crearFilaBot());

    /* 1) Pinta de inmediato lo guardado en este dispositivo. */
    const uidCache = (user && user.id) || localStorage.getItem(BANDEJA_CACHE_ULTIMO_UID);
    const enCache = bandejaLeerCache(uidCache);
    if (enCache) pintarBandeja(list, enCache.conversaciones || [], enCache.contactos || []);

    if (!await auth()) return;

    /* 2) Actualiza desde la red en paralelo. Si falla, se conserva lo que ya se ve. */
    const consulta = async (fn) => { try { return await fn(); } catch (e) { return { error: e }; } };

    try {
        const [resConv, resCont] = await Promise.all([
            consulta(() => db.rpc('listar_conversaciones', { p_limite: 50 })),
            consulta(() => db.rpc('obtener_contactos_con_estado', { p_usuario_id: user.id })),
            cargarApodosYSilencio()
        ]);

        if (resConv.error) console.error('Error listar_conversaciones:', resConv.error);
        if (resCont.error) console.warn('[Mensajes] No se cargaron contactos:', resCont.error.message || resCont.error);

        const convOk = !resConv.error && Array.isArray(resConv.data);
        const contOk = !resCont.error && Array.isArray(resCont.data);
        const conversaciones = convOk ? resConv.data : (enCache ? (enCache.conversaciones || []) : []);
        const contactos = contOk ? resCont.data : (enCache ? (enCache.contactos || []) : []);

        pintarBandeja(list, conversaciones, contactos);
        if (convOk) bandejaGuardarCache(user.id, conversaciones, contactos);
    } catch (e) { console.error('Error en loadConversations:', e); }

    /* 3) Resumen de Marquinhos (con caché de 30 s). */
    try {
        const ahora = Date.now();
        if (ahora - botResumenCache.ts > BOT_RESUMEN_TTL_MS) {
            const { data: lastBot } = await db.from('mensajes_chat').select('contenido,tipo,created_at').eq('eliminado', false).or(`and(remitente_id.eq.${user.id},destinatario_id.eq.${BOT_UUID}),and(remitente_id.eq.${BOT_UUID},destinatario_id.eq.${user.id})`).order('created_at', { ascending: false }).limit(1).maybeSingle();
            const { count: noLeidos } = await db.from('mensajes_chat').select('id', { count: 'exact', head: true }).eq('remitente_id', BOT_UUID).eq('destinatario_id', user.id).eq('leido', false).eq('eliminado', false);
            botResumenCache = { ts: ahora, ultimo: lastBot, noLeidos: noLeidos || 0 };
        }
        const { ultimo: lastBot, noLeidos } = botResumenCache;
        if (lastBot) {
            const preview = $('botLastMsg');
            if (preview) preview.textContent = etiquetaPreview(lastBot.tipo, lastBot.contenido);
        }
        const badge = $('botBadge');
        if (badge && noLeidos > 0) {
            badge.innerHTML = `<span class="badge-unread">${noLeidos > 9 ? '9+' : noLeidos}</span>`;
        }
    } catch (e) { console.warn('Error cargando badge bot:', e); }
}

const recargarBandeja = debounce(loadConversations, 300);

function aplicarFiltroConversaciones() {
    const q = conversationFilter.trim().toLowerCase();
    document.querySelectorAll('.conv').forEach(el => {
        const visible = !q || el.dataset.name?.includes(q) || el.querySelector('.convname')?.textContent.toLowerCase().includes(q);
        el.style.display = visible ? 'flex' : 'none';
    });
}

/* ---------------- Capas y estilos del visor de estados ---------------- */

function liberarInterfazChat() {
    try {
        const visor = $('estadoViewer');
        if (visor) {
            visor.classList.remove('show');
            visor.style.removeProperty('pointer-events');
        }

        document.querySelectorAll('.estado-viewer.show, .estado-visor.show').forEach(el => {
            el.classList.remove('show');
        });

        const overlayPerfil = $('contactProfileOverlay');
        const perfilAbierto = !!(overlayPerfil && overlayPerfil.classList.contains('open'));

        [document.body, document.documentElement, $('panel'), $('conversationList'), $('messages'), $('composer')]
            .forEach(el => {
                if (!el) return;
                el.style.removeProperty('pointer-events');
                el.removeAttribute('inert');
            });

        if (!perfilAbierto && document.body) {
            document.body.style.removeProperty('overflow');
        }

        if (document.body) {
            Array.from(document.body.classList).forEach(clase => {
                if (/estado|visor|viewer|no-scroll|overlay-open/i.test(clase)) {
                    document.body.classList.remove(clase);
                }
            });
        }
    } catch (e) {
        console.warn('[Mensajes] liberarInterfazChat:', e);
    }
}

/* ---------------- Bloqueo ---------------- */

async function estadoBloqueoCon(id) {
    try {
        if (!user || !user.id || !id) return { yo: false, el: false };
        const [yo, el] = await Promise.all([
            db.from('bloqueos').select('id').eq('usuario_id', user.id).eq('bloqueado_id', id).maybeSingle(),
            db.from('bloqueos').select('id').eq('usuario_id', id).eq('bloqueado_id', user.id).maybeSingle()
        ]);
        return {
            yo: !!(yo && yo.data),
            el: !!(el && el.data)
        };
    } catch (e) {
        console.warn('[Mensajes] estadoBloqueoCon falló:', e);
        return { yo: false, el: false };
    }
}

function aplicarEstadoBloqueo(est) {
    if (!current || current.bot) return;
    const seguro = {
        yo: est && est.yo === true,
        el: est && est.el === true
    };
    current.bloqueo = seguro;

    const composer = $('composer');
    const status = $('chatStatus');
    const nombre = nombreMostrado(current.id, current.profile?.nombre || 'Usuario');
    const bloqueado = seguro.yo || seguro.el;

    if (composer) {
        composer.hidden = bloqueado;
        if (!bloqueado) {
            composer.style.removeProperty('display');
            composer.style.removeProperty('visibility');
            composer.style.removeProperty('pointer-events');
        }
    }

    if (status) {
        if (bloqueado) {
            status.textContent = seguro.yo ? 'Bloqueado' : 'No disponible';
            status.className = 'status';
        } else {
            status.textContent = textoPresencia(current.profile);
            status.className = 'status' + (current.profile?.online ? ' online' : '');
        }
    }

    const filaBloqueo = document.querySelector('#cpActionBlock .main');
    if (filaBloqueo) {
        const verbo = seguro.yo ? 'Desbloquear a ' : 'Bloquear a ';
        filaBloqueo.innerHTML = verbo + '<span id="cpBlockName">' + esc(nombre) + '</span>';
    }
}

/* ---------------- Ficha del contacto (Fase 2) ---------------- */

const FICHA_RELACION = {
    amigos: { texto: 'Amigos', clase: 'ok' },
    solicitud_enviada: { texto: 'Solicitud enviada', clase: 'pend' },
    solicitud_recibida: { texto: 'Te envió una solicitud', clase: 'pend' },
    ninguna: { texto: 'No agregado', clase: '' },
    bloqueado_por_mi: { texto: 'Bloqueado', clase: 'bloq' },
    bloqueado_por_el: { texto: 'No disponible', clase: 'bloq' }
};

function asegurarFichaDOM() {
    let f = document.getElementById('chatFicha');
    if (f) return f;
    const header = $('chatHeader');
    if (!header || !header.parentNode) return null;
    f = document.createElement('div');
    f.id = 'chatFicha';
    f.className = 'chat-ficha';
    f.hidden = true;
    header.parentNode.insertBefore(f, header.nextSibling);
    f.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-act="ver-perfil"]');
        if (btn && !btn.disabled) verPerfilDelContacto();
    });
    return f;
}

function limpiarFicha() {
    const f = document.getElementById('chatFicha');
    if (!f) return;
    f.hidden = true;
    f.innerHTML = '';
    f.dataset.userId = '';
}

function avatarFichaHTML(nombre, url) {
    const seguro = urlSegura(url);
    const ini = esc(String(nombre || 'U').trim().charAt(0).toUpperCase() || 'U');
    const img = seguro ? `<img src="${esc(seguro)}" alt="" loading="lazy" onerror="this.remove()">` : '';
    return `<span class="ficha-avatar" data-ini="${ini}">${img}</span>`;
}

function pintarFichaCargando(p, id) {
    const f = asegurarFichaDOM();
    if (!f) return;
    f.dataset.userId = id;
    const nombre = nombreMostrado(id, p.nombre || 'Usuario');
    f.innerHTML = `
        ${avatarFichaHTML(nombre, p.avatar_url)}
        <div class="ficha-info">
            <div class="ficha-nombre">${esc(nombre)}</div>
            ${p.handle ? `<div class="ficha-handle">@${esc(p.handle)}</div>` : ''}
            <div class="ficha-meta"><span class="ficha-rel">Cargando…</span></div>
        </div>`;
    f.hidden = false;
}

function pintarFichaServidor(d) {
    const f = asegurarFichaDOM();
    if (!f) return;
    const rel = FICHA_RELACION[d.relacion] || FICHA_RELACION.ninguna;
    const tieneEstado = typeof d.online === 'boolean';
    const conexion = tieneEstado ? (d.online ? 'En línea' : 'Desconectado') : '';
    const separador = conexion ? '<span class="ficha-sep" aria-hidden="true">·</span>' : '';
    const nombre = nombreMostrado(d.id, d.nombre || 'Usuario');
    f.dataset.userId = d.id;
    f.innerHTML = `
        ${avatarFichaHTML(nombre, d.avatar_url)}
        <div class="ficha-info">
            <div class="ficha-nombre">${esc(nombre)}</div>
            ${d.handle ? `<div class="ficha-handle">@${esc(d.handle)}</div>` : ''}
            <div class="ficha-meta">
                <span class="ficha-rel ${rel.clase}">${esc(rel.texto)}</span>
                ${separador}
                ${conexion ? `<span class="ficha-conexion ${d.online ? 'on' : 'off'}">${esc(conexion)}</span>` : ''}
            </div>
        </div>`;
    f.hidden = false;
}

async function cargarFichaContacto(id, secuencia) {
    if (!id || id === BOT_ID) return;

    let r;
    try {
        r = await db.rpc('contacto_ficha', { p_otro: id });
    } catch (e) {
        console.warn('[Mensajes] contacto_ficha falló:', e);
        r = { error: e };
    }

    if (secuencia !== aperturaSecuencia || !current || current.id !== id) return;

    if (r.error || !r.data || r.data.estado !== 'ok' || r.data.id !== id) {
        const rel = document.querySelector('#chatFicha .ficha-rel');
        if (rel) rel.textContent = 'Relación no disponible';
        return;
    }

    let fichaDatos = r.data;
    if (typeof presenciaDePerfil === 'function') {
        try {
            const pres = await presenciaDePerfil(id);
            if (secuencia !== aperturaSecuencia || !current || current.id !== id) return;
            if (pres && typeof pres.online === 'boolean') {
                fichaDatos = Object.assign({}, fichaDatos, {
                    online: pres.online,
                    ultima_conexion: pres.ultima_conexion ?? fichaDatos.ultima_conexion
                });
            }
        } catch (e) {
            console.warn('[Mensajes] presenciaDePerfil en ficha falló:', e);
        }
    }

    current.ficha = fichaDatos;
    pintarFichaServidor(fichaDatos);
}

async function bloquearUsuarioActual() {
    if (!current || current.bot) { toast('Marquinhos no se puede bloquear.', 'warning'); return; }
    if (!await auth()) return;

    const id = current.id;
    const nombre = nombreMostrado(id, current.profile?.nombre || 'este usuario');
    const est = await estadoBloqueoCon(id);

    if (est.el && !est.yo) {
        toast('Esta persona te bloqueó. No puedes cambiar este estado.', 'warning');
        return;
    }

    if (est.yo) {
        const ok = await NeonModal.confirm({
            title: 'Desbloquear usuario',
            message: `¿Permitir que ${nombre} te escriba y te llame de nuevo?`,
            confirmText: 'Desbloquear',
            cancelText: 'Cancelar'
        });
        if (!ok) return;
        const { error } = await db.from('bloqueos').delete().eq('usuario_id', user.id).eq('bloqueado_id', id);
        if (error) { toast('No se pudo desbloquear.', 'error'); return; }
        toast('Usuario desbloqueado.', 'success');
    } else {
        const ok = await NeonModal.confirm({
            title: 'Bloquear usuario',
            message: `¿Bloquear a ${nombre}? No podrá llamarte ni escribirte.`,
            confirmText: 'Bloquear',
            cancelText: 'Cancelar',
            danger: true
        });
        if (!ok) return;
        const { error } = await db.rpc('bloquear_contacto', { p_contacto_id: id });
        if (error) { console.error('Error bloqueando:', error); toast('No se pudo bloquear.', 'error'); return; }
        toast('Usuario bloqueado.', 'success');
    }

    aplicarEstadoBloqueo(await estadoBloqueoCon(id));
    cargarFichaContacto(id, aperturaSecuencia);
    recargarBandeja();
}

/* ---------------- Tiempos y estado de mensajes (core C-PME) ---------------- */

/* Texto del pie de un mensaje: horas de envío, entrega y visto.
   Si la base no trae entregado_at / leido_at, usa m.leido como respaldo. */
function metaTexto(m, sent) {
    const partes = [];

    const tiempos = (typeof resumenTiempos === 'function') ? resumenTiempos(m, sent) : '';
    if (tiempos) {
        partes.push(tiempos);
    } else if (typeof formatearHora === 'function') {
        const h = formatearHora(m.created_at);
        if (h) partes.push(h);
    }

    if (sent && m.leido === true && !m.leido_at) partes.push('Leído');
    if (!sent && m.leido === true && !m.leido_at) partes.push('Visto');
    if (m.editado === true) partes.push('editado');

    return partes.join(' · ');
}

/* Alias de compatibilidad: texto corto de estado de lectura. */
function estadoLecturaTexto(m, sent) {
    if (!sent) return '';
    return m.leido ? ' · Leído' : ' · Enviado';
}

/* Registra o reconcilia un mensaje de la conversación activa. */
function registrarMensaje(m) {
    if (!m || !m.id) return m;
    const prev = mensajesActivos.get(m.id);
    const f = (typeof fusionarMensaje === 'function')
        ? fusionarMensaje(prev, m)
        : Object.assign({}, prev || {}, m);
    /* Lectura y edición no retroceden aunque llegue un evento antiguo. */
    if (prev) {
        f.leido = f.leido === true || prev.leido === true;
        f.editado = f.editado === true || prev.editado === true;
    }
    mensajesActivos.set(m.id, f);
    return f;
}

function elementoMensaje(id) {
    if (!id) return null;
    return document.querySelector('#messages .bubblewrap[data-mensaje-id="' + id + '"]');
}

/* Actualiza solo el pie (.meta) de un mensaje ya pintado. */
function actualizarMetaDOM(m) {
    const el = elementoMensaje(m.id);
    if (!el) return;
    const meta = el.querySelector('.meta');
    if (!meta) return;
    meta.textContent = metaTexto(m, el.classList.contains('sent'));
    el.dataset.estado = (typeof estadoDeMensaje === 'function') ? estadoDeMensaje(m) : '';
}

/* Actualiza solo el cuerpo de texto (.bubble) de un mensaje ya pintado. */
function actualizarBurbujaDOM(m) {
    const el = elementoMensaje(m.id);
    if (!el) return;
    const bubble = el.querySelector('.bubble');
    if (!bubble || m.tipo !== 'texto') return;
    const sent = el.classList.contains('sent');
    const textoLimpio = limpiarMarkdown(m.contenido || '');
    const inner = (typeof window.formatearMensajeConEmotes === 'function')
        ? window.formatearMensajeConEmotes(textoLimpio)
        : esc(textoLimpio);
    const headerBot = (!sent && (m.es_bot || m.bot_message)) ? '<div class="bubble-bot-info">MARQUINHOS</div>' : '';
    bubble.innerHTML = headerBot + inner + avisoModeracionHTML(m);
}

/* ---------------- Lectura por visibilidad real ---------------- */

function puedeMarcarLectura() {
    return !!(current && !current.bot && user && document.visibilityState === 'visible');
}

function cancelarDwell(id) {
    const t = dwellLectura.get(id);
    if (t) {
        clearTimeout(t);
        dwellLectura.delete(id);
    }
}

function asegurarObservadorLectura() {
    if (obsLectura) return obsLectura;
    if (!('IntersectionObserver' in window)) return null;

    obsLectura = new IntersectionObserver(function (entradas) {
        entradas.forEach(function (en) {
            const el = en.target;
            const id = el.dataset.mensajeId;
            if (!id) return;

            const visible = en.isIntersecting && en.intersectionRatio >= UMBRAL_LECTURA && puedeMarcarLectura();

            if (visible) {
                if (!dwellLectura.has(id)) {
                    dwellLectura.set(id, setTimeout(function () {
                        dwellLectura.delete(id);
                        confirmarVisto(id);
                    }, DWELL_LECTURA_MS));
                }
            } else {
                cancelarDwell(id);
            }
        });
    }, { root: $('messages'), threshold: [0, UMBRAL_LECTURA, 1] });

    return obsLectura;
}

/* Observa solo mensajes recibidos que aún no están leídos. */
function observarMensajeLectura(el) {
    if (!el || !el.classList.contains('received')) return;
    const id = el.dataset.mensajeId;
    const m = mensajesActivos.get(id);
    if (!m || m.leido === true) return;
    const ob = asegurarObservadorLectura();
    if (ob) ob.observe(el);
}

function desobservarMensaje(el) {
    if (obsLectura && el) obsLectura.unobserve(el);
}

function confirmarVisto(id) {
    const m = mensajesActivos.get(id);
    if (!m || m.leido === true || (user && m.remitente_id === user.id)) return;
    if (!puedeMarcarLectura()) return;
    pendientesLectura.add(id);
    clearTimeout(timerLectura);
    timerLectura = setTimeout(vaciarLecturas, DEBOUNCE_LECTURA_MS);
}

/* Envía en lote las lecturas confirmadas. Solo marca mensajes que llegaron a mí. */
async function vaciarLecturas() {
    timerLectura = null;
    if (!pendientesLectura.size || !user) return;

    const ids = Array.from(pendientesLectura);
    pendientesLectura.clear();

    for (let i = 0; i < ids.length; i += LOTE_LECTURA_MAX) {
        const lote = ids.slice(i, i + LOTE_LECTURA_MAX);
        try {
            const { error } = await db.from('mensajes_chat')
                .update({ leido: true })
                .in('id', lote)
                .eq('destinatario_id', user.id)
                .eq('leido', false)
                .eq('eliminado', false);
            if (error) throw error;

            lote.forEach(function (id) {
                const m = mensajesActivos.get(id);
                if (!m) return;
                m.leido = true;
                mensajesActivos.set(id, m);
                actualizarMetaDOM(m);
                const el = elementoMensaje(id);
                if (el) desobservarMensaje(el);
            });
        } catch (e) {
            console.warn('[Mensajes] No se pudo marcar como leído:', e);
        }
    }
}

function reobservarLecturas() {
    if (!obsLectura) return;
    document.querySelectorAll('#messages .bubblewrap.received').forEach(function (el) {
        obsLectura.unobserve(el);
        observarMensajeLectura(el);
    });
}

function detenerObservadorLectura() {
    if (obsLectura) {
        obsLectura.disconnect();
        obsLectura = null;
    }
    dwellLectura.forEach(function (t) { clearTimeout(t); });
    dwellLectura.clear();
    clearTimeout(timerLectura);
    timerLectura = null;
    pendientesLectura.clear();
}

document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') {
        reobservarLecturas();
    } else {
        dwellLectura.forEach(function (t, id) { clearTimeout(t); });
        dwellLectura.clear();
    }
});

/* ---------------- Presencia refrescada ---------------- */

function detenerPresencia() {
    if (presenciaTimer) {
        clearInterval(presenciaTimer);
        presenciaTimer = null;
    }
}

function iniciarPresencia(id) {
    detenerPresencia();
    if (!id || id === BOT_ID) return;
    presenciaTimer = setInterval(function () { refrescarPresencia(id); }, PRESENCIA_REFRESH_MS);
}

async function refrescarPresencia(id) {
    if (!current || current.id !== id || current.bot) return;

    let pr;
    try {
        pr = await presenciaDePerfil(id);
    } catch (e) {
        return;
    }
    if (!current || current.id !== id) return;

    current.profile = Object.assign({}, current.profile, {
        online: pr.online,
        ultima_conexion: pr.ultima_conexion
    });

    const bloqueado = current.bloqueo && (current.bloqueo.yo || current.bloqueo.el);
    if (bloqueado) return;

    const status = $('chatStatus');
    if (status) {
        status.textContent = textoPresencia(current.profile);
        status.className = 'status' + (current.profile?.online ? ' online' : '');
    }
    const header = $('chatHeader');
    if (header) header.dataset.online = current.profile.online ? 'true' : 'false';
    const dot = $('cpStatusDot');
    if (dot) dot.hidden = !current.profile.online;

    const ficha = document.getElementById('chatFicha');
    if (ficha && ficha.dataset.userId === id && current.ficha && current.ficha.id === id) {
        current.ficha = Object.assign({}, current.ficha, {
            online: pr.online,
            ultima_conexion: pr.ultima_conexion
        });
        pintarFichaServidor(current.ficha);
    }
}

/* ---------------- Abrir y cerrar chat ---------------- */

function marcarBotLeidoEnSegundoPlano() {
    try {
        db.from('mensajes_chat')
            .update({ leido: true })
            .eq('remitente_id', BOT_UUID)
            .eq('destinatario_id', user.id)
            .eq('leido', false)
            .eq('eliminado', false)
            .then(() => {}, () => {});
    } catch (e) { }
}

async function openConversation(id) {
    const secuencia = ++aperturaSecuencia;

    /* Confirma lecturas pendientes de la conversación anterior antes de cambiar. */
    vaciarLecturas();
    detenerObservadorLectura();
    detenerPresencia();
    mensajesActivos.clear();

    liberarInterfazChat();
    limpiarFicha();

    if (vozEstado !== 'idle') cancelarNotaVoz(true);

    if (!await auth()) return;

    const p = await profile(id);
    if (secuencia !== aperturaSecuencia) return;

    const esBot = (id === BOT_ID);
    current = { id, profile: p, bot: esBot, bloqueo: { yo: false, el: false }, ficha: null };

    const nombreVisible = esBot ? 'Marquinhos' : nombreMostrado(id, p.nombre || 'Usuario');

    $('chatName').textContent = nombreVisible;
    $('chatAvatar').innerHTML = esBot
        ? ICO_ESTRELLA_CHAT
        : (p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(nombreVisible.charAt(0).toUpperCase()));
    $('chatAvatar').className = 'avatar' + (esBot ? ' avatar-bot' : '');
    $('chatStatus').textContent = esBot ? 'IA · Siempre disponible' : textoPresencia(p);
    $('chatStatus').className = 'status' + (!esBot && p.online ? ' online' : '');

    const header = $('chatHeader');
    header.dataset.userId = id;
    header.dataset.handle = p.handle || '';
    header.dataset.online = p.online ? 'true' : 'false';

    $('voiceBot').hidden = !esBot;
    $('chatActions').hidden = esBot;

    const callBtn = $('videoCall');
    if (callBtn) {
        callBtn.disabled = esBot || !window.__livekitReady;
        callBtn.title = esBot ? '' : 'Videollamada con ' + nombreVisible;
    }
    const audioBtn = $('audioCall');
    if (audioBtn) audioBtn.disabled = esBot || !window.__livekitReady;

    $('composer').hidden = false;
    $('emptyState').hidden = true;
    $('panel').classList.add('chat-open');
    document.querySelectorAll('.conv').forEach(x => x.classList.toggle('active', x.dataset.id === id));

    isUserAtBottom = true;
    unreadCount = 0;
    actualizarFlecha();

    if (esBot) {
        marcarBotLeidoEnSegundoPlano();
        botResumenCache.ts = 0;
        try {
            await abrirConversacionBot();
        } catch (e) {
            console.error('[Mensajes] Error abriendo Marquinhos:', e);
            toast('No se pudo abrir Marquinhos. Intenta de nuevo.', 'error');
        }
        return;
    }

    pintarFichaCargando(p, id);
    cargarFichaContacto(id, secuencia);

    estadoBloqueoCon(id).then(est => {
        if (secuencia !== aperturaSecuencia) return;
        if (current && current.id === id) aplicarEstadoBloqueo(est);
    }).catch(() => {});

    /* Los últimos mensajes (más recientes primero en la consulta) y se invierte para mostrarlos en orden. */
    const r = await db.from('mensajes_chat')
        .select('*')
        .eq('eliminado', false)
        .or(`and(remitente_id.eq.${user.id},destinatario_id.eq.${id}),and(remitente_id.eq.${id},destinatario_id.eq.${user.id})`)
        .order('created_at', { ascending: false })
        .limit(CHAT_PAGINA_INICIAL);
    if (secuencia !== aperturaSecuencia) return;
    if (r.error) { console.error(r.error); toast('Error al cargar mensajes.', 'error'); return; }

    const ultimos = (r.data || []).slice().reverse();
    await renderMessages(ultimos);
    if (secuencia !== aperturaSecuencia) return;

    iniciarPresencia(id);
    subscribeMessages(id);
}

async function cerrarConversacion() {
    vaciarLecturas();
    aperturaSecuencia++;
    if (vozEstado !== 'idle') cancelarNotaVoz(true);
    detenerObservadorLectura();
    detenerPresencia();
    mensajesActivos.clear();
    limpiarFicha();
    current = null;
    $('panel').classList.remove('chat-open');
    $('chatName').textContent = 'Selecciona una conversación';
    $('chatStatus').textContent = 'Elige un chat para empezar';
    $('chatStatus').className = 'status';
    $('chatAvatar').innerHTML = '';
    $('chatAvatar').className = 'avatar';
    $('chatHeader').dataset.userId = '';
    $('chatHeader').dataset.handle = '';
    $('chatActions').hidden = true;
    $('voiceBot').hidden = true;
    $('composer').hidden = true;
    $('emptyState').hidden = false;
    const box = $('messages');
    box.querySelectorAll('.bubblewrap').forEach(el => el.remove());
    document.querySelectorAll('.conv').forEach(x => x.classList.remove('active'));
    if (msgChannel) {
        try { db.removeChannel(msgChannel); }
        catch (e) { console.warn('[Mensajes] removeChannel:', e); }
        msgChannel = null;
    }
}

/* ---------------- Render de mensajes ---------------- */

async function renderMessages(rows) {
    const box = $('messages');
    box.querySelectorAll('.bubblewrap').forEach(el => el.remove());
    let anchor = box.querySelector('#scrollAnchor');
    if (!anchor) { anchor = document.createElement('div'); anchor.id = 'scrollAnchor'; box.appendChild(anchor); }
    box.querySelectorAll('.empty').forEach(el => el.remove());

    mensajesActivos.clear();

    if (!rows.length) {
        anchor.insertAdjacentHTML('beforebegin', '<div class="empty"><p>Sin mensajes</p><small>Envía el primer mensaje</small></div>');
        return;
    }

    const regs = rows.map(r => registrarMensaje(r));
    const signedUrls = await Promise.all(regs.map(m => getSignedUrlForMessage(m)));
    regs.forEach((m, i) => {
        anchor.insertAdjacentHTML('beforebegin', messageHTML(m, m.remitente_id === user.id, signedUrls[i]));
    });

    box.querySelectorAll('.bubblewrap.received').forEach(observarMensajeLectura);

    isUserAtBottom = true;
    observarCargaMultimedia(box);
    scrollToBottom(true);
}

function avisoModeracionHTML(m) {
    if (m.aviso_moderacion !== 'lenguaje_inapropiado') return '';
    return '<div class="aviso-moderacion">Este mensaje contiene lenguaje inapropiado. Considera expresarte con respeto.</div>';
}

function messageHTML(m, sent, signedUrl) {
    const textoLimpio = limpiarMarkdown(m.contenido || '');
    let body = (typeof window.formatearMensajeConEmotes === 'function')
        ? window.formatearMensajeConEmotes(textoLimpio)
        : esc(textoLimpio);

    const esMedia = m.tipo === 'imagen' || m.tipo === 'video' || m.tipo === 'audio' || m.tipo === 'archivo';
    const urlToUse = urlSegura(signedUrl);
    const esSticker = m.tipo === 'imagen' && typeof m.nombre_archivo === 'string' && m.nombre_archivo.indexOf('sticker-') === 0;

    if (urlToUse) {
        if (m.tipo === 'imagen' && esSticker) {
            body = `<img class="msg-sticker" src="${esc(urlToUse)}" alt="Sticker" loading="lazy" draggable="false">`;
        }
        else if (m.tipo === 'imagen') body = `<img src="${esc(urlToUse)}" alt="${esc(m.nombre_archivo || 'Imagen')}" loading="lazy" data-visor="1" data-src="${esc(urlToUse)}" data-nombre="${esc(m.nombre_archivo || 'imagen.jpg')}" style="cursor:zoom-in;">`;
        else if (m.tipo === 'video') body = `<video controls playsinline preload="none" src="${esc(urlToUse)}"></video>`;
        else if (m.tipo === 'audio') {
            body = `<div class="chat-audio-player">
                <audio controls preload="none" playsinline src="${esc(urlToUse)}" onloadedmetadata="const d=this.duration;if(isFinite(d)){const s=Math.max(0,Math.round(d));this.nextElementSibling.textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}"></audio>
                <span class="chat-audio-dur">Audio</span>
            </div>`;
        }
        else {
            const displayName = esc(m.nombre_archivo || limpiarMarkdown(m.contenido) || 'Archivo');
            body = `<a class="file-link" href="${esc(urlToUse)}" target="_blank" rel="noopener">${displayName}</a>`;
        }
    } else if (esMedia) {
        body = '<span class="media-no-disponible">Archivo no disponible</span>';
    }

    const esBotRecibido = !sent && (m.es_bot || m.bot_message);
    const headerBot = esBotRecibido ? '<div class="bubble-bot-info">MARQUINHOS</div>' : '';
    const estado = (typeof estadoDeMensaje === 'function') ? estadoDeMensaje(m) : '';
    const clases = 'bubblewrap ' + (sent ? 'sent' : 'received') + (esSticker ? ' is-sticker' : '');
    return `<div class="${clases}" data-mensaje-id="${esc(m.id || '')}" data-estado="${esc(estado)}">
        <div class="bubble">${headerBot}${body}${avisoModeracionHTML(m)}</div>
        <div class="meta">${esc(metaTexto(m, sent))}</div>
    </div>`;
}

/* ---------------- Enviar ---------------- */

/* Mismo texto y mismo destino en un reintento = mismo clientMessageId. */
function clientIdParaEnvio(texto, destino) {
    if (envioPendiente && envioPendiente.texto === texto && envioPendiente.destino === destino) {
        return envioPendiente.clientId;
    }
    const clientId = generarClientMessageId();
    envioPendiente = { texto: texto, destino: destino, clientId: clientId };
    return clientId;
}

async function sendMessage(text) {
    if (!current || !text.trim()) return;
    if (!current.bot && current.bloqueo && (current.bloqueo.yo === true || current.bloqueo.el === true)) {
        toast('No puedes enviar mensajes a este contacto.', 'warning');
        return;
    }
    if (!await auth()) return;
    const textoLimpio = text.trim();
    $('messageInput').value = '';

    if (current.bot) {
        await enviarMensajeBot(textoLimpio);
        return;
    }

    const clientId = clientIdParaEnvio(textoLimpio, current.id);

    let resp;
    try {
        resp = await enviarMensajeChat(current.id, textoLimpio, 'texto', null, null, { clientMessageId: clientId });
    } catch (e) {
        console.error('Error enviando mensaje:', e);
        if (esErrorContenidoNoPermitido(e)) toast('Contenido no permitido por las normas de la comunidad.', 'error');
        else toast(e.message || 'Error al enviar mensaje.', 'error');
        $('messageInput').value = textoLimpio;
        return;
    }

    if (resp.estado === 'entregado' && resp.mensaje) {
        envioPendiente = null;
        await append(resp.mensaje, true);
        recargarBandeja();
        return;
    }
    if (resp.estado === 'solicitud') {
        envioPendiente = null;
        toast('Tu mensaje se envió como solicitud. Aparecerá cuando la acepte.', 'success');
        recargarBandeja();
        return;
    }
    if (resp.estado === 'solicitud_en_espera') {
        envioPendiente = null;
        toast('Ya tienes una solicitud pendiente con esta persona.', 'warning');
        $('messageInput').value = textoLimpio;
        return;
    }
    toast('No se pudo enviar el mensaje.', 'error');
    $('messageInput').value = textoLimpio;
}

async function append(m, sent) {
    const box = $('messages');
    box.querySelectorAll('.empty').forEach(el => el.remove());

    /* Evita duplicados si el mensaje ya está pintado (realtime + respuesta de envío). */
    if (m.id && elementoMensaje(m.id)) return;

    const reg = registrarMensaje(Object.assign({}, m));
    const signedUrl = await getSignedUrlForMessage(reg);
    const anchorRef = box.querySelector('#scrollAnchor');
    if (anchorRef) anchorRef.insertAdjacentHTML('beforebegin', messageHTML(reg, sent, signedUrl));
    else box.insertAdjacentHTML('beforeend', messageHTML(reg, sent, signedUrl));

    if (!sent) observarMensajeLectura(elementoMensaje(reg.id));

    observarCargaMultimedia(box);
    if (!sent && !isUserAtBottom) { unreadCount++; actualizarFlecha(); return; }
    isUserAtBottom = true;
    scrollToBottom(true);
}

/* Lectura masiva anterior. Se conserva por compatibilidad; ya no se usa al abrir. */
async function markRead(id, force = false) {
    if (!user || id === BOT_ID) return;
    const ahora = Date.now();
    const ultimo = markReadTimestamps.get(id) || 0;
    if (!force && ahora - ultimo < MARK_READ_DEBOUNCE_MS) return;
    markReadTimestamps.set(id, ahora);
    await db.from('mensajes_chat').update({ leido: true }).eq('remitente_id', id).eq('destinatario_id', user.id).eq('leido', false).eq('eliminado', false);
}

async function deleteConversation() {
    if (!current) { toast('Selecciona una conversación.', 'error'); return; }
    if (!await auth()) return;
    const nombre = current.bot ? 'Marquinhos' : nombreMostrado(current.id, current.profile.nombre || 'este usuario');
    const confirmado = await NeonModal.confirm({
        title: 'Eliminar conversación',
        message: `¿Eliminar TODA la conversación con ${nombre}?\n\nEsta acción no se puede deshacer.`,
        confirmText: 'Eliminar',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!confirmado) return;
    try {
        const targetId = current.bot ? BOT_UUID : current.id;
        const { error } = await db.rpc('ocultar_conversacion', { p_otro: targetId });
        if (error) throw error;
        toast('Conversación eliminada.', 'success');
        const box = $('messages');
        box.querySelectorAll('.bubblewrap').forEach(el => el.remove());
        mensajesActivos.clear();
        const anchor = box.querySelector('#scrollAnchor');
        if (anchor) anchor.insertAdjacentHTML('beforebegin', '<div class="empty"><p>Conversación eliminada</p><small>Envía un mensaje para empezar de nuevo</small></div>');
        unreadCount = 0;
        actualizarFlecha();
        recargarBandeja();
    } catch (e) { console.error('Error eliminando conversación:', e); toast('No se pudo eliminar la conversación.', 'error'); }
}

/* ---------------- Realtime ---------------- */

/* Actualización quirúrgica: solo el .meta y, si cambió, el .bubble del mensaje afectado. */
function manejarUpdate(m) {
    if (!current || !user || !m || !m.id) return;

    const prev = mensajesActivos.get(m.id);
    const cambioTexto = !!prev && (prev.contenido !== m.contenido || prev.editado !== m.editado);
    const reg = registrarMensaje(Object.assign({}, prev || {}, m));

    if (m.eliminado === true) {
        const el = elementoMensaje(m.id);
        if (el) el.remove();
        mensajesActivos.delete(m.id);
        recargarBandeja();
        return;
    }

    const el = elementoMensaje(m.id);
    if (!el) { recargarBandeja(); return; }

    if (cambioTexto) actualizarBurbujaDOM(reg);
    actualizarMetaDOM(reg);

    if (reg.leido === true) desobservarMensaje(el);

    recargarBandeja();
}

function subscribeMessages(id) {
    if (id === BOT_ID) return;
    if (msgChannel) {
        try { db.removeChannel(msgChannel); }
        catch (e) { console.warn('[Mensajes] removeChannel:', e); }
        msgChannel = null;
    }
    if (!user || !user.id) return;

    msgChannel = db.channel('chat-' + id)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'mensajes_chat', filter: 'remitente_id=eq.' + id }, p => {
            const m = p.new;
            if (m.destinatario_id === user.id) append(m, false);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'mensajes_chat', filter: 'remitente_id=eq.' + id }, p => { manejarUpdate(p.new); })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'mensajes_chat', filter: 'destinatario_id=eq.' + user.id }, p => { manejarUpdate(p.new); })
        .subscribe();
}

/* ---------------- Adjuntos ---------------- */

/* v3.1: imágenes, videos y audios se suben por el backend (cuota y límites). */
async function uploadFile(file) {
    if (!current || !await auth()) return;
    if (current.bot) { toast('Para Marquinhos usa el botón de voz o envía una nota de voz.', 'error'); return; }
    if (file.size > 50 * 1024 * 1024) { toast('El archivo supera 50 MB.', 'error'); return; }
    const type = file.type.startsWith('image/') ? 'imagen' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'archivo';
    if (type === 'archivo') { toast('En el chat solo se pueden enviar imágenes, videos o audios.', 'error'); return; }
    let storageRef;
    try {
        if (type === 'audio') {
            const d = await subirViaBackend(file, 'chat-audio', 'audio');
            storageRef = `bucket://chat-audio/${d.path}`;
        } else {
            const d = await subirViaBackend(file, 'chat-attachments', type);
            storageRef = `bucket://chat-attachments/${d.path}`;
        }
    } catch (e) { console.error('Error subiendo archivo:', e); toast(e.message || 'No se pudo subir el archivo.', 'error'); return; }

    let resp;
    try {
        resp = await enviarMensajeChat(current.id, file.name, type, storageRef, file.name, { clientMessageId: generarClientMessageId() });
    } catch (e) {
        console.error('Error enviando archivo:', e);
        if (esErrorContenidoNoPermitido(e)) toast('Contenido no permitido por las normas de la comunidad.', 'error');
        else toast(e.message || 'No se pudo guardar el archivo.', 'error');
        return;
    }

    if (resp.estado === 'entregado' && resp.mensaje) { await append(resp.mensaje, true); recargarBandeja(); }
}

/* ---------------- Nueva conversación ---------------- */

function newConversation() {
    $('newModal').classList.add('show');
    $('userSearch').value = '';
    $('userResults').innerHTML = '';
    setTimeout(() => $('userSearch').focus(), 50);
}

async function searchUsers(q) {
    const box = $('userResults');
    if (!q || q.trim().length < 2) { box.innerHTML = '<div class="busqueda-vacia">Escribe al menos 2 caracteres</div>'; return; }
    if (!await auth()) return;
    const term = q.trim().replace(/[%_,\\]/g, ' ').replace(/\s+/g, ' ').trim();
    const r = await db.from('perfiles_publicos').select('id,nombre,handle,avatar_url').or(`nombre.ilike.%${term}%,handle.ilike.%${term}%`).neq('id', user.id).neq('id', BOT_UUID).limit(12);
    if (r.error) { console.error(r.error); toast('Error al buscar usuarios.', 'error'); return; }
    box.innerHTML = r.data?.length ? '' : '<div class="busqueda-vacia">No se encontraron usuarios</div>';
    for (const p of r.data || []) {
        const el = document.createElement('div');
        el.className = 'result';
        el.innerHTML = avatar(p.nombre, p.avatar_url) + `
            <div class="result-info">
                <b>${esc(p.nombre || 'Usuario')}</b>
                <div class="result-handle">@${esc(p.handle || 'usuario')}</div>
            </div>
            <span class="result-action">Abrir chat</span>`;
        el.onclick = () => createConversation(p.id);
        box.appendChild(el);
    }
}

async function createConversation(id) {
    if (!await auth()) return;
    $('newModal').classList.remove('show');
    await loadConversations();
    await openConversation(id);
}

/* ================================================================
   NOTAS DE VOZ · INTERFAZ
   ================================================================ */

function vozCrearInterfaz() {
    let panel = document.getElementById('vozRecorderPanel');
    if (panel) return panel;

    const composer = $('composer');
    if (!composer) return null;

    panel = document.createElement('div');
    panel.id = 'vozRecorderPanel';
    panel.className = 'voz-recorder-panel';
    panel.hidden = true;

    panel.innerHTML = `
        <div class="voz-recorder-main">
            <button type="button" class="voz-action voz-cancel" id="vozCancelBtn" aria-label="Deshacer y descartar nota de voz" title="Deshacer">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>
            </button>
            <div class="voz-center">
                <div class="voz-status-row">
                    <span class="voz-live-dot" id="vozLiveDot"></span>
                    <span class="voz-status-text" id="vozStatusText">Grabando nota de voz</span>
                    <span class="voz-timer" id="vozTimer">00:00</span>
                </div>
                <div class="voz-waveform" id="vozWaveform" aria-label="Visualización de audio"></div>
            </div>
            <button type="button" class="voz-action voz-accept" id="vozAcceptBtn" aria-label="Aceptar grabación" title="Detener y preparar">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>
            </button>
        </div>
        <div class="voz-preview-controls" id="vozPreviewControls" hidden>
            <button type="button" class="voz-preview-play" id="vozPreviewPlay" aria-label="Reproducir vista previa">
                <svg viewBox="0 0 24 24" class="voz-play-icon"><path d="M8 5v14l11-7z"/></svg>
            </button>
            <div class="voz-preview-info">
                <div class="voz-preview-title">Nota de voz lista</div>
                <div class="voz-preview-subtitle" id="vozPreviewDuration">Escucha antes de enviar</div>
            </div>
            <button type="button" class="voz-send-btn" id="vozSendBtn">Enviar</button>
        </div>
        <div class="voz-recording-hint" id="vozHint">Tu audio no se enviará hasta que confirmes.</div>
    `;

    const input = $('messageInput');
    if (input && input.parentNode) {
        input.parentNode.insertBefore(panel, input);
    } else {
        composer.insertBefore(panel, composer.firstChild);
    }

    const waveform = panel.querySelector('#vozWaveform');
    for (let i = 0; i < VOZ_BARRAS; i++) {
        const bar = document.createElement('span');
        bar.className = 'voz-bar';
        bar.style.setProperty('--voz-index', i);
        bar.style.height = (5 + Math.round(Math.random() * 9)) + 'px';
        waveform.appendChild(bar);
    }

    panel.querySelector('#vozCancelBtn').addEventListener('click', () => cancelarNotaVoz(false));
    panel.querySelector('#vozAcceptBtn').addEventListener('click', () => detenerYPrepararNotaVoz());
    panel.querySelector('#vozSendBtn').addEventListener('click', () => enviarNotaVozPreparada());
    panel.querySelector('#vozPreviewPlay').addEventListener('click', () => alternarPreviewNotaVoz());

    return panel;
}

function vozMostrarPanel() {
    const panel = vozCrearInterfaz();
    if (!panel) return null;
    panel.hidden = false;
    panel.classList.add('voz-visible');
    return panel;
}

function vozOcultarPanel() {
    const panel = document.getElementById('vozRecorderPanel');
    if (!panel) return;
    panel.hidden = true;
    panel.classList.remove('voz-visible', 'voz-preview-ready');
}

function vozActualizarTiempo() {
    const timer = document.getElementById('vozTimer');
    if (!timer) return;
    const segundos = Math.max(0, Math.floor((Date.now() - recordingStartedAt) / 1000));
    timer.textContent = vozFormatoTiempo(segundos);
}

function vozFormatoTiempo(segundos) {
    const seg = Math.max(0, Math.floor(Number(segundos) || 0));
    const min = Math.floor(seg / 60);
    const sec = seg % 60;
    return String(min).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
}

function vozActualizarOndas(data) {
    const panel = document.getElementById('vozRecorderPanel');
    if (!panel) return;
    const barras = panel.querySelectorAll('.voz-bar');
    if (!barras.length) return;

    for (let i = 0; i < barras.length; i++) {
        let valor = 0;
        if (data && data.length) {
            const indice = Math.floor(i * data.length / barras.length);
            valor = data[indice] / 255;
        } else {
            valor = Math.random() * 0.35;
        }
        const altura = Math.max(4, Math.round(4 + valor * 31));
        barras[i].style.height = altura + 'px';
        barras[i].classList.toggle('voz-bar-active', valor > 0.13);
    }
}

function vozDetenerAnimacion() {
    if (vozAnimacion) {
        cancelAnimationFrame(vozAnimacion);
        vozAnimacion = null;
    }
    if (vozIntervalo) {
        clearInterval(vozIntervalo);
        vozIntervalo = null;
    }
    if (vozAudioContext) {
        try { vozAudioContext.close(); } catch (e) { }
        vozAudioContext = null;
        vozAnalyzer = null;
        vozSource = null;
    }
}

function vozIniciarAnimacion(stream) {
    vozDetenerAnimacion();

    const panel = vozMostrarPanel();
    if (!panel) return;

    const barras = panel.querySelectorAll('.voz-bar');
    barras.forEach(bar => {
        bar.style.height = '5px';
        bar.classList.remove('voz-bar-active');
    });

    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (AudioContextClass) {
            vozAudioContext = new AudioContextClass();
            vozAnalyzer = vozAudioContext.createAnalyser();
            vozAnalyzer.fftSize = 128;
            vozAnalyzer.smoothingTimeConstant = 0.72;
            vozSource = vozAudioContext.createMediaStreamSource(stream);
            vozSource.connect(vozAnalyzer);
            const data = new Uint8Array(vozAnalyzer.frequencyBinCount);

            const dibujar = () => {
                if (vozEstado !== 'recording' || !vozAnalyzer) return;
                vozAnalyzer.getByteFrequencyData(data);
                vozActualizarOndas(data);
                vozAnimacion = requestAnimationFrame(dibujar);
            };
            dibujar();
        }
    } catch (e) {
        console.warn('[Mensajes] Analizador de audio no disponible:', e);
    }

    if (!vozAnimacion) {
        vozIntervalo = setInterval(() => {
            if (vozEstado !== 'recording') return;
            vozActualizarOndas(null);
        }, 90);
    }
}

function vozLiberarMicrofono() {
    if (vozStream) {
        vozStream.getTracks().forEach(track => {
            try { track.stop(); } catch (e) { }
        });
        vozStream = null;
    }
    const audioBtn = $('audio');
    if (audioBtn) audioBtn.classList.remove('recording');
}

function vozLimpiarPreview() {
    if (vozPreviewAudio) {
        try {
            vozPreviewAudio.pause();
            vozPreviewAudio.src = '';
        } catch (e) { }
        vozPreviewAudio = null;
    }
    if (vozUrlPreview) {
        try { URL.revokeObjectURL(vozUrlPreview); } catch (e) { }
        vozUrlPreview = null;
    }
    vozBlobPreparado = null;
    vozDuracion = 0;
    vozClientId = null;
}

function vozRestablecerInterfaz() {
    vozDetenerAnimacion();
    vozLiberarMicrofono();

    const panel = document.getElementById('vozRecorderPanel');
    if (panel) {
        panel.classList.remove('voz-preview-ready');
        panel.querySelector('#vozPreviewControls').hidden = true;
        panel.querySelector('#vozWaveform').hidden = false;
        panel.querySelector('#vozHint').textContent = 'Tu audio no se enviará hasta que confirmes.';
        panel.querySelector('#vozStatusText').textContent = 'Grabando nota de voz';
        panel.querySelector('#vozLiveDot').hidden = false;
        panel.querySelector('#vozAcceptBtn').hidden = false;
        panel.querySelector('#vozAcceptBtn').disabled = false;
        panel.querySelector('#vozCancelBtn').hidden = false;
        panel.querySelector('#vozCancelBtn').disabled = false;
    }

    vozEstado = 'idle';
    vozMode = null;
    vozProcesando = false;
    vozCancelar = false;

    const audioBtn = $('audio');
    if (audioBtn) {
        audioBtn.classList.remove('recording');
        audioBtn.disabled = false;
    }
}

function vozForzarReinicio() {
    vozGen++;

    const rec = recorder;
    recorder = null;
    if (rec) {
        try {
            rec.ondataavailable = null;
            rec.onstop = null;
            rec.onerror = null;
            if (rec.state !== 'inactive') rec.stop();
        } catch (e) { }
    }

    audioChunks = [];
    vozLimpiarPreview();
    vozRestablecerInterfaz();
    vozOcultarPanel();
}

function vozReiniciarPanel() {
    const panel = vozCrearInterfaz();
    if (!panel) return;
    panel.querySelector('#vozPreviewControls').hidden = true;
    panel.querySelector('#vozWaveform').hidden = false;
    panel.querySelector('#vozAcceptBtn').hidden = false;
    panel.querySelector('#vozAcceptBtn').disabled = false;
    panel.querySelector('#vozCancelBtn').hidden = false;
    panel.querySelector('#vozCancelBtn').disabled = false;
    panel.querySelector('#vozLiveDot').hidden = false;
    panel.querySelector('#vozStatusText').textContent = 'Grabando nota de voz';
    panel.querySelector('#vozHint').textContent = 'Tu audio no se enviará hasta que confirmes.';
    panel.querySelector('#vozTimer').textContent = '00:00';
    panel.querySelector('#vozPreviewDuration').textContent = 'Escucha antes de enviar';
    panel.querySelector('#vozPreviewPlay').innerHTML = '<svg viewBox="0 0 24 24" class="voz-play-icon"><path d="M8 5v14l11-7z"/></svg>';
    panel.querySelectorAll('.voz-bar').forEach(bar => {
        bar.style.height = '5px';
        bar.classList.remove('voz-bar-active');
    });
}

function getSupportedAudioMime() {
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/ogg', 'audio/mp4'];
    for (const type of candidates) {
        if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
    }
    return '';
}

function extensionForMime(mime) {
    if (mime.includes('ogg')) return 'ogg';
    if (mime.includes('mp4')) return 'm4a';
    return 'webm';
}

/* ---------------- Iniciar grabación ---------------- */

async function recordAudioNota() {
    if (vozEstado === 'recording' && recorder) {
        detenerYPrepararNotaVoz();
        return;
    }

    if (vozEstado === 'ready') {
        toast('Ya tienes una nota preparada. Envíala o deshazla.', 'warning');
        return;
    }

    if (vozProcesando) {
        toast('Espera un momento, la nota anterior se está enviando.', 'warning');
        return;
    }

    if (vozEstado !== 'idle') vozForzarReinicio();

    if (!current) {
        toast('Selecciona una conversación.', 'error');
        return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        toast('Tu navegador no permite grabar notas de voz.', 'error');
        return;
    }

    if (!await auth()) return;

    const esBot = current.bot;

    try {
        vozReiniciarPanel();

        vozStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
            }
        });

        if (!current || current.bot !== esBot) {
            vozLiberarMicrofono();
            return;
        }

        audioChunks = [];
        vozCancelar = false;
        vozMode = esBot ? 'bot' : 'normal';
        vozEstado = 'recording';
        recordingStartedAt = Date.now();

        const mimeType = getSupportedAudioMime();
        vozMimeActual = mimeType || 'audio/webm';

        const rec = mimeType
            ? new MediaRecorder(vozStream, { mimeType: mimeType })
            : new MediaRecorder(vozStream);

        rec.ondataavailable = function(e) {
            if (e.data && e.data.size > 0) audioChunks.push(e.data);
        };

        rec.onerror = function(e) {
            console.error('[Mensajes] Error grabando:', e);
            cancelarNotaVoz(false);
            toast('Ocurrió un error durante la grabación.', 'error');
        };

        recorder = rec;
        rec.start(250);

        vozMostrarPanel();
        vozIniciarAnimacion(vozStream);

        const audioBtn = $('audio');
        if (audioBtn) audioBtn.classList.add('recording');

        vozIntervalo = setInterval(vozActualizarTiempo, 250);

    } catch (e) {
        console.error('Micrófono:', e);
        vozForzarReinicio();
        toast('No se pudo acceder al micrófono. Revisa los permisos.', 'error');
    }
}

/* ---------------- Detener y preparar ---------------- */

function detenerYPrepararNotaVoz() {
    if (vozEstado !== 'recording') return;

    if (!recorder) {
        vozForzarReinicio();
        toast('No se pudo preparar la nota. Intenta de nuevo.', 'error');
        return;
    }

    const gen = vozGen;
    const rec = recorder;

    vozEstado = 'processing';
    vozDetenerAnimacion();

    const panel = document.getElementById('vozRecorderPanel');
    if (panel) {
        panel.querySelector('#vozStatusText').textContent = 'Preparando nota de voz...';
        panel.querySelector('#vozLiveDot').hidden = true;
        panel.querySelector('#vozAcceptBtn').disabled = true;
    }

    rec.onstop = function() {
        if (gen !== vozGen) return;
        vozProcesarGrabacion(rec);
    };

    try {
        if (rec.state !== 'inactive') rec.stop();
        else vozProcesarGrabacion(rec);
    } catch (e) {
        console.error('[Mensajes] No se pudo detener la grabación:', e);
        vozForzarReinicio();
        toast('No se pudo preparar la nota de voz.', 'error');
        return;
    }

    setTimeout(function() {
        if (gen === vozGen && vozEstado === 'processing') {
            vozProcesarGrabacion(rec);
        }
    }, VOZ_VIGILANTE_MS);
}

function vozProcesarGrabacion(rec) {
    vozLiberarMicrofono();
    vozDetenerAnimacion();

    const mime = (rec && rec.mimeType) || vozMimeActual || 'audio/webm';

    const blob = new Blob(audioChunks || [], { type: mime });
    audioChunks = [];
    recorder = null;

    if (vozCancelar) {
        vozForzarReinicio();
        return;
    }

    if (!blob.size) {
        vozForzarReinicio();
        toast('No se capturó audio.', 'error');
        return;
    }

    if (blob.size > VOZ_MAX_MB * 1024 * 1024) {
        vozForzarReinicio();
        toast('La nota supera el límite de 50 MB.', 'error');
        return;
    }

    vozBlobPreparado = blob;
    vozUrlPreview = URL.createObjectURL(blob);
    vozEstado = 'ready';

    vozMostrarPreview();
}

/* ---------------- Vista previa ---------------- */

function vozMostrarPreview() {
    const panel = vozMostrarPanel();
    if (!panel) return;

    panel.classList.add('voz-preview-ready');

    panel.querySelector('#vozWaveform').hidden = true;
    panel.querySelector('#vozAcceptBtn').hidden = true;
    panel.querySelector('#vozLiveDot').hidden = true;

    panel.querySelector('#vozStatusText').textContent = 'Nota de voz preparada';
    panel.querySelector('#vozHint').textContent = 'Escucha tu nota. Puedes enviarla o descartarla.';
    panel.querySelector('#vozPreviewControls').hidden = false;

    vozPreviewAudio = new Audio(vozUrlPreview);
    vozPreviewAudio.preload = 'metadata';

    vozPreviewAudio.addEventListener('loadedmetadata', function() {
        if (isFinite(vozPreviewAudio.duration)) {
            vozDuracion = vozPreviewAudio.duration;
            panel.querySelector('#vozPreviewDuration').textContent =
                'Duración · ' + vozFormatoTiempo(Math.floor(vozDuracion));
        }
    });

    vozPreviewAudio.addEventListener('ended', function() {
        panel.querySelector('#vozPreviewPlay').innerHTML =
            '<svg viewBox="0 0 24 24" class="voz-play-icon"><path d="M8 5v14l11-7z"/></svg>';
    });

    panel.querySelector('#vozPreviewPlay').innerHTML =
        '<svg viewBox="0 0 24 24" class="voz-play-icon"><path d="M8 5v14l11-7z"/></svg>';

    panel.querySelector('#vozCancelBtn').disabled = false;
    panel.querySelector('#vozCancelBtn').hidden = false;

    const send = panel.querySelector('#vozSendBtn');
    send.disabled = false;
    send.textContent = 'Enviar';

    const audioBtn = $('audio');
    if (audioBtn) audioBtn.classList.remove('recording');
}

function alternarPreviewNotaVoz() {
    if (!vozPreviewAudio || vozEstado !== 'ready') return;

    const panel = document.getElementById('vozRecorderPanel');
    const btn = panel.querySelector('#vozPreviewPlay');

    if (vozPreviewAudio.paused) {
        if (vozPreviewAudio.ended) vozPreviewAudio.currentTime = 0;

        vozPreviewAudio.play().then(() => {
            btn.innerHTML = '<svg viewBox="0 0 24 24" class="voz-play-icon"><path d="M7 5h4v14H7zM15 5h4v14h-4z"/></svg>';
        }).catch(e => {
            console.warn('[Mensajes] No se pudo reproducir preview:', e);
            toast('No se pudo reproducir la vista previa.', 'error');
        });
    } else {
        vozPreviewAudio.pause();
        btn.innerHTML = '<svg viewBox="0 0 24 24" class="voz-play-icon"><path d="M8 5v14l11-7z"/></svg>';
    }
}

/* ---------------- Cancelar y descartar ---------------- */

function cancelarNotaVoz(silencioso) {
    if (vozEstado === 'idle' && !vozBlobPreparado && !recorder) return;

    vozCancelar = true;
    vozForzarReinicio();

    if (!silencioso) toast('Nota de voz descartada.', 'success');
}

/* ---------------- Enviar nota confirmada ---------------- */

/* v3.1: la nota normal se sube por el backend (destino chat-audio, tipo audio),
   con cuota y límites. El flujo del bot (enviarVozAlBot) no cambia. */
async function enviarNotaVozPreparada() {
    if (vozEstado !== 'ready' || !vozBlobPreparado || vozProcesando) return;

    if (!current) {
        cancelarNotaVoz(true);
        toast('La conversación ya no está disponible.', 'warning');
        return;
    }

    if (!current.bot && current.bloqueo && (current.bloqueo.yo === true || current.bloqueo.el === true)) {
        toast('No puedes enviar mensajes a este contacto.', 'warning');
        return;
    }

    if (!await auth()) return;

    vozProcesando = true;

    const panel = document.getElementById('vozRecorderPanel');
    const sendBtn = panel ? panel.querySelector('#vozSendBtn') : null;
    const cancelBtn = panel ? panel.querySelector('#vozCancelBtn') : null;

    if (sendBtn) {
        sendBtn.disabled = true;
        sendBtn.textContent = 'Enviando...';
    }
    if (cancelBtn) cancelBtn.disabled = true;

    const blob = vozBlobPreparado;
    const mode = vozMode;
    const ext = extensionForMime(blob.type);
    const file = new File([blob], `audio-${Date.now()}.${ext}`, {
        type: blob.type || 'audio/webm'
    });

    if (!vozClientId) vozClientId = generarClientMessageId();

    let exito = false;

    try {
        if (mode === 'bot') {
            vozLimpiarPreview();
            vozRestablecerInterfaz();
            vozOcultarPanel();
            exito = true;
            await enviarVozAlBot(file);
            return;
        }

        if (file.size > VOZ_MAX_MB * 1024 * 1024) {
            throw new Error('La nota supera el límite de 50 MB.');
        }

        /* Subida por el backend: aplica cuota y límites. subirViaBackend
           lanza un error con el mensaje para la persona si se rechaza. */
        const subida = await subirViaBackend(file, 'chat-audio', 'audio');
        const storageRef = `bucket://chat-audio/${subida.path}`;

        const resp = await enviarMensajeChat(
            current.id,
            file.name,
            'audio',
            storageRef,
            file.name,
            { clientMessageId: vozClientId }
        );

        if (resp.estado === 'entregado' && resp.mensaje) {
            exito = true;
            vozLimpiarPreview();
            vozRestablecerInterfaz();
            vozOcultarPanel();
            await append(resp.mensaje, true);
            recargarBandeja();
            toast('Nota de voz enviada.', 'success');
            return;
        }

        if (resp.estado === 'solicitud') {
            exito = true;
            vozLimpiarPreview();
            vozRestablecerInterfaz();
            vozOcultarPanel();
            toast('Tu nota se envió como solicitud.', 'success');
            recargarBandeja();
            return;
        }

        if (resp.estado === 'solicitud_en_espera') {
            throw new Error('Ya tienes una solicitud pendiente con esta persona.');
        }

        throw new Error('No se pudo enviar la nota de voz.');

    } catch (e) {
        console.error('[Mensajes] Error enviando nota:', e);

        if (esErrorContenidoNoPermitido(e)) {
            toast('Contenido no permitido por las normas de la comunidad.', 'error');
        } else {
            toast(e.message || 'No se pudo enviar la nota de voz.', 'error');
        }

        if (sendBtn) {
            sendBtn.disabled = false;
            sendBtn.textContent = 'Reintentar';
        }
        if (cancelBtn) cancelBtn.disabled = false;
    } finally {
        vozProcesando = false;
        if (!exito && vozEstado !== 'ready') {
            vozRestablecerInterfaz();
        }
    }
}

/* ---------------- Compatibilidad ---------------- */

async function iniciarNotaVoz() {
    return recordAudioNota();
}

/* ---------------- Menú contextual ---------------- */

async function mostrarMenuMensaje(bubblewrap, msgId) {
    document.querySelectorAll('.msg-context-menu').forEach(m => m.remove());

    const esDeUsuario = !!(current && !current.bot);
    const esSent = bubblewrap.classList.contains('sent');

    const menu = document.createElement('div');
    menu.className = 'msg-context-menu';

    const rect = bubblewrap.getBoundingClientRect();
    let x = rect.left + rect.width / 2;
    let y = rect.bottom + 8;
    if (x + 80 > window.innerWidth) x = window.innerWidth - 170;
    if (y + 150 > window.innerHeight) y = rect.top - 150;
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';

    const opciones = [];
    if (esDeUsuario && esSent) opciones.push({ texto: 'Editar', accion: () => editarMensaje(msgId, bubblewrap) });
    opciones.push({ texto: 'Eliminar para mí', accion: () => eliminarMensajeParaMi(msgId, bubblewrap) });
    if (esDeUsuario && esSent) opciones.push({ texto: 'Eliminar para todos', accion: () => eliminarMensajeParaTodos(msgId, bubblewrap), danger: true });

    opciones.forEach(op => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = op.texto;
        if (op.danger) btn.classList.add('danger');
        btn.onclick = () => { menu.remove(); op.accion(); };
        menu.appendChild(btn);
    });

    document.body.appendChild(menu);
    setTimeout(() => {
        const close = (e) => {
            if (!menu.contains(e.target)) {
                menu.remove();
                document.removeEventListener('click', close);
            }
        };
        document.addEventListener('click', close);
    }, 10);
}

async function editarMensaje(msgId, bubblewrap) {
    if (!await auth()) return;
    const bubble = bubblewrap.querySelector('.bubble');
    const contenidoActual = bubble.textContent.trim();
    const prev = mensajesActivos.get(msgId);
    const contenidoRegistro = (prev && prev.contenido) || contenidoActual;

    const nuevoTexto = await NeonModal.prompt({
        title: 'Editar mensaje',
        message: 'Edita tu mensaje (máximo 15 minutos después de enviarlo):',
        placeholder: 'Nuevo texto',
        defaultValue: contenidoRegistro,
        confirmText: 'Guardar',
        cancelText: 'Cancelar'
    });
    if (!nuevoTexto || nuevoTexto === contenidoRegistro) return;

    try {
        const { error } = await db.rpc('editar_mensaje_chat', { p_mensaje_id: msgId, p_contenido: nuevoTexto });
        if (error) {
            const msgErr = error.message || '';
            if (msgErr.indexOf('contenido_no_permitido') !== -1) toast('Contenido no permitido por las normas de la comunidad.', 'error');
            else if (msgErr.indexOf('edicion_expirada') !== -1) toast('Ya no puedes editar este mensaje (más de 15 minutos).', 'error');
            else toast(msgErr || 'No se pudo editar.', 'error');
            return;
        }

        const m = registrarMensaje(Object.assign({}, prev || { id: msgId }, {
            id: msgId,
            contenido: nuevoTexto,
            editado: true
        }));

        actualizarBurbujaDOM(m);
        actualizarMetaDOM(m);
        toast('Mensaje editado.', 'success');
        recargarBandeja();
    } catch (e) {
        console.error('Error editando mensaje:', e);
        toast('No se pudo editar el mensaje.', 'error');
    }
}

async function eliminarMensajeParaMi(msgId, bubblewrap) {
    const confirmado = await NeonModal.confirm({
        title: 'Eliminar para mí',
        message: '¿Eliminar este mensaje solo de tu vista?',
        confirmText: 'Eliminar',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!confirmado) return;
    try {
        const { error } = await db.rpc('eliminar_mensaje_para_mi', { p_mensaje_id: msgId });
        if (error) throw error;
        bubblewrap.remove();
        mensajesActivos.delete(msgId);
        toast('Mensaje eliminado para ti.', 'success');
        recargarBandeja();
    } catch (e) {
        console.error('Error eliminando para mí:', e);
        toast('No se pudo eliminar.', 'error');
    }
}

async function eliminarMensajeParaTodos(msgId, bubblewrap) {
    const confirmado = await NeonModal.confirm({
        title: 'Eliminar para todos',
        message: '¿Eliminar este mensaje para todos? Esta acción no se puede deshacer.',
        confirmText: 'Eliminar',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!confirmado) return;
    try {
        const { error } = await db.rpc('eliminar_mensaje_para_todos', { p_mensaje_id: msgId });
        if (error) throw error;
        bubblewrap.remove();
        mensajesActivos.delete(msgId);
        toast('Mensaje eliminado para todos.', 'success');
        recargarBandeja();
    } catch (e) {
        console.error('Error eliminando para todos:', e);
        toast('No se pudo eliminar.', 'error');
    }
}

function configurarLongPressMensajes() {
    const box = $('messages');
    if (!box || box.dataset.longPressListener) return;
    box.dataset.longPressListener = '1';
    let pressTimer = null;
    let startX = 0, startY = 0;

    const esMensajeValido = (bubblewrap) => {
        if (!bubblewrap) return false;
        if (bubblewrap.querySelector('img, video, audio')) return false;
        if (!bubblewrap.dataset.mensajeId) return false;
        if (!current || current.bot) return false;
        return true;
    };

    box.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const bubblewrap = e.target.closest('.bubblewrap');
        if (!esMensajeValido(bubblewrap)) return;
        startX = e.clientX;
        startY = e.clientY;
        pressTimer = setTimeout(() => {
            pressTimer = null;
            const msgId = bubblewrap.dataset.mensajeId;
            if (msgId) mostrarMenuMensaje(bubblewrap, msgId);
        }, 500);
    });

    box.addEventListener('pointerup', () => {
        if (pressTimer) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
    });
    box.addEventListener('pointercancel', () => {
        if (pressTimer) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
    });
    box.addEventListener('pointermove', e => {
        if (!pressTimer) return;
        if (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
    });
    box.addEventListener('contextmenu', e => {
        if (e.pointerType === 'touch') return;
        const bubblewrap = e.target.closest('.bubblewrap');
        if (!esMensajeValido(bubblewrap)) return;
        e.preventDefault();
        const msgId = bubblewrap.dataset.mensajeId;
        if (msgId) mostrarMenuMensaje(bubblewrap, msgId);
    });
}

/* ---------------- Información del chat ---------------- */

/* Refleja en el botón si el contacto está silenciado. */
function pintarBotonSilencio() {
    const btn = $('cpBtnMute');
    if (!btn || !current || current.bot) return;
    const activo = estaSilenciado(current.id);
    const lbl = btn.querySelector('.cp-action-label');
    if (lbl) lbl.textContent = activo ? 'Silenciado' : 'Silenciar';
    btn.setAttribute('aria-pressed', activo ? 'true' : 'false');
    btn.classList.toggle('activo', activo);
}

function abrirInfoChat() {
    if (!current) {
        toast('Primero abre una conversación.', 'warning');
        return;
    }
    const nombre = current.bot ? 'Marquinhos' : nombreMostrado(current.id, current.profile?.nombre || 'Usuario');
    const overlay = $('contactProfileOverlay');
    if (!overlay) return;

    $('cpName').textContent = nombre;
    const cpAvatar = $('cpAvatar');
    cpAvatar.innerHTML = '';
    const img = $('chatAvatar').querySelector('img');
    if (img && !current.bot) {
        const copia = document.createElement('img');
        copia.src = img.src;
        copia.alt = '';
        cpAvatar.appendChild(copia);
    } else {
        cpAvatar.innerHTML = current.bot ? ICO_ESTRELLA_CHAT : esc(nombre.substring(0, 2).toUpperCase());
    }

    $('cpSub').textContent = current.bot ? 'Asistente de Csariel\'s' : 'Csariel\'s';
    $('cpStatusDot').hidden = !(current.profile?.online && !current.bot);
    $('cpVerPerfil').hidden = !!current.bot;
    $('cpBtnCall').disabled = !!current.bot || !window.__livekitReady;
    $('cpBtnVideo').disabled = !!current.bot || !window.__livekitReady;
    $('cpBtnMute').hidden = !!current.bot;
    $('cpActionBlock').hidden = !!current.bot;
    $('cpActionDelete').hidden = false;
    pintarBotonSilencio();

    if (!current.bot) aplicarEstadoBloqueo(current.bloqueo || { yo: false, el: false });

    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';
}

function cerrarInfoChat() {
    const overlay = $('contactProfileOverlay');
    if (!overlay) return;
    overlay.classList.remove('open');
    document.body.style.overflow = '';
}

function verPerfilDelContacto() {
    if (!current || current.bot) return;

    const ficha = current.ficha && current.ficha.id === current.id ? current.ficha : null;

    if (ficha && ficha.puede_ver_perfil !== true) {
        toast('Este perfil no está disponible.', 'warning');
        return;
    }

    const header = $('chatHeader');
    const handle = String((ficha ? ficha.handle : header?.dataset.handle) || '').replace(/^@+/, '');
    const uid = String((ficha ? ficha.id : header?.dataset.userId) || '');

    if (!uid) {
        toast('No se encontró el perfil de este contacto.', 'warning');
        return;
    }

    const params = new URLSearchParams();
    if (handle) params.set('u', handle);
    params.set('id', uid);

    window.location.href = '/features/perfil-publico/perfil-publico.html?' + params.toString();
}

/* Silenciar o quitar silencio del contacto actual. */
async function alternarSilencioActual() {
    if (!current || current.bot) return;
    if (!await auth()) return;
    const id = current.id;
    const activar = !estaSilenciado(id);
    const btn = $('cpBtnMute');
    if (btn) btn.disabled = true;
    const ok = await cambiarSilencio(id, activar);
    if (btn) btn.disabled = false;
    if (!ok) {
        toast('No se pudo cambiar el silencio. Intenta de nuevo.', 'error');
        return;
    }
    pintarBotonSilencio();
    toast(activar ? 'Chat silenciado.' : 'Silencio quitado.', 'success');
    recargarBandeja();
}

/* Cambia el apodo del contacto actual. Dejar el campo vacío quita el apodo. */
async function editarApodoActual() {
    if (!current || current.bot) return;
    if (!await auth()) return;
    const id = current.id;
    const real = current.profile?.nombre || 'Usuario';
    const actual = apodosMap.get(String(id)) || '';

    const nuevo = await NeonModal.prompt({
        title: 'Apodo',
        message: 'Solo tú verás este nombre. Déjalo vacío para usar el nombre real (' + real + ').',
        placeholder: 'Escribe un apodo',
        defaultValue: actual,
        maxlength: APODO_MAX,
        confirmText: 'Guardar',
        cancelText: 'Cancelar'
    });
    if (nuevo === null) return;

    const valor = String(nuevo).trim();
    if (valor === actual) return;

    const ok = await guardarApodo(id, valor);
    if (!ok) {
        toast('No se pudo guardar el apodo.', 'error');
        return;
    }

    const visible = nombreMostrado(id, real);
    $('chatName').textContent = visible;
    $('cpName').textContent = visible;
    const avatarCp = $('cpAvatar');
    if (avatarCp && !avatarCp.querySelector('img')) avatarCp.textContent = visible.substring(0, 2).toUpperCase();
    if (current.ficha && current.ficha.id === id) pintarFichaServidor(current.ficha);
    toast(valor ? 'Apodo guardado.' : 'Apodo quitado.', 'success');
    recargarBandeja();
}

function configurarInfoChat() {
    const header = $('chatHeader');
    if (!header || header.dataset.infoListeners) return;
    header.dataset.infoListeners = '1';

    const lista = $('conversationList');
    if (lista) lista.addEventListener('pointerdown', liberarInterfazChat, true);

    $('chatInfoTrigger').addEventListener('click', abrirInfoChat);

    $('chatAvatar').addEventListener('click', () => {
        if (!current) return;
        if (!current.bot && current.profile && current.profile.avatar_url && typeof verFotoAmpliada === 'function') {
            verFotoAmpliada(current.profile.avatar_url, current.profile.nombre, current.profile.handle);
            return;
        }
        abrirInfoChat();
    });

    $('chatSettings').addEventListener('click', abrirInfoChat);
    $('cpBackBtn').addEventListener('click', cerrarInfoChat);
    $('contactProfileOverlay').addEventListener('click', e => {
        if (e.target === $('contactProfileOverlay')) cerrarInfoChat();
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && $('contactProfileOverlay').classList.contains('open')) cerrarInfoChat();
    });

    $('cpVerPerfil').addEventListener('click', verPerfilDelContacto);
    $('cpBtnCall').addEventListener('click', () => {
        cerrarInfoChat();
        if (typeof window.startCall === 'function') window.startCall('audio');
    });
    $('cpBtnVideo').addEventListener('click', () => {
        cerrarInfoChat();
        if (typeof window.startCall === 'function') window.startCall('video');
    });
    $('cpActionSearch').addEventListener('click', () => {
        cerrarInfoChat();
        const b = $('searchChat');
        if (b) b.click();
    });
    $('cpBtnMute').addEventListener('click', alternarSilencioActual);
    $('cpActionMarkRead').addEventListener('click', () => toast('Marcado como no leído.', 'success'));
    $('cpActionNickname').addEventListener('click', editarApodoActual);
    $('cpActionBlock').addEventListener('click', () => bloquearUsuarioActual());
    $('cpActionDelete').addEventListener('click', async () => {
        cerrarInfoChat();
        await deleteConversation();
    });
    $('cpActionReport').addEventListener('click', () => toast('Reporte enviado. Gracias por avisarnos.', 'success'));
    $('cpActionReadReceipts').addEventListener('click', () => {
        const t = $('cpActionReadReceipts').querySelector('.cp-list-toggle');
        if (t) t.textContent = t.textContent === 'Activado' ? 'Desactivado' : 'Activado';
    });

    const blockBtn = $('blockUser');
    if (blockBtn) blockBtn.onclick = () => bloquearUsuarioActual();
    const delBtn = $('deleteChat');
    if (delBtn) delBtn.onclick = () => deleteConversation();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', configurarInfoChat, { once: true });
} else {
    configurarInfoChat();
}

window.liberarInterfazChat = liberarInterfazChat;

// ================================================================
// CSS AUTÓNOMO · NOTAS DE VOZ Y REPRODUCTOR
// ================================================================

(function instalarEstilosNotaVoz() {
    if (document.getElementById('cs-voz-styles')) return;

    const style = document.createElement('style');
    style.id = 'cs-voz-styles';

    style.textContent = `
        #vozRecorderPanel {
            width: 100%;
            box-sizing: border-box;
            background: #080d12;
            color: #f3f5f6;
            border-top: 1px solid rgba(255,255,255,.09);
            padding: 10px 12px 8px;
            margin: 0;
            font-family: inherit;
        }

        #vozRecorderPanel[hidden] {
            display: none !important;
        }

        #vozRecorderPanel .voz-recorder-main {
            display: flex;
            align-items: center;
            gap: 12px;
            width: 100%;
            min-height: 54px;
        }

        #vozRecorderPanel .voz-action {
            width: 38px;
            height: 38px;
            min-width: 38px;
            border: 0;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            padding: 0;
            background: transparent;
            color: #fff;
            transition: background .18s ease, opacity .18s ease;
        }

        #vozRecorderPanel .voz-action:active {
            transform: scale(.94);
        }

        #vozRecorderPanel .voz-action svg {
            width: 23px;
            height: 23px;
            fill: none;
            stroke: currentColor;
            stroke-width: 2;
            stroke-linecap: round;
            stroke-linejoin: round;
        }

        #vozRecorderPanel .voz-cancel {
            color: #ff626b;
            background: rgba(255,98,107,.09);
        }

        #vozRecorderPanel .voz-accept {
            color: #0b0d0f;
            background: #d4af37;
        }

        #vozRecorderPanel .voz-accept:disabled,
        #vozRecorderPanel .voz-action:disabled {
            opacity: .4;
            cursor: wait;
        }

        #vozRecorderPanel .voz-center {
            flex: 1;
            min-width: 0;
        }

        #vozRecorderPanel .voz-status-row {
            display: flex;
            align-items: center;
            gap: 7px;
            min-width: 0;
            margin-bottom: 7px;
        }

        #vozRecorderPanel .voz-live-dot {
            width: 7px;
            height: 7px;
            flex: 0 0 7px;
            border-radius: 50%;
            background: #ff4c58;
            box-shadow: 0 0 9px rgba(255,76,88,.7);
            animation: csVozPulse 1s infinite;
        }

        #vozRecorderPanel .voz-status-text {
            font-size: 12px;
            font-weight: 600;
            color: #e9ecef;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
        }

        #vozRecorderPanel .voz-timer {
            margin-left: auto;
            font-size: 12px;
            font-variant-numeric: tabular-nums;
            color: #d4af37;
        }

        #vozRecorderPanel .voz-waveform {
            display: flex;
            width: 100%;
            height: 36px;
            align-items: center;
            justify-content: space-between;
            gap: 2px;
            overflow: hidden;
        }

        #vozRecorderPanel .voz-bar {
            display: block;
            flex: 1 1 0;
            min-width: 2px;
            max-width: 5px;
            height: 5px;
            background: #d4af37;
            opacity: .65;
            transition: height 65ms linear, opacity 65ms linear;
        }

        #vozRecorderPanel .voz-bar:nth-child(3n) {
            background: #00d9c5;
        }

        #vozRecorderPanel .voz-bar:nth-child(4n) {
            background: #5a9cff;
        }

        #vozRecorderPanel .voz-bar:nth-child(5n) {
            background: #c47aff;
        }

        #vozRecorderPanel .voz-bar-active {
            opacity: 1;
        }

        #vozRecorderPanel .voz-recording-hint {
            margin: 4px 0 0 50px;
            font-size: 10px;
            color: #7f8b96;
            line-height: 1.4;
        }

        #vozRecorderPanel .voz-preview-controls {
            display: flex;
            align-items: center;
            gap: 11px;
            min-height: 48px;
            width: 100%;
        }

        #vozRecorderPanel .voz-preview-controls[hidden] {
            display: none !important;
        }

        #vozRecorderPanel .voz-preview-play {
            width: 38px;
            height: 38px;
            flex: 0 0 38px;
            border: 1px solid rgba(212,175,55,.5);
            border-radius: 50%;
            color: #d4af37;
            background: rgba(212,175,55,.08);
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
        }

        #vozRecorderPanel .voz-preview-play svg {
            width: 22px;
            height: 22px;
            fill: currentColor;
        }

        #vozRecorderPanel .voz-preview-info {
            flex: 1;
            min-width: 0;
        }

        #vozRecorderPanel .voz-preview-title {
            font-size: 12px;
            font-weight: 600;
            color: #f2f3f4;
        }

        #vozRecorderPanel .voz-preview-subtitle {
            margin-top: 3px;
            font-size: 11px;
            color: #98a2ac;
        }

        #vozRecorderPanel .voz-send-btn {
            border: 0;
            padding: 9px 17px;
            min-height: 36px;
            background: #d4af37;
            color: #10140e;
            font-size: 12px;
            font-weight: 700;
            cursor: pointer;
            border-radius: 3px;
        }

        #vozRecorderPanel .voz-send-btn:disabled {
            opacity: .55;
            cursor: wait;
        }

        #vozRecorderPanel.voz-preview-ready .voz-recorder-main {
            min-height: 42px;
        }

        #vozRecorderPanel.voz-preview-ready .voz-center {
            display: none;
        }

        #vozRecorderPanel.voz-preview-ready .voz-recorder-main {
            gap: 8px;
        }

        #vozRecorderPanel.voz-preview-ready .voz-cancel {
            margin-right: 2px;
        }

        @keyframes csVozPulse {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: .4; transform: scale(.78); }
        }

        .chat-audio-player {
            display: flex;
            align-items: center;
            gap: 8px;
            width: min(100%, 340px);
            min-width: min(260px, 100%);
            max-width: 100%;
            box-sizing: border-box;
            padding: 4px 6px;
            background: #070b10;
            border: 1px solid rgba(255, 255, 255, .12);
            border-radius: 8px;
        }

        .chat-audio-player audio {
            display: block;
            flex: 1 1 auto;
            width: 100% !important;
            min-width: 0 !important;
            max-width: 100% !important;
            height: 40px;
            min-height: 40px;
            border-radius: 6px;
            object-fit: contain;
        }

        .chat-audio-dur {
            flex: 0 0 auto;
            font-size: 11px;
            font-variant-numeric: tabular-nums;
            color: #d4af37;
            padding-right: 2px;
        }

        .bubble:has(.chat-audio-player) {
            background: #080d12 !important;
            border: 1px solid rgba(255, 255, 255, .10);
            width: min(360px, 78vw);
            min-width: min(280px, 72vw);
            max-width: min(420px, 82vw);
            box-sizing: border-box;
        }

        .bubblewrap .chat-audio-player audio::-webkit-media-controls-panel {
            background-color: #111720;
            color: #f3f5f6;
        }

        @media (max-width: 480px) {
            #vozRecorderPanel {
                padding: 9px 8px 7px;
            }

            #vozRecorderPanel .voz-recorder-main {
                gap: 7px;
            }

            #vozRecorderPanel .voz-action {
                width: 35px;
                height: 35px;
                min-width: 35px;
            }

            #vozRecorderPanel .voz-waveform {
                gap: 1px;
            }

            .chat-audio-player {
                width: min(100%, 320px);
                min-width: min(245px, 100%);
            }

            .bubble:has(.chat-audio-player) {
                width: min(340px, 82vw);
                min-width: min(260px, 76vw);
                max-width: 86vw;
            }
        }

        /* ============================================================
           AJUSTES VISUALES v2.5 · VISTA PREVIA Y BOTÓN DESHACER
           ============================================================ */

        #vozRecorderPanel {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 8px 10px;
            background: transparent;
            border-top: 0;
            padding: 6px 4px 4px;
        }

        #vozRecorderPanel:not(.voz-preview-ready) .voz-recorder-main {
            flex: 1 1 100%;
        }

        #vozRecorderPanel .voz-cancel {
            width: 34px;
            height: 34px;
            min-width: 34px;
            color: #c9d1d9;
            background: rgba(255,255,255,.06);
            border: 1px solid rgba(255,255,255,.08);
        }

        #vozRecorderPanel .voz-cancel:hover {
            color: #ffffff;
            background: rgba(255,255,255,.12);
        }

        #vozRecorderPanel .voz-cancel svg {
            width: 19px;
            height: 19px;
            stroke-width: 1.8;
        }

        #vozRecorderPanel.voz-preview-ready .voz-recorder-main {
            display: contents;
        }

        #vozRecorderPanel.voz-preview-ready .voz-center,
        #vozRecorderPanel.voz-preview-ready .voz-accept {
            display: none !important;
        }

        #vozRecorderPanel .voz-preview-controls {
            flex: 1 1 0;
            min-width: 0;
            display: flex;
            align-items: center;
            gap: 10px;
            min-height: 44px;
        }

        #vozRecorderPanel .voz-preview-play {
            flex: 0 0 36px;
            width: 36px;
            height: 36px;
        }

        #vozRecorderPanel .voz-preview-info {
            flex: 1 1 auto;
            min-width: 0;
            overflow: hidden;
        }

        #vozRecorderPanel .voz-preview-title,
        #vozRecorderPanel .voz-preview-subtitle {
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        #vozRecorderPanel .voz-preview-title {
            font-size: 13px;
            line-height: 1.25;
        }

        #vozRecorderPanel .voz-preview-subtitle {
            margin-top: 2px;
            font-size: 11px;
        }

        #vozRecorderPanel .voz-send-btn {
            flex: 0 0 auto;
            min-width: 92px;
            white-space: nowrap;
            text-align: center;
            padding: 9px 16px;
        }

        #vozRecorderPanel .voz-recording-hint {
            flex: 1 1 100%;
            margin: 0 0 0 44px;
        }

        #vozRecorderPanel.voz-preview-ready .voz-recording-hint {
            margin: 0 0 0 44px;
        }

        @media (max-width: 480px) {
            #vozRecorderPanel .voz-preview-title {
                font-size: 12px;
            }

            #vozRecorderPanel .voz-send-btn {
                min-width: 84px;
                padding: 8px 12px;
            }

            #vozRecorderPanel .voz-recording-hint {
                margin-left: 42px;
            }
        }
    `;

    document.head.appendChild(style);
})();

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
        vozCrearInterfaz();
    }, { once: true });
} else {
    vozCrearInterfaz();
}

// ================================================================
// CSS AUTÓNOMO · FICHA DEL CONTACTO (Fase 2) Y SILENCIO
// ================================================================

(function instalarEstilosFicha() {
    if (document.getElementById('cs-ficha-styles')) return;

    const s = document.createElement('style');
    s.id = 'cs-ficha-styles';
    s.textContent = `
        .chat-ficha {
            display: flex;
            align-items: center;
            gap: 12px;
            padding: 10px 14px;
            background: #070b10;
            border-bottom: 1px solid rgba(255,255,255,.08);
            box-sizing: border-box;
            width: 100%;
        }
        .chat-ficha[hidden] { display: none !important; }
        .ficha-avatar {
            position: relative;
            width: 46px; height: 46px; flex: 0 0 46px;
            border-radius: 50%;
            overflow: hidden;
            display: flex; align-items: center; justify-content: center;
            background: linear-gradient(135deg, #0F2D1A, #D4AF37);
            color: #fff; font-weight: 700;
            border: 1.5px solid rgba(0,229,255,.45);
        }
        .ficha-avatar img { width: 100%; height: 100%; object-fit: cover; }
        .ficha-avatar:not(:has(img))::before { content: attr(data-ini); }
        .ficha-info { min-width: 0; flex: 1; }
        .ficha-nombre {
            font-weight: 700; font-size: .95rem; color: #f5fbff;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .ficha-handle {
            font-size: .72rem; color: #5cc8ff;
            white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .ficha-meta {
            display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
            margin-top: 3px; font-size: .68rem; line-height: 1.25;
        }
        .ficha-sep { color: rgba(159, 179, 200, .45); user-select: none; }
        .ficha-rel { color: #9fb3c8; font-weight: 600; }
        .ficha-rel.ok { color: #2be7b5; }
        .ficha-rel.pend { color: #f7d44a; }
        .ficha-rel.bloq { color: #ff626b; }
        .ficha-conexion { color: #7e94a8; font-weight: 500; }
        .ficha-conexion.on { color: #5cc8ff; }
        .ficha-conexion.off { color: #7e94a8; }
        .ficha-ver {
            flex: 0 0 auto;
            padding: 8px 12px;
            border-radius: 999px;
            border: 1px solid rgba(0,229,255,.45);
            background: rgba(0,229,255,.06);
            color: #5cc8ff;
            font-size: .72rem; font-weight: 700;
            cursor: pointer;
        }
        .ficha-ver:disabled { opacity: .45; cursor: not-allowed; }

        /* Silencio: icono en la fila y estado del botón */
        .conv-mute-ico {
            width: 13px; height: 13px; margin-left: 4px; vertical-align: -2px;
            fill: none; stroke: #8b98a7; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round;
        }
        .conv.silenciado .convname { color: #c6cfd9; }
        #cpBtnMute.activo .cp-action-icon { border-color: rgba(212,175,55,.5) !important; color: #d4af37; }
    `;
    document.head.appendChild(s);
})();
