/* ================================================================
   ROUTES/VIDEO-PROCESSOR.JS - SARIEL'S ECOSYSTEM
   ================================================================
   Endpoint que recibe el video recién subido y lo pone en cola
   para que el Worker lo procese (eliminar marca externa + poner
   marca de Sariel's + mezclar audio de fondo si viene).

   FLUJO:
   1. Usuario sube video vía POST /api/media/upload (Cloudflare R2)
   2. Frontend inserta la fila en videos y llama a POST /api/video/queue
   3. Este endpoint valida y agrega un job a la cola de Redis
   4. Worker procesa en background y sincroniza publicaciones
   5. Frontend hace polling a GET /api/video/status/:jobId

   v4.3 (metadatos de publicación):
   - Acepta temaId, idiomaId, permitirDescarga, esSensible y permiteMeme.
   - temaId e idiomaId deben ser UUID de un registro activo en temas o
     idiomas_sistema. Si no existen, responde 400 y no encola.
   - Valores por defecto: permitirDescarga true; esSensible false;
     permiteMeme false.
   - Los metadatos viajan en el job y el Worker los usa al crear la
     publicación en el feed (routes/recomendacion.js).

   v4.2: respaldo handle para el branding (public.usuarios).
   v4.1: branding dinámico (nombreUsuario, username).
   v4: migración a R2 (storage 'r2', r2Key).
   ================================================================ */

const express = require('express');
const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const { createClient } = require('@supabase/supabase-js');

const router = express.Router();

// ================================================================
// CONFIGURACIÓN DE SUPABASE ADMIN
// ================================================================
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const supabaseAdmin = (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY)
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false }
    })
    : null;

// ================================================================
// CONFIGURACIÓN DE REDIS Y COLA
// ================================================================
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const COLA_NOMBRE = 'video-processing';

// Bucket lógico de videos (en R2 es el prefijo de la clave)
const BUCKET_VIDEOS = 'videos';

// Prefijo permitido para audioUrl (protección SSRF)
const AUDIO_URL_PREFIX = 'https://zultnlogdoajehbswlih.supabase.co/storage/v1/object/public/audios/';

// Estructura de la tabla de perfiles (verificada en Supabase)
const PERFIL_TABLA = 'usuarios';
const PERFIL_COL_NOMBRE = 'nombre';
const PERFIL_COL_USERNAME = 'username';
const PERFIL_COL_HANDLE = 'handle'; // respaldo si username está vacío

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const redisConnection = new IORedis(REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    family: 0,
    retryStrategy: (times) => Math.min(times * 1000, 30000)
});

redisConnection.on('connect', () => {
    console.log('📡 [video-processor] Conectado a Redis');
});
redisConnection.on('error', (err) => {
    console.error('❌ [video-processor] Error de conexión a Redis:', err.message);
});

const videoQueue = new Queue(COLA_NOMBRE, {
    connection: redisConnection,
    defaultJobOptions: {
        attempts: 3,
        backoff: {
            type: 'exponential',
            delay: 5000
        },
        removeOnComplete: {
            age: 24 * 3600,
            count: 100
        },
        removeOnFail: {
            age: 7 * 24 * 3600
        }
    }
});

// ================================================================
// VALIDACIÓN DE filePath (formato R2)
// ================================================================
// Acepta exactamente "videos/<uid>/<archivo>" con el uid del usuario
// autenticado. Rechaza rutas absolutas, retrocesos, barras dobles y
// separadores de Windows.
function filePathValido(filePath, userId) {
    if (typeof filePath !== 'string') return false;
    if (filePath.length === 0 || filePath.length > 500) return false;
    if (filePath.startsWith('/')) return false;
    if (filePath.includes('\\')) return false;
    if (filePath.includes('..') || filePath.includes('//')) return false;

    const prefijo = `${BUCKET_VIDEOS}/${userId}/`;
    return filePath.startsWith(prefijo) && filePath.length > prefijo.length;
}

// ================================================================
// VALIDACIÓN DE METADATOS DE PUBLICACIÓN (v4.3)
// ================================================================

/* UUID opcional: null/undefined/'' → null. Otro valor debe ser UUID. */
function uuidOpcional(valor, nombre) {
    if (valor === undefined || valor === null || valor === '') {
        return { ok: true, valor: null };
    }
    if (typeof valor !== 'string' || !UUID_RE.test(valor)) {
        return { ok: false, error: `${nombre} inválido` };
    }
    return { ok: true, valor };
}

