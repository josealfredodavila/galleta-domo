// ================================================================
// ROUTES/MEDIA.JS — Sariel's Ecosystem
// Subida centralizada con moderación, deduplicación por SHA-256,
// cuota de almacenamiento por plan y marca de agua visual en el muro.
// ================================================================
// v3.0 (notas de voz con cuota):
//   - Destino "chat-audio": notas de voz del chat, privadas en Supabase
//     Storage, con la misma cuota y reserva que los adjuntos.
//   - Tipo "audio" aceptado solo en el destino chat-audio (y rechazado
//     en los demás). Límite: 50 MB.
//   - Las notas de voz no pasan por moderación de imagen/video (no hay
//     servicio de audio); el resto del flujo es igual.
//   - extensionSegura ignora parámetros del MIME (p. ej. ";codecs=opus").
//   - Próximo paso: el cliente debe subir las notas por este endpoint, y
//     después se restringe la subida directa a chat-audio en Storage.
// v2.9: reserva de cuota en memoria por usuario.
// v2.8: /liberar en paralelo, falla cerrada.
// v2.7: límites de subida (tamaño de petición, 20 por minuto, 2 concurrentes).
// v2.6: POST /chat/urls (firma por lote).
// v2.5: migración de audios en /admin/adjuntos-r2.
// v2.4: adjuntos privados del chat en Supabase Storage.
// v2.3: marca de agua y deduplicación del muro.
// ================================================================

'use strict';

const express = require('express');
const multer = require('multer');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const { createHash } = require('node:crypto');

const {
    S3Client,
    PutObjectCommand,
    DeleteObjectCommand,
    HeadObjectCommand,
    GetObjectCommand
} = require('@aws-sdk/client-s3');

const { verificarToken } = require('../middleware/auth');
const { supabaseAdmin } = require('../config/supabase');
const { moderarImagen } = require('../services/moderacion/moderarImagen');
const { moderarVideo } = require('../services/moderacion/moderarVideo');

let sharp = null;
try {
    sharp = require('sharp');
} catch (e) {
    console.error('❌ [media] Falta la dependencia "sharp". Ejecuta: npm install sharp');
}

const router = express.Router();

// ================================================================
// R2 — CONFIGURACIÓN
// ================================================================

