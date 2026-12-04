'use strict';

/**
 * ================================================================
 * MERCADO · MOTOR FISCAL (v2 · Opción B: solo RFC validado)
 * ================================================================
 *
 * - Sin regla de contingencia: un participante sin RFC validado NO
 *   puede generar retenciones. Se lanza RFC_VALIDADO_REQUERIDO.
 * - rfcValidado debe ser true explícitamente. No hay valor por defecto.
 * - Las tasas se leen de mercado_configuracion (en porcentaje):
 *     retencion_isr_vendedor, retencion_iva_vendedor,
 *     retencion_isr_repartidor, retencion_iva_repartidor
 * - Si falta alguna tasa: FISCAL_RULE_MISSING.
 * - Las tasas siguen pendientes de confirmación por contador.
 * ================================================================
 */

const FISCAL_VERSION =
    process.env.MERCADO_REGLA_FISCAL_VERSION ||
    '2026-09-b';

function redondear(monto) {
    return Number((Number(monto) || 0).toFixed(2));
}

function convertirTasa(valor, clave) {
    const tasa = Number(valor);

    if (!Number.isFinite(tasa) || tasa < 0 || tasa > 100) {
        throw new Error(`Tasa fiscal inválida en configuración: ${clave}`);
    }

    return tasa / 100;
}

async function cargarTasasRfc(supabaseAdmin) {
    const claves = [
        'retencion_isr_vendedor',
        'retencion_iva_vendedor',
        'retencion_isr_repartidor',
        'retencion_iva_repartidor'
    ];

    const { data, error } = await supabaseAdmin
        .from('mercado_configuracion')
        .select('clave, valor')
        .in('clave', claves);

    if (error) {
        throw error;
    }

    const config = {};

    for (const row of data || []) {
        config[row.clave] = row.valor;
    }

    return config;
}

/**
 * Calcula la retención fiscal de un participante con RFC validado.
 *
 * @param {Object} params
 * @param {Object} params.supabaseAdmin
 * @param {'vendedor'|'repartidor'} params.tipoParticipante
 * @param {string} params.tipoOperacion
 * @param {number} params.baseMxn
 * @param {true} params.rfcValidado  - debe ser exactamente true
 */
async function calcularRetencionFiscal({
    supabaseAdmin,
    tipoParticipante,
    tipoOperacion,
    baseMxn,
    rfcValidado
}) {
    if (rfcValidado !== true) {
        const error = new Error(
            'El participante necesita RFC validado para esta operación'
        );
        error.code = 'RFC_VALIDADO_REQUERIDO';
        error.tipo_participante = tipoParticipante;
        throw error;
    }

    const base = Number(baseMxn);

    if (!Number.isFinite(base) || base < 0) {
        throw new Error('base_retencion_mxn inválida');
    }

    if (!['vendedor', 'repartidor'].includes(tipoParticipante)) {
        throw new Error('tipo_participante inválido');
    }

    const config = await cargarTasasRfc(supabaseAdmin);

    const claveIsr = `retencion_isr_${tipoParticipante}`;
    const claveIva = `retencion_iva_${tipoParticipante}`;

    if (config[claveIsr] === undefined || config[claveIva] === undefined) {
        const error = new Error(
            'No existe una regla fiscal configurada para esta operación'
        );
        error.code = 'FISCAL_RULE_MISSING';
        error.tipo_participante = tipoParticipante;
        error.clave_isr = claveIsr;
        error.clave_iva = claveIva;
        throw error;
    }

    const tasaIsr = convertirTasa(config[claveIsr], claveIsr);
    const tasaIva = convertirTasa(config[claveIva], claveIva);

    const isrRetenido = redondear(base * tasaIsr);
    const ivaRetenido = redondear(base * tasaIva);

    return {
        tipo_participante: tipoParticipante,
        tipo_operacion: tipoOperacion,
        base_retencion_mxn: redondear(base),
        tasa_isr: tasaIsr,
        tasa_iva: tasaIva,
        isr_retenido_mxn: isrRetenido,
        iva_retenido_mxn: ivaRetenido,
        iva_mxn: ivaRetenido,
        regla_fiscal: 'MERCADO_CONFIG_RFC_VALIDADO',
        version_regla_fiscal: FISCAL_VERSION,
        calculado_en: new Date().toISOString()
    };
}

module.exports = {
    FISCAL_VERSION,
    calcularRetencionFiscal
};