// ================================================================
// MENSAJES · LLAMADAS v2.2 · MÓDULO 7 DE 8
// Ruta: frontend/features/mensajes/js/mensajes-llamadas.js
//
// CAMBIOS v2.2:
// - llamadaGen: cada ciclo (saliente, entrante aceptada, reconexión,
//   cierre) tiene generación. Callbacks de Realtime, timers, reintentos,
//   onended de pantalla y eventos de LiveKit comprueban su generación y
//   no pueden reactivar ni pisar una llamada cerrada o nueva.
// - incomingId declarado en el módulo (let incomingId = null).
// - llamadaIniciando, llamadaAceptando y llamadaConectando evitan
//   dobles inicios, dobles aceptaciones y conexiones paralelas.
// - Reconexión cancelable (colgar, cambio de generación o llamada no
//   activa). Antes de reintentar se despublican tracks y se destruye la
//   room previa. LK.DisconnectReason se valida con seguridad.
// - finalizarLlamadaLocal() es el único punto de limpieza, idempotente:
//   tracks, onended, srcObject de localVideo y remoteVideo,
//   <audio data-lk="1">, callChannel, ringChannel, ringTimer, timers y
//   controles (toggleMic, toggleCam, toggleScreen, toggleMessage,
//   toggleParticipants, toggleNoise).
// - terminar es idempotente: no se repite si ya hay una petición en vuelo.
//   El servidor responde igual en estados terminales.
// - Pre-chequeo de bloqueo con estadoBloqueoCon, solo si existe.
// - Logs [Llamadas] con el ID de llamada. Nunca se registran tokens.
// - Conserva Supabase, autenticación y endpoints existentes.
// ================================================================

'use strict';

const LLAMADA_TIMEOUT_MS = 45000;
const LLAMADA_VIGENCIA_MS = 60000;
const RECONEXION_MAX_INTENTOS = 2;
const RECONEXION_ESPERA_MS = 3000;

const call = {
    room: null,
    id: null,
    active: false,
    audio: null,
    video: null,
    screen: null,
    initiator: false,
    roomName: null,
    tipo: 'video',
    noiseCancellation: true
};

/* Generación del ciclo de llamada actual. Cualquier cambio la invalida. */
let llamadaGen = 0;

/* Llamada entrante pendiente (antes era una variable implícita externa). */
let incomingId = null;

let llamadaTimeoutTimer = null;
let ringTimer = null;
let ringChannel = null;

let llamadaConectando = false;
let llamadaAceptando = false;
let llamadaIniciando = false;

let reconectandoLlamada = false;
let reconTimer = null;
let reconResolve = null;

let controlesExtrasLlamadaInstalados = false;

/* Room → generación en que se creó. Una room sin entrada o con otra
   generación no puede disparar efectos. */
const roomGens = new WeakMap();

/* IDs de llamada con una petición de terminar en vuelo. */
const terminandoEnVuelo = new Set();

const MENSAJES_LLAMADA = {
    llamada_no_disponible: 'La llamada ya no está disponible.',
    llamada_no_permitida: 'No puedes llamar a este usuario.',
    destinatario_invalido: 'Destinatario no válido.',
    livekit_no_configurado: 'Las llamadas no están configuradas en el servidor.',
    motor_no_compatible: 'Esta llamada no se puede conectar desde aquí.',
    servidor: 'Error del servidor. Intenta de nuevo.',
    no_autenticado: 'Tu sesión expiró. Vuelve a iniciar sesión.',
    conexion_en_curso: 'Ya hay una conexión en curso.'
};

const ICO_LLAM = {
    mic: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',

    micOff: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9v2a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M19 11a7 7 0 0 1-.11 1.23M5 11a7 7 0 0 0 11.42 5.42M12 18v3M3 3l18 18"/></svg>',

    cam: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l6-3v10l-6-3"/></svg>',

    camOff: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 10l6-3v10l-6-3"/><path d="M2 6h9M2 18h9M11 6v12M3 3l18 18"/></svg>',

    pantalla: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',

    mensaje: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v13H8l-4 3V4z"/><path d="M8 9h8M8 13h5"/></svg>',

    participantes: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M19 8v6M16 11h6"/></svg>',

    ruido: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10v4M7 6v12M11 3v18M15 7v10M19 10v4M22 11v2"/></svg>',

    colgar: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2A19.79 19.79 0 0 1 2.11 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="23" y1="1" x2="1" y2="23"/></svg>'
};

/* ================= UTILIDADES ================= */

function ctrlHTML(icono, etiqueta) {
    return `<span class="ctrl-icon">${icono}</span><span class="ctrl-label">${etiqueta}</span>`;
}

function lkSource(nombre) {
    const LK = window.LivekitClient || {};
    const fuentes = (LK.Track && LK.Track.Source) || LK.TrackSource || {};

    const respaldo = {
        Microphone: 'microphone',
        Camera: 'camera',
        ScreenShare: 'screen_share'
    };

    return fuentes[nombre] || respaldo[nombre];
}

