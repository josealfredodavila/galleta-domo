// ================================================================
// BUSCADOR GLOBAL DEL ECOSISTEMA · v2.5
// ================================================================
// Busca personas, grupos y #etiquetas desde la barra de búsqueda.
//
// - Personas: @usuario, nombre, correo y teléfono (estos dos solo si
//   la persona lo permite). Muestra la relación, los amigos y grupos
//   en común, y el motivo de la coincidencia.
// - Grupos: nombre, slug y descripción de los grupos públicos, y de
//   los privados en los que ya estás.
// - #etiqueta: abre las publicaciones de esa etiqueta (muro-busqueda.js).
//
// Usa la función buscar_todo. Si no existe, usa buscar_usuarios.
//
// v2.5:
//  - Botón de micrófono dentro de la barra de búsqueda. Escucha en
//    español (México) y busca con lo que dijiste. Si el navegador no
//    tiene reconocimiento de voz, el botón no aparece.
//  - Sin otros cambios de comportamiento.
//
// v2.4:
//  - Historial de búsquedas guardado en Supabase (tabla
//    busquedas_recientes), por cuenta.
//  - Al enfocar la barra vacía se muestran las búsquedas recientes.
//  - Se guarda una búsqueda cuando tocas un resultado o una #etiqueta.
//  - Cada búsqueda se puede quitar con su "×", o borrar todo.
// ================================================================
(function () {
    'use strict';

    var VERSION = 'v2.5';

    if (window.__buscadorGlobalIniciado) return;

    var DEBOUNCE_MS = 300;
    var MIN_CHARS = 2;
    var LIMITE = 12;
    var MAX_CACHE = 50;
    var CACHE_TTL_MS = 60 * 1000;
    var ESPERA_CLIENTE_MS = 5000;
    var ESPERA_GUARDADO_MS = 1500;

    var HISTORIAL_LIMITE = 8;
    var HISTORIAL_TERMINO_MAX = 80;
    var TABLA_HISTORIAL = 'busquedas_recientes';

    var SUPABASE_URL = 'https://zultnlogdoajehbswlih.supabase.co';
    var SUPABASE_KEY = 'sb_publishable_S3jONAz3mRO4JKBRhUdI1A_-nsyVhKu';

    var RUTA_PERFIL_PUBLICO = '/features/perfil-publico/perfil-publico.html';
    var RUTA_GRUPOS = '/features/grupos/grupos.html';

    var RPC_NUEVA = 'buscar_todo';
    var RPC_RESPALDO = 'buscar_usuarios';

    var VOZ_IDIOMA = 'es-MX';

    var ETIQUETA_COINCIDENCIA = {
        handle: 'Coincide por @usuario',
        nombre: 'Coincide por nombre',
        email: 'Coincide por correo',
        telefono: 'Coincide por teléfono'
    };

    var timer = null;
    var ultimaBusqueda = 0;
    var miIdCache = undefined;
    var sesionEnganchada = false;
    var rpcNuevaDisponible = true;
    var cache = new Map();
    var historialCache = null;

    var input = null;
    var caja = null;
    var botonVoz = null;
    var escuchando = false;

    // ------------------------------------------------------------
    // UTILIDADES
    // ------------------------------------------------------------
    function notificar(msg, tipo) {
        if (typeof window.showToast === 'function') window.showToast(msg, tipo);
    }

    function quitarArroba(valor) {
        return String(valor || '').trim().replace(/^@+/, '').trim();
    }

    function esEtiqueta(valor) {
        return String(valor || '').trim().charAt(0) === '#';
    }

    function limpiarEtiqueta(valor) {
        return String(valor || '').trim().replace(/^#+/, '').trim();
    }

    function iniciales(nombre) {
        return String(nombre || 'U').charAt(0).toUpperCase();
    }

    function urlSegura(url) {
        if (!url || typeof url !== 'string') return null;
        try {
            var u = new URL(url, window.location.origin);
            return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : null;
        } catch (e) {
            return null;
        }
    }

    function textoPlural(n, singular, plural) {
        return n + ' ' + (n === 1 ? singular : plural);
    }

    function textoError(e) {
        if (!e) return 'error desconocido';
        return (e.code ? e.code + ': ' : '') + (e.message || String(e));
    }

    // ------------------------------------------------------------
    // CLIENTE DE SUPABASE
    // ------------------------------------------------------------
    function obtenerClienteSupabase() {
        try {
            if (window.supabaseClient && typeof window.supabaseClient.rpc === 'function') {
                return window.supabaseClient;
            }
        } catch (e) { /* ignorar */ }

        try {
            if (typeof supabaseClient !== 'undefined' && supabaseClient && typeof supabaseClient.rpc === 'function') {
                window.supabaseClient = supabaseClient;
                return supabaseClient;
            }
        } catch (e) { /* ignorar */ }

        try {
            if (window.supabase && typeof window.supabase.createClient === 'function') {
                window.supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
                return window.supabaseClient;
            }
        } catch (e) {
            console.warn('[Buscador] No se pudo crear el cliente de Supabase:', e);
        }

        return null;
    }

    function esperarCliente() {
        return new Promise(function (resolve) {
            var inicio = Date.now();
            (function revisar() {
                var c = obtenerClienteSupabase();
                if (c) return resolve(c);
                if (Date.now() - inicio > ESPERA_CLIENTE_MS) return resolve(null);
                setTimeout(revisar, 100);
            })();
        });
    }

    async function obtenerMiId(client) {
        if (miIdCache !== undefined) return miIdCache;
        try {
            var sesion = await client.auth.getSession();
            miIdCache = (sesion.data && sesion.data.session && sesion.data.session.user.id) || null;
        } catch (e) {
            miIdCache = null;
        }
        return miIdCache;
    }

    function engancharCambioSesion(client) {
        if (sesionEnganchada || !client.auth || !client.auth.onAuthStateChange) return;
        sesionEnganchada = true;
        client.auth.onAuthStateChange(function () {
            miIdCache = undefined;
            cache.clear();
            historialCache = null;
        });
    }

    // ------------------------------------------------------------
    // HISTORIAL DE BÚSQUEDAS (tabla busquedas_recientes)
    // ------------------------------------------------------------
    async function cargarHistorial(client) {
        var miId = await obtenerMiId(client);
        if (!miId) return [];
        if (historialCache) return historialCache;

        var res = await client
            .from(TABLA_HISTORIAL)
            .select('id, termino, tipo')
            .eq('usuario_id', miId)
            .order('created_at', { ascending: false })
            .limit(HISTORIAL_LIMITE);
        if (res.error) throw res.error;

        historialCache = res.data || [];
        return historialCache;
    }

    function guardarHistorial(client, termino, tipo) {
        var t = String(termino || '').trim().slice(0, HISTORIAL_TERMINO_MAX);
        if (!t) return Promise.resolve();

        return obtenerMiId(client).then(function (miId) {
            if (!miId) return null;
            return client
                .from(TABLA_HISTORIAL)
                .upsert(
                    {
                        usuario_id: miId,
                        termino: t,
                        tipo: tipo === 'etiqueta' ? 'etiqueta' : 'texto',
                        created_at: new Date().toISOString()
                    },
                    { onConflict: 'usuario_id,termino_norm' }
                );
        }).then(function (res) {
            if (res && res.error) console.warn('[Buscador] No se guardó el historial:', textoError(res.error));
            historialCache = null;
        }).catch(function (e) {
            console.warn('[Buscador] Error guardando historial:', textoError(e));
        });
    }

    async function borrarEntradaHistorial(client, id) {
        var miId = await obtenerMiId(client);
        if (!miId) return;
        var res = await client
            .from(TABLA_HISTORIAL)
            .delete()
            .eq('id', id)
            .eq('usuario_id', miId);
        if (res.error) throw res.error;
        historialCache = null;
    }

    async function borrarTodoHistorial(client) {
        var miId = await obtenerMiId(client);
        if (!miId) return;
        var res = await client
            .from(TABLA_HISTORIAL)
            .delete()
            .eq('usuario_id', miId);
        if (res.error) throw res.error;
        historialCache = null;
    }

    // Guarda la búsqueda y luego continúa. Si la red tarda, continúa igual.
    function guardarYContinuar(termino, tipo, continuar) {
        esperarCliente().then(function (client) {
            if (!client || !termino) { continuar(); return; }
            var hecho = false;
            var limite = setTimeout(function () {
                if (!hecho) { hecho = true; continuar(); }
            }, ESPERA_GUARDADO_MS);
            guardarHistorial(client, termino, tipo).then(function () {
                if (!hecho) { hecho = true; clearTimeout(limite); continuar(); }
            });
        }).catch(function () {
            continuar();
        });
    }

    function abrirHistorial() {
        esperarCliente().then(function (client) {
            if (!client) return;
            engancharCambioSesion(client);
            return obtenerMiId(client).then(function (miId) {
                if (!miId) { cerrar(); return; }
                return cargarHistorial(client).then(function (lista) {
                    if (input.value.trim()) return;
                    pintarHistorial(client, lista);
                });
            });
        }).catch(function (e) {
            console.warn('[Buscador] No se pudo cargar el historial:', textoError(e));
        });
    }

    function usarHistorial(h) {
        input.value = h.termino;
        ejecutarBusqueda(h.termino);
    }

    function confirmarBorrarTodo(client) {
        if (!confirm('¿Borrar todo tu historial de búsqueda?')) return;
        borrarTodoHistorial(client).then(function () {
            cerrar();
            notificar('Historial borrado.', 'success');
        }).catch(function (e) {
            notificar('No se pudo borrar el historial.', 'error');
            console.warn('[Buscador] Borrar todo:', textoError(e));
        });
    }

    function filaHistorial(client, h) {
        var fila = document.createElement('div');
        fila.className = 'search-user-item';
        fila.addEventListener('click', function () { usarHistorial(h); });

        var icono = document.createElement('div');
        icono.className = 'search-user-avatar';
        icono.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>';

        var info = document.createElement('div');
        info.className = 'search-user-info';

        var texto = document.createElement('div');
        texto.className = 'search-user-name';
        texto.textContent = h.termino;
        info.appendChild(texto);

        var quitar = document.createElement('button');
        quitar.type = 'button';
        quitar.className = 'search-user-action';
        quitar.setAttribute('aria-label', 'Quitar de recientes');
        quitar.textContent = '×';
        quitar.addEventListener('click', function (e) {
            e.stopPropagation();
            borrarEntradaHistorial(client, h.id).then(function () {
                abrirHistorial();
            }).catch(function (err) {
                notificar('No se pudo quitar la búsqueda.', 'error');
                console.warn('[Buscador] Quitar historial:', textoError(err));
            });
        });

        fila.appendChild(icono);
        fila.appendChild(info);
        fila.appendChild(quitar);
        return fila;
    }

    function pintarHistorial(client, lista) {
        if (!lista || !lista.length) { cerrar(); return; }

        caja.replaceChildren();

        var cab = document.createElement('div');
        cab.style.display = 'flex';
        cab.style.justifyContent = 'space-between';
        cab.style.alignItems = 'center';
        cab.style.padding = '8px 10px 4px';

        var titulo = document.createElement('span');
        titulo.className = 'gs-seccion-titulo';
        titulo.textContent = 'Recientes';
        titulo.style.fontSize = '0.66rem';
        titulo.style.letterSpacing = '1.2px';
        titulo.style.textTransform = 'uppercase';
        titulo.style.color = '#8c949c';

        var borrarTodo = document.createElement('button');
        borrarTodo.type = 'button';
        borrarTodo.textContent = 'Borrar todo';
        borrarTodo.style.background = 'none';
        borrarTodo.style.border = '0';
        borrarTodo.style.color = '#1d9bf0';
        borrarTodo.style.fontSize = '0.8rem';
        borrarTodo.style.cursor = 'pointer';
        borrarTodo.addEventListener('click', function (e) {
            e.stopPropagation();
            confirmarBorrarTodo(client);
        });

        cab.appendChild(titulo);
        cab.appendChild(borrarTodo);
        caja.appendChild(cab);

        lista.forEach(function (h) {
            caja.appendChild(filaHistorial(client, h));
        });

        mostrarCaja();
    }

    // ------------------------------------------------------------
    // NAVEGACIÓN
    // ------------------------------------------------------------
    function verPerfil(id, handle) {
        var param = handle
            ? '?u=' + encodeURIComponent(handle)
            : '?id=' + encodeURIComponent(id);
        window.location.href = RUTA_PERFIL_PUBLICO + param;
    }

    function verGrupo(slug) {
        if (!slug) return;
        window.location.href = RUTA_GRUPOS + '?slug=' + encodeURIComponent(slug);
    }

    // ------------------------------------------------------------
    // ERRORES
    // ------------------------------------------------------------
    function traducirError(err) {
        var msg = (err && (err.message || err.code)) || '';
        if (/no_autenticado|42501|JWT|auth/i.test(msg)) return 'Inicia sesión para buscar.';
        if (/rate|429|54000|too many/i.test(msg)) return 'Demasiadas búsquedas. Espera un momento.';
        if (/network|Failed to fetch/i.test(msg)) return 'Sin conexión. Revisa tu internet.';
        return 'Error al buscar: ' + textoError(err);
    }

    function esRpcInexistente(err) {
        var msg = (err && (err.message || '') + ' ' + (err.code || '')) || '';
        return /42883|PGRST202|does not exist|no existe/i.test(msg);
    }

    // ------------------------------------------------------------
    // INTERFAZ
    // ------------------------------------------------------------
    function mostrarCaja() {
        caja.classList.add('active');
        caja.style.display = 'block';
    }

    function cerrar() {
        caja.classList.remove('active');
        caja.style.display = 'none';
        caja.replaceChildren();
    }

    function mostrarMensaje(texto, color) {
        var d = document.createElement('div');
        d.className = 'gs-msg';
        d.style.padding = '12px';
        d.style.textAlign = 'center';
        d.style.fontSize = '0.8rem';
        d.style.color = color || '#8c949c';
        d.textContent = texto;
        caja.replaceChildren(d);
        mostrarCaja();
    }

    function crearTitulo(texto) {
        var t = document.createElement('div');
        t.className = 'gs-seccion-titulo';
        t.textContent = texto;
        t.style.padding = '8px 10px 4px';
        t.style.fontSize = '0.66rem';
        t.style.letterSpacing = '1.2px';
        t.style.textTransform = 'uppercase';
        t.style.color = '#8c949c';
        return t;
    }

    function crearAvatar(nombre, url) {
        var avatar = document.createElement('div');
        avatar.className = 'search-user-avatar';
        var seguro = urlSegura(url);
        if (seguro) {
            var img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            img.src = seguro;
            avatar.appendChild(img);
        } else {
            avatar.textContent = iniciales(nombre);
        }
        return avatar;
    }

    function crearLinea(texto, extra) {
        var d = document.createElement('div');
        d.className = extra || 'search-user-handle';
        d.textContent = texto;
        return d;
    }

    // ------------------------------------------------------------
    // ACCIONES
    // ------------------------------------------------------------
    async function estadoRelacion(client, miId, otroId) {
        var propia = await client
            .from('contactos')
            .select('estado')
            .eq('usuario_id', miId)
            .eq('contacto_id', otroId)
            .maybeSingle();
        if (propia.error) throw propia.error;
        if (propia.data) {
            return propia.data.estado === 'activo' ? 'contacto' : 'pendiente_mia';
        }

        var recibida = await client
            .from('contactos')
            .select('id')
            .eq('usuario_id', otroId)
            .eq('contacto_id', miId)
            .eq('estado', 'pendiente')
            .maybeSingle();
        if (recibida.error) throw recibida.error;
        if (recibida.data) return 'pendiente_recibida';

        return 'ninguna';
    }

    function etiquetaRelacion(rel) {
        if (rel === 'contacto') return 'Contacto';
        if (rel === 'pendiente_mia') return 'Enviada';
        if (rel === 'pendiente_recibida') return 'Revisar';
        return 'Agregar';
    }

    function marcarBoton(boton, texto) {
        if (!boton) return;
        boton.textContent = texto;
        boton.disabled = true;
    }

    async function agregarContacto(client, contactoId, boton) {
        var miId = await obtenerMiId(client);
        if (!miId) {
            notificar('Inicia sesión para agregar contactos.', 'error');
            return false;
        }
        if (contactoId === miId) {
            notificar('No puedes agregarte a ti mismo.', 'warning');
            return false;
        }

        try {
            var rel = await estadoRelacion(client, miId, contactoId);

            if (rel === 'contacto') {
                notificar('Ya están en tus contactos.', 'warning');
                marcarBoton(boton, 'Contacto');
                return true;
            }
            if (rel === 'pendiente_mia') {
                notificar('Ya enviaste una solicitud a esta persona.', 'warning');
                marcarBoton(boton, 'Enviada');
                return true;
            }
            if (rel === 'pendiente_recibida') {
                notificar('Esta persona ya te envió una solicitud. Revísala en Contactos.', 'warning');
                marcarBoton(boton, 'Revisar');
                return true;
            }

            var res = await client.from('contactos').insert({
                usuario_id: miId,
                contacto_id: contactoId,
                estado: 'pendiente',
                es_favorito: false
            });

            if (res.error) {
                if (res.error.code === '23505') {
                    notificar('Ya enviaste una solicitud a esta persona.', 'warning');
                    marcarBoton(boton, 'Enviada');
                    return true;
                }
                throw res.error;
            }

            notificar('Solicitud de amistad enviada.', 'success');
            marcarBoton(boton, 'Enviada');
            return true;
        } catch (e) {
            console.error('[Buscador] Error al agregar:', textoError(e));
            notificar('No se pudo enviar la solicitud.', 'error');
            return false;
        }
    }

    // ------------------------------------------------------------
    // FILAS DE RESULTADOS
    // ------------------------------------------------------------
    function filaPersona(client, p) {
        var handleRaw = p.handle || '';
        var nombre = p.nombre || handleRaw || 'Usuario';

        var fila = document.createElement('div');
        fila.className = 'search-user-item';
        fila.addEventListener('click', function () {
            var termino = quitarArroba(input.value) || handleRaw || nombre;
            guardarYContinuar(termino, 'texto', function () { verPerfil(p.id, handleRaw); });
        });

        var info = document.createElement('div');
        info.className = 'search-user-info';

        var nom = document.createElement('div');
        nom.className = 'search-user-name';
        nom.textContent = nombre + (p.verificado ? '  ·  Verificado' : '');
        info.appendChild(nom);

        if (handleRaw) info.appendChild(crearLinea('@' + handleRaw));

        var pistas = [];
        if (p.coincidencia && ETIQUETA_COINCIDENCIA[p.coincidencia]) {
            pistas.push(ETIQUETA_COINCIDENCIA[p.coincidencia]);
        }
        if (p.amigos_en_comun > 0) pistas.push(textoPlural(p.amigos_en_comun, 'amigo en común', 'amigos en común'));
        if (p.grupos_en_comun > 0) pistas.push(textoPlural(p.grupos_en_comun, 'grupo en común', 'grupos en común'));
        if (pistas.length) info.appendChild(crearLinea(pistas.join(' · '), 'search-user-pista'));

        var rel = p.relacion || 'ninguna';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-user-action';
        btn.textContent = etiquetaRelacion(rel);

        if (rel !== 'ninguna') {
            btn.disabled = true;
            if (rel === 'pendiente_recibida') {
                btn.disabled = false;
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    window.location.href = '/features/contactos/contactos.html';
                });
            }
        } else {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                if (btn.disabled) return;
                btn.disabled = true;
                agregarContacto(client, p.id, btn).then(function (marcado) {
                    if (!marcado) btn.disabled = false;
                });
            });
        }

        fila.appendChild(crearAvatar(nombre, p.avatar_url));
        fila.appendChild(info);
        fila.appendChild(btn);
        return fila;
    }

    function filaGrupo(g) {
        var fila = document.createElement('div');
        fila.className = 'search-user-item';
        fila.addEventListener('click', function () {
            var termino = quitarArroba(input.value) || g.nombre || g.slug;
            guardarYContinuar(termino, 'texto', function () { verGrupo(g.slug); });
        });

        var info = document.createElement('div');
        info.className = 'search-user-info';

        var nom = document.createElement('div');
        nom.className = 'search-user-name';
        nom.textContent = g.nombre || 'Grupo';
        info.appendChild(nom);

        var detalle = [textoPlural(Number(g.miembros) || 0, 'miembro', 'miembros')];
        if (g.ciudad) detalle.push(g.ciudad);
        info.appendChild(crearLinea(detalle.join(' · ')));

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-user-action';
        btn.textContent = g.soy_miembro ? 'Miembro' : 'Ver grupo';
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            var termino = quitarArroba(input.value) || g.nombre || g.slug;
            guardarYContinuar(termino, 'texto', function () { verGrupo(g.slug); });
        });

        fila.appendChild(crearAvatar(g.nombre, g.avatar_url));
        fila.appendChild(info);
        fila.appendChild(btn);
        return fila;
    }

    // ------------------------------------------------------------
    // BÚSQUEDA
    // ------------------------------------------------------------
    function leerCache(q) {
        var hit = cache.get(q);
        if (!hit) return null;
        if (Date.now() - hit.t > CACHE_TTL_MS) { cache.delete(q); return null; }
        return hit.datos;
    }

    function guardarCache(q, datos) {
        if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
        cache.set(q, { t: Date.now(), datos: datos });
    }

    async function llamarBusquedaNueva(client, query) {
        var res = await client.rpc(RPC_NUEVA, { p_query: query, p_limite: LIMITE });
        if (res.error) throw res.error;
        var d = res.data || {};
        return {
            personas: Array.isArray(d.personas) ? d.personas : [],
            grupos: Array.isArray(d.grupos) ? d.grupos : []
        };
    }

    async function llamarBusquedaRespaldo(client, query) {
        var res = await client.rpc(RPC_RESPALDO, { p_query: query });
        if (res.error) throw res.error;
        var raw = res.data;
        var lista = Array.isArray(raw) ? raw
                  : (raw && Array.isArray(raw.data)) ? raw.data
                  : [];
        return {
            personas: lista.slice(0, LIMITE).map(function (u) {
                return {
                    id: u.id,
                    nombre: u.nombre,
                    handle: u.handle,
                    avatar_url: u.avatar_url,
                    online: u.online,
                    verificado: false,
                    coincidencia: 'nombre',
                    relacion: 'ninguna',
                    amigos_en_comun: 0,
                    grupos_en_comun: 0
                };
            }),
            grupos: []
        };
    }

    async function buscar(client, query, reqId) {
        var q = query.toLowerCase();

        var enCache = leerCache(q);
        if (enCache) {
            pintar(client, enCache, reqId);
            return;
        }

        try {
            var datos;
            if (rpcNuevaDisponible) {
                try {
                    datos = await llamarBusquedaNueva(client, query);
                } catch (e) {
                    if (esRpcInexistente(e)) {
                        rpcNuevaDisponible = false;
                        datos = await llamarBusquedaRespaldo(client, query);
                    } else {
                        throw e;
                    }
                }
            } else {
                datos = await llamarBusquedaRespaldo(client, query);
            }

            if (reqId !== ultimaBusqueda) return;

            var miId = await obtenerMiId(client);
            datos.personas = datos.personas.filter(function (p) { return p && p.id !== miId; });

            guardarCache(q, datos);
            pintar(client, datos, reqId);
        } catch (e) {
            if (reqId !== ultimaBusqueda) return;
            console.error('[Buscador] RPC:', textoError(e));
            mostrarMensaje(traducirError(e), '#ff3366');
        }
    }

    function pintar(client, datos, reqId) {
        if (reqId !== ultimaBusqueda) return;

        var hayPersonas = datos.personas.length > 0;
        var hayGrupos = datos.grupos.length > 0;

        if (!hayPersonas && !hayGrupos) {
            mostrarMensaje('No se encontraron resultados.');
            return;
        }

        caja.replaceChildren();

        if (hayPersonas) {
            caja.appendChild(crearTitulo('Personas'));
            datos.personas.forEach(function (p) {
                caja.appendChild(filaPersona(client, p));
            });
        }

        if (hayGrupos) {
            caja.appendChild(crearTitulo('Grupos'));
            datos.grupos.forEach(function (g) {
                caja.appendChild(filaGrupo(g));
            });
        }

        mostrarCaja();
    }

    // ------------------------------------------------------------
    // ETIQUETAS (#tema)
    // ------------------------------------------------------------
    function buscarEtiqueta(tag) {
        cerrar();
        if (!tag || tag.length < 2) return;
        guardarYContinuar('#' + tag, 'etiqueta', function () {
            if (typeof window.buscarHashtag === 'function') {
                window.buscarHashtag(tag);
            } else {
                notificar('La búsqueda por etiqueta no está disponible.', 'warning');
            }
        });
    }

    // ------------------------------------------------------------
    // EJECUCIÓN
    // ------------------------------------------------------------
    function ejecutarBusqueda(valor) {
        var raw = String(valor || '').trim();

        if (esEtiqueta(raw)) {
            buscarEtiqueta(limpiarEtiqueta(raw));
            return;
        }

        var query = quitarArroba(raw);
        if (query.length < MIN_CHARS) {
            ultimaBusqueda++;
            cerrar();
            return;
        }

        var reqId = ++ultimaBusqueda;
        mostrarMensaje('Buscando en Csariel\'s…');

        esperarCliente().then(function (client) {
            if (reqId !== ultimaBusqueda) return;
            if (!client) {
                mostrarMensaje('No se pudo conectar con la base de datos. Recarga la página. (' + VERSION + ')', '#ff3366');
                return;
            }
            engancharCambioSesion(client);
            buscar(client, query, reqId);
        }).catch(function (e) {
            console.error('[Buscador] Ejecución:', textoError(e));
            mostrarMensaje('Error interno del buscador: ' + textoError(e), '#ff3366');
        });
    }

    // ------------------------------------------------------------
    // VOZ (micrófono dentro de la barra)
    // ------------------------------------------------------------
    function vozSoportada() {
        return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    }

    function pintarBotonVoz(activo) {
        if (!botonVoz) return;
        botonVoz.style.borderColor = activo ? '#d4af37' : 'rgba(255,255,255,.14)';
        botonVoz.style.color = activo ? '#d4af37' : '#f3f5f7';
        botonVoz.setAttribute('aria-pressed', activo ? 'true' : 'false');
    }

    function crearBotonVoz() {
        if (botonVoz || !input || !vozSoportada()) return;

        var contenedor = input.parentElement;
        if (!contenedor) return;
        if (window.getComputedStyle(contenedor).position === 'static') {
            contenedor.style.position = 'relative';
        }

        botonVoz = document.createElement('button');
        botonVoz.type = 'button';
        botonVoz.id = 'globalSearchVoz';
        botonVoz.setAttribute('aria-label', 'Buscar con voz');
        botonVoz.setAttribute('aria-pressed', 'false');
        botonVoz.style.cssText =
            'position:absolute;right:10px;top:50%;transform:translateY(-50%);' +
            'width:40px;height:40px;border-radius:50%;padding:0;cursor:pointer;z-index:2;' +
            'display:grid;place-items:center;background:#121b25;color:#f3f5f7;' +
            'border:1px solid rgba(255,255,255,.14);';
        botonVoz.innerHTML =
            '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
                '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>' +
            '</svg>';

        input.style.paddingRight = '56px';
        botonVoz.addEventListener('click', iniciarVozBusqueda);
        contenedor.appendChild(botonVoz);
    }

    function iniciarVozBusqueda() {
        if (escuchando) return;
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
            notificar('Tu navegador no soporta búsqueda por voz.', 'warning');
            return;
        }

        var rec;
        try {
            rec = new SR();
        } catch (e) {
            notificar('No se pudo activar la voz.', 'error');
            return;
        }

        rec.lang = VOZ_IDIOMA;
        rec.interimResults = false;
        rec.maxAlternatives = 1;

        rec.onstart = function () {
            escuchando = true;
            pintarBotonVoz(true);
            mostrarMensaje('Escuchando… di lo que buscas.');
        };

        rec.onresult = function (e) {
            var t = (e.results && e.results[0] && e.results[0][0] && e.results[0][0].transcript) || '';
            t = String(t).trim();
            if (!t) {
                mostrarMensaje('No se entendió. Intenta de nuevo.', '#ff3366');
                return;
            }
            clearTimeout(timer);
            input.value = t;
            ejecutarBusqueda(t);
        };

        rec.onerror = function (e) {
            var motivo = e && e.error;
            if (motivo === 'not-allowed' || motivo === 'service-not-allowed') {
                mostrarMensaje('Permite el uso del micrófono en tu navegador.', '#ff3366');
            } else if (motivo === 'no-speech') {
                mostrarMensaje('No se escuchó nada. Intenta de nuevo.', '#ff3366');
            } else {
                mostrarMensaje('No se entendió. Intenta de nuevo.', '#ff3366');
            }
        };

        rec.onend = function () {
            escuchando = false;
            pintarBotonVoz(false);
        };

        try {
            rec.start();
        } catch (e) {
            escuchando = false;
            pintarBotonVoz(false);
            notificar('No se pudo iniciar el micrófono.', 'error');
        }
    }

    // ------------------------------------------------------------
    // EVENTOS
    // ------------------------------------------------------------
    function enlazarEventos() {
        input.addEventListener('focus', function () {
            if (!input.value.trim()) abrirHistorial();
        });

        input.addEventListener('input', function (e) {
            var raw = String(e.target.value || '').trim();
            clearTimeout(timer);

            if (!raw) {
                ultimaBusqueda++;
                abrirHistorial();
                return;
            }

            if (esEtiqueta(raw)) {
                timer = setTimeout(function () { buscarEtiqueta(limpiarEtiqueta(raw)); }, DEBOUNCE_MS);
                return;
            }

            if (quitarArroba(raw).length < MIN_CHARS) {
                ultimaBusqueda++;
                mostrarMensaje('Escribe al menos 2 letras. (' + VERSION + ')');
                return;
            }

            mostrarMensaje('Buscando en Csariel\'s… (' + VERSION + ')');
            timer = setTimeout(function () { ejecutarBusqueda(raw); }, DEBOUNCE_MS);
        });

        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                clearTimeout(timer);
                ejecutarBusqueda(e.target.value);
            }
            if (e.key === 'Escape') {
                clearTimeout(timer);
                input.value = '';
                ultimaBusqueda++;
                cerrar();
            }
        });

        document.addEventListener('click', function (e) {
            if (!e.target.closest('.global-search-container')) cerrar();
        });
    }

    function arrancar() {
        input = document.getElementById('globalSearchInput');
        caja = document.getElementById('globalSearchResults');

        if (!input || !caja) {
            console.error('[Buscador] No se encontró la barra de búsqueda en la página.');
            return;
        }

        window.__buscadorGlobalIniciado = true;
        input.setAttribute('data-buscador-version', VERSION);
        enlazarEventos();
        crearBotonVoz();
        cerrar();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arrancar);
    } else {
        arrancar();
    }
})();