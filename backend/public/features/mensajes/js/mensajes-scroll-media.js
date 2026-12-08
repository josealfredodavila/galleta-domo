// ================================================================
// MENSAJES · SCROLL Y MEDIA v2.3 · MÓDULO 2 DE 8
// Ruta: backend/public/features/mensajes/js/mensajes-scroll-media.js
// Depende de: mensajes-core.js (db, $, toast, session, signedCache,
//             isUserAtBottom, unreadCount, scrollRetryTimer,
//             SCROLL_THRESHOLD, TTL_SIGNED_MS)
// Cambios v2.3 (escala):
//  - Firmas de adjuntos en LOTE: las peticiones de firma de un mismo
//    momento se juntan en una sola llamada POST /api/media/chat/urls
//    (hasta 50 IDs). Si el backend aún no tiene ese endpoint (404), se
//    detecta una vez y se vuelve a las peticiones individuales.
//  - Cada mensaje se firma una sola vez aunque se pida varias veces.
// Cambios v2.2: scroll por frame, un solo listener de carga multimedia,
//               firmas con límite de simultáneas.
// Cambios v2.1: adjuntos firmados desde el backend, solo remitente o
//               destinatario; reutilización de firmas 50 minutos.
// ================================================================

'use strict';

/* ---------------- Scroll ---------------- */

let scrollFramePendiente = false;
let detectarFramePendiente = false;

/* Un solo ajuste de scroll por frame, aunque lleguen muchos eventos. */
function irAlFondoAhora(box) {
    if (!box || scrollFramePendiente) return;
    scrollFramePendiente = true;
    requestAnimationFrame(function () {
        scrollFramePendiente = false;
        box.scrollTop = box.scrollHeight;
    });
}

function scrollToBottom(force = false) {
    const box = $('messages');
    if (!box) return;
    if (!force && !isUserAtBottom) return;

    irAlFondoAhora(box);

    /* Dos reintentos cortos: cubren el caso de que el layout aún no esté
       listo al pintar. Ya no hay intervalos de 100 ms. */
    if (scrollRetryTimer) clearTimeout(scrollRetryTimer);
    scrollRetryTimer = setTimeout(function () {
        scrollRetryTimer = null;
        if (force || isUserAtBottom) irAlFondoAhora(box);
    }, 150);

    if (force || isUserAtBottom) ocultarFlechaNuevos();
}

function actualizarFlecha() {
    const btn = $('scrollDownBtn');
    const badge = $('newMsgBadge');
    if (!btn) return;
    if (unreadCount > 0) {
        btn.classList.add('visible');
        btn.classList.add('has-new');
        if (badge) { badge.textContent = unreadCount > 9 ? '9+' : unreadCount; badge.hidden = false; }
    } else {
        btn.classList.remove('has-new');
        if (badge) badge.hidden = true;
    }
}

function ocultarFlechaNuevos() { unreadCount = 0; actualizarFlecha(); }

/* Se llama en cada evento de scroll, pero solo lee el layout una vez por frame. */
function detectarSiEstaAbajo() {
    if (detectarFramePendiente) return;
    detectarFramePendiente = true;
    requestAnimationFrame(function () {
        detectarFramePendiente = false;
        const box = $('messages');
        if (!box) return;
        const distanciaAlFondo = box.scrollHeight - box.scrollTop - box.clientHeight;
        const estabaAbajo = isUserAtBottom;
        isUserAtBottom = distanciaAlFondo < SCROLL_THRESHOLD;
        if (isUserAtBottom && !estabaAbajo) ocultarFlechaNuevos();
    });
}

/* ---------------- Carga de multimedia ---------------- */

let listenerMediaInstalado = false;

/* Un solo listener de captura en el contenedor. Las imágenes, audios y
   videos que se carguen dentro disparan el mismo ajuste (agrupado por frame). */
function observarCargaMultimedia(box) {
    if (!box || listenerMediaInstalado) return;
    listenerMediaInstalado = true;

    const alCargar = function () {
        if (!isUserAtBottom) return;
        irAlFondoAhora(box);
    };

    box.addEventListener('load', alCargar, true);
    box.addEventListener('loadedmetadata', alCargar, true);
}

/* ---------------- Firmas de archivos ---------------- */

async function firmarConCache(bucket, filePath) {
    const clave = bucket + '/' + filePath;
    const enCache = signedCache.get(clave);
    if (enCache && Date.now() - enCache.ts < TTL_SIGNED_MS) return enCache.url;
    const { data, error } = await db.storage.from(bucket).createSignedUrl(filePath, 3600);
    if (error || !data?.signedUrl) return null;
    signedCache.set(clave, { ts: Date.now(), url: data.signedUrl });
    return data.signedUrl;
}

