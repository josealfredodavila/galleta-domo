// ================================================================
// MARQUINHOS · BRAIN v7.9
// Memoria por usuario (RAG) + filtro de recuerdos + respuestas locales
// + MÚSICA (Deezer: enlace de canción, sin audio)
// + EVENTOS (Ticketmaster Discovery: solo lectura, enlace oficial)
// + ESTADO REAL DE MENSAJES / SOLICITUDES / BLOQUEADOS (Supabase)
//
// v7.9 — Un solo intento contra /api/ai/chat-pet. Se eliminan el
//        fallback a /api/ai/chat y el reintento automático para no
//        consumir cuota dos veces cuando el servidor ya cobró.
//        Errores claros según el motivo (sesión, límite, tiempo,
//        servidor o conexión). La respuesta local sigue disponible
//        para preguntas frecuentes, sin tocar el servidor.
// v7.8 — Solicitudes de amistad en la tabla "contactos" (contacto_id,
//        estado = 'pendiente'). Rutas de Contactos actualizadas.
// v7.7 — Nombres de tablas y columnas verificados en Supabase.
// v7.6 — Preguntas sobre mensajes resueltas con conteos reales; no
//        pasan al backend ni a respuestas comerciales.
// v7.5 — Conocimiento verificado enviado al backend. Estilo natural.
// ================================================================

'use strict';

