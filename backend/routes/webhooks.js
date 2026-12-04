// ================================================================
// backend/routes/webhooks.js — Csariel's
// Montado en /api/webhook
//   POST /api/webhook/nowpayments → IPN de NOWPayments (firma verificada)
//       csariels_ → Csariel's Pay (routes/pay/webhooks.js)
//       LP-     → Live Pass
//       DON-    → donaciones de live
//       TRX-    → accesos de pago a lives
//       muro_   → ventas P2P del Muro
//       MKT-    → pagos de campañas de marketing  (nowpayments-marketing.js)
//       MKC-    → compras del Marketplace de canales
//       NET-    → paquetes de Internet
//       PRO-    → membresía PRO
//       ANU-    → pagos de anuncios del carrusel
//       resto   → si payment_id existe en pay_intenciones → Csariel's Pay;
//                 si no → membresía de Mercado (por payment_id)
//   POST /api/webhook/membresia   → membresía PRO
//   POST /api/webhook/stripe      → placeholder
//   POST /api/webhook/fintoc      → placeholder
//
// Versión de la Ronda 5:
//   - Los cobros csariels_ (o cualquier payment_id registrado en
//     pay_intenciones) se reenvían al router de Csariel's Pay, que valida
//     la firma otra vez, confirma de forma idempotente y libera el saldo.
//   - Si la consulta a pay_intenciones falla, se responde 500 para que
//     NOWPayments reintente. No se cae en membresía por error.
// v3: MKT- usa el manejador de campañas con confirmación única.
// ================================================================

const express = require('express');
const router = express.Router();

const { verificarFirmaNowPayments } = require('../utils/nowpayments-sig');
const nowpayments = require('./webhooks/nowpayments');
const ventas = require('./webhooks/nowpayments-ventas');
const marketingPagos = require('./webhooks/nowpayments-marketing');
const marketplaceCanal = require('./webhooks/nowpayments-marketplace');
const { handleWebhookMembresia } = require('./membresia-webhook-handler');
const { handleWebhookInternet } = require('./webhooks/nowpayments-internet');
const payWebhooks = require('./pay/webhooks');
const { supabaseAdmin } = require('../config/supabase');

// Carga protegida del módulo de anuncios (no tumba la app si falta)
let anunciosPagos = null;
try {
    anunciosPagos = require('../services/anuncios/pagos-anuncio');
} catch (e) {
    console.error('[ANU] módulo no cargado:', e.message);
}

const NOWPAYMENTS_IPN_SECRET = process.env.NOWPAYMENTS_IPN_SECRET;
const PREFIJO_PAY = 'csariels_';

const log = (...args) => console.log('[Webhook]', ...args);
const logError = (...args) => console.error('[Webhook ERROR]', ...args);

function firmaValida(req) {
    if (!NOWPAYMENTS_IPN_SECRET) {
        logError('NOWPAYMENTS_IPN_SECRET ausente: se rechazan todos los IPN');
        return false;
    }
    return verificarFirmaNowPayments(
        req.body,
        req.rawBody,
        req.headers['x-nowpayments-sig'],
        NOWPAYMENTS_IPN_SECRET
    );
}

/**
 * Reenvía la petición al router de Csariel's Pay. Ese router tiene la ruta
 * POST /nowpayments, así que se reescribe req.url para que coincida.
 * El router responde por sí mismo; el next solo se usa si no encontró ruta.
 */
function enviarAPagos(req, res) {
    const urlOriginal = req.url;
    req.url = '/nowpayments';

    payWebhooks(req, res, function (err) {
        req.url = urlOriginal;

        if (res.headersSent) return;

        if (err) {
            logError('Router de pagos falló:', err.message);
            return res.status(500).json({ ok: false, error: 'interno' });
        }

        return res.status(404).json({ ok: false, error: 'ruta_pagos_no_encontrada' });
    });
}

/**
 * ¿Este payment_id pertenece a un cobro de Csariel's Pay?
 * Si la consulta falla, lanza error para que el IPN se reintente (fail closed).
 */