function textoErrorLlamada(err) {
    if (err && err.motivo === 'permiso_revocado') {
        return 'El permiso para esta llamada fue revocado.';
    }
    const code = err && (err.code || err.message);
    return MENSAJES_LLAMADA[code] ||
        `No se pudo completar la acción (${code || 'desconocido'}).`;
}

function errorLlamada(code) {
    const e = new Error(code);
    e.code = code;
    return e;
}

/* Logs técnicos: ID de llamada y código de error. Nunca tokens ni datos personales. */
function logLlamada(mensaje, id) {
    console.info('[Llamadas] ' + mensaje + (id ? ' · ' + id : ''));
}

function avisoLlamada(mensaje, id, e) {
    const codigo = (e && (e.code || e.name)) || 'error';
    console.warn('[Llamadas] ' + mensaje + (id ? ' · ' + id : '') + ' · ' + codigo);
}

function detenerTracks(lista) {
    (lista || []).forEach(function (t) {
        if (!t) return;
        try { t.onended = null; } catch (e) { avisoLlamada('limpiar onended', call.id, e); }
        try { t.stop(); } catch (e) { avisoLlamada('detener track', call.id, e); }
    });
}

/* ================= GENERACIÓN ================= */

function nuevaGeneracion() {
    llamadaGen += 1;
    return llamadaGen;
}

/* Vigente si la generación sigue siendo la actual y, si se indica id,
   la llamada cargada sigue siendo esa. */
function esVigente(gen, id) {
    if (gen !== llamadaGen) return false;
    if (id !== undefined && call.id !== id) return false;
    return true;
}

function esRoomVigente(room) {
    return !!room && roomGens.get(room) === llamadaGen;
}

// ================================================================
// COMUNICACIÓN CON EL SERVIDOR
// ================================================================

async function llamadaFetch(path, body = {}) {
    const s = await session();

    if (!s) throw errorLlamada('no_autenticado');

    const r = await fetch(path, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + s.access_token
        },
        body: JSON.stringify(body)
    });

    const d = await r.json().catch(() => ({}));

    if (!r.ok || d.success !== true) {
        const code = d.error || ('http_' + r.status);
        const err = errorLlamada(code);
        if (d.motivo) err.motivo = d.motivo;
        throw err;
    }

    return d.data || {};
}

/* Idempotente: no repite una petición en vuelo; el servidor responde igual
   en estados terminales. Los errores se registran, no se ocultan. */
async function terminarLlamadaServidor(id, body = {}) {
    if (!id || terminandoEnVuelo.has(id)) return;

    terminandoEnVuelo.add(id);

    try {
        const d = await llamadaFetch(
            `/api/llamadas/${encodeURIComponent(id)}/terminar`,
            body
        );
        logLlamada('terminada (' + (d.estado || 'ok') + ')', id);
    } catch (e) {
        avisoLlamada('terminar sin confirmar', id, e);
    } finally {
        terminandoEnVuelo.delete(id);
    }
}

// ================================================================
// INFORMACIÓN DE LLAMADA
// ================================================================

function mostrarLlamando(nombre) {
    $('callInfo').innerHTML =
        `<strong>Llamando a ${esc(nombre)}…</strong><br><small class="call-sub">Esperando respuesta</small>`;
}

function mostrarEnCurso() {
    $('callInfo').innerHTML =
        '<strong>Llamada en curso</strong><br><small class="call-sub">Usa el botón de colgar para terminar</small>';
}

// ================================================================
// LIVEKIT · ROOM
// ================================================================

function crearRoom(gen) {
    const LK = window.LivekitClient;

    if (!LK || !LK.Room || !LK.RoomEvent) {
        throw new Error('LiveKit no está cargado correctamente');
    }

    const room = new LK.Room();
    roomGens.set(room, gen);

    room.on(LK.RoomEvent.TrackSubscribed, track => {
        if (!esRoomVigente(room)) return;

        if (track.kind === 'video') {
            track.attach($('remoteVideo'));
        } else if (track.kind === 'audio') {
            const el = track.attach();

            el.dataset.lk = '1';
            el.style.display = 'none';

            document.body.appendChild(el);

            if (el.play) el.play().catch(() => {});
        }
    });

    room.on(LK.RoomEvent.TrackUnsubscribed, track => {
        if (!esRoomVigente(room)) return;

        try {
            const elementos = track.detach();
            (Array.isArray(elementos) ? elementos : [elementos]).forEach(el => {
                if (el && el.dataset && el.dataset.lk === '1') el.remove();
            });
        } catch (e) {
            avisoLlamada('quitar track remoto', call.id, e);
        }
    });

    room.on(
        LK.RoomEvent.Disconnected,
        reason => manejarDesconexionLlamada(room, reason)
    );

    return room;
}