/* Booleano opcional con valor por defecto cuando no viene. */
function booleanoOpcional(valor, nombre, porDefecto) {
    if (valor === undefined || valor === null) {
        return { ok: true, valor: porDefecto };
    }
    if (typeof valor !== 'boolean') {
        return { ok: false, error: `${nombre} debe ser booleano` };
    }
    return { ok: true, valor };
}

/* Comprueba que un registro de catálogo exista y esté activo. */
async function catalogoActivoExiste(tabla, id) {
    const { data, error } = await supabaseAdmin
        .from(tabla)
        .select('id')
        .eq('id', id)
        .eq('activo', true)
        .maybeSingle();

    if (error) throw error;
    return Boolean(data);
}

/* Devuelve { ok, meta } o { ok:false, error }. Nunca lanza por datos del cliente. */
async function validarMetaPublicacion(body) {
    const tema = uuidOpcional(body.temaId, 'temaId');
    if (!tema.ok) return tema;

    const idioma = uuidOpcional(body.idiomaId, 'idiomaId');
    if (!idioma.ok) return idioma;

    const permitirDescarga = booleanoOpcional(body.permitirDescarga, 'permitirDescarga', true);
    if (!permitirDescarga.ok) return permitirDescarga;

    const esSensible = booleanoOpcional(body.esSensible, 'esSensible', false);
    if (!esSensible.ok) return esSensible;

    const permiteMeme = booleanoOpcional(body.permiteMeme, 'permiteMeme', false);
    if (!permiteMeme.ok) return permiteMeme;

    if (tema.valor && !(await catalogoActivoExiste('temas', tema.valor))) {
        return { ok: false, error: 'temaId no existe o está inactivo' };
    }

    if (idioma.valor && !(await catalogoActivoExiste('idiomas_sistema', idioma.valor))) {
        return { ok: false, error: 'idiomaId no existe o está inactivo' };
    }

    return {
        ok: true,
        meta: {
            temaId: tema.valor,
            idiomaId: idioma.valor,
            permitirDescarga: permitirDescarga.valor,
            esSensible: esSensible.valor,
            permiteMeme: permiteMeme.valor
        }
    };
}

// ================================================================
// BRANDING: OBTENER PERFIL DEL USUARIO
// ================================================================
// Devuelve { nombreUsuario, username }. Nunca lanza error: si no hay
// perfil o la consulta falla, devuelve cadenas vacías para que el
// Worker use su valor por defecto. Si username está vacío, usa handle.
function textoOVacio(valor) {
    return typeof valor === 'string' ? valor.trim() : '';
}

async function obtenerDatosBranding(userId) {
    const vacio = { nombreUsuario: '', username: '' };

    try {
        const { data: perfil, error } = await supabaseAdmin
            .from(PERFIL_TABLA)
            .select(`${PERFIL_COL_NOMBRE}, ${PERFIL_COL_USERNAME}, ${PERFIL_COL_HANDLE}`)
            .eq('id', userId)
            .maybeSingle();

        if (error) {
            console.warn('⚠️ [QUEUE] No se pudo leer el perfil para branding:', error.message);
            return vacio;
        }

        if (!perfil) return vacio;

        const username = textoOVacio(perfil[PERFIL_COL_USERNAME])
            || textoOVacio(perfil[PERFIL_COL_HANDLE]);

        return {
            nombreUsuario: textoOVacio(perfil[PERFIL_COL_NOMBRE]),
            username
        };
    } catch (err) {
        console.warn('⚠️ [QUEUE] Error inesperado al leer el perfil:', err.message);
        return vacio;
    }
}

// ================================================================
// MIDDLEWARE DE AUTENTICACIÓN
// ================================================================
async function autenticar(req, res, next) {
    try {
        const auth = req.headers.authorization || '';
        if (!auth.startsWith('Bearer ')) {
            return res.status(401).json({ success: false, error: 'No autenticado' });
        }

        const token = auth.slice(7).trim();
        const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

        if (error || !user) {
            return res.status(401).json({ success: false, error: 'Token inválido' });
        }

        req.user = user;
        next();
    } catch (err) {
        console.error('❌ Error autenticando:', err);
        return res.status(500).json({ success: false, error: 'Error de autenticación' });
    }
}

