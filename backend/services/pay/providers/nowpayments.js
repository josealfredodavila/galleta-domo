// ================================================================
// SERVICES/PAY/PROVIDERS/NOWPAYMENTS.JS
// CSARIEL'S PAY - ADAPTER DE NOWPAYMENTS (USDT / USDC)
// ================================================================
// Versión de la Ronda 4:
//   - logger.warn (la forma estándar de utils/logger.js).
//   - ipn_callback_url SIEMPRE explícita: /api/pay/webhooks/nowpayments.
//     Sin PUBLIC_URL no se crea el pago (falla cerrado).
//   - red_cripto de la intención; si no existe, la red por defecto del método.
//   - price_currency configurable (NOWPAYMENTS_PRICE_CURRENCY, default 'mxn').
//   - procesarWebhook devuelve monto_mxn_evento (price_amount) para que el
//     core lo compare con la intención.
// ================================================================

'use strict';

const { supabaseAdmin } = require('../../../config/supabase');
const logger = require('../../../utils/logger');
const errors = require('../errors');

let verificarFirmaNowPayments;
try {
    const sigUtils = require('../../../utils/nowpayments-sig');
    verificarFirmaNowPayments = sigUtils.verificarFirmaNowPayments;
} catch (errCarga) {
    logger.warn(`[NOWPayments] No se pudo cargar utils/nowpayments-sig.js: ${errCarga.message}`);
    verificarFirmaNowPayments = null;
}

// ================================================================
// CONFIGURACIÓN
// ================================================================

const NOWPAYMENTS_API_KEY = process.env.NOWPAYMENTS_API_KEY;
const NOWPAYMENTS_IPN_SECRET = process.env.NOWPAYMENTS_IPN_SECRET;
const NOWPAYMENTS_API_BASE = 'https://api.nowpayments.io/v1';
const NOWPAYMENTS_TIMEOUT_MS = 15000;

// Moneda en la que se fija el precio del cobro. Debe confirmarse con NOWPayments.
const NOWPAYMENTS_PRICE_CURRENCY = (process.env.NOWPAYMENTS_PRICE_CURRENCY || 'mxn').toLowerCase();

// URL pública del proyecto. Obligatoria para crear pagos de Csariel's Pay.
const PUBLIC_URL = process.env.PUBLIC_URL || null;

// Ruta del callback. Debe coincidir con routes/pay/webhooks.js montado en /api/pay/webhooks.
const RUTA_IPN_PAY = '/api/pay/webhooks/nowpayments';

// ================================================================
// REDES PERMITIDAS
// ================================================================

const REDES_PERMITIDAS = {
    'usdttrc20': { moneda: 'USDT', red: 'TRON',     minimo_usd: 1  },
    'usdtbsc':   { moneda: 'USDT', red: 'BSC',      minimo_usd: 1  },
    'usdtmatic': { moneda: 'USDT', red: 'Polygon',  minimo_usd: 1  },
    'usdtsol':   { moneda: 'USDT', red: 'Solana',   minimo_usd: 1  },
    'usdterc20': { moneda: 'USDT', red: 'Ethereum', minimo_usd: 20 },

    'usdcsol':   { moneda: 'USDC', red: 'Solana',   minimo_usd: 1  },
    'usdcmatic': { moneda: 'USDC', red: 'Polygon',  minimo_usd: 1  },
    'usdcbsc':   { moneda: 'USDC', red: 'BSC',      minimo_usd: 1  },
    'usdc':      { moneda: 'USDC', red: 'Ethereum', minimo_usd: 20 }
};

// Red por defecto para cada método (la más económica)
const RED_POR_METODO = {
    usdt: 'usdttrc20',
    usdc: 'usdcmatic'
};

// ================================================================
// ESTADOS DE NOWPAYMENTS
// ================================================================

const ESTADOS_CONFIRMADOS = ['finished', 'confirmed'];
const ESTADOS_FALLIDOS = ['failed', 'refunded', 'expired', 'canceled', 'cancelled'];
const ESTADOS_EN_PROCESO = ['waiting', 'confirming', 'sending', 'partially_paid'];

