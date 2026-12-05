'use strict';

/**
 * ================================================================
 * MERCADO · PEDIDOS (v5.2 · pagos USDT con mínimo y mensajes claros)
 * ================================================================
 *
 * Endpoints:
 *   POST /api/mercado/pedidos
 *   POST /api/mercado/pedidos/:id/estado
 *
 * v5.2:
 * - NOWPAYMENTS_MIN_USDT_TRC20 (opcional): si el total en USDT queda
 *   por debajo, el checkout responde 422 MONTO_MINIMO_CRIPTO antes de
 *   crear el pedido.
 * - Si NOWPayments rechaza el monto por mínimo, el pedido se cancela y
 *   se responde 422 MONTO_MINIMO_CRIPTO (en vez de un 503 genérico).
 * - Pedido en USDT: no se acepta hasta que el cobro esté pagado.
 * - Pedido en USDT: no se cancela si el cobro ya está en proceso o pagado.
 * - Csariel's Pay se carga de forma diferida (efectivo/transferencia no
 *   dependen de Pay).
 * - Tienda y repartidor: RFC validado obligatorio (Opción B).
 * ================================================================
 */

const express = require('express');
const { createClient } = require('@supabase/supabase-js');

const { calcularRetencionFiscal } = require('../services/mercado/fiscal');
const { obtenerTipoCambioUSDTMXN } = require('../services/mercado/tipoCambio');

const router = express.Router();

/* ================================================================
   CONFIGURACIÓN
================================================================ */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

/* Mínimo en USDT para pagar con NOWPayments (TRC20). Definir en Railway con el
   valor que muestre NOWPayments. Si está vacío, no se valida antes del cobro. */
const MINIMO_USDT_TRC20 = Number(process.env.NOWPAYMENTS_MIN_USDT_TRC20) || 0;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.warn('⚠️ Mercado pedidos: Supabase Admin no está configurado.');
}

const supabaseAdmin = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    })
    : null;

/* ================================================================
   CARGA DIFERIDA DE CSARIEL'S PAY
================================================================ */

let pagosCargados = false;
let modulosPago = null;

function cargarModulosPago() {
    if (pagosCargados) return modulosPago;

    pagosCargados = true;

    try {
        modulosPago = {
            core: require('../services/pay/core'),
            nowpayments: require('../services/pay/providers/nowpayments')
        };
        console.log('✅ [Mercado Pedidos] Csariel\'s Pay cargado para pagos USDT');
    } catch (error) {
        console.error('❌ [Mercado Pedidos] Csariel\'s Pay no disponible:', error.message);
        modulosPago = null;
    }

    return modulosPago;
}

/* ================================================================
   AUTENTICACIÓN
================================================================ */

async function autenticarUsuario(req, res, next) {
    try {
        if (!supabaseAdmin) {
            return res.status(500).json({ ok: false, error: 'Supabase Admin no configurado' });
        }

        const authorization = req.headers.authorization || '';
        if (!authorization.startsWith('Bearer ')) {
            return res.status(401).json({ ok: false, error: 'Falta token de autenticación' });
        }

        const token = authorization.slice(7).trim();
        if (!token) {
            return res.status(401).json({ ok: false, error: 'Token de autenticación vacío' });
        }

        const { data, error } = await supabaseAdmin.auth.getUser(token);
        if (error || !data || !data.user) {
            return res.status(401).json({ ok: false, error: 'Token inválido o expirado' });
        }

        req.usuario = data.user;
        next();
    } catch (error) {
        console.error('[Mercado Pedidos] Error autenticando:', error);
        return res.status(401).json({ ok: false, error: 'Error de autenticación' });
    }
}

/* ================================================================
   HELPERS
================================================================ */

const CODIGOS_CONFLICTO = [
    'PRODUCTO_NO_DISPONIBLE',
    'STOCK_INSUFICIENTE',
    'PRECIO_CAMBIADO',
    'SUBTOTAL_NO_COINCIDE',
    'TOTAL_NO_COINCIDE',
    'ORDER_STATE_CONFLICT'
];