/* ================================================================
   POST /api/video/queue
================================================================ */
router.post('/queue', autenticar, async (req, res) => {
    try {
        if (!supabaseAdmin) {
            return res.status(500).json({ success: false, error: 'Admin no configurado' });
        }

        const { videoId, videoUrl, filePath, audioUrl } = req.body;

        if (!videoId || !videoUrl) {
            return res.status(400).json({
                success: false,
                error: 'videoId y videoUrl son requeridos'
            });
        }

        if (!filePath) {
            return res.status(400).json({
                success: false,
                error: 'filePath es requerido'
            });
        }

        if (!filePathValido(filePath, req.user.id)) {
            return res.status(400).json({
                success: false,
                error: 'filePath inválido'
            });
        }

        if (audioUrl !== null && audioUrl !== undefined && audioUrl !== '') {
            if (typeof audioUrl !== 'string') {
                return res.status(400).json({
                    success: false,
                    error: 'audioUrl debe ser string'
                });
            }
            if (!audioUrl.startsWith(AUDIO_URL_PREFIX) || audioUrl.includes('..')) {
                return res.status(400).json({
                    success: false,
                    error: 'audioUrl inválido'
                });
            }
        }

        // Metadatos de publicación (v4.3)
        const validacionMeta = await validarMetaPublicacion(req.body || {});
        if (!validacionMeta.ok) {
            return res.status(400).json({
                success: false,
                error: validacionMeta.error
            });
        }
        const meta = validacionMeta.meta;

        const { data: video, error: videoError } = await supabaseAdmin
            .from('videos')
            .select('id, usuario_id, url_video, estado')
            .eq('id', videoId)
            .maybeSingle();

        if (videoError || !video) {
            return res.status(404).json({ success: false, error: 'Video no encontrado' });
        }

        if (video.usuario_id !== req.user.id) {
            return res.status(403).json({ success: false, error: 'No eres el dueño de este video' });
        }

        // El filePath debe ser el archivo que realmente está guardado en el registro del video.
        if (!video.url_video || !video.url_video.endsWith('/' + filePath)) {
            return res.status(400).json({
                success: false,
                error: 'filePath no corresponde al video'
            });
        }

        const { data: existingJob } = await supabaseAdmin
            .from('video_jobs')
            .select('job_id, estado')
            .eq('video_id', videoId)
            .in('estado', ['pendiente', 'procesando'])
            .maybeSingle();

        if (existingJob) {
            return res.json({
                success: true,
                jobId: existingJob.job_id,
                message: 'Este video ya está en proceso',
                estado: existingJob.estado
            });
        }

        // Datos de branding del usuario (nunca falla: si no hay, van vacíos)
        const { nombreUsuario, username } = await obtenerDatosBranding(req.user.id);

        const stableJobId = `video_${videoId}`;

        const job = await videoQueue.add('process-video', {
            videoId,
            videoUrl: video.url_video,
            userId: req.user.id,
            bucket: BUCKET_VIDEOS,
            filePath,
            storage: 'r2',
            r2Key: filePath,
            audioUrl: audioUrl || null,
            nombreUsuario,
            username,
            temaId: meta.temaId,
            idiomaId: meta.idiomaId,
            permitirDescarga: meta.permitirDescarga,
            esSensible: meta.esSensible,
            permiteMeme: meta.permiteMeme
        }, {
            jobId: stableJobId
        });

        console.log(`📥 [QUEUE] Job creado: ${job.id} para video: ${videoId} (R2: ${filePath})`);
        console.log(`🏷️ [QUEUE] Branding: "${nombreUsuario || '(vacío)'}" / "@${username || '(vacío)'}"`);
        console.log(`🧭 [QUEUE] Publicación: tema=${meta.temaId || '-'} idioma=${meta.idiomaId || '-'} descarga=${meta.permitirDescarga} sensible=${meta.esSensible} meme=${meta.permiteMeme}`);
        if (audioUrl) {
            console.log(`🎵 [QUEUE] Audio de fondo: ${audioUrl}`);
        }

        await supabaseAdmin
            .from('video_jobs')
            .insert({
                video_id: videoId,
                usuario_id: req.user.id,
                job_id: job.id,
                estado: 'pendiente',
                audio_url: audioUrl || null,
                created_at: new Date().toISOString()
            });

        return res.json({
            success: true,
            jobId: job.id,
            message: 'Video en cola de procesamiento',
            estado: 'pendiente'
        });

    } catch (error) {
        console.error('❌ Error agregando a la cola:', error);
        return res.status(500).json({
            success: false,
            error: error.message || 'Error interno'
        });
    }
});

