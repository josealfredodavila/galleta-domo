/* ================================================================
   routes/ai-studio.js — ESTUDIO IA: IMAGEN Y VOZ (v1.0)
   ================================================================
   Montado en /api/ai (URLs sin cambio):
     POST /api/ai/editar-imagen   OpenAI gpt-image-1
     POST /api/ai/tts             OpenAI tts-1

   Cada función tiene su propio contador mensual (ver ia-cuota.js).
   Movido desde ai-chat.js. Las respuestas no cambian, salvo que
   ahora /tts también tiene cuota y /editar-imagen falla cerrada.
================================================================ */

'use strict';

const express = require('express');
const router = express.Router();
const axios = require('axios');
const FormData = require('form-data');
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');

const supabaseAdmin = require('../lib/supabase-admin');
const { verificarCuota, contarUsosTts, contarEdicionesImagen } = require('../services/ia-cuota');

/* ================================================================
   CONFIGURACIÓN
================================================================ */

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const R2_BUCKET = process.env.R2_BUCKET || 'csariels-media';
const R2_PUBLIC_URL = (process.env.R2_PUBLIC_URL || '').replace(/\/$/, '');

const VOCES_VALIDAS = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];
const TTS_MAX_CARACTERES = 4000;
const PROMPT_EDICION_MAX = 1000;

const s3 = new S3Client({
    region: 'auto',
    endpoint: process.env.R2_ENDPOINT,
    credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
    }
});

/* ================================================================
   AUTENTICACIÓN
================================================================ */

async function autenticar(req, res, next) {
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
        console.error('❌ Error autenticando estudio IA:', error.message);
        return res.status(500).json({ success: false, error: 'Error de autenticación' });
    }
}

/* ================================================================
   HELPERS
================================================================ */

function respuestaLimite(res, cuota, nombreFuncion) {
    return res.status(429).json({
        success: false,
        error: 'limite_ia_alcanzado',
        mensaje: `Llegaste a tu límite de ${cuota.limite} ${nombreFuncion} este mes.`,
        limite: cuota.limite,
        usadas: cuota.usadas,
        disponibles: 0
    });
}

function respuestaCuotaNoDisponible(res, error) {
    console.error('❌ Cuota IA no disponible:', error.message);
    return res.status(503).json({
        success: false,
        error: 'No pudimos verificar tu cuota. Intenta de nuevo.'
    });
}

async function registrarJob({ usuarioId, tipo, prompt, urlOrigen, urlResultado }) {
    try {
        const { error } = await supabaseAdmin.from('ai_jobs').insert({
            usuario_id: usuarioId,
            tipo,
            prompt,
            url_origen: urlOrigen,
            url_resultado: urlResultado
        });
        if (error) console.warn('⚠️ No se registró job de IA:', error.message);
    } catch (e) {
        console.warn('⚠️ No se registró job de IA:', e.message);
    }
}

/* ================================================================
   POST /editar-imagen (OpenAI gpt-image-1)
   Cuota: imágenes, 3 gratis / 50 Pro al mes.
================================================================ */

router.post('/editar-imagen', autenticar, async (req, res) => {
    const inicio = Date.now();

    try {
        if (!OPENAI_API_KEY) {
            return res.status(500).json({ success: false, error: 'OpenAI no configurado en el servidor.' });
        }
        if (!R2_PUBLIC_URL) {
            return res.status(500).json({ success: false, error: 'R2 no configurado en el servidor.' });
        }

        const { imagen_url, prompt } = req.body || {};

        if (!imagen_url || typeof imagen_url !== 'string') {
            return res.status(400).json({ success: false, error: 'Falta imagen_url.' });
        }
        if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 3) {
            return res.status(400).json({ success: false, error: 'El prompt debe tener al menos 3 caracteres.' });
        }
        if (prompt.length > PROMPT_EDICION_MAX) {
            return res.status(400).json({ success: false, error: `El prompt no puede exceder ${PROMPT_EDICION_MAX} caracteres.` });
        }

        let cuota;
        try {
            cuota = await verificarCuota({
                usuarioId: req.user.id,
                contarUsos: () => contarEdicionesImagen(req.user.id)
            });
        } catch (error) {
            return respuestaCuotaNoDisponible(res, error);
        }

        if (!cuota.permitido) return respuestaLimite(res, cuota, 'ediciones IA');

        let bufferOriginal;
        try {
            const imgResp = await axios.get(imagen_url, {
                responseType: 'arraybuffer',
                timeout: 30000,
                maxContentLength: 20 * 1024 * 1024
            });
            bufferOriginal = Buffer.from(imgResp.data);
        } catch (e) {
            console.error('❌ No se pudo descargar la imagen original:', e.message);
            return res.status(400).json({ success: false, error: 'No se pudo descargar la imagen original.' });
        }

        const formData = new FormData();
        formData.append('model', 'gpt-image-1');
        formData.append('image', bufferOriginal, { filename: 'original.png', contentType: 'image/png' });
        formData.append('prompt', prompt.trim());
        formData.append('n', '1');
        formData.append('size', '1024x1024');

        let respuestaOpenAI;
        try {
            respuestaOpenAI = await axios.post(
                'https://api.openai.com/v1/images/edits',
                formData,
                {
                    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, ...formData.getHeaders() },
                    timeout: 60000,
                    maxContentLength: 50 * 1024 * 1024
                }
            );
        } catch (e) {
            const detalle = e.response && e.response.data ? JSON.stringify(e.response.data) : e.message;
            console.error('❌ Error OpenAI editar-imagen:', detalle);
            return res.status(502).json({ success: false, error: 'OpenAI no pudo procesar la imagen. Intenta con otro prompt.' });
        }

        const primer = respuestaOpenAI.data && respuestaOpenAI.data.data && respuestaOpenAI.data.data[0];
        if (!primer || !primer.b64_json) {
            return res.status(502).json({ success: false, error: 'OpenAI no devolvió una imagen válida.' });
        }

        const bufferResultado = Buffer.from(primer.b64_json, 'base64');
        const nombreArchivo = `ia/imagenes/${req.user.id}/${Date.now()}.png`;

        try {
            await s3.send(new PutObjectCommand({
                Bucket: R2_BUCKET,
                Key: nombreArchivo,
                Body: bufferResultado,
                ContentType: 'image/png',
                CacheControl: 'public, max-age=3600'
            }));
        } catch (e) {
            console.error('❌ Error subiendo a R2:', e.message);
            return res.status(500).json({ success: false, error: 'No se pudo guardar el resultado.' });
        }

        const urlFinal = `${R2_PUBLIC_URL}/${nombreArchivo}`;

        await registrarJob({
            usuarioId: req.user.id,
            tipo: 'editar_imagen',
            prompt: prompt.trim(),
            urlOrigen: imagen_url,
            urlResultado: urlFinal
        });

        console.log('✅ Imagen editada:', { ms: Date.now() - inicio });

        return res.json({
            success: true,
            url: urlFinal,
            cuota_restante: Math.max(0, cuota.disponibles - 1)
        });

    } catch (error) {
        console.error('❌ Error /editar-imagen:', error.message);
        return res.status(500).json({ success: false, error: 'Error al editar la imagen.' });
    }
});