// ================================================================
// HELPERS HTTP
// ================================================================

function verificarConfiguracion() {
    if (!NOWPAYMENTS_API_KEY) {
        throw errors.errorProveedorNoConfigurado('nowpayments (falta NOWPAYMENTS_API_KEY)');
    }
}

function verificarSupabaseAdmin() {
    if (!supabaseAdmin) {
        throw errors.errorProveedorNoConfigurado('supabase');
    }
}

async function llamarNowPayments(metodo, ruta, cuerpo) {
    verificarConfiguracion();

    const url = `${NOWPAYMENTS_API_BASE}${ruta}`;

    const opciones = {
        method: metodo,
        headers: {
            'x-api-key': NOWPAYMENTS_API_KEY,
            'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(NOWPAYMENTS_TIMEOUT_MS)
    };

    if (cuerpo !== undefined && cuerpo !== null) {
        opciones.body = JSON.stringify(cuerpo);
    }

    let respuesta;
    try {
        respuesta = await fetch(url, opciones);
    } catch (errFetch) {
        logger.error(`[NOWPayments] Error de red en ${metodo} ${ruta}: ${errFetch.message}`);

        if (errFetch.name === 'TimeoutError' || errFetch.name === 'AbortError') {
            throw errors.errorProveedorTimeout('nowpayments');
        }

        throw errors.errorProveedorErrorTemporal('nowpayments', {
            motivo: errFetch.message
        });
    }

    let data;
    const textoRespuesta = await respuesta.text();

    try {
        data = textoRespuesta ? JSON.parse(textoRespuesta) : {};
    } catch (errJson) {
        logger.error(`[NOWPayments] Respuesta no-JSON en ${metodo} ${ruta}`);
        throw errors.errorProveedorErrorTemporal('nowpayments', {
            motivo: 'respuesta_invalida',
            http_status: respuesta.status
        });
    }

    if (!respuesta.ok) {
        const esTemporal = respuesta.status >= 500 || respuesta.status === 429;
        const motivo = data && (data.message || data.error)
            ? (data.message || data.error)
            : `HTTP ${respuesta.status}`;

        logger.error(`[NOWPayments] Error ${respuesta.status} en ${metodo} ${ruta}: ${motivo}`);

        if (esTemporal) {
            throw errors.errorProveedorErrorTemporal('nowpayments', {
                http_status: respuesta.status,
                motivo: motivo
            });
        }

        throw errors.errorProveedorRechazo('nowpayments', motivo, {
            http_status: respuesta.status
        });
    }

    return data;
}

// ================================================================
// RESOLVER RED
// ================================================================
// Prioridad: red elegida en la intención -> red por defecto del método.
// La red debe pertenecer a la familia del método (usdt* o usdc*).
// ================================================================

function resolverRed(metodo, redElegida) {
    const familia = String(metodo || '').toLowerCase();

    if (!RED_POR_METODO[familia]) {
        throw errors.errorMetodoInvalido(metodo);
    }

    const red = redElegida
        ? String(redElegida).toLowerCase()
        : RED_POR_METODO[familia];

    if (!REDES_PERMITIDAS[red] || !red.startsWith(familia)) {
        throw errors.errorMetodoInvalido(metodo);
    }

    return red;
}

// ================================================================
// CREAR PAGO (Payment en NOWPayments)
// ================================================================
// Args: intencion -> fila de pay_intenciones.
// Devuelve: provider_payment_id, provider_reference (pay_address), etc.
// ================================================================

async function crearPago(intencion) {
    verificarSupabaseAdmin();
    verificarConfiguracion();

    if (!intencion || !intencion.id) {
        throw errors.errorParametroRequerido('intencion');
    }

    // Reutilizar un payment ya creado para esta intención
    if (intencion.provider_payment_id && intencion.provider_reference) {
        logger.info(`[NOWPayments] Reusando payment existente para intención ${intencion.id}`);

        return {
            provider_payment_id: intencion.provider_payment_id,
            provider_reference: intencion.provider_reference,
            pay_address: intencion.provider_reference,
            reutilizado: true
        };
    }

    // Fallar cerrado si no hay URL pública: sin callback, el cobro nunca se confirma.
    if (!PUBLIC_URL) {
        logger.error('[NOWPayments] PUBLIC_URL no configurada: no se crea el pago');
        throw errors.errorProveedorNoConfigurado('nowpayments (falta PUBLIC_URL)');
    }

    const red = resolverRed(intencion.metodo_pago, intencion.red_cripto);

    const orderId = `csariels_${intencion.id}`;
    const ipnCallbackUrl = `${PUBLIC_URL}${RUTA_IPN_PAY}`;

    const payload = {
        price_amount: Number(intencion.monto),
        price_currency: NOWPAYMENTS_PRICE_CURRENCY,
        pay_currency: red,
        order_id: orderId,
        order_description: `Csariel's Pay | ${intencion.public_token} | ${intencion.descripcion || ''}`.slice(0, 200),
        ipn_callback_url: ipnCallbackUrl,
        is_fixed_rate: false,
        is_fee_paid_by_user: false
    };

    let respuesta;
    try {
        respuesta = await llamarNowPayments('POST', '/payment', payload);
    } catch (errNP) {
        logger.error(`[NOWPayments] Error creando payment: ${errNP.message}`);
        throw errNP;
    }

    if (!respuesta || !respuesta.payment_id) {
        logger.error(`[NOWPayments] Respuesta sin payment_id: ${JSON.stringify(respuesta).slice(0, 300)}`);
        throw errors.errorProveedorErrorTemporal('nowpayments', {
            motivo: 'respuesta_sin_payment_id'
        });
    }

    const paymentId = String(respuesta.payment_id);
    const payAddress = respuesta.pay_address || null;

    const { error: errUpdate } = await supabaseAdmin
        .from('pay_intenciones')
        .update({
            provider_payment_id: paymentId,
            provider_reference: payAddress,
            updated_at: new Date().toISOString()
        })
        .eq('id', intencion.id);

    if (errUpdate) {
        // No se lanza: el payment ya existe en NOWPayments. El webhook lo reconcilia.
        logger.error(`[NOWPayments] Error guardando payment en intención: ${errUpdate.message}`);
    }

    logger.info(
        `[NOWPayments] Payment creado: ${paymentId} para intención ${intencion.id} ` +
        `(${red}, ${intencion.monto} ${NOWPAYMENTS_PRICE_CURRENCY.toUpperCase()})`
    );

    return {
        provider_payment_id: paymentId,
        provider_reference: payAddress,
        pay_address: payAddress,
        pay_amount: respuesta.pay_amount || null,
        pay_currency: respuesta.pay_currency || red,
        payment_url: respuesta.payment_url || null,
        order_id: orderId,
        reutilizado: false
    };
}

// ================================================================
// PROCESAR WEBHOOK
// ================================================================
// Args: req -> req.body (JSON), req.rawBody (opcional), req.headers.
// Devuelve el resultado que consume core.procesarWebhook.
// ================================================================

async function procesarWebhook(req) {
    verificarSupabaseAdmin();

    const body = req.body || {};
    const firma = req.headers['x-nowpayments-sig'] || req.headers['x-signature'];

    let firmaValida = false;

    if (!NOWPAYMENTS_IPN_SECRET) {
        logger.warn('[NOWPayments] IPN secret no configurado');
    } else if (!firma) {
        logger.warn('[NOWPayments] Webhook sin firma');
    } else if (!verificarFirmaNowPayments) {
        logger.error('[NOWPayments] utils/nowpayments-sig.js no disponible');
    } else {
        try {
            firmaValida = verificarFirmaNowPayments(
                body,
                req.rawBody,
                firma,
                NOWPAYMENTS_IPN_SECRET
            ) === true;
        } catch (errFirma) {
            logger.warn(`[NOWPayments] Error verificando firma: ${errFirma.message}`);
            firmaValida = false;
        }
    }

    if (!firmaValida) {
        return {
            firma_valida: false,
            event_id: null,
            tipo_evento: null,
            accion: 'ignorar',
            intencion_id: null,
            provider_transaction_id: null,
            provider_status: null,
            provider_fee_mxn: 0,
            network_fee_mxn: 0,
            monto_mxn_evento: null,
            metadata: {},
            payload_crudo: body
        };
    }

    const paymentId = body.payment_id ? String(body.payment_id) : null;
    const orderId = body.order_id || null;
    const paymentStatus = String(body.payment_status || '').toLowerCase();
    const actuallyPaid = body.actually_paid || null;
    const payAddress = body.pay_address || null;

    // order_id = "csariels_<uuid>"
    let intencionId = null;

    if (orderId && String(orderId).startsWith('csariels_')) {
        intencionId = String(orderId).slice('csariels_'.length);
    }

    // Respaldo: buscar por provider_payment_id
    if (!intencionId && paymentId) {
        const { data: encontrada } = await supabaseAdmin
            .from('pay_intenciones')
            .select('id')
            .eq('provider_payment_id', paymentId)
            .maybeSingle();

        if (encontrada) {
            intencionId = encontrada.id;
        }
    }

    // NOWPayments no envía event_id: se usa payment_id + estado.
    const eventId = paymentId ? `${paymentId}_${paymentStatus}` : null;

    let accion = 'ignorar';

    if (ESTADOS_CONFIRMADOS.includes(paymentStatus)) {
        if (intencionId) {
            accion = 'confirmar_intencion';
        } else {
            logger.warn(
                `[NOWPayments] Pago confirmado sin intención mapeable: order_id=${orderId} payment_id=${paymentId}`
            );
        }
    } else if (ESTADOS_FALLIDOS.includes(paymentStatus)) {
        accion = 'ignorar';
    } else if (ESTADOS_EN_PROCESO.includes(paymentStatus)) {
        accion = 'ignorar';
    }

    // Monto en la moneda del precio (price_amount), para comparar con la intención.
    const montoEvento = body.price_amount !== undefined && body.price_amount !== null
        ? Number(body.price_amount)
        : null;

    return {
        firma_valida: true,
        event_id: eventId,
        tipo_evento: `payment.${paymentStatus}`,
        accion: accion,
        intencion_id: intencionId,
        provider_transaction_id: paymentId,
        provider_status: paymentStatus,
        provider_fee_mxn: 0,
        network_fee_mxn: 0,
        monto_mxn_evento: Number.isFinite(montoEvento) ? montoEvento : null,
        metadata: {
            nowpayments_payment_id: paymentId,
            nowpayments_order_id: orderId,
            nowpayments_status: paymentStatus,
            nowpayments_pay_address: payAddress,
            nowpayments_actually_paid: actuallyPaid,
            nowpayments_pay_currency: body.pay_currency || null,
            nowpayments_price_amount: body.price_amount || null,
            nowpayments_price_currency: body.price_currency || null
        },
        payload_crudo: body
    };
}

// ================================================================
// CONSULTAR ESTADO DE UN PAYMENT (reconciliación)
// ================================================================

async function consultarPago(paymentId) {
    if (!paymentId) {
        throw errors.errorParametroRequerido('paymentId');
    }

    return llamarNowPayments('GET', `/payment/${encodeURIComponent(paymentId)}`, null);
}

// ================================================================
// EXPORTACIONES
// ================================================================

module.exports = {
    crearPago: crearPago,
    procesarWebhook: procesarWebhook,
    consultarPago: consultarPago,
    REDES_PERMITIDAS: REDES_PERMITIDAS,
    RED_POR_METODO: RED_POR_METODO,
    RUTA_IPN_PAY: RUTA_IPN_PAY
};