/* Despublica las tracks locales, desconecta y olvida la generación de la room. */
async function desconectarRoomSeguro(room) {
    if (!room) return;

    roomGens.delete(room);

    try {
        const lp = room.localParticipant;

        if (lp && lp.trackPublications) {
            const pubs = Array.from(lp.trackPublications.values());

            for (const pub of pubs) {
                if (!pub || !pub.track) continue;

                try {
                    await lp.unpublishTrack(pub.track);
                } catch (e) {
                    avisoLlamada('despublicar track', call.id, e);
                }
            }
        }
    } catch (e) {
        avisoLlamada('leer tracks publicadas', call.id, e);
    }

    try {
        await room.disconnect();
    } catch (e) {
        avisoLlamada('desconectar room', call.id, e);
    }
}

/* Suelta la room del estado global solo si todavía es la misma. */
function soltarRoomSiEs(room) {
    if (call.room === room) call.room = null;
}

// ================================================================
// RECONEXIÓN CANCELABLE
// ================================================================

function esperarReconexion(ms) {
    return new Promise(resolve => {
        reconResolve = (ok) => {
            clearTimeout(reconTimer);
            reconTimer = null;
            reconResolve = null;
            resolve(!!ok);
        };

        reconTimer = setTimeout(() => {
            if (reconResolve) reconResolve(true);
        }, ms);
    });
}

function cancelarReconexion() {
    if (reconResolve) reconResolve(false);
    clearTimeout(reconTimer);
    reconTimer = null;
    reconectandoLlamada = false;
}

async function manejarDesconexionLlamada(room, reason) {
    if (!esRoomVigente(room)) return;

    const gen = llamadaGen;
    const id = call.id;
    const LK = window.LivekitClient;
    const razon = LK && LK.DisconnectReason;

    avisoLlamada('desconectado de LiveKit (' + String(reason ?? 'desconocida') + ')', id, null);

    if (razon && reason === razon.CLIENT_INITIATED) {
        await finalizarLlamadaLocal();
        await terminarLlamadaServidor(id, { motivo: 'colgada' });
        return;
    }

    if (!id) {
        await finalizarLlamadaLocal();
        return;
    }

    if (reconectandoLlamada) return;

    reconectandoLlamada = true;
    call.active = false;

    try {
        for (let intento = 1; intento <= RECONEXION_MAX_INTENTOS; intento++) {
            const continuar = await esperarReconexion(RECONEXION_ESPERA_MS);

            if (!continuar || !esVigente(gen, id)) return;

            try {
                const t = await llamadaFetch(
                    `/api/llamadas/${encodeURIComponent(id)}/token`,
                    {}
                );

                if (!esVigente(gen, id)) return;

                const anterior = call.room;
                soltarRoomSiEs(anterior);
                await desconectarRoomSeguro(anterior);

                const ok = await conectarYPublicar(gen, t.url, t.token, call.tipo);

                if (ok) {
                    logLlamada('reconectada en el intento ' + intento, id);
                }
                return;

            } catch (e) {
                avisoLlamada('reconexión ' + intento + ' fallida', id, e);
            }
        }

        if (!esVigente(gen, id)) return;

        await finalizarLlamadaLocal();
        await terminarLlamadaServidor(id, {
            motivo: 'desconexion_' + String(reason ?? 'desconocida')
        });

    } finally {
        if (gen === llamadaGen) reconectandoLlamada = false;
    }
}

// ================================================================
// CANCELACIÓN DE RUIDO
// ================================================================

function restriccionesAudioLlamada() {
    return {
        echoCancellation: true,
        noiseSuppression: call.noiseCancellation,
        autoGainControl: true
    };
}

async function aplicarCancelacionRuido(activar) {
    call.noiseCancellation = !!activar;

    if (!call.audio) return true;

    try {
        await call.audio.applyConstraints({
            echoCancellation: true,
            noiseSuppression: call.noiseCancellation,
            autoGainControl: true
        });

        return true;

    } catch (e) {
        avisoLlamada('cambiar cancelación de ruido', call.id, e);
        call.noiseCancellation = !activar;
        return false;
    }
}

async function toggleNoiseCancellation() {
    const nuevoEstado = !call.noiseCancellation;

    const resultado = await aplicarCancelacionRuido(nuevoEstado);

    if (!resultado) {
        toast(
            'Este dispositivo no permite modificar la cancelación de ruido durante la llamada.',
            'warning'
        );
        actualizarControlRuido();
        return;
    }

    actualizarControlRuido();

    toast(
        nuevoEstado
            ? 'Cancelación de ruido activada.'
            : 'Cancelación de ruido desactivada.',
        'success'
    );
}

function actualizarControlRuido() {
    const btn = $('toggleNoise');

    if (!btn) return;

    btn.innerHTML = ctrlHTML(
        ICO_LLAM.ruido,
        call.noiseCancellation ? 'Cancelación de ruido' : 'Ruido desactivado'
    );

    btn.setAttribute('aria-pressed', String(call.noiseCancellation));
    btn.classList.toggle('active', call.noiseCancellation);
}