/* Traduce los errores que la base lanza con código conocido a respuestas HTTP. */
function errorDeBase(error) {
    const mensaje = (error && error.message) || '';

    if (mensaje.includes('PEDIDO_NO_ENCONTRADO')) {
        return { status: 404, codigo: 'PEDIDO_NO_ENCONTRADO', error: 'Pedido no encontrado' };
    }
    if (mensaje.includes('CANTIDAD_INVALIDA') || mensaje.includes('ITEMS_INVALIDOS')) {
        return { status: 400, error: 'Datos del pedido inválidos' };
    }

    const conflicto = CODIGOS_CONFLICTO.find(c => mensaje.includes(c));
    if (conflicto) {
        const textos = {
            PRODUCTO_NO_DISPONIBLE: 'Uno o más productos ya no están disponibles. Revisa tu carrito.',
            STOCK_INSUFICIENTE: 'No hay stock suficiente para uno o más productos.',
            PRECIO_CAMBIADO: 'El precio de un producto cambió. Revisa tu carrito antes de confirmar.',
            SUBTOTAL_NO_COINCIDE: 'El total del pedido no coincide con los precios actuales. Revisa tu carrito.',
            TOTAL_NO_COINCIDE: 'El total del pedido no coincide con los cargos actuales. Revisa tu carrito.',
            ORDER_STATE_CONFLICT: 'El pedido cambió antes de completar la operación. Recarga el pedido.'
        };
        return { status: 409, codigo: conflicto, error: textos[conflicto] };
    }

    return null;
}

/* Errores fiscales: se registran aquí y se responden de forma neutra. */
function respuestaFiscalNeutra(error, contexto) {
    if (error && error.code === 'RFC_VALIDADO_REQUERIDO') {
        return {
            status: 409,
            codigo: 'TIENDA_NO_DISPONIBLE',
            error: 'Esta tienda no puede recibir pedidos en este momento. Intenta con otra tienda.'
        };
    }

    if (error && error.code === 'FISCAL_RULE_MISSING') {
        console.error(`[Mercado Pedidos] CRÍTICO: falta regla fiscal (${contexto}):`, error.clave_isr, error.clave_iva);
        return {
            status: 503,
            codigo: 'SERVICIO_NO_DISPONIBLE',
            error: 'No se pudo completar la operación. Intenta más tarde.'
        };
    }

    return null;
}

/* NOWPayments rechaza montos por debajo de su mínimo para la moneda/red. */
function esRechazoPorMinimo(error) {
    const mensaje = String((error && error.message) || '').toLowerCase();
    return mensaje.includes('less than minimal') || mensaje.includes('minimum');
}

function numeroPositivo(valor) {
    const n = Number(valor);
    return Number.isFinite(n) && n > 0;
}

function dinero(valor) {
    return Number((Number(valor) || 0).toFixed(2));
}

function textoLimitado(valor, maximo) {
    if (valor === undefined || valor === null) return null;
    const t = String(valor).trim();
    if (!t) return null;
    return t.slice(0, maximo);
}

function coordenada(valor, minimo, maximo) {
    if (valor === undefined || valor === null || valor === '') return null;
    const n = Number(valor);
    if (!Number.isFinite(n) || n < minimo || n > maximo) return undefined;
    return n;
}

function generarCodigoPedido() {
    const ahora = Date.now().toString(36).toUpperCase();
    const aleatorio = Math.random().toString(36).substring(2, 8).toUpperCase();
    return `PED-${ahora}-${aleatorio}`;
}

async function obtenerConfiguracion() {
    const { data, error } = await supabaseAdmin
        .from('mercado_configuracion')
        .select('clave, valor');
    if (error) throw error;

    const config = {};
    for (const row of data || []) config[row.clave] = row.valor;
    return config;
}

/**
 * Crea la intención de cobro en pay_intenciones (sin comisión de plataforma,
 * porque tiene pedido_id) y el pago en NOWPayments.
 * La cuenta receptora es la de la tienda (se crea si no existe).
 */
