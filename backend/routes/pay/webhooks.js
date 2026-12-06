// ================================================================
// ROUTES/PAY/WEBHOOKS.JS
// CSARIEL'S PAY - ROUTER DE WEBHOOKS CON LIBERACIÓN POR REGLA
// ================================================================
// Endpoints:
//   POST /api/pay/webhooks/stripe
//   POST /api/pay/webhooks/fintoc
//   POST /api/pay/webhooks/nowpayments
//
// Regla de liberación (Ronda 6):
//   - Cobro SIN pedido_id (chat, locales, P2P, live): se libera el
//     NETO de pendiente a disponible al confirmar.
//   - Cobro CON pedido_id (Mercado): NO se libera. El saldo queda en
//     pendiente_mxn hasta la regla de entrega del pedido (pendiente).
//   - 'requiere_revision': 200, sin liberar, sin reintentos.
//   - Errores tipados: reintentable -> 500; permanente -> 200 noRetry.
//
// v2 (Ronda 20): la liberación usa pay_liberar_saldo_intencion, que es
//   idempotente por intención (tabla pay_liberaciones). Un reenvío del
//   mismo cobro responde idempotent=true y NO vuelve a mover saldo.
// ================================================================

'use strict';

const express = require('express');
const router = express.Router();

const logger = require('../../utils/logger');
const core = require('../../services/pay/core');
const errors = require('../../services/pay/errors');

let supabaseAdmin = null;
try {
    const moduloSupabase = require('../../config/supabase');
    supabaseAdmin = moduloSupabase.supabaseAdmin || null;

    if (!supabaseAdmin) {
        logger.error(
            '[Pay Webhook] config/supabase no exporta supabaseAdmin. ' +
            'La liberación automática de saldo NO funcionará.'
        );
    }
} catch (err) {
    logger.error(
        `[Pay Webhook] No se pudo cargar config/supabase: ${err.message}. ` +
        'La liberación automática de saldo NO funcionará.'
    );
}

// ================================================================
// REGLA: ¿se libera de inmediato este cobro?
// ================================================================

function debeLiberarseAlConfirmar(resultado) {
    return resultado.accion === 'intencion_confirmada' &&
           !!resultado.intencion_id &&
           !resultado.pedido_id;
}

// ================================================================
// LIBERAR SALDO (pendiente -> disponible) por el monto NETO
// Usa la versión idempotente por intención.
// ================================================================

async function liberarSaldoDeIntencion(resultado) {
    try {
        if (!supabaseAdmin) {
            logger.warn('[Pay Webhook] supabaseAdmin no disponible, no se puede liberar saldo');
            return { ok: false, motivo: 'supabase_no_configurado' };
        }

        const intencionId = resultado.intencion_id;
        const cuentaId = resultado.cuenta_receptora_id;
        const montoNeto = Number(resultado.monto_confirmado);

        if (!intencionId || !cuentaId || !Number.isFinite(montoNeto) || montoNeto <= 0) {
            logger.error(
                `[Pay Webhook] CRÍTICO: confirmación sin intención, cuenta o monto válido. ` +
                `Revisión manual. intencion=${intencionId || 'desconocida'} ` +
                `cuenta=${cuentaId} monto=${resultado.monto_confirmado}`
            );
            return { ok: false, motivo: 'datos_faltantes' };
        }

        const { data, error } = await supabaseAdmin.rpc('pay_liberar_saldo_intencion', {
            p_intencion_id: intencionId,
            p_cuenta_id: cuentaId,
            p_monto_mxn: montoNeto
        });

        if (error) {
            logger.error(
                `[Pay Webhook] CRÍTICO: no se liberó saldo. Revisión manual. ` +
                `intencion=${intencionId} cuenta=${cuentaId} ` +
                `monto=${montoNeto} error=${error.message}`
            );
            return { ok: false, motivo: 'rpc_error', error: error.message };
        }

        if (data && data.idempotent === true) {
            logger.info(
                `[Pay Webhook] Liberación ya aplicada antes, sin cambios: ` +
                `intencion=${intencionId} cuenta=${cuentaId}`
            );
            return { ok: true, idempotente: true, monto_liberado: 0, data: data };
        }

        logger.info(
            `[Pay Webhook] Saldo liberado: cuenta=${cuentaId} neto=${montoNeto} ` +
            `intencion=${intencionId}`
        );

        return { ok: true, idempotente: false, monto_liberado: montoNeto, data: data };
    } catch (err) {
        logger.error(
            `[Pay Webhook] CRÍTICO: excepción liberando saldo intencion=${resultado.intencion_id}: ${err.message}`
        );
        return { ok: false, motivo: 'excepcion', error: err.message };
    }
}

// ================================================================
// MANEJADOR COMÚN
// ================================================================