// ================================================================
// CONECTAR Y PUBLICAR AUDIO / VIDEO
// Devuelve true si quedó activa en la generación actual; false si la
// generación cambió durante la conexión (en ese caso se limpia todo).
// ================================================================

async function conectarYPublicar(gen, url, token, tipo) {
    if (llamadaConectando) throw errorLlamada('conexion_en_curso');
    if (!esVigente(gen)) return false;

    llamadaConectando = true;

    const room = crearRoom(gen);
    let stream = null;

    try {
        await room.connect(url, token);

        if (!esVigente(gen)) {
            await desconectarRoomSeguro(room);
            return false;
        }

        call.room = room;

        stream = await navigator.mediaDevices.getUserMedia({
            audio: restriccionesAudioLlamada(),
            video: tipo === 'video'
                ? {
                    facingMode: 'user',
                    width: { ideal: 640 },
                    height: { ideal: 480 }
                }
                : false
        });

        if (!esVigente(gen)) {
            detenerTracks(stream.getTracks());
            await desconectarRoomSeguro(room);
            soltarRoomSiEs(room);
            return false;
        }

        const at = stream.getAudioTracks()[0] || null;
        const vt = stream.getVideoTracks()[0] || null;

        if (at) {
            await room.localParticipant.publishTrack(at, {
                name: 'microphone',
                source: lkSource('Microphone')
            });
        }

        if (vt) {
            await room.localParticipant.publishTrack(vt, {
                name: 'camera',
                source: lkSource('Camera')
            });
        }

        if (!esVigente(gen)) {
            await desconectarRoomSeguro(room);
            detenerTracks(stream.getTracks());
            soltarRoomSiEs(room);
            return false;
        }

        call.audio = at;
        call.video = vt;
        call.tipo = tipo;
        call.active = true;

        if (vt) {
            $('localVideo').srcObject = new MediaStream([vt]);
        }

        actualizarControlRuido();
        instalarControlesExtrasLlamada();

        logLlamada('conectada a la sala (' + tipo + ')', call.id);
        return true;

    } catch (e) {
        detenerTracks(stream ? stream.getTracks() : []);
        await desconectarRoomSeguro(room);
        soltarRoomSiEs(room);
        avisoLlamada('conexión fallida', call.id, e);
        throw e;

    } finally {
        llamadaConectando = false;
    }
}

// ================================================================
// COMPARTIR PANTALLA
// ================================================================

function actualizarBotonPantalla(activa) {
    const b = $('toggleScreen');
    if (!b) return;
    b.innerHTML = ctrlHTML(
        ICO_LLAM.pantalla,
        activa ? 'Dejar de compartir' : 'Compartir pantalla'
    );
}

/* Fin de pantalla por el sistema (el usuario detuvo el uso compartido). */
function manejarFinPantalla(track, gen) {
    if (!esVigente(gen) || call.screen !== track) return;

    call.screen = null;
    actualizarBotonPantalla(false);

    const room = call.room;

    if (room) {
        room.localParticipant.unpublishTrack(track).catch(e => {
            avisoLlamada('despublicar pantalla', call.id, e);
        });
    }
}

async function toggleScreen() {
    if (!call.room || !call.active) {
        toast('Primero debes estar en una llamada.', 'warning');
        return;
    }

    const gen = llamadaGen;
    const room = call.room;

    try {
        if (call.screen) {
            const pantalla = call.screen;

            call.screen = null;
            pantalla.onended = null;

            await room.localParticipant.unpublishTrack(pantalla);

            detenerTracks([pantalla]);

            actualizarBotonPantalla(false);
            toast('Compartir pantalla finalizado.', 'success');
            return;
        }

        if (!navigator.mediaDevices.getDisplayMedia) {
            toast('Tu navegador no permite compartir pantalla.', 'error');
            return;
        }

        const s = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: { ideal: 15, max: 30 } },
            audio: false
        });

        if (!esVigente(gen) || call.room !== room) {
            detenerTracks(s.getTracks());
            return;
        }

        const t = s.getVideoTracks()[0];

        if (!t) {
            detenerTracks(s.getTracks());
            return;
        }

        await room.localParticipant.publishTrack(t, {
            name: 'screen',
            source: lkSource('ScreenShare')
        });

        if (!esVigente(gen) || call.room !== room) {
            await room.localParticipant.unpublishTrack(t).catch(e => {
                avisoLlamada('despublicar pantalla tardía', call.id, e);
            });
            return;
        }

        call.screen = t;
        actualizarBotonPantalla(true);

        t.onended = () => manejarFinPantalla(t, gen);

        toast('Estás compartiendo tu pantalla.', 'success');

    } catch (e) {
        avisoLlamada('compartir pantalla', call.id, e);

        if (e.name !== 'NotAllowedError') {
            toast('No se pudo compartir la pantalla.', 'error');
        }
    }
}

// ================================================================
// ENVIAR MENSAJE DURANTE LA LLAMADA
// ================================================================