async function crearCobroCriptoPedido({ pedido, tienda, total, compradorId }) {
    const pagos = cargarModulosPago();

    if (!pagos) {
        const error = new Error('PAGOS_NO_DISPONIBLE');
        error.code = 'PAGOS_NO_DISPONIBLE';
        throw error;
    }

    const cuenta = await pagos.core.asegurarCuentaPay(tienda.usuario_id, {
        tipo: 'vendedor',
        tiendaId: tienda.id
    });

    const intencion = await pagos.core.crearIntencion({
        cuentaReceptoraId: cuenta.id,
        compradorId: compradorId,
        monto: total,
        metodo: 'usdt',
        codigoPais: 'MX',
        pedidoId: pedido.id,
        descripcion: `Pedido ${pedido.codigo}`,
        idempotencyKey: `mkt_pedido_${pedido.id}`,
        datosExtra: { origen: 'mercado', pedido_codigo: pedido.codigo }
    });

    const pago = await pagos.nowpayments.crearPago(intencion);

    return {
        intencion_id: intencion.id,
        public_token: intencion.public_token,
        pay_address: pago.pay_address,
        pay_amount: pago.pay_amount,
        pay_currency: pago.pay_currency,
        monto_mxn: total,
        expires_at: intencion.expires_at
    };
}

/* ================================================================
   CREAR PEDIDO
================================================================ */