const R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID;
const R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const R2_BUCKET = process.env.R2_BUCKET || 'csariels-media';
const R2_PUBLIC_URL = (process.env.R2_PUBLIC_URL || '').replace(/\/$/, '');
const R2_ENDPOINT = process.env.R2_ENDPOINT || (R2_ACCOUNT_ID ? `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : '');

let r2Client = null;
if (R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_ENDPOINT) {
    r2Client = new S3Client({
        region: 'auto',
        endpoint: R2_ENDPOINT,
        credentials: {
            accessKeyId: R2_ACCESS_KEY_ID,
            secretAccessKey: R2_SECRET_ACCESS_KEY
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED'
    });
    console.log('✅ [media] Cliente R2 configurado');
    console.log('🔍 [media] R2 bucket:', R2_BUCKET);
    console.log('🔍 [media] R2 public URL:', R2_PUBLIC_URL || '(vacío)');
} else {
    console.error('❌ [media] R2 no configurado. Revisa R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY.');
    console.error('  R2_ACCOUNT_ID:', R2_ACCOUNT_ID ? 'definido' : 'FALTA');
    console.error('  R2_ACCESS_KEY_ID:', R2_ACCESS_KEY_ID ? 'definido' : 'FALTA');
    console.error('  R2_SECRET_ACCESS_KEY:', R2_SECRET_ACCESS_KEY ? 'definido' : 'FALTA');
    console.error('  R2_ENDPOINT:', R2_ENDPOINT || 'FALTA');
}

if (!R2_PUBLIC_URL) {
    console.error('❌ [media] R2_PUBLIC_URL no configurado. Las URLs públicas fallarán.');
}

// ================================================================
// CONFIGURACIÓN
// ================================================================

const LIMITE_IMAGEN_MB = 5;
const LIMITE_VIDEO_MB = 100;
const LIMITE_AVATAR_MB = 5;
const LIMITE_CHAT_VIDEO_MB = 50;
const LIMITE_NOTA_VOZ_MB = 50;

const DESTINOS = {
    'muro-imagenes': { tipo: 'imagen', limiteMB: LIMITE_IMAGEN_MB },
    'muro-videos': { tipo: 'auto', limiteMBImagen: LIMITE_IMAGEN_MB, limiteMBVideo: LIMITE_VIDEO_MB },
    'grupos-publicaciones': { tipo: 'auto', limiteMBImagen: LIMITE_IMAGEN_MB, limiteMBVideo: LIMITE_VIDEO_MB },
    'videos': { tipo: 'auto', limiteMBImagen: LIMITE_IMAGEN_MB, limiteMBVideo: LIMITE_VIDEO_MB },
    'sariels-avatars': { tipo: 'imagen', limiteMB: LIMITE_AVATAR_MB },
    'sariels-estados': { tipo: 'auto', limiteMBImagen: 10, limiteMBVideo: 25 },
    'chat-attachments': { tipo: 'auto', limiteMBImagen: LIMITE_IMAGEN_MB, limiteMBVideo: LIMITE_CHAT_VIDEO_MB },
    'chat-audio': { tipo: 'audio', limiteMB: LIMITE_NOTA_VOZ_MB },
    'mercado': { tipo: 'imagen', limiteMB: 3 }
};

// Destinos del muro (perfil y feed de publicaciones) que llevan marca de agua.
const DESTINOS_CON_MARCA = new Set(['muro-videos', 'muro-imagenes']);

// Adjuntos y notas de voz del chat: Supabase Storage privado, nunca R2 público.
const DESTINOS_PRIVADOS = new Set(['chat-attachments', 'chat-audio']);

const MARCA_RUTA = path.join(__dirname, '..', 'public', 'watermark.png');
const MARCA_ANCHO_RELATIVO = 0.12;
const MARCA_OPACIDAD = 0.6;
const MARCA_MARGEN_RELATIVO = 0.03;
const FFMPEG_BIN = process.env.FFMPEG_PATH || 'ffmpeg';
const FFMPEG_TIMEOUT_MS = 180000;

// ----------------------------------------------------------------
// Límites de subida (v2.7)
// ----------------------------------------------------------------
const TAMANO_MAX_ARCHIVO_BYTES = 100 * 1024 * 1024;               // igual al límite de multer
const TAMANO_MAX_PETICION_BYTES = TAMANO_MAX_ARCHIVO_BYTES + 1024 * 1024; // archivo + margen para campos
const SUBIDAS_POR_MINUTO_MAX = 20;                                // por usuario
const VENTANA_SUBIDAS_MS = 60 * 1000;
const SUBIDAS_CONCURRENTES_MAX = 2;                               // por usuario

// ----------------------------------------------------------------
// Verificación de referencias en /liberar (v2.8)
// ----------------------------------------------------------------
const LIBERAR_CONCURRENCIA_MAX = 8;                               // consultas simultáneas a Supabase

const COLUMNAS_CON_URL = [
    ['publicaciones', 'media_url'], ['publicaciones_publicas', 'media_url'],
    ['muro_posts', 'imagen_url'], ['muro_videos', 'url_video'], ['muro_videos', 'miniatura_url'],
    ['muro_tendencias', 'imagen_url'], ['muro_tokens_destacados', 'imagen_url'],
    ['videos', 'url_video'], ['videos', 'url_miniatura'],
    ['grupos_video', 'avatar_url'], ['grupos_video', 'portada_url'],
    ['grupos_video_publicaciones', 'imagen_url'], ['grupos_video_publicaciones', 'video_url'], ['grupos_video_publicaciones', 'miniatura_url'],
    ['grupos_video_videos', 'url'], ['grupos_video_videos', 'miniatura'],
    ['estados', 'media_url'], ['estados', 'imagen_url'], ['historias', 'media_url'],
    ['mensajes_chat', 'imagen_url'], ['albumes', 'portada_url'],
    ['usuarios', 'avatar_url'], ['usuarios', 'portada_url'], ['usuarios', 'avatar_verificacion_url'],
    ['perfil_usuario', 'avatar_url'], ['perfil_usuario', 'portada_url'], ['perfiles', 'portada_url'],
    ['fotos_perfil', 'url'],
    ['mercado_productos', 'video_url'], ['mercado_pedido_items', 'foto_url'],
    ['mercado_tiendas', 'logo_url'], ['mercado_tiendas', 'portada_url'],
    ['mercado_repartidores', 'selfie_url'],
    ['escuelas', 'logo_url'], ['ecosystem_branding', 'logo_url'],
    ['anuncios', 'media_url'], ['marketing_ads', 'imagen_url'], ['marketing_ads', 'video_url'],
    ['nfts_usuario', 'imagen_url'], ['media_watermark_records', 'processed_media_url']
];

const TABLAS_CON_URL_EN_JSON = ['mercado_productos'];

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: TAMANO_MAX_ARCHIVO_BYTES }
});

// ================================================================
// HELPERS
// ================================================================

function sha256Hex(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

function generarNombreArchivo(destino, usuarioId, extension) {
    const timestamp = Date.now();
    const random = Math.random().toString(36).slice(2, 10);
    return `${destino}/${usuarioId}/${timestamp}-${random}.${extension}`;
}

// Devuelve la extensión segura para un tipo MIME, ignorando parámetros
// como ";codecs=opus". Si el tipo no está permitido, devuelve null.
function extensionSegura(mime) {
    const base = String(mime || '').split(';')[0].trim().toLowerCase();
    const mapa = {
        'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
        'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
        'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a',
        'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav'
    };
    return mapa[base] || null;
}

function extraerDestinoYRutaR2(url) {
    if (!R2_PUBLIC_URL || typeof url !== 'string') return null;
    if (!url.startsWith(R2_PUBLIC_URL + '/')) return null;

    const resto = url.slice(R2_PUBLIC_URL.length + 1);
    const partes = resto.split('/');
    if (partes.length < 2) return null;

    const destino = partes[0];
    if (!DESTINOS[destino]) return null;

    return { destino, path: resto };
}

function construirUrlPublicaR2(path) {
    if (!R2_PUBLIC_URL) return null;
    return `${R2_PUBLIC_URL}/${path}`;
}

// Una sola consulta de referencia. Devuelve true si la URL aparece en esa columna.
async function consultarReferencia(tabla, columna, url, esJson) {
    const consulta = supabaseAdmin.from(tabla).select('*', { count: 'exact', head: true });

    const { count, error } = esJson
        ? await consulta.like(columna + '::text', `%${url}%`)
        : await consulta.eq(columna, url);

    if (error) {
        throw new Error(`Verificación fallida en ${tabla}.${columna}: ${error.message}`);
    }
    return count > 0;
}

// Revisa todas las columnas en paralelo, con un máximo de LIBERAR_CONCURRENCIA_MAX
// consultas simultáneas. Si alguna encuentra la URL, las demás se detienen.
// Si hay errores y no se encontró ninguna referencia, se lanza el primer error:
// así, ante la duda, el archivo no se borra.
async function estaReferenciada(url) {
    const tareas = [
        ...COLUMNAS_CON_URL.map(([tabla, columna]) =>
            () => consultarReferencia(tabla, columna, url, false)
        ),
        ...TABLAS_CON_URL_EN_JSON.map((tabla) =>
            () => consultarReferencia(tabla, 'fotos', url, true)
        )
    ];

    let encontrada = false;
    let primerError = null;
    let siguiente = 0;

    async function trabajador() {
        while (!encontrada && siguiente < tareas.length) {
            const tarea = tareas[siguiente++];
            try {
                if (await tarea()) encontrada = true;
            } catch (err) {
                if (!primerError) primerError = err;
            }
        }
    }

    const cantidad = Math.min(LIBERAR_CONCURRENCIA_MAX, tareas.length);
    await Promise.all(Array.from({ length: cantidad }, trabajador));

    if (encontrada) return true;
    if (primerError) throw primerError;
    return false;
}

async function consultarCuotaUsuario(usuarioId) {
    const { data, error } = await supabaseAdmin.rpc('consultar_cuota_almacenamiento', {
        p_usuario_id: usuarioId
    });
    if (error || !data) {
        return { ok: false, error: error ? error.message : 'sin_datos' };
    }
    return {
        ok: true,
        plan: data.plan,
        limiteBytes: Number(data.limite_bytes),
        usadoBytes: Number(data.usado_bytes),
        disponibleBytes: Number(data.disponible_bytes)
    };
}

function formatearMB(bytes) {
    return Math.round((bytes / 1024 / 1024) * 10) / 10;
}

function logSubida(req, destino, resultado) {
    const usuario = (req.usuario && req.usuario.id) || 'desconocido';
    const fecha = new Date().toISOString();
    console.log(`[media] usuario=${usuario} fecha=${fecha} destino=${destino} resultado=${resultado}`);
}

// ================================================================
// LÍMITES DE SUBIDA (v2.7)
// ================================================================

// Subidas recientes por usuario: uid -> [marcas de tiempo].
const registroSubidas = new Map();

// Subidas en curso por usuario: uid -> número.
const subidasEnCurso = new Map();

function permitirSubidaPorMinuto(uid) {
    const ahora = Date.now();
    const recientes = (registroSubidas.get(uid) || []).filter(function (t) {
        return ahora - t < VENTANA_SUBIDAS_MS;
    });

    if (recientes.length >= SUBIDAS_POR_MINUTO_MAX) {
        registroSubidas.set(uid, recientes);
        const liberaEn = Math.ceil((VENTANA_SUBIDAS_MS - (ahora - recientes[0])) / 1000);
        return { ok: false, retryAfterS: Math.max(1, liberaEn) };
    }

    recientes.push(ahora);
    registroSubidas.set(uid, recientes);
    return { ok: true };
}

function tomarSlotSubida(uid) {
    const actuales = subidasEnCurso.get(uid) || 0;
    if (actuales >= SUBIDAS_CONCURRENTES_MAX) return false;
    subidasEnCurso.set(uid, actuales + 1);
    return true;
}

function liberarSlotSubida(uid) {
    const actuales = subidasEnCurso.get(uid) || 0;
    if (actuales <= 1) subidasEnCurso.delete(uid);
    else subidasEnCurso.set(uid, actuales - 1);
}

// Limpieza periódica de registros vencidos, para que el Map no crezca sin fin.
const limpiezaLimites = setInterval(function () {
    const ahora = Date.now();
    registroSubidas.forEach(function (lista, uid) {
        const vigentes = lista.filter(function (t) { return ahora - t < VENTANA_SUBIDAS_MS; });
        if (vigentes.length) registroSubidas.set(uid, vigentes);
        else registroSubidas.delete(uid);
    });
}, 5 * 60 * 1000);
if (limpiezaLimites.unref) limpiezaLimites.unref();

// Rechaza antes de leer el cuerpo si el tamaño declarado supera el máximo.
function limitarTamanoPeticion(req, res, next) {
    const declarado = Number(req.headers['content-length'] || 0);
    if (declarado > TAMANO_MAX_PETICION_BYTES) {
        logSubida(req, (req.body && req.body.destino) || '', 'peticion_demasiado_grande');
        return res.status(413).json({
            ok: false,
            error: `El archivo supera el límite de ${TAMANO_MAX_ARCHIVO_BYTES / 1024 / 1024} MB`
        });
    }
    return next();
}

// Aplica el límite por minuto y el de concurrencia por usuario.
// La concurrencia se libera al terminar la respuesta, pase lo que pase.
function controlarSubidasUsuario(req, res, next) {
    const uid = req.usuarioId || (req.usuario && req.usuario.id);
    if (!uid) return res.status(401).json({ ok: false, error: 'No autenticado' });

    const porMinuto = permitirSubidaPorMinuto(uid);
    if (!porMinuto.ok) {
        res.set('Retry-After', String(porMinuto.retryAfterS));
        logSubida(req, (req.body && req.body.destino) || '', 'limite_por_minuto');
        return res.status(429).json({
            ok: false,
            error: 'Demasiadas subidas en poco tiempo. Espera un momento e inténtalo de nuevo.',
            retry_after_s: porMinuto.retryAfterS
        });
    }

    if (!tomarSlotSubida(uid)) {
        res.set('Retry-After', '3');
        logSubida(req, (req.body && req.body.destino) || '', 'limite_concurrencia');
        return res.status(429).json({
            ok: false,
            error: 'Ya tienes subidas en curso. Espera a que terminen.',
            retry_after_s: 3
        });
    }

    let liberado = false;
    const liberar = function () {
        if (liberado) return;
        liberado = true;
        liberarSlotSubida(uid);
    };
    res.once('finish', liberar);
    res.once('close', liberar);

    return next();
}

// ================================================================
// RESERVA DE CUOTA (v2.9)
// ================================================================

// Bytes reservados por usuario por subidas en curso: uid -> bytes.
const reservasCuota = new Map();

// Reserva espacio para una subida si cabe en el disponible menos lo ya reservado.
// La comprobación y la reserva son síncronas: no hay espacio entre ambas.
// Devuelve una función que libera la reserva, o null si no cabe.
function reservarCuota(uid, bytes, disponibleBytes) {
    const yaReservado = reservasCuota.get(uid) || 0;
    if (bytes > disponibleBytes - yaReservado) return null;

    reservasCuota.set(uid, yaReservado + bytes);

    let liberado = false;
    return function liberarCuota() {
        if (liberado) return;
        liberado = true;

        const actual = (reservasCuota.get(uid) || 0) - bytes;
        if (actual <= 0) reservasCuota.delete(uid);
        else reservasCuota.set(uid, actual);
    };
}

// Respuesta común cuando la reserva no cabe.
function respuestaCuotaEnCurso(res) {
    res.set('Retry-After', '3');
    return res.status(429).json({
        ok: false,
        error: 'cuota_en_curso',
        mensaje: 'Tienes otra subida en curso que ocupa tu espacio. Espera a que termine para subir más.',
        retry_after_s: 3
    });
}

// ================================================================
// MARCA DE AGUA
// ================================================================

// Imagen: se reescala el logo al 12 % del ancho, se baja su opacidad
// y se compone en la esquina superior izquierda. Conserva el formato.
async function aplicarMarcaImagen(buffer, mime) {
    if (!sharp) throw new Error('sharp no está instalado');

    const normalizada = await sharp(buffer).rotate().toBuffer();
    const meta = await sharp(normalizada).metadata();
    const ancho = meta.width;

    const logoAncho = Math.max(40, Math.round(ancho * MARCA_ANCHO_RELATIVO));

    const logoRaw = await sharp(MARCA_RUTA)
        .resize({ width: logoAncho })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    const pixeles = logoRaw.data;
    for (let i = 3; i < pixeles.length; i += 4) {
        pixeles[i] = Math.round(pixeles[i] * MARCA_OPACIDAD);
    }

    const logo = await sharp(pixeles, {
        raw: { width: logoRaw.info.width, height: logoRaw.info.height, channels: 4 }
    }).png().toBuffer();

    const margen = Math.round(ancho * MARCA_MARGEN_RELATIVO);

    let salida = sharp(normalizada).composite([{ input: logo, top: margen, left: margen }]);

    if (mime === 'image/png') {
        salida = salida.png();
    } else if (mime === 'image/webp') {
        salida = salida.webp({ quality: 90 });
    } else {
        salida = salida.jpeg({ quality: 90 });
    }

    const buffer2 = await salida.toBuffer();

    return {
        buffer: buffer2,
        mime: mime === 'image/png' || mime === 'image/webp' ? mime : 'image/jpeg'
    };
}

// Video: FFmpeg superpone el logo (12 % del ancho, opacidad 60 %) en la
// esquina superior izquierda. Video recodificado a H.264 y audio a AAC.
function aplicarMarcaVideo(buffer) {
    return new Promise(async function (resolve, reject) {
        let dir = null;

        try {
            dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'media-wm-'));

            const entrada = path.join(dir, 'entrada');
            const salida = path.join(dir, 'salida.mp4');

            await fs.promises.writeFile(entrada, buffer);

            const filtro =
                '[1:v]format=rgba,colorchannelmixer=aa=' + MARCA_OPACIDAD + '[lg];' +
                '[lg][0:v]scale2ref=w=\'main_w*' + MARCA_ANCHO_RELATIVO + '\':h=-1[logo][base];' +
                '[base][logo]overlay=x=\'main_w*' + MARCA_MARGEN_RELATIVO + '\':y=\'main_h*' + MARCA_MARGEN_RELATIVO + '\':shortest=1[vout]';

            const args = [
                '-y',
                '-i', entrada,
                '-loop', '1', '-i', MARCA_RUTA,
                '-filter_complex', filtro,
                '-map', '[vout]',
                '-map', '0:a?',
                '-c:v', 'libx264',
                '-preset', 'veryfast',
                '-crf', '26',
                '-pix_fmt', 'yuv420p',
                '-movflags', '+faststart',
                '-c:a', 'aac',
                '-b:a', '128k',
                '-shortest',
                salida
            ];

            const proceso = spawn(FFMPEG_BIN, args);

            let stderr = '';
            proceso.stderr.on('data', function (chunk) {
                stderr += chunk.toString();
                if (stderr.length > 8000) stderr = stderr.slice(-8000);
            });

            const temporizador = setTimeout(function () {
                proceso.kill('SIGKILL');
            }, FFMPEG_TIMEOUT_MS);

            proceso.on('error', async function (err) {
                clearTimeout(temporizador);
                await limpiarDirectorio(dir);
                reject(new Error('No se pudo ejecutar FFmpeg: ' + err.message));
            });

            proceso.on('close', async function (codigo) {
                clearTimeout(temporizador);

                try {
                    if (codigo !== 0) {
                        throw new Error('FFmpeg terminó con código ' + codigo + ': ' + stderr.slice(-400));
                    }

                    const resultado = await fs.promises.readFile(salida);
                    await limpiarDirectorio(dir);

                    resolve({ buffer: resultado, mime: 'video/mp4' });
                } catch (err) {
                    await limpiarDirectorio(dir);
                    reject(err);
                }
            });

        } catch (err) {
            if (dir) await limpiarDirectorio(dir);
            reject(err);
        }
    });
}

async function limpiarDirectorio(dir) {
    if (!dir) return;
    try {
        await fs.promises.rm(dir, { recursive: true, force: true });
    } catch (e) {}
}

async function aplicarMarcaSegunTipo(buffer, mime, tipo) {
    if (tipo === 'imagen') return aplicarMarcaImagen(buffer, mime);
    return aplicarMarcaVideo(buffer);
}

// ================================================================
// R2: SUBIR / BORRAR / EXISTE / LEER
// ================================================================

async function subirAR2(path, buffer, contentType) {
    if (!r2Client) throw new Error('R2 no configurado');

    const cmd = new PutObjectCommand({
        Bucket: R2_BUCKET,
        Key: path,
        Body: buffer,
        ContentType: contentType,
        CacheControl: 'public, max-age=3600'
    });

    try {
        const result = await r2Client.send(cmd);
        console.log('✅ [R2] Subida exitosa. ETag:', result.ETag);
        return path;
    } catch (err) {
        console.error('❌ [R2] Error al subir:');
        console.error('  name:', err.name);
        console.error('  message:', err.message);
        console.error('  httpStatusCode:', err.$metadata && err.$metadata.httpStatusCode);
        console.error('  requestId:', err.$metadata && err.$metadata.requestId);
        throw err;
    }
}

async function borrarDeR2(path) {
    if (!r2Client) throw new Error('R2 no configurado');
    const cmd = new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: path });
    await r2Client.send(cmd);
}

async function existeEnR2(path) {
    if (!r2Client) return false;
    try {
        await r2Client.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: path }));
        return true;
    } catch (e) {
        if (e.name === 'NotFound' || (e.$metadata && e.$metadata.httpStatusCode === 404)) return false;
        throw e;
    }
}

async function leerDeR2(path) {
    if (!r2Client) throw new Error('R2 no configurado');
    const obj = await r2Client.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: path }));
    const bytes = await obj.Body.transformToByteArray();
    return { buffer: Buffer.from(bytes), contentType: obj.ContentType || 'application/octet-stream' };
}

// ================================================================
// ADJUNTOS Y NOTAS DE VOZ DEL CHAT (Supabase Storage, bucket privado)
// ================================================================

async function subirAdjuntoPrivado(req, res, usuarioId, destino, file) {
    const extension = extensionSegura(file.mimetype);
    if (!extension) {
        logSubida(req, destino, 'extension_no_soportada');
        return res.status(400).json({ ok: false, error: 'Formato no soportado' });
    }

    const cuota = await consultarCuotaUsuario(usuarioId);
    if (!cuota.ok) {
        logSubida(req, destino, 'error_cuota');
        return res.status(503).json({ ok: false, error: 'No pudimos verificar tu espacio. Intenta de nuevo.' });
    }
    if (file.size > cuota.disponibleBytes) {
        logSubida(req, destino, 'cuota_excedida');
        return res.status(413).json({
            ok: false,
            error: 'cuota_excedida',
            mensaje: cuota.disponibleBytes > 0
                ? `Te quedan ${formatearMB(cuota.disponibleBytes)} MB en tu plan.`
                : 'Llegaste al límite de tu plan. Libera espacio para subir más.',
            plan: cuota.plan
        });
    }

    const liberarCuota = reservarCuota(usuarioId, file.size, cuota.disponibleBytes);
    if (!liberarCuota) {
        logSubida(req, destino, 'cuota_en_curso');
        return respuestaCuotaEnCurso(res);
    }

    try {
        const ruta = `${usuarioId}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${extension}`;

        const { error } = await supabaseAdmin.storage.from(destino).upload(ruta, file.buffer, {
            contentType: file.mimetype,
            cacheControl: '3600',
            upsert: false
        });

        if (error) {
            console.error('❌ [media] Error subiendo adjunto privado:', error.message);
            logSubida(req, destino, 'error_subida_privada');
            return res.status(500).json({ ok: false, error: 'Error al guardar el archivo' });
        }

        logSubida(req, destino, 'ok_privado');
        return res.status(200).json({ ok: true, path: ruta, privado: true });
    } finally {
        liberarCuota();
    }
}

// ================================================================
// POST /api/media/upload
// Cadena: verificarToken -> tamaño de la petición -> límites por usuario
//         -> multer -> validación, moderación, marca, cuota y guardado.
// ================================================================

router.post(
    '/upload',
    verificarToken,
    limitarTamanoPeticion,
    controlarSubidasUsuario,
    upload.single('file'),
    async (req, res) => {
        const usuarioId = req.usuarioId || (req.usuario && req.usuario.id);
        const destino = (req.body && req.body.destino) || '';
        const tipo = (req.body && req.body.tipo) || '';

        if (!usuarioId) {
            logSubida(req, destino, 'no_auth');
            return res.status(401).json({ ok: false, error: 'No autenticado' });
        }
        if (!DESTINOS[destino]) {
            logSubida(req, destino, 'destino_invalido');
            return res.status(400).json({ ok: false, error: 'Destino no permitido' });
        }
        if (!req.file || !req.file.buffer) {
            logSubida(req, destino, 'sin_archivo');
            return res.status(400).json({ ok: false, error: 'Archivo requerido' });
        }
        if (tipo !== 'imagen' && tipo !== 'video' && tipo !== 'audio') {
            logSubida(req, destino, 'tipo_invalido');
            return res.status(400).json({ ok: false, error: 'Tipo inválido' });
        }

        const reglas = DESTINOS[destino];

        // El tipo "audio" solo se acepta en el destino de notas de voz, y ese
        // destino solo acepta audio.
        if (reglas.tipo === 'audio' && tipo !== 'audio') {
            logSubida(req, destino, 'tipo_no_permitido_en_destino');
            return res.status(400).json({ ok: false, error: 'Este destino solo acepta audio' });
        }
        if (tipo === 'audio' && reglas.tipo !== 'audio') {
            logSubida(req, destino, 'tipo_no_permitido_en_destino');
            return res.status(400).json({ ok: false, error: 'Este destino no acepta audio' });
        }
        if (reglas.tipo === 'imagen' && tipo !== 'imagen') {
            logSubida(req, destino, 'tipo_no_permitido_en_destino');
            return res.status(400).json({ ok: false, error: 'Este destino solo acepta imágenes' });
        }

        const tamanioMB = req.file.size / 1024 / 1024;
        let limiteMB = reglas.limiteMB;
        if (reglas.tipo === 'auto') {
            limiteMB = tipo === 'video' ? reglas.limiteMBVideo : reglas.limiteMBImagen;
        }
        if (tamanioMB > limiteMB) {
            logSubida(req, destino, 'tamano_excedido');
            return res.status(413).json({ ok: false, error: `El archivo supera el límite de ${limiteMB} MB` });
        }

        // 1) Moderación sobre el archivo original, antes de cualquier cambio.
        //    Las notas de voz no pasan por moderación: no hay servicio de audio.
        let resultadoModeracion = { ok: true };
        if (tipo !== 'audio') {
            try {
                if (tipo === 'imagen') resultadoModeracion = await moderarImagen(req.file.buffer);
                else resultadoModeracion = await moderarVideo(req.file.buffer, req.file.mimetype);
            } catch (modErr) {
                console.error('❌ [media] Error en moderación:', modErr.message || modErr);
                logSubida(req, destino, 'error_moderacion');
                return res.status(503).json({ ok: false, error: 'No pudimos revisar el contenido. Intenta de nuevo.' });
            }
        }
        if (!resultadoModeracion || !resultadoModeracion.ok) {
            const motivo = resultadoModeracion && resultadoModeracion.motivo;
            if (motivo === 'contenido_no_permitido') {
                logSubida(req, destino, 'rechazado_contenido');
                return res.status(422).json({ ok: false, error: 'Contenido no permitido' });
            }
            if (motivo === 'timeout' || motivo === 'servicio_no_disponible') {
                logSubida(req, destino, 'servicio_no_disponible');
                return res.status(503).json({ ok: false, error: 'No pudimos revisar el contenido. Intenta de nuevo.' });
            }
            if (motivo === 'tipo_invalido') {
                logSubida(req, destino, 'tipo_archivo_invalido');
                return res.status(400).json({ ok: false, error: 'Tipo de archivo inválido' });
            }
            if (motivo === 'tamano_invalido') {
                logSubida(req, destino, 'tamano_invalido');
                return res.status(413).json({ ok: false, error: 'Archivo demasiado grande' });
            }
            logSubida(req, destino, 'rechazado_otro');
            return res.status(422).json({ ok: false, error: 'Contenido no permitido' });
        }

        // 1.5) Adjuntos y notas de voz del chat: privados en Supabase Storage.
        //      Sin R2, sin marca de agua y sin deduplicación entre usuarios.
        if (DESTINOS_PRIVADOS.has(destino)) {
            return await subirAdjuntoPrivado(req, res, usuarioId, destino, req.file);
        }

        // 2) Marca de agua (solo destinos del muro).
        let archivoFinal = { buffer: req.file.buffer, mime: req.file.mimetype };

        if (DESTINOS_CON_MARCA.has(destino)) {
            try {
                archivoFinal = await aplicarMarcaSegunTipo(req.file.buffer, req.file.mimetype, tipo);
            } catch (wmErr) {
                console.error('❌ [media] Error aplicando marca de agua:', wmErr.message || wmErr);
                logSubida(req, destino, 'error_marca_agua');
                return res.status(503).json({ ok: false, error: 'No pudimos procesar el archivo. Intenta de nuevo.' });
            }
        }

        const extension = extensionSegura(archivoFinal.mime);
        if (!extension) {
            logSubida(req, destino, 'extension_no_soportada');
            return res.status(400).json({ ok: false, error: 'Formato no soportado' });
        }

        // 3) Deduplicación sobre el archivo final (ya marcado).
        const hash = sha256Hex(archivoFinal.buffer);
        const { data: existente, error: errBusqueda } = await supabaseAdmin
            .from('archivos_hash')
            .select('public_url, path')
            .eq('bucket', destino)
            .eq('sha256', hash)
            .maybeSingle();

        if (errBusqueda) {
            console.error('❌ [media] Error buscando hash:', errBusqueda.message);
            logSubida(req, destino, 'error_busqueda_hash');
            return res.status(500).json({ ok: false, error: 'Error al guardar el archivo' });
        }

        let reutilizable = null;
        if (existente) {
            let vigente = false;
            try {
                vigente = await existeEnR2(existente.path);
            } catch (errHead) {
                console.error('⚠️ [media] No se pudo verificar el archivo existente:', errHead.message);
                vigente = false;
            }

            if (vigente) {
                reutilizable = existente;
            } else {
                const { error: errLimpieza } = await supabaseAdmin
                    .from('archivos_hash')
                    .delete()
                    .eq('bucket', destino)
                    .eq('sha256', hash);
                if (errLimpieza) {
                    console.error('⚠️ [media] No se borró el hash obsoleto:', errLimpieza.message);
                } else {
                    console.log('🧹 [media] Hash obsoleto eliminado:', existente.path);
                }
            }
        }

        if (reutilizable) {
            logSubida(req, destino, 'reutilizado');
            return res.status(200).json({
                ok: true, url: reutilizable.public_url, path: reutilizable.path, reutilizado: true
            });
        }

        // 4) Cuota sobre el tamaño final, con reserva mientras la subida está en curso.
        const cuota = await consultarCuotaUsuario(usuarioId);
        if (!cuota.ok) {
            console.error('❌ [media] Error consultando cuota:', cuota.error);
            logSubida(req, destino, 'error_cuota');
            return res.status(503).json({ ok: false, error: 'No pudimos verificar tu espacio. Intenta de nuevo.' });
        }
        if (archivoFinal.buffer.length > cuota.disponibleBytes) {
            logSubida(req, destino, 'cuota_excedida');
            return res.status(413).json({
                ok: false,
                error: 'cuota_excedida',
                mensaje: cuota.disponibleBytes > 0
                    ? `Te quedan ${formatearMB(cuota.disponibleBytes)} MB en tu plan ${cuota.plan === 'pro' ? 'Pro' : 'gratuito'}.`
                    : `Llegaste al límite de tu plan ${cuota.plan === 'pro' ? 'Pro' : 'gratuito'}. Libera espacio o renueva Pro para subir más.`,
                plan: cuota.plan,
                limite_mb: formatearMB(cuota.limiteBytes),
                usado_mb: formatearMB(cuota.usadoBytes),
                disponible_mb: formatearMB(cuota.disponibleBytes)
            });
        }

        const liberarCuota = reservarCuota(usuarioId, archivoFinal.buffer.length, cuota.disponibleBytes);
        if (!liberarCuota) {
            logSubida(req, destino, 'cuota_en_curso');
            return respuestaCuotaEnCurso(res);
        }

        try {
            // 5) Subida a R2.
            const nombreArchivo = generarNombreArchivo(destino, usuarioId, extension);

            try {
                await subirAR2(nombreArchivo, archivoFinal.buffer, archivoFinal.mime);
            } catch (upErr) {
                console.error('❌ [media] Error subiendo a R2:', upErr.message || upErr);
                logSubida(req, destino, 'error_subida');
                return res.status(500).json({ ok: false, error: 'Error al guardar el archivo' });
            }

            const url = construirUrlPublicaR2(nombreArchivo);
            if (!url) {
                logSubida(req, destino, 'sin_url_publica');
                return res.status(500).json({ ok: false, error: 'Error generando URL' });
            }

            // 6) Registro del hash.
            const { error: errInsert } = await supabaseAdmin
                .from('archivos_hash')
                .insert({
                    bucket: destino,
                    sha256: hash,
                    path: nombreArchivo,
                    public_url: url,
                    size: archivoFinal.buffer.length
                });

            if (errInsert) {
                if (errInsert.code === '23505') {
                    await borrarDeR2(nombreArchivo);

                    const { data: ganador } = await supabaseAdmin
                        .from('archivos_hash')
                        .select('public_url, path')
                        .eq('bucket', destino)
                        .eq('sha256', hash)
                        .maybeSingle();

                    if (ganador) {
                        logSubida(req, destino, 'reutilizado_carrera');
                        return res.status(200).json({
                            ok: true, url: ganador.public_url, path: ganador.path, reutilizado: true
                        });
                    }
                }
                console.error('⚠️ [media] No se registró el hash:', errInsert.message);
            }

            logSubida(req, destino, 'ok');
            return res.status(200).json({ ok: true, url, path: nombreArchivo, reutilizado: false });
        } finally {
            liberarCuota();
        }
    }
);

// ================================================================
// POST /api/media/liberar
// ================================================================

router.post('/liberar', verificarToken, async (req, res) => {
    const usuarioId = req.usuarioId || (req.usuario && req.usuario.id);
    const url = req.body && req.body.url;

    if (!usuarioId) return res.status(401).json({ ok: false, error: 'No autenticado' });
    if (typeof url !== 'string' || url.length === 0 || url.length > 2000) {
        return res.status(400).json({ ok: false, error: 'URL inválida' });
    }

    const ubicacion = extraerDestinoYRutaR2(url);
    if (!ubicacion) {
        return res.status(400).json({ ok: false, error: 'Archivo no reconocido' });
    }

    let referenciada;
    try {
        referenciada = await estaReferenciada(url);
    } catch (err) {
        console.error('❌ [media/liberar] Verificación fallida:', err.message);
        return res.status(500).json({ ok: false, error: 'No se pudo verificar el archivo' });
    }

    if (referenciada) {
        return res.status(200).json({ ok: true, eliminado: false, motivo: 'en_uso' });
    }

    try {
        await borrarDeR2(ubicacion.path);
    } catch (errStorage) {
        console.error('❌ [media/liberar] Error borrando de R2:', errStorage.message);
        return res.status(500).json({ ok: false, error: 'No se pudo borrar el archivo' });
    }

    await supabaseAdmin
        .from('archivos_hash')
        .delete()
        .eq('bucket', ubicacion.destino)
        .eq('public_url', url);

    console.log(`[media/liberar] usuario=${usuarioId} destino=${ubicacion.destino} eliminado=true`);
    return res.status(200).json({ ok: true, eliminado: true });
});

// ================================================================
// GET /api/media/cuota
// ================================================================

router.get('/cuota', verificarToken, async (req, res) => {
    const usuarioId = req.usuarioId || (req.usuario && req.usuario.id);
    if (!usuarioId) return res.status(401).json({ ok: false, error: 'No autenticado' });

    const cuota = await consultarCuotaUsuario(usuarioId);
    if (!cuota.ok) return res.status(503).json({ ok: false, error: 'No pudimos verificar tu espacio' });

    return res.status(200).json({
        ok: true,
        plan: cuota.plan,
        limite_mb: formatearMB(cuota.limiteBytes),
        usado_mb: formatearMB(cuota.usadoBytes),
        disponible_mb: formatearMB(cuota.disponibleBytes)
    });
});

// ================================================================
// GET /api/media/chat/:mensajeId/url
// Firma un adjunto de chat (o audio) solo para remitente o destinatario,
// y solo si el mensaje no está eliminado ni oculto para esa persona.
// ================================================================

router.get('/chat/:mensajeId/url', verificarToken, async (req, res) => {
    const usuarioId = req.usuarioId || (req.usuario && req.usuario.id);
    const mensajeId = req.params.mensajeId;

    if (!usuarioId) return res.status(401).json({ ok: false, error: 'No autenticado' });
    if (!/^[0-9a-f-]{36}$/i.test(mensajeId)) {
        return res.status(400).json({ ok: false, error: 'ID inválido' });
    }

    const { data: m, error } = await supabaseAdmin
        .from('mensajes_chat')
        .select('id, imagen_url, remitente_id, destinatario_id, eliminado')
        .eq('id', mensajeId)
        .maybeSingle();

    if (error) return res.status(500).json({ ok: false, error: 'Error consultando el mensaje' });
    if (!m || m.eliminado) return res.status(404).json({ ok: false, error: 'No disponible' });
    if (m.remitente_id !== usuarioId && m.destinatario_id !== usuarioId) {
        return res.status(404).json({ ok: false, error: 'No disponible' });
    }

    const { data: oculto } = await supabaseAdmin
        .from('mensajes_ocultos')
        .select('mensaje_id')
        .eq('mensaje_id', mensajeId)
        .eq('usuario_id', usuarioId)
        .maybeSingle();
    if (oculto) return res.status(404).json({ ok: false, error: 'No disponible' });

    const coincidencia = /^bucket:\/\/(chat-attachments|chat-audio)\/(.+)$/.exec(m.imagen_url || '');
    if (!coincidencia) return res.status(404).json({ ok: false, error: 'No disponible' });

    const bucket = coincidencia[1];
    const ruta = coincidencia[2];
    if (ruta.includes('..')) return res.status(400).json({ ok: false, error: 'Ruta inválida' });

    const { data, error: errFirma } = await supabaseAdmin.storage
        .from(bucket)
        .createSignedUrl(ruta, 3600);

    if (errFirma || !data || !data.signedUrl) {
        return res.status(404).json({ ok: false, error: 'Archivo no encontrado' });
    }

    return res.status(200).json({ ok: true, url: data.signedUrl });
});

// ================================================================
// POST /api/media/chat/urls
// Firma hasta 50 adjuntos o audios de chat en una sola petición.
// Body: { ids: ["uuid", ...] }
// Respuesta: { ok: true, urls: { "<uuid>": "<url firmada>" | null } }
// ================================================================

const LOTE_FIRMA_MAX = 50;
const REGEX_UUID = /^[0-9a-f-]{36}$/i;

router.post('/chat/urls', verificarToken, async (req, res) => {
    const usuarioId = req.usuarioId || (req.usuario && req.usuario.id);
    if (!usuarioId) return res.status(401).json({ ok: false, error: 'No autenticado' });

    const entrada = req.body && req.body.ids;
    if (!Array.isArray(entrada) || entrada.length === 0) {
        return res.status(400).json({ ok: false, error: 'Lista de IDs requerida' });
    }
    if (entrada.length > LOTE_FIRMA_MAX) {
        return res.status(400).json({ ok: false, error: `Máximo ${LOTE_FIRMA_MAX} IDs por lote` });
    }

    // Se ignora lo que no tenga forma de UUID y se normaliza a minúsculas.
    const ids = [...new Set(
        entrada
            .filter(function (id) { return typeof id === 'string' && REGEX_UUID.test(id); })
            .map(function (id) { return id.toLowerCase(); })
    )];

    const urls = {};
    ids.forEach(function (id) { urls[id] = null; });

    if (!ids.length) return res.status(200).json({ ok: true, urls });

    // 1) Mensajes del lote (una sola consulta).
    const { data: mensajes, error } = await supabaseAdmin
        .from('mensajes_chat')
        .select('id, imagen_url, remitente_id, destinatario_id, eliminado')
        .in('id', ids);

    if (error) return res.status(500).json({ ok: false, error: 'Error consultando mensajes' });

    // 2) Mensajes que este usuario ocultó (una sola consulta).
    const { data: ocultos, error: errOcultos } = await supabaseAdmin
        .from('mensajes_ocultos')
        .select('mensaje_id')
        .in('mensaje_id', ids)
        .eq('usuario_id', usuarioId);

    if (errOcultos) return res.status(500).json({ ok: false, error: 'Error consultando mensajes ocultos' });

    const ocultosSet = new Set((ocultos || []).map(function (o) { return String(o.mensaje_id).toLowerCase(); }));

    // 3) Filtrar por reglas y agrupar las rutas por bucket.
    const porBucket = new Map();

    (mensajes || []).forEach(function (m) {
        const id = String(m.id).toLowerCase();

        if (m.eliminado) return;
        if (m.remitente_id !== usuarioId && m.destinatario_id !== usuarioId) return;
        if (ocultosSet.has(id)) return;

        const c = /^bucket:\/\/(chat-attachments|chat-audio)\/(.+)$/.exec(m.imagen_url || '');
        if (!c) return;

        const ruta = c[2];
        if (ruta.includes('..')) return;

        if (!porBucket.has(c[1])) porBucket.set(c[1], []);
        porBucket.get(c[1]).push({ id: id, ruta: ruta });
    });

    // 4) Una firma por bucket (createSignedUrls en lote).
    for (const [bucket, items] of porBucket) {
        const { data: firmas, error: errFirma } = await supabaseAdmin.storage
            .from(bucket)
            .createSignedUrls(items.map(function (i) { return i.ruta; }), 3600);

        if (errFirma || !Array.isArray(firmas)) continue;

        const porRuta = new Map();
        firmas.forEach(function (f) {
            if (f && !f.error && f.signedUrl) porRuta.set(f.path, f.signedUrl);
        });

        items.forEach(function (i) {
            const u = porRuta.get(i.ruta);
            if (u) urls[i.id] = u;
        });
    }

    return res.status(200).json({ ok: true, urls });
});

// ================================================================
// POST /api/media/admin/adjuntos-r2
// Migra a Supabase Storage privado los adjuntos y audios de chat que
// siguen en R2. Solo administradores.
// Body: { dry_run: true|false }  (dry_run por defecto: true)
//
// Por cada fila:
//   - Si el archivo ya está en Supabase, no se vuelve a copiar.
//   - Si no está y existe en R2, se copia y se verifica.
//   - Si no está en ninguno, se reporta como "no_encontrado" y no se toca.
//   - Adjuntos (prefijo duplicado): además se actualiza la fila a la ruta
//     correcta y se borra el original de R2.
//   - Audios: la ruta no cambia; el original de R2 se conserva como respaldo.
// ================================================================

const MIGRACIONES_CHAT = [
    {
        bucket: 'chat-attachments',
        prefijo: 'bucket://chat-attachments/chat-attachments/',
        rutaNueva: 'bucket://chat-attachments/',
        reescribirFila: true
    },
    {
        bucket: 'chat-audio',
        prefijo: 'bucket://chat-audio/',
        rutaNueva: 'bucket://chat-audio/',
        reescribirFila: false
    }
];

async function leerBufferDeStorage(bucket, ruta) {
    const { data, error } = await supabaseAdmin.storage.from(bucket).download(ruta);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
}

async function migrarFilaChat(m, f, dryRun) {
    const ruta = f.imagen_url.slice(m.prefijo.length);   // <uid>/...
    const keyR2 = m.bucket + '/' + ruta;
    const nuevaRef = m.rutaNueva + ruta;
    const base = { id: f.id, bucket: m.bucket, keyR2, nuevaRef };

    let enSupabase = false;
    try { enSupabase = !!(await leerBufferDeStorage(m.bucket, ruta)); } catch (e) { enSupabase = false; }

    if (dryRun) {
        let enR2 = false;
        try { enR2 = await existeEnR2(keyR2); } catch (e) { enR2 = false; }
        return { ...base, enSupabase, existeEnR2: enR2, accion: 'simulacion' };
    }

    try {
        if (!enSupabase) {
            const enR2 = await existeEnR2(keyR2);
            if (!enR2) return { ...base, accion: 'no_encontrado' };

            const { buffer, contentType } = await leerDeR2(keyR2);
            const { error: errUp } = await supabaseAdmin.storage
                .from(m.bucket)
                .upload(ruta, buffer, { contentType, cacheControl: '3600', upsert: false });
            if (errUp && !/already exists|duplicate/i.test(errUp.message || '')) throw errUp;

            const verificado = await leerBufferDeStorage(m.bucket, ruta);
            if (!verificado) throw new Error('No se verificó la copia en Supabase');
        }

        // Audios: la ruta no cambia y el original en R2 queda como respaldo.
        if (!m.reescribirFila) {
            return { ...base, accion: enSupabase ? 'ya_en_supabase' : 'copiado' };
        }

        // Adjuntos: se corrige la fila y se limpia R2 y el registro de hash.
        const { error: errFila } = await supabaseAdmin
            .from('mensajes_chat')
            .update({ imagen_url: nuevaRef })
            .eq('id', f.id);
        if (errFila) throw errFila;

        try { await borrarDeR2(keyR2); } catch (e) {
            console.warn('⚠️ [media/admin] No se borró de R2:', keyR2, e.message);
        }
        await supabaseAdmin
            .from('archivos_hash')
            .delete()
            .eq('bucket', m.bucket)
            .eq('path', keyR2);

        console.log(`[media/admin] migrado mensaje=${f.id} -> ${nuevaRef}`);
        return { ...base, accion: 'migrado' };

    } catch (e) {
        console.error('❌ [media/admin] Error migrando', f.id, e.message);
        return { ...base, accion: 'error', detalle: e.message };
    }
}

router.post('/admin/adjuntos-r2', verificarToken, async (req, res) => {
    const usuarioId = req.usuarioId || (req.usuario && req.usuario.id);
    if (!usuarioId) return res.status(401).json({ ok: false, error: 'No autenticado' });

    const { data: admin } = await supabaseAdmin
        .from('usuarios')
        .select('es_admin')
        .eq('id', usuarioId)
        .maybeSingle();
    if (!admin || admin.es_admin !== true) {
        return res.status(403).json({ ok: false, error: 'Solo administradores' });
    }

    const dryRun = !(req.body && req.body.dry_run === false);
    const resultados = [];

    for (const m of MIGRACIONES_CHAT) {
        const { data: filas, error } = await supabaseAdmin
            .from('mensajes_chat')
            .select('id, imagen_url')
            .like('imagen_url', m.prefijo + '%')
            .limit(200);

        if (error) return res.status(500).json({ ok: false, error: 'Error consultando mensajes' });

        for (const f of (filas || [])) {
            resultados.push(await migrarFilaChat(m, f, dryRun));
        }
    }

    const resumen = resultados.reduce(function (acc, r) {
        acc[r.accion] = (acc[r.accion] || 0) + 1;
        return acc;
    }, {});

    return res.status(200).json({
        ok: true,
        dry_run: dryRun,
        total: resultados.length,
        resumen,
        resultados
    });
});

// ================================================================
// MANEJO DE ERRORES DE MULTER
// ================================================================

router.use((err, req, res, next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ ok: false, error: 'Archivo demasiado grande' });
    }
    if (err) {
        console.error('❌ [media] Error en multer:', err.message || err);
        return res.status(500).json({ ok: false, error: 'Error procesando archivo' });
    }
    return next();
});

module.exports = router;