async function manejarWebhook(proveedor, req, res) {
    const inicio = Date.now();
    const userAgent = req.headers['user-agent'] || 'unknown';
    const ip = req.headers['x-forwarded-for'] || req.ip || 'unknown';
    const logTag = `[Pay Webhook/${proveedor}]`;

    try {
        const resultado = await core.procesarWebhook(proveedor, req);
        const duracion = Date.now() - inicio;

        if (!resultado || typeof resultado !== 'object') {
            logger.error(`${logTag} core.procesarWebhook devolvió un valor inválido`);
            return res.status(500).json({
                received: false,
                status: 'error',
                proveedor: proveedor,
                error: 'Respuesta inválida del Core'
            });
        }

        // ---------- Liberación según la regla de pedido_id ----------
        let liberacion = null;

        if (resultado.status === 'ok' && resultado.accion === 'intencion_confirmada') {
            if (debeLiberarseAlConfirmar(resultado)) {
                liberacion = await liberarSaldoDeIntencion(resultado);

                if (!liberacion.ok) {
                    logger.error(
                        `${logTag} Pago confirmado pero saldo NO liberado. Revisión manual. ` +
                        `intencion=${resultado.intencion_id} motivo=${liberacion.motivo}`
                    );
                }
            } else {
                liberacion = { ok: false, motivo: 'retenido_por_pedido' };
                logger.info(
                    `${logTag} Cobro con pedido ${resultado.pedido_id}: saldo retenido en pendiente ` +
                    `(intencion=${resultado.intencion_id}, neto=${resultado.monto_confirmado})`
                );
            }
        }

        if (resultado.status === 'ok') {
            logger.info(
                `${logTag} OK (${duracion}ms) event=${resultado.event_id || 'N/A'} ` +
                `accion=${resultado.accion || 'ninguna'} ip=${ip}`
            );

            return res.status(200).json({
                received: true,
                status: 'ok',
                proveedor: proveedor,
                event_id: resultado.event_id || null,
                liberacion: liberacion
                    ? (liberacion.ok
                        ? (liberacion.idempotente ? 'ya_liberado' : 'liberado')
                        : liberacion.motivo)
                    : null
            });
        }

        if (resultado.status === 'duplicado') {
            logger.info(`${logTag} DUPLICADO (${duracion}ms) event=${resultado.event_id || 'N/A'}`);
            return res.status(200).json({
                received: true,
                status: 'duplicado',
                proveedor: proveedor,
                event_id: resultado.event_id || null
            });
        }

        if (resultado.status === 'ignorado') {
            logger.info(
                `${logTag} IGNORADO (${duracion}ms) event=${resultado.event_id || 'N/A'} ` +
                `motivo=${resultado.motivo || 'no_relevante'}`
            );
            return res.status(200).json({
                received: true,
                status: 'ignorado',
                proveedor: proveedor,
                event_id: resultado.event_id || null,
                motivo: resultado.motivo || null
            });
        }

        if (resultado.status === 'requiere_revision') {
            logger.error(
                `${logTag} REQUIERE REVISIÓN (${duracion}ms) event=${resultado.event_id || 'N/A'} ` +
                `motivo=${resultado.motivo} intencion=${resultado.intencion_id || 'N/A'}`
            );
            return res.status(200).json({
                received: true,
                status: 'requiere_revision',
                proveedor: proveedor,
                event_id: resultado.event_id || null,
                motivo: resultado.motivo || null,
                noRetry: true
            });
        }

        logger.warn(`${logTag} Status inesperado: ${resultado.status}`);
        return res.status(500).json({
            received: false,
            status: 'error',
            proveedor: proveedor,
            error: 'Estado de procesamiento desconocido'
        });

    } catch (err) {
        const duracion = Date.now() - inicio;

        if (err && err.code === 'FIRMA_INVALIDA') {
            logger.warn(`${logTag} FIRMA INVÁLIDA (${duracion}ms) ip=${ip} ua=${userAgent}`);
            return res.status(401).json({
                received: false,
                status: 'firma_invalida',
                proveedor: proveedor
            });
        }

        if (err && (err.code === 'WEBHOOK_PAYLOAD_INVALIDO' || err.code === 'PARAMETRO_REQUERIDO')) {
            logger.warn(`${logTag} PAYLOAD INVÁLIDO (${duracion}ms) motivo=${err.message}`);
            return res.status(400).json({
                received: false,
                status: 'payload_invalido',
                proveedor: proveedor,
                error: err.message
            });
        }

        if (err && typeof err.reintentable === 'boolean') {
            logger.error(
                `${logTag} ${err.reintentable ? 'REINTENTABLE' : 'PERMANENTE'} (${duracion}ms) ` +
                `code=${err.code} msg=${err.message}`
            );

            if (err.reintentable) {
                return res.status(500).json({
                    received: false,
                    status: 'error_reintentable',
                    proveedor: proveedor,
                    code: err.code
                });
            }

            return res.status(200).json({
                received: true,
                status: 'error_permanente',
                proveedor: proveedor,
                code: err.code,
                noRetry: true
            });
        }

        logger.error(
            `${logTag} ERROR DESCONOCIDO (${duracion}ms) ` +
            `msg=${err && err.message ? err.message : 'sin mensaje'}`
        );

        return res.status(500).json({
            received: false,
            status: 'error',
            proveedor: proveedor
        });
    }
}

// ================================================================
// ENDPOINTS
// ================================================================

router.post('/stripe', async function (req, res) {
    return manejarWebhook('stripe', req, res);
});

router.post('/fintoc', async function (req, res) {
    return manejarWebhook('fintoc', req, res);
});

router.post('/nowpayments', async function (req, res) {
    return manejarWebhook('nowpayments', req, res);
});

router.use(function (req, res) {
    return res.status(404).json({
        received: false,
        error: 'Webhook no encontrado'
    });
});

module.exports = router;