router.post('/', autenticarUsuario, async (req, res) => {
    try {
        /* El comprador sale del token. El body no puede cambiarlo. */
        const compradorId = req.usuario.id;

        const body = req.body || {};

        const tiendaId = Number(body.tienda_id);
        const items = body.items;
        const tipoEntrega = body.tipo_entrega || 'delivery';
        const metodoPago = body.metodo_pago_comprador || 'efectivo';

        /* ----------------------------------------------------
           VALIDACIONES DE FORMA
        ---------------------------------------------------- */

        if (!numeroPositivo(tiendaId)) {
            return res.status(400).json({ ok: false, error: 'tienda_id inválido' });
        }

        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ ok: false, error: 'El pedido debe contener al menos un producto' });
        }

        if (items.length > 100) {
            return res.status(400).json({ ok: false, error: 'Demasiados productos en un pedido' });
        }

        if (!['delivery', 'pickup'].includes(tipoEntrega)) {
            return res.status(400).json({ ok: false, error: 'tipo_entrega inválido' });
        }

        if (!['efectivo', 'spei', 'usdt'].includes(metodoPago)) {
            return res.status(400).json({ ok: false, error: 'Método de pago no soportado' });
        }

        const direccionEntrega = textoLimitado(body.direccion_entrega, 300);
        const telefonoContacto = textoLimitado(body.telefono_contacto, 30);
        const notas = textoLimitado(body.notas, 300);

        if (tipoEntrega === 'delivery' && !direccionEntrega) {
            return res.status(400).json({ ok: false, error: 'La dirección de entrega es obligatoria' });
        }

        const latitudEntrega = coordenada(body.latitud_entrega, -90, 90);
        const longitudEntrega = coordenada(body.longitud_entrega, -180, 180);
        if (latitudEntrega === undefined || longitudEntrega === undefined) {
            return res.status(400).json({ ok: false, error: 'Coordenadas de entrega inválidas' });
        }

        /* Cantidades agrupadas por producto (sin confiar en precios del cliente) */
        const cantidades = {};
        for (const item of items) {
            const productoId = Number(item.producto_id);
            const cantidad = Number(item.cantidad);
            if (!Number.isInteger(productoId) || productoId <= 0) {
                return res.status(400).json({ ok: false, error: 'producto_id inválido' });
            }
            if (!Number.isInteger(cantidad) || cantidad <= 0 || cantidad > 1000) {
                return res.status(400).json({ ok: false, error: 'Cantidad inválida' });
            }
            cantidades[productoId] = (cantidades[productoId] || 0) + cantidad;
        }
        const productoIds = Object.keys(cantidades).map(Number);

        /* ----------------------------------------------------
           TIENDA (desde la base)
        ---------------------------------------------------- */

        const { data: tienda, error: tiendaError } = await supabaseAdmin
            .from('mercado_tiendas')
            .select('id, usuario_id, nombre_negocio, estado, acepta_delivery, acepta_pickup, envio_mxn, rfc_validado')
            .eq('id', tiendaId)
            .maybeSingle();
        if (tiendaError) throw tiendaError;

        if (!tienda) return res.status(404).json({ ok: false, error: 'Tienda no encontrada' });
        if (tienda.estado !== 'activa') return res.status(409).json({ ok: false, error: 'La tienda no está activa' });

        /* Opción B: sin RFC validado la tienda no recibe pedidos.
           El mensaje es neutro: el comprador no ve detalles fiscales. */
        if (tienda.rfc_validado !== true) {
            return res.status(409).json({
                ok: false,
                code: 'TIENDA_NO_DISPONIBLE',
                error: 'Esta tienda no puede recibir pedidos en este momento. Intenta con otra tienda.'
            });
        }

        if (tipoEntrega === 'delivery' && tienda.acepta_delivery === false) {
            return res.status(409).json({ ok: false, error: 'La tienda no acepta entregas' });
        }
        if (tipoEntrega === 'pickup' && tienda.acepta_pickup === false) {
            return res.status(409).json({ ok: false, error: 'La tienda no acepta pickup' });
        }

        /* ----------------------------------------------------
           PRECIOS Y STOCK (desde la base)
           Lectura previa para calcular. La función SQL vuelve a
           validar todo bajo bloqueo antes de escribir.
        ---------------------------------------------------- */

        const { data: productos, error: productosError } = await supabaseAdmin
            .from('mercado_productos')
            .select('id, nombre, precio_mxn, precio_promocion, stock, stock_ilimitado, fotos')
            .in('id', productoIds)
            .eq('tienda_id', tienda.id)
            .eq('activo', true);
        if (productosError) throw productosError;

        if (!productos || productos.length !== productoIds.length) {
            return res.status(409).json({ ok: false, error: 'Uno o más productos ya no están disponibles. Revisa tu carrito.' });
        }

        const itemsCalculados = [];
        let subtotal = 0;
        let totalItems = 0;

        for (const p of productos) {
            const cantidad = cantidades[p.id];

            if (!p.stock_ilimitado && Number(p.stock || 0) < cantidad) {
                return res.status(409).json({ ok: false, error: `Stock insuficiente para ${p.nombre}` });
            }

            const precio = Number(p.precio_promocion) > 0
                ? Number(p.precio_promocion)
                : Number(p.precio_mxn);

            if (!Number.isFinite(precio) || precio < 0) {
                return res.status(500).json({ ok: false, error: 'Producto con precio inválido' });
            }

            subtotal += dinero(precio * cantidad);
            totalItems += cantidad;

            itemsCalculados.push({
                producto_id: p.id,
                cantidad,
                precio_unitario: dinero(precio)
            });
        }

        subtotal = dinero(subtotal);

        /* ----------------------------------------------------
           CARGOS (configuración de la base)
        ---------------------------------------------------- */

        const config = await obtenerConfiguracion();
        const comisionVendedorPct = Number(config.comision_vendedor_porcentaje);
        const comisionRepartidorPct = Number(config.comision_repartidor_porcentaje);
        const comisionCompradorBase = Number(config.comision_comprador_mxn);

        if (!Number.isFinite(comisionVendedorPct) || !Number.isFinite(comisionRepartidorPct) || !Number.isFinite(comisionCompradorBase)) {
            throw new Error('Configuración de comisiones inválida');
        }

        const envio = tipoEntrega === 'delivery' ? dinero(tienda.envio_mxn || 0) : 0;
        const comisionVendedor = dinero(subtotal * (comisionVendedorPct / 100));
        const comisionRepartidor = dinero(envio * (comisionRepartidorPct / 100));
        const comisionComprador = dinero(comisionCompradorBase);
        const comisionTotal = dinero(comisionVendedor + comisionRepartidor + comisionComprador);
        const baseVendedor = dinero(subtotal - comisionVendedor);

        const total = dinero(subtotal + envio + comisionComprador);

        /* ----------------------------------------------------
           RETENCIÓN DEL VENDEDOR (la tienda ya tiene RFC validado)
        ---------------------------------------------------- */

        const fiscalVendedor = await calcularRetencionFiscal({
            supabaseAdmin,
            tipoParticipante: 'vendedor',
            tipoOperacion: 'venta_producto',
            baseMxn: subtotal,
            rfcValidado: true
        });

        const isrVendedor = dinero(fiscalVendedor.isr_retenido_mxn);
        const ivaVendedor = dinero(fiscalVendedor.iva_retenido_mxn);
        const montoVendedor = dinero(baseVendedor - isrVendedor - ivaVendedor);

        /* ----------------------------------------------------
           SNAPSHOT USDT/MXN (solo pagos en USDT)
        ---------------------------------------------------- */

        let snapshotFX = null;
        let criptoMonto = null;
        if (metodoPago === 'usdt') {
            snapshotFX = await obtenerTipoCambioUSDTMXN();
            criptoMonto = Number((total / snapshotFX.tipo_cambio_mxn).toFixed(8));

            /* Mínimo de NOWPayments: se valida antes de crear el pedido. */
            if (MINIMO_USDT_TRC20 > 0 && criptoMonto < MINIMO_USDT_TRC20) {
                const minimoMxn = dinero(MINIMO_USDT_TRC20 * snapshotFX.tipo_cambio_mxn);
                return res.status(422).json({
                    ok: false,
                    code: 'MONTO_MINIMO_CRIPTO',
                    error: `El monto mínimo para pagar en USDT es ${MINIMO_USDT_TRC20} USDT (≈ $${minimoMxn} MXN). Agrega más productos o elige otro método de pago.`,
                    minimo_usdt: MINIMO_USDT_TRC20,
                    minimo_mxn: minimoMxn
                });
            }
        }

        /* ----------------------------------------------------
           TRANSACCIÓN ATÓMICA EN LA BASE
        ---------------------------------------------------- */

        const pedidoPayload = {
            comprador_id: compradorId,
            codigo: generarCodigoPedido(),
            tipo_entrega: tipoEntrega,
            subtotal_mxn: subtotal,
            envio_mxn: envio,
            total_mxn: total,
            direccion_entrega: direccionEntrega,
            latitud_entrega: latitudEntrega,
            longitud_entrega: longitudEntrega,
            telefono_contacto: telefonoContacto,
            notas,
            forma_pago: metodoPago,
            metodo_pago_comprador: metodoPago,
            envio_cobrado_en_app: tipoEntrega === 'delivery',
            total_items: totalItems,
            comision_vendedor_mxn: comisionVendedor,
            comision_repartidor_mxn: comisionRepartidor,
            comision_comprador_mxn: comisionComprador,
            comision_total_plataforma_mxn: comisionTotal,
            monto_al_vendedor_mxn: montoVendedor,
            monto_al_repartidor_mxn: 0,
            iva_comision_mxn: 0,
            isr_retenido_vendedor_mxn: isrVendedor,
            iva_retenido_vendedor_mxn: ivaVendedor,
            isr_retenido_repartidor_mxn: 0,
            iva_retenido_repartidor_mxn: 0,
            cripto_usada: metodoPago === 'usdt' ? 'USDT' : null,
            cripto_monto: criptoMonto,
            tipo_cambio_mxn: snapshotFX ? snapshotFX.tipo_cambio_mxn : null,
            valor_cripto_mxn: snapshotFX ? dinero(total) : null,
            tipo_cambio_fuente: snapshotFX ? snapshotFX.tipo_cambio_fuente : null,
            tipo_cambio_at: snapshotFX ? snapshotFX.tipo_cambio_at : null
        };

        const { data: resultado, error: rpcError } = await supabaseAdmin.rpc('mercado_crear_pedido_atomico', {
            p_tienda_id: tienda.id,
            p_items: itemsCalculados,
            p_pedido: pedidoPayload
        });

        if (rpcError) {
            const conocido = errorDeBase(rpcError);
            if (conocido) {
                return res.status(conocido.status).json({ ok: false, error: conocido.error, code: conocido.codigo });
            }
            throw rpcError;
        }

        /* ----------------------------------------------------
           RESPUESTA (y cobro USDT si aplica)
        ---------------------------------------------------- */

        const { data: pedido, error: lecturaError } = await supabaseAdmin
            .from('mercado_pedidos')
            .select('id, codigo, estado, subtotal_mxn, envio_mxn, total_mxn, total_items, metodo_pago_comprador, cripto_monto, tipo_cambio_mxn, tipo_cambio_fuente, tipo_cambio_at')
            .eq('id', resultado.pedido_id)
            .single();
        if (lecturaError) throw lecturaError;

        let pago = null;

        if (metodoPago === 'usdt') {
            try {
                pago = await crearCobroCriptoPedido({ pedido, tienda, total, compradorId });
            } catch (errPago) {
                console.error('[Mercado Pedidos] No se pudo crear el cobro USDT:', errPago);

                /* Sin cobro no puede quedar un pedido activo: se cancela y se devuelve el stock. */
                await supabaseAdmin.rpc('mercado_cambiar_estado_pedido_atomico', {
                    p_pedido_id: pedido.id,
                    p_estado_esperado: 'pendiente',
                    p_nuevo_estado: 'cancelado',
                    p_cambios: {
                        cancelado_motivo: esRechazoPorMinimo(errPago)
                            ? 'Monto menor al mínimo de pago en cripto'
                            : 'No se pudo generar el pago en cripto',
                        cancelado_por: 'sistema',
                        cancelado_en: new Date().toISOString()
                    }
                });

                if (esRechazoPorMinimo(errPago)) {
                    return res.status(422).json({
                        ok: false,
                        code: 'MONTO_MINIMO_CRIPTO',
                        error: 'El monto de tu pedido es menor al mínimo para pagar en USDT. Agrega más productos o elige otro método de pago.'
                    });
                }

                return res.status(503).json({
                    ok: false,
                    code: 'PAGO_NO_DISPONIBLE',
                    error: 'No se pudo generar el pago en USDT. Intenta de nuevo en unos minutos.'
                });
            }
        }

        return res.status(201).json({ ok: true, pedido, pago });

    } catch (error) {
        console.error('[Mercado Pedidos] Error creando pedido:', error);

        const neutra = respuestaFiscalNeutra(error, 'checkout');
        if (neutra) {
            return res.status(neutra.status).json({ ok: false, code: neutra.codigo, error: neutra.error });
        }

        return res.status(500).json({ ok: false, error: 'No se pudo crear el pedido' });
    }
});