/* ================================================================
   GET /api/video/status/:jobId
================================================================ */
router.get('/status/:jobId', autenticar, async (req, res) => {
    try {
        const { jobId } = req.params;

        const { data: dbJob, error: dbError } = await supabaseAdmin
            .from('video_jobs')
            .select('*')
            .eq('job_id', jobId)
            .eq('usuario_id', req.user.id)
            .maybeSingle();

        if (dbError || !dbJob) {
            return res.status(404).json({ success: false, error: 'Job no encontrado' });
        }

        const job = await videoQueue.getJob(jobId);

        if (!job) {
            return res.json({
                success: true,
                jobId,
                estado: dbJob.estado,
                progreso: dbJob.estado === 'completado' ? 100 : 0
            });
        }

        const state = await job.getState();
        const progress = job.progress || 0;
        const failedReason = job.failedReason;
        const returnValue = job.returnvalue;

        let estado = 'pendiente';
        if (state === 'completed') estado = 'completado';
        else if (state === 'failed') estado = 'fallido';
        else if (state === 'active') estado = 'procesando';
        else if (state === 'waiting') estado = 'pendiente';
        else if (state === 'delayed') estado = 'pendiente';

        if (dbJob.estado !== estado) {
            await supabaseAdmin
                .from('video_jobs')
                .update({
                    estado,
                    progreso: progress,
                    error: failedReason || null,
                    updated_at: new Date().toISOString()
                })
                .eq('job_id', jobId);
        }

        const response = {
            success: true,
            jobId,
            estado,
            progreso: progress
        };

        if (estado === 'completado' && returnValue) {
            response.processedUrl = returnValue.processedUrl;
        }

        if (estado === 'fallido' && failedReason) {
            response.error = failedReason;
        }

        return res.json(response);

    } catch (error) {
        console.error('❌ Error consultando status:', error);
        return res.status(500).json({
            success: false,
            error: error.message || 'Error interno'
        });
    }
});

/* ================================================================
   GET /api/video/jobs
================================================================ */
router.get('/jobs', autenticar, async (req, res) => {
    try {
        const { data: jobs, error } = await supabaseAdmin
            .from('video_jobs')
            .select('job_id, video_id, estado, progreso, error, created_at, updated_at')
            .eq('usuario_id', req.user.id)
            .order('created_at', { ascending: false })
            .limit(50);

        if (error) {
            return res.status(500).json({ success: false, error: error.message });
        }

        return res.json({
            success: true,
            jobs: jobs || []
        });

    } catch (error) {
        console.error('❌ Error listando jobs:', error);
        return res.status(500).json({
            success: false,
            error: error.message || 'Error interno'
        });
    }
});

/* ================================================================
   DELETE /api/video/jobs/:jobId
================================================================ */
router.delete('/jobs/:jobId', autenticar, async (req, res) => {
    try {
        const { jobId } = req.params;

        const { data: dbJob } = await supabaseAdmin
            .from('video_jobs')
            .select('*')
            .eq('job_id', jobId)
            .eq('usuario_id', req.user.id)
            .maybeSingle();

        if (!dbJob) {
            return res.status(404).json({ success: false, error: 'Job no encontrado' });
        }

        if (dbJob.estado === 'procesando' || dbJob.estado === 'completado') {
            return res.status(400).json({
                success: false,
                error: 'No se puede cancelar un job que ya está procesando o completado'
            });
        }

        const job = await videoQueue.getJob(jobId);
        if (job) {
            await job.remove();
        }

        await supabaseAdmin
            .from('video_jobs')
            .update({ estado: 'cancelado', updated_at: new Date().toISOString() })
            .eq('job_id', jobId);

        return res.json({ success: true, message: 'Job cancelado' });

    } catch (error) {
        console.error('❌ Error cancelando job:', error);
        return res.status(500).json({
            success: false,
            error: error.message || 'Error interno'
        });
    }
});

module.exports = router;