/* Firmas de adjuntos de chat (chat-attachments y chat-audio) desde el backend.
   El backend verifica que el usuario sea remitente o destinatario. */
const firmasChat = new Map();
const firmasPendientes = new Map();
const TTL_FIRMA_CHAT_MS = 50 * 60 * 1000;

/* Límite de peticiones simultáneas al backend: evita saturar la red
   y el teléfono cuando un chat tiene muchos archivos. */
const FIRMA_CONCURRENCIA_MAX = 4;
let firmaEnVuelo = 0;
const firmaCola = [];

function drenarColaFirmas() {
    while (firmaEnVuelo < FIRMA_CONCURRENCIA_MAX && firmaCola.length) {
        const tarea = firmaCola.shift();
        firmaEnVuelo++;
        Promise.resolve()
            .then(tarea.fn)
            .then(tarea.resolve, tarea.reject)
            .finally(function () {
                firmaEnVuelo--;
                drenarColaFirmas();
            });
    }
}

function conLimiteFirma(fn) {
    return new Promise(function (resolve, reject) {
        firmaCola.push({ fn: fn, resolve: resolve, reject: reject });
        drenarColaFirmas();
    });
}

/* ---- Lote de firmas ---- */

const LOTE_MAX_IDS = 50;
const LOTE_ESPERA_MS = 15;
let loteCola = [];
let loteTimer = null;
/* Se pone en false si el backend responde 404 al endpoint por lotes:
   a partir de ahí se usan peticiones individuales sin volver a probar. */
let loteDisponible = true;

function programarLote() {
    if (loteTimer) return;
    loteTimer = setTimeout(drenarLote, LOTE_ESPERA_MS);
}

/* Firma individual (una petición por mensaje). Se usa como respaldo. */
async function firmarUnoEnBackend(mensajeId) {
    const s = await session();
    if (!s) return null;

    const r = await fetch('/api/media/chat/' + encodeURIComponent(mensajeId) + '/url', {
        headers: { 'Authorization': 'Bearer ' + s.access_token }
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok || !d.url) return null;
    return d.url;
}

/* Firma un lote en una sola petición. Devuelve un Map id -> url (o null).
   Si el endpoint no existe, cae a peticiones individuales. */
async function firmarLoteEnBackend(ids) {
    const resultado = new Map();

    if (!loteDisponible) {
        await Promise.all(ids.map(async function (id) {
            try { resultado.set(id, await firmarUnoEnBackend(id)); }
            catch (e) { resultado.set(id, null); }
        }));
        return resultado;
    }

    try {
        const s = await session();
        if (!s) return resultado;

        const r = await fetch('/api/media/chat/urls', {
            method: 'POST',
            headers: {
                'Authorization': 'Bearer ' + s.access_token,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ ids: ids })
        });

        if (r.status === 404) {
            loteDisponible = false;
            return firmarLoteEnBackend(ids);
        }

        const d = await r.json().catch(() => ({}));
        const urls = (r.ok && d.ok && d.urls) ? d.urls : {};
        ids.forEach(function (id) {
            resultado.set(id, urls[id] || null);
        });
        return resultado;
    } catch (e) {
        console.warn('No se pudo firmar el lote de adjuntos:', e);
        ids.forEach(function (id) { resultado.set(id, null); });
        return resultado;
    }
}

async function drenarLote() {
    loteTimer = null;
    const tomar = loteCola.splice(0, LOTE_MAX_IDS);
    if (!tomar.length) return;
    if (loteCola.length) programarLote();

    const ids = tomar.map(function (t) { return t.id; });

    const resultados = await conLimiteFirma(function () {
        return firmarLoteEnBackend(ids);
    });

    const ahora = Date.now();
    tomar.forEach(function (t) {
        const url = resultados.get(t.id) || null;
        if (url) firmasChat.set(t.id, { ts: ahora, url: url });
        firmasPendientes.delete(t.id);
        t.resolve(url);
    });
}

function encolarFirmaMensaje(mensajeId) {
    return new Promise(function (resolve) {
        loteCola.push({ id: mensajeId, resolve: resolve });
        programarLote();
    });
}