/* ================================================================
   MÁQUINA DE ESTADOS
================================================================ */

const TRANSICIONES = {
    pendiente: { vendedor: ['aceptado', 'rechazado'], comprador: ['cancelado'] },
    aceptado: { vendedor: ['preparando'] },
    preparando: { vendedor: ['listo'] },
    listo: { repartidor: ['asignado'] },
    asignado: { repartidor: ['en_camino'] },
    en_camino: { repartidor: ['entregado'] }
};

async function obtenerRolPedido(pedido, usuarioId) {
    if (pedido.comprador_id === usuarioId) return 'comprador';

    const { data: tienda } = await supabaseAdmin
        .from('mercado_tiendas')
        .select('usuario_id')
        .eq('id', pedido.tienda_id)
        .maybeSingle();

    if (tienda && tienda.usuario_id === usuarioId) return 'vendedor';
    if (pedido.repartidor_id === usuarioId) return 'repartidor';

    /* Repartidor que aún no está asignado: solo puede tomar pedidos "listo" */
    if (!pedido.repartidor_id && pedido.estado === 'listo') return 'repartidor';

    return null;
}

/* ================================================================
   POST /:id/estado
================================================================ */

router.post('/:id/estado', autenticarUsuario, async (req, res) => {
    try {
        const pedidoId = Number(req.params.id);
        if (!Number.isInteger(pedidoId) || pedidoId <= 0) {
            return res.status(400).json({ ok: false, error: 'ID de pedido inválido' });
        }

        const body = req.body || {};
        const nuevoEstado = body.estado;
        const motivo = textoLimitado(body.motivo, 200);

        if (typeof nuevoEstado !== 'string') {
            return res.status(400).json({ ok: false, error: 'Falta el nuevo estado' });
        }

        const { data: pedido, error: pedidoError } = await supabaseAdmin
            .from('mercado_pedidos')
            .select('id, comprador_id, tienda_id, repartidor_id, estado, envio_mxn, comision_repartidor_mxn, forma_pago')
            .eq('id', pedidoId)
            .maybeSingle();
        if (pedidoError) throw pedidoError;
        if (!pedido) return res.status(404).json({ ok: false, error: 'Pedido no encontrado' });

        const usuarioId = req.usuario.id;
        const rol = await obtenerRolPedido(pedido, usuarioId);
        if (!rol) return res.status(403).json({ ok: false, error: 'No tienes permisos sobre este pedido' });

        const permitidos = (TRANSICIONES[pedido.estado] && TRANSICIONES[pedido.estado][rol]) || [];
        if (!permitidos.includes(nuevoEstado)) {
            return res.status(409).json({
                ok: false,
                error: 'Transición de estado no permitida',
                estado_actual: pedido.estado,
                estado_solicitado: nuevoEstado,
                rol
            });
        }

        /* Pedido en USDT: no se acepta hasta que el cobro esté pagado. */
        if (pedido.forma_pago === 'usdt' && nuevoEstado === 'aceptado') {
            const { data: cobroPagado, error: errCobro } = await supabaseAdmin
                .from('pay_intenciones')
                .select('id')
                .eq('pedido_id', pedidoId)
                .eq('estado', 'paid')
                .limit(1)
                .maybeSingle();
            if (errCobro) throw errCobro;

            if (!cobroPagado) {
                return res.status(409).json({
                    ok: false,
                    code: 'PAGO_PENDIENTE',
                    error: 'El pago en USDT aún no se confirma. No se puede aceptar el pedido.'
                });
            }
        }

        /* Pedido en USDT: no se cancela si el cobro ya está en proceso o pagado. */
        if (pedido.forma_pago === 'usdt' && nuevoEstado === 'cancelado') {
            const { data: cobroEnCurso, error: errEnCurso } = await supabaseAdmin
                .from('pay_intenciones')
                .select('id')
                .eq('pedido_id', pedidoId)
                .in('estado', ['processing', 'paid'])
                .limit(1)
                .maybeSingle();
            if (errEnCurso) throw errEnCurso;

            if (cobroEnCurso) {
                return res.status(409).json({
                    ok: false,
                    code: 'PAGO_EN_CURSO',
                    error: 'El pago en USDT ya está en proceso o pagado. No se puede cancelar desde la app.'
                });
            }
        }

        const ahora = new Date().toISOString();
        const cambios = {};

        if (nuevoEstado === 'aceptado') cambios.aceptado_en = ahora;

        if (nuevoEstado === 'rechazado') {
            cambios.cancelado_motivo = motivo || 'Pedido rechazado por el vendedor';
            cambios.cancelado_por = 'vendedor';
            cambios.cancelado_en = ahora;
        }

        if (nuevoEstado === 'listo') cambios.listo_en = ahora;

        if (nuevoEstado === 'cancelado') {
            cambios.cancelado_motivo = motivo || 'Cancelado por el comprador';
            cambios.cancelado_por = 'comprador';
            cambios.cancelado_en = ahora;
        }

        if (nuevoEstado === 'asignado') {
            /* El repartidor debe estar verificado, activo y con RFC validado (Opción B).
               El id sale del token, nunca del body. */
            const { data: repartidor, error: repError } = await supabaseAdmin
                .from('mercado_repartidores')
                .select('usuario_id, estado_verificacion, activo, rfc_validado')
                .eq('usuario_id', usuarioId)
                .maybeSingle();
            if (repError) throw repError;

            if (!repartidor || repartidor.estado_verificacion !== 'activo' || repartidor.activo !== true) {
                return res.status(403).json({ ok: false, error: 'Tu cuenta de repartidor no está activa' });
            }

            if (repartidor.rfc_validado !== true) {
                return res.status(403).json({
                    ok: false,
                    code: 'REPARTIDOR_SIN_RFC',
                    error: 'Necesitas tener tu RFC validado para tomar entregas.'
                });
            }

            cambios.repartidor_id = usuarioId;
            cambios.asignado_en = ahora;
        }

        if (nuevoEstado === 'en_camino') cambios.en_camino_en = ahora;

        if (nuevoEstado === 'entregado') {
            cambios.entregado_en = ahora;

            const gananciaBase = Number(pedido.envio_mxn || 0) - Number(pedido.comision_repartidor_mxn || 0);
            cambios.ganancia_repartidor = dinero(Math.max(0, gananciaBase));

            const { data: repartidor, error: repError } = await supabaseAdmin
                .from('mercado_repartidores')
                .select('usuario_id, rfc_validado')
                .eq('usuario_id', usuarioId)
                .maybeSingle();
            if (repError) throw repError;
            if (!repartidor) return res.status(409).json({ ok: false, error: 'No existe el perfil de repartidor' });

            const fiscalRepartidor = await calcularRetencionFiscal({
                supabaseAdmin,
                tipoParticipante: 'repartidor',
                tipoOperacion: 'entrega_pedido',
                baseMxn: Number(pedido.envio_mxn || 0),
                rfcValidado: repartidor.rfc_validado === true
            });

            cambios.isr_retenido_repartidor_mxn = dinero(fiscalRepartidor.isr_retenido_mxn);
            cambios.iva_retenido_repartidor_mxn = dinero(fiscalRepartidor.iva_retenido_mxn);
            cambios.monto_al_repartidor_mxn = dinero(
                Math.max(0, gananciaBase - fiscalRepartidor.isr_retenido_mxn - fiscalRepartidor.iva_retenido_mxn)
            );
        }

        /* Cambio de estado atómico: valida el estado esperado, devuelve stock
           si corresponde y actualiza el pedido, todo en una transacción. */
        const { data: resultado, error: rpcError } = await supabaseAdmin.rpc('mercado_cambiar_estado_pedido_atomico', {
            p_pedido_id: pedidoId,
            p_estado_esperado: pedido.estado,
            p_nuevo_estado: nuevoEstado,
            p_cambios: cambios
        });

        if (rpcError) {
            const conocido = errorDeBase(rpcError);
            if (conocido) {
                return res.status(conocido.status).json({ ok: false, error: conocido.error, code: conocido.codigo });
            }
            throw rpcError;
        }

        /* Pedido cancelado con cobro USDT pendiente: la intención también se cancela.
           Si el pago llega después, el webhook lo marca para revisión en lugar de acreditarlo. */
        if (pedido.forma_pago === 'usdt' && nuevoEstado === 'cancelado') {
            const { error: errCancelarCobro } = await supabaseAdmin
                .from('pay_intenciones')
                .update({ estado: 'cancelled', updated_at: new Date().toISOString() })
                .eq('pedido_id', pedidoId)
                .eq('estado', 'pending');
            if (errCancelarCobro) {
                console.error('[Mercado Pedidos] No se pudo cancelar la intención USDT:', errCancelarCobro);
            }
        }

        return res.json({
            ok: true,
            pedido_id: resultado.pedido_id,
            estado_anterior: resultado.estado_anterior,
            estado: resultado.estado
        });

    } catch (error) {
        console.error('[Mercado Pedidos] Error cambiando estado:', error);

        if (error && error.code === 'RFC_VALIDADO_REQUERIDO') {
            return res.status(409).json({
                ok: false,
                code: 'REPARTIDOR_SIN_RFC',
                error: 'Necesitas tener tu RFC validado para completar entregas.'
            });
        }

        const neutra = respuestaFiscalNeutra(error, 'cambio_estado');
        if (neutra) {
            return res.status(neutra.status).json({ ok: false, code: neutra.codigo, error: neutra.error });
        }

        return res.status(500).json({ ok: false, error: 'No se pudo cambiar el estado del pedido' });
    }
});

module.exports = router;