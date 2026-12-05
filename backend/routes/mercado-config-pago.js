'use strict';

/**
 * ================================================================
 * MERCADO · CONFIGURACIÓN DE PAGO (público, sin sesión)
 *   GET /api/mercado/config-pago
 *
 * Devuelve el mínimo para pagar con USDT (TRC20) en pesos y en USDT.
 * El mínimo sale de NOWPAYMENTS_MIN_USDT_TRC20, la misma variable que
 * usa routes/mercado-pedidos.js para validar, así que el aviso del
 * checkout y la validación del servidor nunca dan números distintos.
 *
 * Si el tipo de cambio no está disponible, responde minimo_mxn = null
 * y el checkout no bloquea la opción: el servidor sigue validando.
 * ================================================================
 */

const express = require('express');
const { obtenerTipoCambioUSDTMXN } = require('../services/mercado/tipoCambio');

const router = express.Router();

const MINIMO_USDT_TRC20 = Number(process.env.NOWPAYMENTS_MIN_USDT_TRC20) || 0;

router.get('/', async (req, res) => {
    const base = {
        ok: true,
        metodo: 'usdt',
        red: 'usdttrc20',
        activo: MINIMO_USDT_TRC20 > 0,
        minimo_usdt: MINIMO_USDT_TRC20 > 0 ? MINIMO_USDT_TRC20 : null
    };

    if (!base.activo) {
        return res.json({ ...base, minimo_mxn: null, tipo_cambio_mxn: null });
    }

    try {
        const fx = await obtenerTipoCambioUSDTMXN();
        const tipoCambio = Number(fx && fx.tipo_cambio_mxn);

        if (!Number.isFinite(tipoCambio) || tipoCambio <= 0) {
            throw new Error('tipo de cambio inválido');
        }

        /* Redondeo hacia arriba: si el total alcanza este valor, alcanza el mínimo. */
        const minimoMxn = Math.ceil(MINIMO_USDT_TRC20 * tipoCambio * 100) / 100;

        return res.json({
            ...base,
            minimo_mxn: minimoMxn,
            tipo_cambio_mxn: tipoCambio
        });
    } catch (error) {
        console.error('[Mercado Config Pago] No se pudo calcular el mínimo en MXN:', error.message);
        return res.json({ ...base, minimo_mxn: null, tipo_cambio_mxn: null });
    }
});

module.exports = router;