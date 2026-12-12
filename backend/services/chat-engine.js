/* ================================================================
   services/chat-engine.js — MOTOR COMPARTIDO DE PERSONAJES (v1.0)
   ================================================================
   Lógica común de Capitán Maíz y Rey Itlasuhua: autenticación,
   cuota (planGuard), intención y búsqueda web, memoria, historial,
   llamada a Groq con reintento, limpieza, recorte y guardado.

   Cada personaje aporta su configuración en services/personajes/.
   Marquinhos NO usa este motor (ver services/marquinhos-core.js).

   Cambios respecto a las versiones previas de cada ruta:
   - Reintento automático si el modelo se queda sin espacio.
   - Recorte con cierre de oración (como Itlasuhua; Maíz cortaba
     en espacio con puntos suspensivos).
   - Mismas respuestas JSON y mismos códigos de error.
================================================================ */

'use strict';

const axios = require('axios');

const supabaseAdmin = require('../lib/supabase-admin');
const planGuard = require('./plan-guard');
const { detectarIntencion } = require('./detector-intencion');

/* ================================================================
   CONFIGURACIÓN GLOBAL
================================================================ */

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const GROQ_TIMEOUT_MS = 30000;

const MAX_CARACTERES_MENSAJE = 4000;
const MAX_CARACTERES_ITEM_HISTORIAL = 4000;
const MAX_CARACTERES_MEMORIA = 4000;

/* ================================================================
   AUTENTICACIÓN
================================================================ */

async function autenticarSesion(req, res, next) {
    try {
        const auth = req.headers.authorization || '';

        if (!auth.startsWith('Bearer ')) {
            return res.status(401).json({ success: false, error: 'No autenticado' });
        }

        const token = auth.slice(7).trim();

        if (!token) {
            return res.status(401).json({ success: false, error: 'Token no proporcionado' });
        }

        const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

        if (error || !user) {
            return res.status(401).json({ success: false, error: 'Sesión inválida o expirada' });
        }

        req.user = user;
        return next();
    } catch (error) {
        console.error('❌ Error autenticando sesión de personaje:', error.message);
        return res.status(500).json({ success: false, error: 'Error de autenticación' });
    }
}

/* ================================================================
   HELPERS DE TEXTO E HISTORIAL
================================================================ */

function limpiarHistorial(history, maximo) {
    if (!Array.isArray(history)) return [];

    return history
        .filter(item =>
            item &&
            typeof item === 'object' &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.content === 'string' &&
            item.content.trim()
        )
        .slice(-maximo)
        .map(item => ({
            role: item.role,
            content: item.content.trim().slice(0, MAX_CARACTERES_ITEM_HISTORIAL)
        }));
}