async function esPagoDePay(paymentId) {
    if (!paymentId || !supabaseAdmin) return false;

    const { data, error } = await supabaseAdmin
        .from('pay_intenciones')
        .select('id')
        .eq('provider_payment_id', String(paymentId))
        .maybeSingle();

    if (error) {
        throw new Error(`consulta pay_intenciones: ${error.message}`);
    }

    return !!data;
}

// POST /api/webhook/nowpayments
router.post('/nowpayments', async (req, res) => {
    try {
        if (!firmaValida(req)) {
            logError('Firma inválida en /nowpayments');
            return res.status(401).json({ ok: false, error: 'firma' });
        }

        const data = req.body || {};
        const orderId = String(data.order_id || '');
        const orderUpper = orderId.toUpperCase();
        const npStatus = String(data.payment_status || '').toLowerCase();

        log('IPN', { order_id: orderId, status: npStatus, payment_id: data.payment_id });

        // Csariel's Pay: primero, para que nunca caiga en membresía.
        if (orderId.startsWith(PREFIJO_PAY)) {
            return enviarAPagos(req, res);
        }

        if (orderUpper.startsWith('LP-')) {
            return nowpayments.procesarLivePass(orderId, npStatus, data, res);
        }
        if (orderUpper.startsWith('DON-')) {
            return nowpayments.procesarDonacion(orderId, npStatus, data, res);
        }
        if (orderUpper.startsWith('TRX-')) {
            return nowpayments.procesarTransmision(orderId, npStatus, data, res);
        }
        if (orderUpper.startsWith('MURO_')) {
            return ventas.procesarVentaMuro(orderId.slice(5), npStatus, data, res);
        }
        if (orderUpper.startsWith('MKT-')) {
            return marketingPagos.procesarPagoMarketing(orderId.slice(4), npStatus, data, res);
        }
        if (orderUpper.startsWith('MKC-')) {
            return marketplaceCanal.procesarCompraMarketplace(orderId, npStatus, data, res);
        }
        if (orderUpper.startsWith('NET-')) {
            return handleWebhookInternet(req, res);
        }
        if (orderUpper.startsWith('PRO-')) {
            return handleWebhookMembresia(req, res);
        }

        if (orderUpper.startsWith('ANU-')) {
            if (!anunciosPagos) {
                logError(`ANU recibido pero módulo no disponible: ${orderId}`);
                return res.status(200).json({ ok: true, ignorado: 'modulo_anu_no_disponible' });
            }
            return anunciosPagos.procesarPagoAnuncio(orderId, npStatus, data, res);
        }

        // Sin prefijo conocido: si el payment_id es de Csariel's Pay, va allá.
        if (await esPagoDePay(data.payment_id)) {
            log(`payment_id ${data.payment_id} pertenece a Csariel's Pay, reenviando`);
            return enviarAPagos(req, res);
        }

        // Resto (membresía de Mercado): busca por payment_id.
        return nowpayments.procesarMembresia(npStatus, data, res);
    } catch (e) {
        logError('/nowpayments:', e.message);
        return res.status(500).json({ ok: false, error: 'interno' });
    }
});

// POST /api/webhook/membresia
router.post('/membresia', async (req, res) => {
    try {
        if (!firmaValida(req)) {
            logError('Firma inválida en /membresia');
            return res.status(401).json({ ok: false, error: 'firma' });
        }
        return handleWebhookMembresia(req, res);
    } catch (e) {
        logError('/membresia:', e.message);
        return res.status(500).json({ ok: false, error: 'interno' });
    }
});

// Placeholders
router.post('/stripe', (req, res) => res.status(200).json({ received: true }));
router.post('/fintoc', (req, res) => res.status(200).json({ received: true }));

// GET /api/webhook/health
router.get('/health', (req, res) => {
    res.status(200).json({
        status: 'ok',
        router: 'webhooks',
        firma_configurada: !!NOWPAYMENTS_IPN_SECRET,
        modulo_anu_cargado: !!anunciosPagos,
        pagos_pay_cargado: !!payWebhooks,
        timestamp: new Date().toISOString()
    });
});

module.exports = router;