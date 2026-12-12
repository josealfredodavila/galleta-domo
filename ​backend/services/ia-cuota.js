/* ================================================================
   services/ia-cuota.js — CUOTA MENSUAL DE FUNCIONES IA (v1.0)
   ================================================================
   Control compartido de límites por plan para funciones con costo
   de proveedor (imagen, voz). Cada función tiene su propio contador.

   Falla cerrada: si no se puede leer la cuota, verificarCuota lanza
   error y el llamador responde 503. Nunca deja pasar sin contar.
================================================================ */

'use strict';

const supabaseAdmin = require('../lib/supabase-admin');

const LIMITE_GRATIS = 3;
const LIMITE_PRO = 50;

function inicioDelMesUTC() {
    const hoy = new Date();
    return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), 1)).toISOString();
}

async function obtenerPlanIA(usuarioId) {
    const { data, error } = await supabaseAdmin.rpc('obtener_membresia_usuario', {
        p_usuario_id: usuarioId
    });
    if (error) throw error;

    const membresia = Array.isArray(data) ? data[0] : data;
    const esPro = Boolean(
        membresia &&
        membresia.activa &&
        membresia.vence_at &&
        new Date(membresia.vence_at) > new Date()
    );

    return { esPro, limite: esPro ? LIMITE_PRO : LIMITE_GRATIS };
}

/**
 * contarUsos: función async que devuelve cuántas veces la función
 * ya se usó este mes para este usuario.
 */
async function verificarCuota({ usuarioId, contarUsos }) {
    const { esPro, limite } = await obtenerPlanIA(usuarioId);
    const usadas = await contarUsos();

    return {
        permitido: usadas < limite,
        esPro,
        limite,
        usadas,
        disponibles: Math.max(0, limite - usadas)
    };
}

async function contarUsosTts(usuarioId) {
    const { count, error } = await supabaseAdmin
        .from('ai_jobs')
        .select('id', { count: 'exact', head: true })
        .eq('usuario_id', usuarioId)
        .eq('tipo', 'tts')
        .gte('created_at', inicioDelMesUTC());

    if (error) throw error;
    return count || 0;
}

async function contarEdicionesImagen(usuarioId) {
    const { data, error } = await supabaseAdmin.rpc('contar_ediciones_ia_mes', {
        p_usuario_id: usuarioId
    });
    if (error) throw error;
    return Number(data) || 0;
}

module.exports = {
    verificarCuota,
    contarUsosTts,
    contarEdicionesImagen,
    LIMITE_GRATIS,
    LIMITE_PRO
};