function limpiarFormato(texto) {
    if (typeof texto !== 'string') return '';

    let t = texto.trim();
    t = t.replace(/```[\s\S]*?```/g, '');
    t = t.replace(/^\s{0,3}#{1,6}\s*/gm, '');
    t = t.replace(/\*\*\*(.*?)\*\*\*/g, '$1');
    t = t.replace(/\*\*(.*?)\*\*/g, '$1');
    t = t.replace(/\*(.*?)\*/g, '$1');
    t = t.replace(/___(.*?)___/g, '$1');
    t = t.replace(/__(.*?)__/g, '$1');
    t = t.replace(/`([^`]+)`/g, '$1');
    t = t.replace(/^\s{0,3}[-*+]\s+/gm, '');
    t = t.replace(/^\s{0,3}>\s?/gm, '');
    t = t.replace(/^\s{0,3}[-*_]{3,}\s*$/gm, '');
    t = t.replace(/^\s*\|.*\|\s*$/gm, '');
    t = t.replace(/\|/g, ' ');
    t = t.replace(/[ \t]{2,}/g, ' ');
    t = t.replace(/\r?\n{3,}/g, '\n\n');

    return t.trim();
}

/* Corta en el último cierre de oración; si no hay, en la última palabra. */
function recortarRespuesta(texto, maximo) {
    if (typeof texto !== 'string') return '';
    if (texto.length <= maximo) return texto;

    const recorte = texto.slice(0, maximo);
    const ultimoCierre = Math.max(
        recorte.lastIndexOf('.'),
        recorte.lastIndexOf('?'),
        recorte.lastIndexOf('!')
    );

    if (ultimoCierre > maximo * 0.6) {
        return recorte.slice(0, ultimoCierre + 1).trim();
    }

    const ultimoEspacio = recorte.lastIndexOf(' ');

    if (ultimoEspacio > maximo * 0.6) {
        return recorte.slice(0, ultimoEspacio).trim() + '...';
    }

    return recorte.trim() + '...';
}

function construirContextoDinamico(config, userName, page) {
    const fecha = new Date().toLocaleString('es-MX', {
        timeZone: 'America/Mexico_City',
        dateStyle: 'full',
        timeStyle: 'short'
    });

    let t = `Fecha y hora actual (México): ${fecha}. `;
    if (userName) t += `El ${config.rotuloUsuario} se llama ${userName}. `;
    if (page) t += `Está navegando en ${page}.`;

    return t.trim();
}

/* ================================================================
   PERSISTENCIA
================================================================ */

async function cargarHistorial(tabla, usuarioId, maximo) {
    try {
        const { data, error } = await supabaseAdmin
            .from(tabla)
            .select('transcripcion, respuesta, created_at')
            .eq('usuario_id', usuarioId)
            .order('created_at', { ascending: false })
            .limit(maximo);

        if (error || !Array.isArray(data)) return [];

        const historial = [];

        data.reverse().forEach(row => {
            if (row.transcripcion && row.transcripcion !== '(texto)' && row.transcripcion !== '(sin texto)') {
                historial.push({ role: 'user', content: row.transcripcion });
            }
            if (row.respuesta) {
                historial.push({ role: 'assistant', content: row.respuesta });
            }
        });

        return historial.slice(-maximo);
    } catch (e) {
        return [];
    }
}

function guardarMensaje(config, usuarioId, transcripcion, respuesta, origen) {
    const fila = {
        usuario_id: usuarioId,
        transcripcion: transcripcion || '(sin texto)',
        respuesta,
        origen,
        ...config.extrasGuardado
    };

    supabaseAdmin
        .from(config.tabla)
        .insert(fila)
        .then(({ error }) => {
            if (error) console.warn(`⚠️ No se guardó en ${config.tabla}:`, error.message);
        })
        .catch(e => console.warn(`⚠️ No se guardó en ${config.tabla}:`, e.message));
}

/* ================================================================
   MODELO (Groq) CON REINTENTO
   Si el modelo se queda sin espacio (finish_reason = 'length') o
   devuelve vacío, se reintenta una vez con más presupuesto.
================================================================ */

async function llamarGroq(config, mensajes, maxTokens) {
    return axios.post(
        GROQ_ENDPOINT,
        {
            model: GROQ_MODEL,
            messages: mensajes,
            max_tokens: maxTokens,
            temperature: config.temperatura,
            reasoning_effort: 'low',
            stream: false
        },
        {
            headers: {
                Authorization: `Bearer ${GROQ_API_KEY}`,
                Accept: 'application/json',
                'Content-Type': 'application/json'
            },
            timeout: GROQ_TIMEOUT_MS,
            validateStatus: () => true
        }
    );
}

function extraerChoice(resp) {
    return resp && resp.data && resp.data.choices ? resp.data.choices[0] : null;
}

async function obtenerRespuestaModelo(config, mensajes) {
    const primera = await llamarGroq(config, mensajes, config.maxTokens);

    if (primera.status < 200 || primera.status >= 300) {
        console.error(`❌ Groq error ${config.nombre}:`, { status: primera.status, data: primera.data });
        const mensaje = primera.data && primera.data.error && primera.data.error.message;
        return { ok: false, error: mensaje || config.mensajesError.groqFallo };
    }

    const choice = extraerChoice(primera);
    let contenido = (choice && choice.message && choice.message.content) || '';

    if ((choice && choice.finish_reason === 'length') || !contenido.trim()) {
        console.warn(`⚠️ ${config.nombre}: respuesta incompleta, reintento. finish_reason:`,
            choice && choice.finish_reason);

        const reintento = await llamarGroq(config, mensajes, config.maxTokensReintento);

        if (reintento.status >= 200 && reintento.status < 300) {
            const choiceR = extraerChoice(reintento);
            const contenidoR = (choiceR && choiceR.message && choiceR.message.content) || '';
            if (contenidoR.trim()) {
                return { ok: true, contenido: contenidoR };
            }
        }
    }

    if (!contenido.trim()) {
        return { ok: false, error: config.mensajesError.respuestaVacia };
    }

    return { ok: true, contenido };
}

/* ================================================================
   ERRORES
================================================================ */

function responderError(res, error, config, inicio) {
    console.error(`❌ Error en ${config.id}:`, {
        name: error.name,
        message: error.message,
        code: error.code,
        duration: Date.now() - inicio
    });

    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
        return res.status(504).json({ success: false, error: config.mensajesError.tardo });
    }

    if (['ENOTFOUND', 'ECONNRESET', 'ECONNREFUSED'].includes(error.code)) {
        return res.status(502).json({ success: false, error: config.mensajesError.noConecta });
    }

    return res.status(500).json({ success: false, error: 'Error procesando el mensaje.' });
}

/* ================================================================
   MANEJADOR DE CHAT
   Recibe la configuración del personaje y devuelve el handler de
   Express. La respuesta JSON es la misma que tenían las rutas.
================================================================ */

function crearHandler(config) {
    return async function manejarChat(req, res) {
        const inicio = Date.now();

        try {
            if (!GROQ_API_KEY) {
                return res.status(500).json({ success: false, error: config.mensajesError.noConfigurado });
            }

            const body = req.body || {};
            const { message, history = [], page = null, user_name = null, memoria = '' } = body;

            if (typeof message !== 'string' || !message.trim()) {
                return res.status(400).json({ success: false, error: 'Mensaje vacío o inválido.' });
            }

            const usuarioId = req.user.id;
            const mensajeLimpio = message.trim().slice(0, MAX_CARACTERES_MENSAJE);

            /* CUOTA */
            const permiso = await planGuard.consumirMensaje({
                usuarioId,
                personaje: config.personaje
            });

            if (!permiso.permitido) {
                const texto = config.mensajesPlan[permiso.motivo] || config.mensajesPlan.default;
                return res.status(200).json({
                    success: true,
                    reply: texto,
                    limitado: true,
                    motivo: permiso.motivo,
                    plan: permiso.plan || null
                });
            }

            /* BÚSQUEDA WEB */
            const intencion = detectarIntencion(mensajeLimpio);
            let contextoWeb = null;

            if (intencion.tipo !== 'ninguna') {
                try {
                    const busqueda = await planGuard.buscarEnTiempoReal({
                        usuarioId,
                        personaje: config.personaje,
                        consulta: mensajeLimpio,
                        tipo: config.tipoBusqueda,
                        presupuestoMs: config.presupuestoBusquedaMs
                    });
                    contextoWeb = busqueda.contexto;
                } catch (e) {
                    console.warn(`[${config.id}] Error en búsqueda web:`, e.message);
                    contextoWeb = null;
                }
            }

            /* MEMORIA (solo si el personaje la usa) */
            const memoriaLimpia = config.usaMemoria && typeof memoria === 'string'
                ? memoria.trim().slice(0, MAX_CARACTERES_MEMORIA)
                : '';

            /* HISTORIAL: el del cliente o, si no envía, el de la base */
            let historial = limpiarHistorial(history, config.historialMax);

            if (historial.length === 0) {
                historial = await cargarHistorial(config.tabla, usuarioId, config.historialMax);
            }

            const ultimo = historial[historial.length - 1];
            if (ultimo && ultimo.role === 'user' && ultimo.content.trim() === mensajeLimpio) {
                historial = historial.slice(0, -1);
            }

            /* MENSAJES */
            const mensajes = [
                { role: 'system', content: config.systemPrompt },
                { role: 'system', content: construirContextoDinamico(config, user_name, page) }
            ];

            if (memoriaLimpia) {
                mensajes.push({ role: 'system', content: memoriaLimpia });
            }

            if (contextoWeb) {
                mensajes.push({
                    role: 'system',
                    content: `[CONTEXTO ACTUAL DE INTERNET]\n${contextoWeb}`
                });
            } else if (config.avisoSinDatos && intencion.tipo !== 'ninguna') {
                mensajes.push({ role: 'system', content: config.avisoSinDatos });
            }

            mensajes.push(...historial);
            mensajes.push({ role: 'user', content: mensajeLimpio });

            /* MODELO */
            const modelo = await obtenerRespuestaModelo(config, mensajes);

            if (!modelo.ok) {
                return res.status(502).json({ success: false, error: modelo.error });
            }

            let respuestaTexto = limpiarFormato(modelo.contenido);

            if (!respuestaTexto) {
                return res.status(502).json({ success: false, error: config.mensajesError.generoVacia });
            }

            respuestaTexto = recortarRespuesta(respuestaTexto, config.maxCaracteres);

            /* GUARDADO Y RESPUESTA */
            const origen = body.modo === 'texto' ? 'texto' : 'voice_chat';
            guardarMensaje(config, usuarioId, mensajeLimpio, respuestaTexto, origen);

            console.log(`✅ ${config.nombre} respondió:`, {
                ms: Date.now() - inicio,
                chars: respuestaTexto.length,
                memoria: memoriaLimpia ? 'sí' : 'no',
                modo: origen,
                busqueda: intencion.tipo !== 'ninguna'
                    ? (contextoWeb ? 'con_contexto' : 'sin_resultado')
                    : 'no_necesaria'
            });

            return res.status(200).json({
                success: true,
                reply: respuestaTexto,
                plan: permiso.plan || null,
                restantes: permiso.restantes ?? null,
                busqueda: intencion.tipo !== 'ninguna'
                    ? (contextoWeb ? 'ok' : 'sin_resultado')
                    : 'no_necesaria'
            });

        } catch (error) {
            return responderError(res, error, config, inicio);
        }
    };
}

module.exports = {
    autenticarSesion,
    crearHandler,
    limpiarFormato,
    recortarRespuesta
};