function enviarMensajeDuranteLlamada() {
    if (!call.id) {
        toast('No hay una llamada activa.', 'warning');
        return;
    }

    const detalle = {
        llamadaId: call.id,
        roomName: call.roomName,
        conversationId: current ? current.id : null,
        tipo: call.tipo
    };

    window.dispatchEvent(
        new CustomEvent('csariels:llamada:enviar-mensaje', {
            detail: detalle
        })
    );

    const selectores = [
        '#messageInput',
        '#chatInput',
        '#mensajeInput',
        '#msgInput',
        '[data-message-input]',
        '[contenteditable="true"]'
    ];

    let campo = null;

    for (let i = 0; i < selectores.length; i++) {
        const encontrado = document.querySelector(selectores[i]);

        if (encontrado && encontrado.offsetParent !== null && !encontrado.disabled) {
            campo = encontrado;
            break;
        }
    }

    if (campo) {
        campo.focus();

        if (typeof campo.setSelectionRange === 'function') {
            try {
                const longitud = campo.value.length;
                campo.setSelectionRange(longitud, longitud);
            } catch (e) {
                avisoLlamada('posicionar cursor', call.id, e);
            }
        }

        return;
    }

    if (typeof window.abrirMensajesDuranteLlamada === 'function') {
        window.abrirMensajesDuranteLlamada(detalle);
        return;
    }

    toast('La llamada continúa. Abre la conversación para enviar un mensaje.', 'info');
}

// ================================================================
// AÑADIR PARTICIPANTES
// ================================================================

function anadirParticipantesLlamada() {
    if (!call.id || !call.room || !call.active) {
        toast('Primero debes estar en una llamada.', 'warning');
        return;
    }

    const detalle = {
        llamadaId: call.id,
        roomName: call.roomName,
        tipo: call.tipo,
        conversacionId: current ? current.id : null,
        participantes: call.room.remoteParticipants
            ? Array.from(call.room.remoteParticipants.values()).map(participante => ({
                identity: participante.identity,
                name: participante.name || ''
            }))
            : []
    };

    window.dispatchEvent(
        new CustomEvent('csariels:llamada:anadir-participantes', {
            detail: detalle
        })
    );

    if (typeof window.abrirSelectorParticipantesLlamada === 'function') {
        window.abrirSelectorParticipantesLlamada(detalle);
        return;
    }

    toast('El selector de participantes debe conectarse con el módulo de contactos.', 'info');
}

// ================================================================
// CONTROLES ADICIONALES
// ================================================================

function crearControlExtra(id, icono, etiqueta, accion) {
    const original = $('toggleScreen');

    if (!original || !original.parentNode) return null;

    const boton = original.cloneNode(true);

    boton.id = id;
    boton.removeAttribute('aria-pressed');
    boton.innerHTML = ctrlHTML(icono, etiqueta);
    boton.onclick = accion;
    boton.classList.remove('active');

    return boton;
}

function instalarControlesExtrasLlamada() {
    if (controlesExtrasLlamadaInstalados) return;

    const pantalla = $('toggleScreen');

    if (!pantalla || !pantalla.parentNode) return;

    const padre = pantalla.parentNode;

    if (!$('toggleMessage')) {
        const mensaje = crearControlExtra('toggleMessage', ICO_LLAM.mensaje, 'Enviar mensaje', enviarMensajeDuranteLlamada);
        if (mensaje) pantalla.insertAdjacentElement('afterend', mensaje);
    }

    if (!$('toggleParticipants')) {
        const participantes = crearControlExtra('toggleParticipants', ICO_LLAM.participantes, 'Añadir participantes', anadirParticipantesLlamada);
        if (participantes) padre.appendChild(participantes);
    }

    if (!$('toggleNoise')) {
        const ruido = crearControlExtra('toggleNoise', ICO_LLAM.ruido, 'Cancelación de ruido', toggleNoiseCancellation);
        if (ruido) padre.appendChild(ruido);
    }

    controlesExtrasLlamadaInstalados = true;

    actualizarControlRuido();
}

function restaurarControlesLlamada() {
    const poner = (id, icono, texto) => {
        const b = $(id);
        if (b) b.innerHTML = ctrlHTML(icono, texto);
    };

    poner('toggleMic', ICO_LLAM.mic, 'Micrófono');
    poner('toggleCam', ICO_LLAM.cam, 'Cámara');
    poner('toggleScreen', ICO_LLAM.pantalla, 'Compartir pantalla');
    poner('toggleMessage', ICO_LLAM.mensaje, 'Enviar mensaje');
    poner('toggleParticipants', ICO_LLAM.participantes, 'Añadir participantes');

    actualizarControlRuido();
}

// ================================================================
// SUSCRIPCIÓN A CAMBIOS DE LLAMADA EN SUPABASE
// ================================================================