(function () {
    if (window.MarquinhosBrain) return;

    const VERSION = '7.9';
    const TIMEOUT_MS = 30000;
    const HISTORIAL_ENVIO = 20;
    const HISTORIAL_CHARS = 2000;
    const MEMORIA_LIMITE = 5;
    const MEMORIA_UMBRAL = 0.6;
    const MEMORIA_MIN_LONGITUD = 8;
    const MEMORIA_MAX_LONGITUD = 500;
    const EMBEDDINGS_ENDPOINT = '/api/ai/embeddings';
    const CHAT_PET_ENDPOINT = '/api/ai/chat-pet';
    const CONFIG_KEY = 'marquinhos_config';

    // ============================================================
    // RUTAS
    // ============================================================
    const RUTA_MENSAJES = '/features/mensajes/mensajes.html';
    const RUTA_CONTACTOS = '/features/contactos/contactos.html';
    const RUTA_CONFIGURACION = '/features/perfil/configuracion/index.html';

    // ============================================================
    // MENSAJES: mapa de tablas y columnas (verificado en Supabase)
    // ============================================================
    const MENSAJES_CONFIG = {
        mensajes: {
            tabla: 'mensajes_chat',
            colDestinatario: 'destinatario_id',
            colEstado: 'leido',
            valorPendiente: false,
            filtrosExtra: { eliminado: false, es_bot: false },
            ruta: RUTA_MENSAJES,
            etiqueta: 'mensaje'
        },
        solicitudes: {
            tabla: 'contactos',
            colDestinatario: 'contacto_id',
            colEstado: 'estado',
            valorPendiente: 'pendiente',
            filtrosExtra: null,
            ruta: RUTA_CONTACTOS,
            etiqueta: 'solicitud'
        },
        bloqueados: {
            tabla: 'bloqueos',
            colDestinatario: 'usuario_id',
            colEstado: null,
            valorPendiente: null,
            filtrosExtra: null,
            ruta: RUTA_CONTACTOS,
            etiqueta: 'bloqueado'
        }
    };

    // ============================================================
    // CONOCIMIENTO DEL ECOSISTEMA (solo información pública)
    // Fuente: base de datos Csariels ecosistema (verificada).
    // ============================================================
    const CONOCIMIENTO_ECOSISTEMA = {
        nombre: 'Sariel\'s',
        resumen: 'Sariel\'s es un ecosistema con red social, mensajería, llamadas, ' +
                 'Muro con Es.stoks, Mercado de tiendas, Live, Internet por eSIM, noticias, ' +
                 'videos y canales, y la mascota Marquinhos.',

        modulos: {
            muro: 'El Muro es la parte social: publicaciones, historias de 24 horas, tendencias y ' +
                  'la compra y venta de Es.stoks entre usuarios.',
            mensajes: 'Mensajes y llamadas entre contactos. Puedes configurar quién te puede ' +
                      'escribir o llamar, y las solicitudes de mensaje se aceptan o rechazan.',
            contactos: 'Agregas personas con una solicitud de amistad. Puedes buscarlas por nombre o @usuario. ' +
                       'Por email o teléfono solo aparecen si la persona lo permite.',
            live: 'Sariel\'s Live es para transmitir en vivo. Para transmitir necesitas Live Pass.',
            internet: 'Internet vende paquetes de datos móviles por eSIM.',
            videos: 'Videos y canales agrupados por categorías.',
            mercado: 'Mercado es para tiendas: publicar productos, recibir pedidos y repartidores.',
            noticias: 'Sección de noticias del ecosistema.',
            marquinhos: 'Marquinhos es el asistente IA. Puedes personalizarlo con accesorios de la tienda.'
        },

        esToks: {
            que_es: 'Los Es.stoks son el token interno de Sariel\'s.',
            como_se_obtienen: 'Se obtienen reclamando el código QR de un producto Domo (galleta física de Sariel\'s).',
            para_que_sirven: 'Se pueden vender en El Muro a otros usuarios, o canjear por un NFT.',
            precio_referencia: 'El precio de referencia del Muro cambia con la oferta y la demanda. ' +
                               'Al momento de la última actualización era de $6.20 MXN por Es.stok.'
        },

        nft: {
            nombre: 'NFT de Sariel\'s',
            costo: '12 Es.stoks por NFT.',
            vigencia: 'El NFT tiene vigencia de 30 días desde el canje. Durante ese plazo se puede canjear por un Domo físico. Al vencer queda como conmemorativo: ya no se puede canjear por un Domo, pero sí regalar o transferir.',
            como: 'Se canjea desde la sección de NFT cuando tienes 12 Es.stoks disponibles. Puedes canjear varios si tienes Es.stoks suficientes.'
        },

        planes_ia_marquinhos: [
            { nombre: 'Gratis', precio: '$0 MXN', detalle: 'Acceso a Marquinhos. Sin búsqueda web.' },
            { nombre: 'Prueba gratis (primer mes)', precio: '$0 MXN', detalle: 'Acceso a Marquinhos con 10 búsquedas web.' },
            { nombre: 'Básico', precio: '$300 MXN al mes', detalle: 'Marquinhos, 100 mensajes al mes y 10 búsquedas web.' },
            { nombre: 'Pro', precio: '$500 MXN al mes', detalle: 'Marquinhos, Maíz e Itlasuhua, 500 mensajes, 100 búsquedas web y 10 de búsqueda avanzada.' },
            { nombre: 'Premium', precio: '$850 MXN al mes', detalle: 'Marquinhos, Maíz e Itlasuhua con mensajes sin límite, 500 búsquedas web y 100 de búsqueda avanzada.' }
        ],

        planes_almacenamiento: [
            { nombre: 'Gratis', precio: '$0', detalle: '1 GB de almacenamiento y conservación de contenido por 90 días.' },
            { nombre: 'Pro', precio: '$300 MXN al mes', detalle: '5 GB y conservación ampliada mientras la membresía esté activa.' }
        ],

        live_pass: [
            { nombre: 'Live Básico', precio: '$300 MXN al mes', detalle: '2 horas al día para transmitir en vivo.' },
            { nombre: 'Live Pro', precio: '$600 MXN al mes', detalle: '5 horas al día para transmitir en vivo.' }
        ],

        mercado_tiendas: [
            { nombre: 'Básico', precio: '$300 MXN al mes', detalle: 'Hasta 10 productos y 20 pedidos al mes.' },
            { nombre: 'Pro', precio: '$400 MXN al mes', detalle: 'Hasta 50 productos y 100 pedidos al mes. Destacado.' },
            { nombre: 'Max', precio: '$500 MXN al mes', detalle: 'Hasta 500 productos, pedidos ilimitados, video y insignia verificada.' }
        ],

        pagos: 'Los pagos se hacen con tarjeta, SPEI o criptomonedas, según lo que muestre cada pantalla. ' +
               'Las membresías de Live Pass se pagan con criptomonedas.',

        reglas_generales: [
            'La edad mínima para usar Sariel\'s es de 13 años.',
            'Tu memoria con Marquinhos es privada: cada usuario tiene la suya.',
            'Para problemas con la cuenta o un pago, el usuario debe usar la sección de ayuda o soporte de la app.'
        ]
    };

    const ESTILO_RESPUESTA = {
        idioma: 'español de México, natural y cercano',
        longitud: 'breve: 1 a 3 frases salvo que el usuario pida detalle',
        saludos: 'No repitas saludos. Si el usuario dice "hola" de nuevo, responde algo corto sin decir "de nuevo".',
        precios: 'Usa solo los precios y plazos del campo conocimiento. Nunca inventes precios ni cifras.',
        tono: 'Amable y directo. Sin exagerar, sin jerga de vendedor y sin frases forzadas.'
    };

    // ============================================================
    // UTILIDADES DE TEXTO
    // ============================================================
    function normalizar(t) {
        return String(t || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function paraCoincidencia(t) {
        return ' ' + normalizar(t).replace(/[^a-z0-9. ]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
    }

    // ============================================================
    // INTENCIÓN: ESTADO DE MENSAJES / SOLICITUDES / BLOQUEADOS
    // ============================================================
    const RE_COMERCIAL = /\b(plan|planes|precio|precios|cuesta|cuanto cuesta|costo|cobr\w*|pag(ar|o|os|a)|mensual\w*|suscrip\w*|membres\w*|incluye\w*|limite\w*|premium|basico|pro|gratis|tarifa\w*)\b/;
    const RE_TEMA_BLOQUEADOS = /\b(bloquead[oa]s?|bloquear|bloqueo|bloqueos)\b/;
    const RE_TEMA_SOLICITUDES = /\b(solicitud|solicitudes|peticion|peticiones)\b/;
    const RE_TEMA_MENSAJES = /\b(mensaje|mensajes|chat|chats|bandeja|llegaron|llego)\b/;
    const RE_ESTADO = /\b(tengo|tienes|hay|llego|llegaron|llegado|nuevo|nuevos|nueva|nuevas|pendiente|pendientes|revisar|revisa|revisame|sin leer|no leido|no leidos|cuantos|cuantas|alguno|alguna|algun|algunos|algunas|checar|avisame|falta|faltan|quien|quienes|abrir|abre|entrar|entra|mostrar|muestra|muestrame|ver)\b/;

    function detectarIntencionMensajes(texto) {
        const t = normalizar(texto);
        if (!t) return null;
        if (RE_COMERCIAL.test(t)) return null;
        if (!RE_ESTADO.test(t)) return null;

        if (RE_TEMA_BLOQUEADOS.test(t)) return 'bloqueados';
        if (RE_TEMA_SOLICITUDES.test(t)) return 'solicitudes';
        if (RE_TEMA_MENSAJES.test(t)) return 'mensajes';
        return null;
    }

    // ============================================================
    // CONFIGURACIÓN DEL USUARIO (interruptor de consultas rápidas)
    // ============================================================
    function consultasRapidasActivas() {
        try {
            const cfg = JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}') || {};
            return !!cfg.consultas_rapidas;
        } catch (e) {
            return false;
        }
    }

    // ============================================================
    // RESPUESTAS LOCALES (sin red, sin consumir cuota)
    // ============================================================
    const RESPUESTAS_LOCALES = [
        { keys: ['es.stok', 'es.stoks', 'es stok', 'es stoks', 'estok', 'estoks', 'stoks'],
          r: function () {
              return 'Los Es.stoks son el token de Sariel\'s. Se obtienen reclamando el QR de un Domo, ' +
                     'se pueden vender en El Muro o canjear por un NFT (12 Es.stoks).';
          } },

        { keys: ['domo', 'domos'],
          r: function () {
              return 'Un Domo es una galleta física de Sariel\'s con un código QR. Al reclamar su QR desde la app, ' +
                     'recibes Es.stoks en tu cuenta.';
          } },

        { keys: ['nft', 'nfts', 'galleta dorada'],
          r: function () {
              return 'Con 12 Es.stoks puedes canjear un NFT de Sariel\'s. Tiene vigencia de 30 días desde el canje; después queda como conmemorativo.';
          } },

        { keys: ['muro', 'el muro', 'p2p', 'mercado de tokens'],
          r: function () {
              return 'El Muro es donde publicas, sigues tendencias y compras o vendes Es.stoks con otros usuarios. ' +
                     'La venta tiene una comisión del 3%.';
          } },

        { keys: ['wallet', 'billetera', 'metamask', 'walletconnect', 'polygon'],
          r: function () {
              return 'Puedes conectar tu wallet desde la sección Wallet con MetaMask o WalletConnect, en la red Polygon.';
          } },

        { keys: ['live pass', 'livepass', 'membresia live', 'membresía live', 'live basico', 'live pro'],
          r: function () {
              return 'Live Básico cuesta $300 MXN al mes y te da 2 horas al día para transmitir. ' +
                     'Live Pro cuesta $600 MXN al mes y da 5 horas al día.';
          } },

        { keys: ['live', 'en vivo', 'transmitir', 'transmision', 'transmisiones', 'donacion', 'donaciones'],
          r: function () {
              return 'Sariel\'s Live es para transmitir en vivo y ver a otros. Para transmitir necesitas un Live Pass.';
          } },

        { keys: ['plan', 'planes', 'premium', 'suscripcion', 'suscripciones', 'basico', 'pro'],
          r: function () {
              return 'Los planes de Marquinhos son: Gratis, Básico ($300 MXN al mes), Pro ($500 MXN al mes) ' +
                     'y Premium ($850 MXN al mes). Cada uno cambia cuántos mensajes y búsquedas web incluye.';
          } },

        { keys: ['pagar', 'pago', 'pagos', 'spei', 'usdt', 'usdc', 'cripto', 'criptomoneda', 'tarjeta'],
          r: function () {
              return 'Según la pantalla, puedes pagar con tarjeta, SPEI o criptomonedas como USDT o USDC.';
          } },

        { keys: ['internet', 'esim', 'datos moviles', 'paquete de datos', 'paquetes de datos'],
          r: function () {
              return 'En la sección Internet puedes comprar paquetes de datos móviles por eSIM.';
          } },

        { keys: ['quien eres', 'como te llamas', 'que puedes hacer', 'que haces', 'ayuda', 'ayudame'],
          r: function () {
              return 'Soy Marquinhos, el asistente de Sariel\'s. Te puedo explicar cómo funciona el Muro, ' +
                     'los Es.stoks, los Domos, el Mercado, el Live, los planes y más.';
          } },

        { keys: ['sariels', 'sariel s', 'ecosistema'],
          r: function () { return CONOCIMIENTO_ECOSISTEMA.resumen; } },

        { keys: ['que hora', 'hora es', 'hora actual'],
          r: function () {
              const n = new Date();
              return 'Son las ' + n.getHours() + ':' + String(n.getMinutes()).padStart(2, '0') + '.';
          } },

        { keys: ['que dia', 'que fecha', 'dia es', 'fecha es'],
          r: function () {
              const d = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
              return 'Hoy es ' + d[new Date().getDay()] + '.';
          } },

        { keys: ['gracias', 'muchas gracias'],
          r: function () { return '¡De nada! Si necesitas algo más, aquí estoy.'; } },

        { keys: ['hola', 'buenas', 'buenos dias', 'buenas tardes', 'buenas noches', 'hey', 'que tal'],
          r: function (c) { return '¡Hola' + (c && c.nombre ? ' ' + c.nombre : '') + '! ¿Qué necesitas?'; } }
    ];

    const RESPUESTAS_COMPILADAS = RESPUESTAS_LOCALES.map(function (item) {
        return {
            keys: item.keys.map(function (k) { return ' ' + normalizar(k) + ' '; }),
            r: item.r
        };
    });

    function buscarRespuestaLocal(texto, ctx) {
        const t = paraCoincidencia(texto);
        for (let i = 0; i < RESPUESTAS_COMPILADAS.length; i++) {
            const item = RESPUESTAS_COMPILADAS[i];
            for (let j = 0; j < item.keys.length; j++) {
                if (t.indexOf(item.keys[j]) !== -1) return item.r(ctx);
            }
        }
        return null;
    }

    // ============================================================
    // LIMPIEZA DE SALUDOS REPETIDOS
    // ============================================================
    function limpiarSaludoRepetido(reply, historial) {
        if (!reply || typeof reply !== 'string') return reply;
        const hayConversacion = Array.isArray(historial) &&
            historial.some(function (m) { return m && m.role === 'assistant'; });
        if (!hayConversacion) return reply;
        return reply.replace(/^¡?\s*hola de nuevo(,?\s*[^!?.¿]*)?[!.]?\s*/i, function (_, nombre) {
            return '¡Hola' + (nombre || '') + '! ';
        }).trim();
    }

    // ============================================================
    // FILTRO DE RECUERDOS
    // ============================================================
    const RE_COMANDO = /^(dime|dame|explica|explicame|muestrame|busca|resume|traduce|escribe|genera|crea|haz|calcula|cuanto|como|que|quien|cuando|donde|cual|por que|ayuda|ayudame)\b/;
    const RE_SALUDO_CORTO = /^(hola|buenas|hey|que tal|gracias|adios|hasta luego|ok|vale|si|no)\b/;
    const RE_PERSONAL = /\b(me llamo|mi nombre es|soy |tengo |vivo |trabajo |estudio |prefiero |me gusta |me encanta |odio |detesto |mi favorit[oa]|mi cumpleanos|mi edad|mi (esposa|esposo|novia|novio|hijo|hija|mama|papa|perro|gato|mascota|familia|ciudad|empresa|negocio|tienda)|recuerda|recuerdame|guarda|anota|memoriza)/;
    const RE_SENSIBLE = [
        /[\w.+-]+@[\w-]+\.[\w.-]+/,
        /(?:\d[\s-]?){10,}/,
        /\b(contrasena|password|pass|clave|pin|cvv|cuenta bancaria|clabe|tarjeta)\b/,
        /(api[ _-]?key|secreto|semilla|seed phrase|frase semilla|llave privada|private key)/,
        /(suicid|matarme|quitarme la vida|hacerme dano|autolesi|no quiero vivir)/,
        /\b(diagnosticad|diabetes|cancer|embarazad|depresion|ansiedad)\b/
    ];

    function esFraseUtil(texto) {
        if (!texto || typeof texto !== 'string') return false;
        const original = texto.trim();
        const t = normalizar(original);
        if (t.length < MEMORIA_MIN_LONGITUD) return false;
        if (/[¿?]/.test(original)) return false;
        if (RE_COMANDO.test(t)) return false;
        if (RE_SALUDO_CORTO.test(t) && t.length < 25) return false;
        if (RE_SENSIBLE.some(function (re) { return re.test(t); })) return false;
        return RE_PERSONAL.test(t);
    }

    // ============================================================
    // AUTENTICACIÓN Y CLIENTE SUPABASE
    // ============================================================
    async function tokenDesde(cliente) {
        try {
            if (cliente && cliente.auth && typeof cliente.auth.getSession === 'function') {
                const s = await cliente.auth.getSession();
                if (s && s.data && s.data.session && s.data.session.access_token) {
                    return s.data.session.access_token;
                }
            }
        } catch (e) {}
        return null;
    }

    async function obtenerToken() {
        let motivo = '';
        if (typeof window.getSupabase === 'function') {
            try {
                const t = await tokenDesde(await window.getSupabase());
                if (t) return { token: t };
                motivo = 'sin sesión';
            } catch (e) {
                motivo = 'getSupabase falló';
            }
        } else {
            motivo = 'getSupabase no existe aquí';
        }

        const nombres = ['supabaseClient', 'supabase', '_supabase', 'sb'];
        for (let i = 0; i < nombres.length; i++) {
            const t = await tokenDesde(window[nombres[i]]);
            if (t) return { token: t };
        }

        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && /^sb-.*-auth-token$/.test(k)) {
                    const j = JSON.parse(localStorage.getItem(k));
                    const t = j && (j.access_token || (j.currentSession && j.currentSession.access_token));
                    if (t) return { token: t };
                }
            }
        } catch (e) {}

        return { token: null, motivo: motivo || 'sin sesión' };
    }

    async function obtenerClienteSupabase() {
        try {
            if (typeof window.getSupabase === 'function') {
                return await window.getSupabase();
            }
            if (window.supabaseClient) {
                return window.supabaseClient;
            }
            return null;
        } catch (e) {
            return null;
        }
    }

    // ============================================================
    // ESTADO REAL DE MENSAJES / SOLICITUDES / BLOQUEADOS
    // ============================================================
    async function obtenerUsuarioId(cliente) {
        try {
            if (!cliente || !cliente.auth || typeof cliente.auth.getSession !== 'function') return null;
            const s = await cliente.auth.getSession();
            return (s && s.data && s.data.session && s.data.session.user && s.data.session.user.id) || null;
        } catch (e) {
            return null;
        }
    }

    async function contarEstado(cliente, tipo, uid) {
        const c = MENSAJES_CONFIG[tipo];
        let q = cliente.from(c.tabla)
            .select('*', { count: 'exact', head: true })
            .eq(c.colDestinatario, uid);
        if (c.colEstado) {
            q = q.eq(c.colEstado, c.valorPendiente);
        }
        if (c.filtrosExtra) {
            Object.keys(c.filtrosExtra).forEach(function (col) {
                q = q.eq(col, c.filtrosExtra[col]);
            });
        }
        const { count, error } = await q;
        if (error) throw new Error(error.message || 'error de consulta');
        return typeof count === 'number' ? count : 0;
    }

    function plural(n, singular, plur) {
        return n === 1 ? singular : plur;
    }

    function construirRespuestaEstado(tipo, n) {
        if (tipo === 'mensajes') {
            if (n === 0) return 'No tienes mensajes por revisar ahora.';
            return 'Tienes ' + n + ' ' + plural(n, 'mensaje', 'mensajes') + ' por revisar. Puedes abrirlos en Mensajes.';
        }
        if (tipo === 'solicitudes') {
            if (n === 0) return 'No tienes solicitudes pendientes.';
            return 'Tienes ' + n + ' ' + plural(n, 'solicitud pendiente', 'solicitudes pendientes') + '. Puedes revisarlas en Contactos.';
        }
        if (n === 0) return 'No tienes usuarios bloqueados.';
        return 'Tienes ' + n + ' ' + plural(n, 'usuario bloqueado', 'usuarios bloqueados') + '. Puedes revisarlos en Contactos.';
    }

    async function responderEstadoMensajes(tipo) {
        if (!consultasRapidasActivas()) {
            return {
                reply: 'Activa "Consultas rápidas al usuario" en la configuración de Marquinhos para que pueda revisar tus mensajes.',
                enlace: RUTA_CONFIGURACION
            };
        }

        const c = MENSAJES_CONFIG[tipo];
        try {
            const cliente = await obtenerClienteSupabase();
            if (!cliente || typeof cliente.from !== 'function') {
                throw new Error('sin cliente');
            }
            const uid = await obtenerUsuarioId(cliente);
            if (!uid) {
                return {
                    reply: 'Inicia sesión para que pueda revisar tus mensajes.',
                    enlace: null
                };
            }
            const n = await contarEstado(cliente, tipo, uid);
            return {
                reply: construirRespuestaEstado(tipo, n),
                enlace: c.ruta
            };
        } catch (e) {
            console.warn('[Marquinhos/Brain] Error consultando estado:', e.message);
            return {
                reply: 'No pude revisar tus ' + (tipo === 'mensajes' ? 'mensajes' : tipo) + ' ahora. Intenta de nuevo o entra directo a esa sección.',
                enlace: c.ruta
            };
        }
    }

    // ============================================================
    // EMBEDDINGS Y RPC (RAG)
    // ============================================================
    function embeddingValido(v) {
        return Array.isArray(v) && v.length > 0 && v.every(function (n) {
            return typeof n === 'number' && isFinite(n);
        });
    }

    async function generarEmbedding(texto, token) {
        if (!texto || !token) return null;
        try {
            const resp = await fetch(EMBEDDINGS_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ text: texto.slice(0, MEMORIA_MAX_LONGITUD) })
            });
            if (!resp.ok) {
                console.warn('[Marquinhos/Brain] Embedding falló:', resp.status);
                return null;
            }
            const data = await resp.json();
            const emb = data && data.embedding;
            return embeddingValido(emb) ? emb : null;
        } catch (e) {
            console.warn('[Marquinhos/Brain] Error generando embedding:', e.message);
            return null;
        }
    }

    async function buscarRecuerdos(embedding) {
        if (!embedding) return [];
        try {
            const cliente = await obtenerClienteSupabase();
            if (!cliente || typeof cliente.rpc !== 'function') return [];

            const { data, error } = await cliente.rpc('buscar_memoria_marquinhos', {
                p_embedding: embedding,
                p_limite: MEMORIA_LIMITE,
                p_umbral: MEMORIA_UMBRAL
            });

            if (error) {
                console.warn('[Marquinhos/Brain] Error RPC buscar:', error.message);
                return [];
            }

            const lista = Array.isArray(data) ? data.filter(function (r) {
                return r && typeof r.contenido === 'string' && r.contenido.trim() !== '';
            }) : [];

            console.log('[Marquinhos/Brain] 🧠 Recuerdos encontrados:', lista.length);
            return lista;
        } catch (e) {
            console.warn('[Marquinhos/Brain] Error buscando recuerdos:', e.message);
            return [];
        }
    }

    async function guardarRecuerdo(mensajeUsuario, embedding) {
        try {
            if (!embedding || !esFraseUtil(mensajeUsuario)) return;

            const contenidoLimpio = mensajeUsuario.trim().slice(0, MEMORIA_MAX_LONGITUD);
            const cliente = await obtenerClienteSupabase();
            if (!cliente || typeof cliente.rpc !== 'function') return;

            const { error } = await cliente.rpc('guardar_memoria_marquinhos', {
                p_contenido: contenidoLimpio,
                p_embedding: embedding,
                p_tipo: 'dato_usuario',
                p_importancia: 2
            });

            if (error) {
                console.warn('[Marquinhos/Brain] Error guardando:', error.message);
                return;
            }
            console.log('[Marquinhos/Brain] 💾 Recuerdo guardado:', contenidoLimpio.slice(0, 60));
        } catch (e) {
            console.warn('[Marquinhos/Brain] Error guardando recuerdo:', e.message);
        }
    }

    // ============================================================
    // MÚSICA
    // ============================================================
    function musicaValida(m) {
        return Boolean(
            m && typeof m === 'object' &&
            typeof m.titulo === 'string' && m.titulo.trim() !== '' &&
            typeof m.enlace === 'string' && /^https:\/\/(www\.)?deezer\.com\//.test(m.enlace)
        );
    }

    function listaMusicaValida(lista) {
        if (!Array.isArray(lista)) return null;
        const validas = lista.filter(musicaValida);
        return validas.length ? validas : null;
    }

    function emitirMusica(lista) {
        if (!lista) return;
        try {
            window.dispatchEvent(new CustomEvent('marquinhos-musica', { detail: lista }));
        } catch (e) {
            console.warn('[Marquinhos/Brain] No se pudo emitir música:', e.message);
        }
    }

    // ============================================================
    // EVENTOS (Ticketmaster Discovery, solo enlaces oficiales)
    // ============================================================
    function enlaceTicketmasterSeguro(url) {
        if (typeof url !== 'string') return false;
        try {
            const u = new URL(url);
            const host = u.hostname.toLowerCase();
            return u.protocol === 'https:' &&
                (host === 'ticketmaster.com' || host.endsWith('.ticketmaster.com'));
        } catch (e) {
            return false;
        }
    }

    function eventoValido(ev) {
        return Boolean(
            ev && typeof ev === 'object' &&
            typeof ev.titulo === 'string' && ev.titulo.trim() !== '' &&
            enlaceTicketmasterSeguro(ev.enlace)
        );
    }

    function listaEventosValida(lista) {
        if (!Array.isArray(lista)) return null;
        const validos = lista.filter(eventoValido);
        return validos.length ? validos : null;
    }

    function emitirEventos(lista) {
        if (!lista) return;
        try {
            window.dispatchEvent(new CustomEvent('marquinhos-eventos', { detail: lista }));
        } catch (e) {
            console.warn('[Marquinhos/Brain] No se pudo emitir eventos:', e.message);
        }
    }

    // ============================================================
    // LLAMADA AL ENDPOINT (un solo intento)
    // Devuelve siempre un objeto con ok, status o aborted.
    // ============================================================
    async function llamarEndpoint(url, payload, token) {
        const ctrl = new AbortController();
        const timer = setTimeout(function () {
            try { ctrl.abort(); } catch (e) {}
        }, TIMEOUT_MS);

        try {
            const resp = await fetch(url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify(payload),
                signal: ctrl.signal
            });

            if (!resp.ok) {
                const t = await resp.text().catch(function () { return ''; });
                let detalle = '';
                try {
                    const j = JSON.parse(t);
                    detalle = (j && j.error) ? String(j.error) : '';
                } catch (e) {}
                return { ok: false, status: resp.status, error: detalle || t.slice(0, 120) };
            }

            const data = await resp.json();
            const reply = data && (data.reply || data.message || data.response);
            const musica = listaMusicaValida(data && data.musica);
            const eventos = listaEventosValida(data && data.eventos);

            if (reply && typeof reply === 'string' && reply.trim()) {
                return { ok: true, status: resp.status, reply: reply.trim(), musica: musica, eventos: eventos };
            }
            return { ok: false, status: resp.status, error: 'respuesta vacía' };
        } catch (e) {
            return { ok: false, error: e.message, aborted: e.name === 'AbortError' };
        } finally {
            clearTimeout(timer);
        }
    }

    function describirFallo(r) {
        if (!r) return 'sin datos';
        if (r.aborted) return 'tiempo agotado';
        if (r.status) return 'servidor ' + r.status + (r.error ? ': ' + String(r.error).slice(0, 80) : '');
        return 'sin red' + (r.error ? ' (' + String(r.error).slice(0, 60) + ')' : '');
    }

    /* Mensaje claro para la persona, según el motivo del fallo.
       Usa solo el estado HTTP y el tipo de error, nunca el texto crudo. */
    function mensajeDeFallo(r) {
        if (!r) return 'Marquinhos no está disponible ahora. Intenta de nuevo.';
        if (r.aborted) return 'Marquinhos tardó demasiado en responder. Intenta de nuevo.';
        if (r.status === 401 || r.status === 403) return 'Tu sesión expiró. Vuelve a iniciar sesión.';
        if (r.status === 429) return 'Hay muchas solicitudes en este momento. Espera un momento e intenta de nuevo.';
        if (r.status === 504) return 'Marquinhos tardó demasiado en responder. Intenta de nuevo.';
        if (r.status) return 'Marquinhos no pudo responder ahora. Intenta de nuevo en un momento.';
        return 'No hay conexión con Marquinhos. Revisa tu internet e intenta de nuevo.';
    }

    function construirHistorial(historialLocal, mensajeActual) {
        let hist = Array.isArray(historialLocal) ? historialLocal.slice() : [];
        const ult = hist[hist.length - 1];
        if (ult && ult.role === 'user' && String(ult.content || '').trim() === mensajeActual) {
            hist.pop();
        }
        return hist
            .filter(function (m) {
                return m && (m.role === 'user' || m.role === 'assistant') && m.content != null;
            })
            .slice(-HISTORIAL_ENVIO)
            .map(function (m) {
                return { role: m.role, content: String(m.content).slice(0, HISTORIAL_CHARS) };
            })
            .filter(function (m) { return m.content.trim() !== ''; });
    }

    // ============================================================
    // PREGUNTAR
    // Flujo: estado de mensajes (local) → respuesta local (sin red)
    // → un solo intento a chat-pet → error claro si falla.
    // ============================================================
    async function preguntar(texto, historialLocal, modo) {
        if (!texto || typeof texto !== 'string') return '';
        const limpio = texto.trim();
        if (!limpio) return '';

        window.MarquinhosBrain.ultimaMusica = null;
        window.MarquinhosBrain.ultimosEventos = null;

        // 1) Estado real de mensajes / solicitudes / bloqueados (sin backend)
        const intencion = detectarIntencionMensajes(limpio);
        if (intencion) {
            const resultado = await responderEstadoMensajes(intencion);
            return { reply: resultado.reply, enlace: resultado.enlace, musica: null, eventos: null };
        }

        const userInfo = window.Marquinhos && window.Marquinhos.getUserInfo
            ? window.Marquinhos.getUserInfo() : null;
        const ctx = { nombre: userInfo ? userInfo.nombre : null };

        // 2) Respuesta local para preguntas frecuentes (no consume cuota)
        const local = buscarRespuestaLocal(limpio, ctx);
        if (local) return local;

        const modoEnvio = (modo === 'texto') ? 'texto' : 'voz';
        const historialEnvio = construirHistorial(historialLocal, limpio);

        try {
            const auth = await obtenerToken();

            if (!auth.token) {
                console.warn('[Marquinhos/Brain] Sin token:', auth.motivo || 'sin sesión');
                return 'Inicia sesión para hablar con Marquinhos.';
            }

            const token = auth.token;

            // 3) Memoria: recuperar y guardar recuerdos (no consume cuota)
            const embedding = await generarEmbedding(limpio, token);
            const recuerdos = await buscarRecuerdos(embedding);

            let contextoMemoria = '';
            if (recuerdos.length > 0) {
                contextoMemoria =
                    'Datos que recuerdas de este usuario (úsalos con naturalidad si son relevantes):\n' +
                    recuerdos.map(function (r) { return '- ' + r.contenido; }).join('\n');
            }

            guardarRecuerdo(limpio, embedding);

            // 4) Un solo intento. Si falla, NO se reintenta ni se llama a otra ruta,
            //    para no consumir la cuota dos veces.
            const resultado = await llamarEndpoint(CHAT_PET_ENDPOINT, {
                message: limpio,
                history: historialEnvio,
                page: window.location.pathname,
                user_name: ctx.nombre,
                memoria: contextoMemoria,
                modo: modoEnvio,
                conocimiento: CONOCIMIENTO_ECOSISTEMA,
                estilo: ESTILO_RESPUESTA
            }, token);

            if (resultado.ok) {
                return entregarRespuesta(resultado.reply, resultado.musica, resultado.eventos, historialEnvio);
            }

            console.warn('[Marquinhos/Brain] chat-pet falló:', describirFallo(resultado));
            return mensajeDeFallo(resultado);

        } catch (e) {
            console.error('[Marquinhos/Brain] Error inesperado:', e.message);
            return 'Algo salió mal al hablar con Marquinhos. Intenta de nuevo.';
        }
    }

    // Une la respuesta con música y eventos (si los hay), limpia saludos
    // repetidos y deja los resultados disponibles para el frontend.
    function entregarRespuesta(reply, musica, eventos, historial) {
        const replyLimpio = limpiarSaludoRepetido(reply, historial);
        const hayMusica = Array.isArray(musica) && musica.length > 0;
        const hayEventos = Array.isArray(eventos) && eventos.length > 0;

        if (hayMusica) {
            window.MarquinhosBrain.ultimaMusica = musica;
            emitirMusica(musica);
        }
        if (hayEventos) {
            window.MarquinhosBrain.ultimosEventos = eventos;
            emitirEventos(eventos);
        }

        if (hayMusica || hayEventos) {
            return {
                reply: replyLimpio,
                musica: hayMusica ? musica : null,
                eventos: hayEventos ? eventos : null
            };
        }
        return replyLimpio;
    }

    window.MarquinhosBrain = {
        version: VERSION,
        preguntar: preguntar,
        consultarEstado: function (tipo) {
            if (!MENSAJES_CONFIG[tipo]) return Promise.resolve({ reply: 'Consulta no disponible.', enlace: null });
            return responderEstadoMensajes(tipo);
        },
        conocimiento: CONOCIMIENTO_ECOSISTEMA,
        ultimaMusica: null,
        ultimosEventos: null
    };
    console.log('[Marquinhos/Brain] ✅ v' + VERSION + ' cargado (un solo intento a chat-pet, sin fallback)');
})();