async function firmarMediaChat(mensajeId) {
    const enCache = firmasChat.get(mensajeId);
    if (enCache && Date.now() - enCache.ts < TTL_FIRMA_CHAT_MS) return enCache.url;

    /* Si ya hay una petición en curso para este mensaje, se reutiliza. */
    if (firmasPendientes.has(mensajeId)) return firmasPendientes.get(mensajeId);

    const promesa = encolarFirmaMensaje(mensajeId);
    firmasPendientes.set(mensajeId, promesa);
    return promesa;
}

async function getSignedUrlForMessage(m) {
    if (!m.imagen_url || m.tipo === 'texto') return null;
    const raw = m.imagen_url;

    if (raw.startsWith('bucket://chat-')) {
        return m.id ? await firmarMediaChat(m.id) : null;
    }

    if (raw.startsWith('http')) {
        if (raw.includes('/object/public/')) return raw;
        try {
            const url = new URL(raw);
            const parts = url.pathname.split('/').filter(Boolean);
            const idx = parts.findIndex(p => p === 'chat-audio' || p === 'chat-attachments');
            if (idx === -1) return raw;
            const bucket = parts[idx];
            const filePath = parts.slice(idx + 1).join('/');
            return (await firmarConCache(bucket, filePath)) || raw;
        } catch (e) { return raw; }
    }

    if (raw.startsWith('bucket://')) {
        try {
            const withoutPrefix = raw.replace('bucket://', '');
            const slashIdx = withoutPrefix.indexOf('/');
            if (slashIdx === -1) return null;
            const bucket = withoutPrefix.slice(0, slashIdx);
            const filePath = withoutPrefix.slice(slashIdx + 1);
            return await firmarConCache(bucket, filePath);
        } catch (e) { console.warn('Error parseando ruta:', e); return null; }
    }

    return null;
}

function urlSegura(u) {
    if (typeof u !== 'string' || !u) return null;
    try {
        const x = new URL(u, location.href);
        return (x.protocol === 'https:' || x.protocol === 'blob:') ? x.href : null;
    } catch (e) { return null; }
}

/* ---------------- Visor de fotos ---------------- */

function verFotoAmpliada(url, nombre, handle) {
    if (!url) { toast('Este usuario no tiene foto de perfil.', 'warning'); return; }
    $('pvImage').src = url;
    $('pvName').textContent = nombre || 'Usuario';
    $('pvHandle').textContent = handle ? '@' + handle : '';
    $('photoViewer').classList.add('show');
}

let pvDownloadUrl = null, pvDownloadNombre = null;

function asegurarBotonDescarga() {
    let btn = document.getElementById('pvDownload');
    if (btn) return btn;
    const visor = $('photoViewer');
    if (!visor) return null;
    btn = document.createElement('button');
    btn.id = 'pvDownload';
    btn.type = 'button';
    btn.textContent = 'Descargar';
    btn.style.cssText = 'position:absolute;bottom:28px;left:50%;transform:translateX(-50%);padding:10px 22px;border-radius:10px;border:1px solid var(--line-strong,rgba(255,255,255,.16));background:var(--panel,#0b111b);color:var(--text,#e8edf3);font-weight:600;font-size:.85rem;cursor:pointer;z-index:2;';
    btn.addEventListener('click', e => { e.stopPropagation(); descargarImagen(pvDownloadUrl, pvDownloadNombre); });
    visor.appendChild(btn);
    return btn;
}

function abrirVisorImagen(url, nombreArchivo) {
    if (!url) return;
    pvDownloadUrl = url;
    pvDownloadNombre = nombreArchivo || 'imagen.jpg';
    $('pvImage').src = url;
    $('pvName').textContent = '';
    $('pvHandle').textContent = '';
    asegurarBotonDescarga();
    $('photoViewer').classList.add('show');
}

async function descargarImagen(url, nombreArchivo) {
    if (!url) return;
    const nombre = (nombreArchivo || 'imagen.jpg').replace(/[^\w.\-]+/g, '_');
    try {
        const r = await fetch(url, { mode: 'cors' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const blob = await r.blob();
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = nombre;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 3000);
        toast('Descarga iniciada.', 'success');
    } catch (e) {
        console.warn('Descarga directa no disponible, abriendo en pestaña:', e);
        window.open(url, '_blank', 'noopener');
        toast('Mantén presionada la imagen para guardarla.', 'warning');
    }
}

function cerrarPhotoViewer() { $('photoViewer').classList.remove('show'); }

function abrirProfileModal() { $('profileModal').classList.add('show'); }
function cerrarProfileModal() { $('profileModal').classList.remove('show'); }