function subscribeCall(gen, llamadaId) {
    if (callChannel) {
        try { db.removeChannel(callChannel); }
        catch (e) { avisoLlamada('quitar canal de llamada', llamadaId, e); }
        callChannel = null;
    }

    if (!db) return;

    callChannel = db.channel('call-' + llamadaId)
        .on(
            'postgres_changes',
            {
                event: 'UPDATE',
                schema: 'public',
                table: 'llamadas',
                filter: 'id=eq.' + llamadaId
            },
            async p => {
                if (!esVigente(gen, llamadaId)) return;

                const estado = p.new && p.new.estado;

                if (estado === 'active') {
                    if (
                        !call.initiator ||
                        call.active ||
                        llamadaConectando ||
                        reconectandoLlamada
                    ) {
                        return;
                    }

                    clearTimeout(llamadaTimeoutTimer);
                    llamadaTimeoutTimer = null;

                    $('callInfo').textContent = 'Conectando…';

                    try {
                        const t = await llamadaFetch(
                            `/api/llamadas/${encodeURIComponent(llamadaId)}/token`,
                            {}
                        );

                        if (!esVigente(gen, llamadaId)) return;

                        const ok = await conectarYPublicar(gen, t.url, t.token, call.tipo);

                        if (ok && esVigente(gen, llamadaId)) mostrarEnCurso();

                    } catch (e) {
                        if (!esVigente(gen, llamadaId)) return;

                        avisoLlamada('error conectando con el que llama', llamadaId, e);
                        toast(textoErrorLlamada(e), 'error');

                        await terminarLlamadaServidor(llamadaId);
                        await finalizarLlamadaLocal();
                    }

                } else if (['ended', 'rejected', 'missed', 'failed'].includes(estado)) {
                    if (!esVigente(gen, llamadaId)) return;

                    toast(
                        estado === 'rejected'
                            ? 'La llamada fue rechazada.'
                            : 'La llamada terminó.',
                        ''
                    );

                    await finalizarLlamadaLocal();
                }
            }
        )
        .subscribe();
}

// ================================================================
// TIEMPO DE ESPERA (llamada saliente)
// ================================================================

function iniciarTimeoutLlamada(gen, id) {
    clearTimeout(llamadaTimeoutTimer);

    llamadaTimeoutTimer = setTimeout(async () => {
        llamadaTimeoutTimer = null;

        if (!esVigente(gen, id) || !call.initiator || call.active) return;

        toast('Sin respuesta.', 'warning');

        await terminarLlamadaServidor(id);
        await finalizarLlamadaLocal();
    }, LLAMADA_TIMEOUT_MS);
}

// ================================================================
// INICIAR LLAMADA
// ================================================================

async function startCall(tipo = 'video') {
    if (current && current.bot) {
        toast('Marquinhos no acepta llamadas.', 'warning');
        return;
    }

    if (!current) {
        toast('Selecciona una conversación primero.', 'error');
        return;
    }

    if (call.active || call.id || llamadaIniciando || llamadaAceptando) {
        $('callOverlay').classList.add('show');
        return;
    }

    if (!window.__livekitReady) {
        toast('Las llamadas no están disponibles en este dispositivo. Recarga la página.', 'error');
        return;
    }

    const destinoId = current.id;
    const nombre = (current.profile && current.profile.nombre) || 'usuario';

    llamadaIniciando = true;

    try {
        if (typeof estadoBloqueoCon === 'function') {
            const est = await estadoBloqueoCon(destinoId);

            if (est && (est.yo || est.el)) {
                toast('No puedes llamar a este contacto.', 'warning');
                return;
            }
        }

        const gen = nuevaGeneracion();

        const d = await llamadaFetch('/api/llamadas/iniciar', {
            destinatarioId: destinoId,
            tipo
        });

        if (!esVigente(gen)) {
            await terminarLlamadaServidor(d.llamadaId);
            return;
        }

        call.id = d.llamadaId;
        call.roomName = d.roomName;
        call.tipo = tipo;
        call.initiator = true;

        subscribeCall(gen, call.id);

        $('callOverlay').classList.add('show');
        mostrarLlamando(nombre);
        toast(`Llamando a ${nombre}…`, 'success');

        iniciarTimeoutLlamada(gen, call.id);

        logLlamada('iniciada (' + tipo + ')', call.id);

    } catch (e) {
        avisoLlamada('no se pudo iniciar', null, e);

        toast('No se pudo iniciar la llamada: ' + textoErrorLlamada(e), 'error');

        await finalizarLlamadaLocal();

    } finally {
        llamadaIniciando = false;
    }
}

// ================================================================
// FECHAS SUPABASE
// ================================================================

function parsearFechaSupabase(iso) {
    if (!iso) return null;

    if (iso instanceof Date) return iso;

    const s = String(iso);

    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
        return new Date(s + 'Z');
    }

    return new Date(s);
}

// ================================================================
// LLAMADA ENTRANTE
// ================================================================