/* ================================================================
   POST /tts (OpenAI tts-1)
   Cuota: voz, 3 gratis / 50 Pro al mes (contador propio).
================================================================ */

router.post('/tts', autenticar, async (req, res) => {
    const inicio = Date.now();

    try {
        if (!OPENAI_API_KEY) {
            return res.status(500).json({ success: false, error: 'OpenAI no configurado en el servidor.' });
        }
        if (!R2_PUBLIC_URL) {
            return res.status(500).json({ success: false, error: 'R2 no configurado en el servidor.' });
        }

        const { texto, voz = 'alloy' } = req.body || {};

        if (!texto || typeof texto !== 'string' || !texto.trim()) {
            return res.status(400).json({ success: false, error: 'Falta el texto.' });
        }
        if (texto.length > TTS_MAX_CARACTERES) {
            return res.status(400).json({ success: false, error: `El texto no puede exceder ${TTS_MAX_CARACTERES} caracteres.` });
        }
        if (!VOCES_VALIDAS.includes(voz)) {
            return res.status(400).json({ success: false, error: 'Voz no válida.' });
        }

        let cuota;
        try {
            cuota = await verificarCuota({
                usuarioId: req.user.id,
                contarUsos: () => contarUsosTts(req.user.id)
            });
        } catch (error) {
            return respuestaCuotaNoDisponible(res, error);
        }

        if (!cuota.permitido) return respuestaLimite(res, cuota, 'audios generados');

        let respuestaAudio;
        try {
            respuestaAudio = await axios.post(
                'https://api.openai.com/v1/audio/speech',
                {
                    model: 'tts-1',
                    input: texto.trim(),
                    voice: voz,
                    response_format: 'mp3'
                },
                {
                    headers: {
                        Authorization: `Bearer ${OPENAI_API_KEY}`,
                        'Content-Type': 'application/json'
                    },
                    responseType: 'arraybuffer',
                    timeout: 60000,
                    maxContentLength: 20 * 1024 * 1024
                }
            );
        } catch (e) {
            const detalle = e.response && e.response.data
                ? Buffer.from(e.response.data).toString('utf8').slice(0, 200)
                : e.message;
            console.error('❌ Error OpenAI TTS:', detalle);
            return res.status(502).json({ success: false, error: 'OpenAI no pudo generar la voz.' });
        }

        const bufferAudio = Buffer.from(respuestaAudio.data);
        const nombreArchivo = `ia/voces/${req.user.id}/${Date.now()}.mp3`;

        try {
            await s3.send(new PutObjectCommand({
                Bucket: R2_BUCKET,
                Key: nombreArchivo,
                Body: bufferAudio,
                ContentType: 'audio/mpeg',
                CacheControl: 'public, max-age=3600'
            }));
        } catch (e) {
            console.error('❌ Error subiendo audio a R2:', e.message);
            return res.status(500).json({ success: false, error: 'No se pudo guardar el audio.' });
        }

        const urlFinal = `${R2_PUBLIC_URL}/${nombreArchivo}`;

        await registrarJob({
            usuarioId: req.user.id,
            tipo: 'tts',
            prompt: texto.trim().slice(0, 500),
            urlOrigen: null,
            urlResultado: urlFinal
        });

        console.log('✅ Voz generada:', { ms: Date.now() - inicio });

        return res.json({
            success: true,
            url: urlFinal,
            cuota_restante: Math.max(0, cuota.disponibles - 1)
        });

    } catch (error) {
        console.error('❌ Error /tts:', error.message);
        return res.status(500).json({ success: false, error: 'Error al generar la voz.' });
    }
});

module.exports = router;