function cerrarOverlayEntrante() {
    clearTimeout(ringTimer);
    ringTimer = null;

    if (ringChannel) {
        try { db.removeChannel(ringChannel); }
        catch (e) { avisoLlamada('quitar canal de timbre', null, e); }
        ringChannel = null;
    }

    incomingId = null;

    const ov = $('incomingOverlay');
    if (ov) ov.classList.remove('show');
}

async function incoming(data) {
    if (!user || !data || !data.id || data.creador_id === user.id) return;

    if (data.estado && data.estado !== 'ringing') return;

    const fecha = parsearFechaSupabase(data.created_at);

    if (fecha && Date.now() - fecha.getTime() > LLAMADA_VIGENCIA_MS) return;

    if (call.active || call.id || incomingId || llamadaAceptando || llamadaIniciando) {
        if (incomingId !== data.id) {
            await terminarLlamadaServidor(data.id, { motivo: 'ocupado' });
        }
        return;
    }

    const id = data.id;

    incomingId = id;

    let p = { nombre: 'Usuario', avatar_url: null };

    try {
        p = await profile(data.creador_id);
    } catch (e) {
        avisoLlamada('perfil del llamante', id, e);
    }

    if (incomingId !== id) return;

    $('incomingName').textContent = (p && p.nombre) || 'Usuario';

    const inicial = esc(((p && p.nombre) || 'U').charAt(0).toUpperCase());

    const contenidoAvatar = p && p.avatar_url
        ? `<img src="${esc(p.avatar_url)}" alt="">`
        : inicial;

    $('incomingAvatar').innerHTML = contenidoAvatar;

    const halo = $('incomingHalo');
    if (halo) halo.innerHTML = contenidoAvatar;

    $('incomingOverlay').classList.add('show');

    toast(((p && p.nombre) || 'Alguien') + ' te está llamando…', 'success');

    ringChannel = db.channel('ring-' + id)
        .on(
            'postgres_changes',
            {
                event: 'UPDATE',
                schema: 'public',
                table: 'llamadas',
                filter: 'id=eq.' + id
            },
            p2 => {
                if (incomingId === id && p2.new && p2.new.estado !== 'ringing') {
                    cerrarOverlayEntrante();
                    toast('La llamada ya no está disponible.', 'warning');
                }
            }
        )
        .subscribe();

    ringTimer = setTimeout(async () => {
        ringTimer = null;

        if (incomingId !== id) return;

        cerrarOverlayEntrante();

        await terminarLlamadaServidor(id);

    }, LLAMADA_TIMEOUT_MS);
}

// ================================================================
// ACEPTAR LLAMADA
// ================================================================

async function acceptCall() {
    if (!incomingId || llamadaAceptando) return;

    if (call.active || call.id || llamadaIniciando) {
        toast('Ya estás en una llamada.', 'warning');
        return;
    }

    const id = incomingId;

    if (!window.__livekitReady) {
        toast('Las llamadas no están disponibles en este dispositivo. No se puede aceptar.', 'error');
        cerrarOverlayEntrante();
        await terminarLlamadaServidor(id, { motivo: 'fallida' });
        return;
    }

    llamadaAceptando = true;

    const gen = nuevaGeneracion();

    try {
        const d = await llamadaFetch(
            `/api/llamadas/${encodeURIComponent(id)}/aceptar`,
            {}
        );

        if (!esVigente(gen)) {
            await terminarLlamadaServidor(id);
            return;
        }

        cerrarOverlayEntrante();

        call.id = d.llamadaId || id;
        call.roomName = d.roomName;
        call.tipo = d.tipo || 'video';
        call.initiator = false;

        subscribeCall(gen, call.id);

        $('callOverlay').classList.add('show');
        $('callInfo').textContent = 'Conectando…';

        const ok = await conectarYPublicar(gen, d.url, d.token, call.tipo);

        if (ok && esVigente(gen, call.id)) mostrarEnCurso();

        logLlamada('aceptada (' + call.tipo + ')', call.id);

    } catch (e) {
        avisoLlamada('error al aceptar', id, e);

        toast(textoErrorLlamada(e), 'error');

        cerrarOverlayEntrante();

        await terminarLlamadaServidor(id);
        await finalizarLlamadaLocal();

    } finally {
        llamadaAceptando = false;
    }
}

// ================================================================
// RECHAZAR LLAMADA
// ================================================================

async function rejectCall() {
    const id = incomingId;

    if (!id) return;

    cerrarOverlayEntrante();

    await terminarLlamadaServidor(id, { motivo: 'rechazada' });

    toast('Llamada rechazada.', 'warning');
}

// ================================================================
// COLGAR
// ================================================================

async function hangup() {
    const id = call.id;

    if (id) await terminarLlamadaServidor(id);

    toast('Llamada finalizada.', 'warning');

    await finalizarLlamadaLocal();
}

// ================================================================
// LIMPIEZA CENTRAL (idempotente)
// Invalida la generación actual: todo callback pendiente queda sin efecto.
// No llama al servidor; quien cierra decide si termina la llamada.
// ================================================================

async function finalizarLlamadaLocal() {
    nuevaGeneracion();

    const idPrevio = call.id;
    const room = call.room;
    const audioT = call.audio;
    const videoT = call.video;
    const screenT = call.screen;

    clearTimeout(llamadaTimeoutTimer);
    llamadaTimeoutTimer = null;

    cancelarReconexion();

    clearTimeout(ringTimer);
    ringTimer = null;

    if (ringChannel) {
        try { db.removeChannel(ringChannel); }
        catch (e) { avisoLlamada('quitar canal de timbre', idPrevio, e); }
        ringChannel = null;
    }

    incomingId = null;

    if (callChannel) {
        try { db.removeChannel(callChannel); }
        catch (e) { avisoLlamada('quitar canal de llamada', idPrevio, e); }
        callChannel = null;
    }

    llamadaConectando = false;
    llamadaAceptando = false;
    llamadaIniciando = false;

    call.room = null;
    call.id = null;
    call.active = false;
    call.audio = null;
    call.video = null;
    call.screen = null;
    call.roomName = null;
    call.initiator = false;
    call.noiseCancellation = true;

    /* Primero despublica y desconecta; después detiene lo que quede. */
    await desconectarRoomSeguro(room);

    detenerTracks([audioT, videoT, screenT]);

    ['localVideo', 'remoteVideo'].forEach(idVideo => {
        const v = $(idVideo);
        if (v) v.srcObject = null;
    });

    document.querySelectorAll('audio[data-lk="1"]').forEach(el => {
        try {
            el.pause();
            el.srcObject = null;
            el.remove();
        } catch (e) {
            avisoLlamada('quitar audio remoto', idPrevio, e);
        }
    });

    const overlay = $('callOverlay');
    if (overlay) overlay.classList.remove('show');

    restaurarControlesLlamada();

    if (room || audioT || videoT || screenT || idPrevio) {
        logLlamada('recursos liberados', idPrevio);
    }
}

async function cleanupCall() {
    await finalizarLlamadaLocal();
}

// ================================================================
// MICRÓFONO
// ================================================================

async function toggleMic() {
    if (!call.audio) return;

    call.audio.enabled = !call.audio.enabled;

    $('toggleMic').innerHTML = call.audio.enabled
        ? ctrlHTML(ICO_LLAM.mic, 'Micrófono')
        : ctrlHTML(ICO_LLAM.micOff, 'Silenciado');
}

// ================================================================
// CÁMARA
// ================================================================

async function toggleCam() {
    if (!call.video) return;

    call.video.enabled = !call.video.enabled;

    $('toggleCam').innerHTML = call.video.enabled
        ? ctrlHTML(ICO_LLAM.cam, 'Cámara')
        : ctrlHTML(ICO_LLAM.camOff, 'Sin cámara');
}

// ================================================================
// ENLACE DE BOTONES
// ================================================================

function enlazarBotonesLlamada() {
    const bind = (id, fn) => {
        const el = $(id);
        if (el) el.onclick = fn;
    };

    bind('videoCall', () => startCall('video'));
    bind('audioCall', () => startCall('audio'));

    bind('hangup', hangup);

    bind('toggleMic', toggleMic);
    bind('toggleCam', toggleCam);
    bind('toggleScreen', toggleScreen);

    bind('toggleNoise', toggleNoiseCancellation);
    bind('toggleMessage', enviarMensajeDuranteLlamada);
    bind('toggleParticipants', anadirParticipantesLlamada);

    bind('acceptCall', acceptCall);
    bind('rejectCall', rejectCall);

    instalarControlesExtrasLlamada();
}

// ================================================================
// INTEGRACIÓN CON EL ECOSISTEMA CSARIEL'S
// ================================================================

window.startCall = startCall;
window.acceptCall = acceptCall;

window.endCall = finalizarLlamadaLocal;
window.cancelCall = finalizarLlamadaLocal;

window.incoming = incoming;

window.enlazarBotonesLlamada = enlazarBotonesLlamada;

window.toggleScreen = toggleScreen;
window.toggleNoiseCancellation = toggleNoiseCancellation;

window.enviarMensajeDuranteLlamada = enviarMensajeDuranteLlamada;
window.anadirParticipantesLlamada = anadirParticipantesLlamada;

window.abrirSelectorParticipantesLlamada =
    window.abrirSelectorParticipantesLlamada || null;

window.llamadaCsariels = {
    get activa() { return call.active; },
    get id() { return call.id; },
    get tipo() { return call.tipo; },
    get cancelacionRuido() { return call.noiseCancellation; },

    get participantes() {
        if (!call.room || !call.room.remoteParticipants) return [];

        return Array.from(call.room.remoteParticipants.values()).map(p => ({
            identity: p.identity,
            name: p.name || ''
        }));
    },

    compartirPantalla: toggleScreen,
    enviarMensaje: enviarMensajeDuranteLlamada,
    anadirParticipantes: anadirParticipantesLlamada,
    cancelarRuido: toggleNoiseCancellation
};