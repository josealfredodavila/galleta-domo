/* ================================================================
   PERFIL PÚBLICO · COMENTARIOS GLOBALES (v1.1)
   Tabla: perfil_comentarios (RLS: lectura pública; escribir y
   borrar solo con sesión, según las políticas de la base).
   Visibles para todos los usuarios. Se actualizan cada 30 s.
   v1.1: el cuadro nativo de confirmación se reemplaza por un modal
         propio; el botón Eliminar pasa a un icono de papelera.
   ================================================================ */
(function () {
    'use strict';

    var TABLA = 'perfil_comentarios';
    var LIMITE = 100;
    var MAX_CARACTERES = 500;
    var INTERVALO_MS = 30000;
    var TIMEOUT_MS = 8000;
    var HANDLE_RE = /^[A-Za-z0-9_]{1,40}$/;

    var ICONO_PAPELERA =
        '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<polyline points="3 6 5 6 21 6"/>' +
        '<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>' +
        '<path d="M10 11v6M14 11v6"/>' +
        '<path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>' +
        '</svg>';

    var estado = {
        client: null,
        perfilId: null,
        uid: null,
        timer: null,
        cargando: false,
        enviando: false
    };

    function $(id) { return document.getElementById(id); }

    function conTimeout(promesa, ms, mensaje) {
        var id;
        var limite = new Promise(function (_, reject) {
            id = setTimeout(function () { reject(new Error(mensaje)); }, ms);
        });
        return Promise.race([Promise.resolve(promesa), limite]).finally(function () {
            clearTimeout(id);
        });
    }

    function msgError(e) {
        return (e && (e.message || e.details || e.code)) || 'error desconocido';
    }

    function toast(texto, tipo) {
        if (typeof window.showToast === 'function') window.showToast(texto, tipo || 'success');
    }

    function mostrarMsg(texto) {
        var m = $('pcMsg');
        if (!m) return;
        m.textContent = texto || '';
        m.hidden = !texto;
    }

    function safeHttps(u) {
        if (!u) return null;
        try {
            var x = new URL(String(u), window.location.href);
            return x.protocol === 'https:' ? x.href : null;
        } catch (e) { return null; }
    }

    function inicial(nombre) {
        var t = String(nombre || '').trim();
        return t ? t.charAt(0).toUpperCase() : '•';
    }

    function tiempoRelativo(iso) {
        var ms = Date.now() - new Date(iso).getTime();
        if (!isFinite(ms) || ms < 0) ms = 0;
        var min = Math.floor(ms / 60000);
        if (min < 1) return 'hace un momento';
        if (min < 60) return 'hace ' + min + ' min';
        var h = Math.floor(min / 60);
        if (h < 24) return 'hace ' + h + ' h';
        var d = Math.floor(h / 24);
        return d < 30 ? 'hace ' + d + ' d' : 'hace más de un mes';
    }

    /* ================= ESTILOS (inyectados una vez) ================= */

    function inyectarEstilos() {
        if (document.getElementById('pc-estilos')) return;

        var st = document.createElement('style');
        st.id = 'pc-estilos';
        st.textContent = [
            '#pcLista{display:flex;flex-direction:column;}',
            '.pc-item{display:flex;gap:10px;align-items:flex-start;padding:11px 0;border-bottom:1px solid rgba(255,255,255,.07);}',
            '.pc-av{width:34px;height:34px;flex:0 0 34px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#0f2d1a,#d4af37);color:#fff;font-weight:700;font-size:13px;border:1.5px solid rgba(0,229,255,.4);}',
            '.pc-av img{width:100%;height:100%;object-fit:cover;}',
            '.pc-cuerpo{flex:1;min-width:0;}',
            '.pc-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:.8rem;}',
            '.pc-nombre{font-weight:700;color:#f0f4f8;}',
            '.pc-hora{color:#7d95a8;font-size:.72rem;}',
            '.pc-texto{margin-top:3px;font-size:.88rem;line-height:1.45;color:#d5e4ef;white-space:pre-wrap;word-break:break-word;}',
            '.pc-borrar{margin-left:auto;width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;background:transparent;border:1px solid rgba(255,51,102,.35);border-radius:8px;color:#ff3366;cursor:pointer;padding:0;transition:background .15s ease,border-color .15s ease;}',
            '.pc-borrar:hover{background:rgba(255,51,102,.1);border-color:rgba(255,51,102,.6);}',
            '.pc-borrar:disabled{opacity:.45;cursor:not-allowed;}',
            '.pc-form{margin-top:12px;display:flex;flex-direction:column;gap:8px;}',
            '.pc-form textarea{width:100%;resize:vertical;min-height:58px;padding:10px 12px;border-radius:12px;background:rgba(0,0,0,.35);border:1px solid rgba(0,229,255,.18);color:#f0f4f8;font:inherit;font-size:.88rem;outline:none;}',
            '.pc-form textarea:focus{border-color:rgba(0,229,255,.5);}',
            '.pc-pie{display:flex;justify-content:space-between;align-items:center;gap:8px;}',
            '.pc-cont{font-size:.72rem;color:#7d95a8;}',
            '.pc-cont.cerca{color:#f7d44a;}',
            '.pc-cont.lleno{color:#ff3366;}',
            '.pc-vacio{font-size:.85rem;color:#8aa8b8;padding:10px 0;}',
            '.pc-sesion{font-size:.82rem;color:#8aa8b8;margin-top:10px;}',

            '.pc-modal-fondo{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;}',
            '.pc-modal{width:100%;max-width:320px;background:#0b1410;border:1px solid rgba(0,229,255,.3);border-radius:16px;padding:20px;box-shadow:0 12px 40px rgba(0,0,0,.6);box-sizing:border-box;}',
            '.pc-modal-texto{margin:0 0 18px;font-size:.95rem;line-height:1.45;color:#f0f4f8;}',
            '.pc-modal-acciones{display:flex;gap:10px;justify-content:flex-end;}',
            '.pc-modal-btn{padding:9px 16px;border-radius:10px;font:inherit;font-size:.85rem;font-weight:700;cursor:pointer;border:1px solid transparent;}',
            '.pc-modal-btn.cancelar{background:transparent;border-color:rgba(255,255,255,.18);color:#c0d8e8;}',
            '.pc-modal-btn.aceptar{background:rgba(255,51,102,.15);border-color:rgba(255,51,102,.55);color:#ff3366;}'
        ].join('');
        document.head.appendChild(st);
    }

    /* ================= MODAL DE CONFIRMACIÓN PROPIO ================= */

    function confirmarModal(texto) {
        return new Promise(function (resolve) {
            var fondo = document.createElement('div');
            fondo.className = 'pc-modal-fondo';
            fondo.setAttribute('role', 'dialog');
            fondo.setAttribute('aria-modal', 'true');

            var caja = document.createElement('div');
            caja.className = 'pc-modal';

            var p = document.createElement('p');
            p.className = 'pc-modal-texto';
            p.textContent = texto;

            var acciones = document.createElement('div');
            acciones.className = 'pc-modal-acciones';

            var cancelar = document.createElement('button');
            cancelar.type = 'button';
            cancelar.className = 'pc-modal-btn cancelar';
            cancelar.textContent = 'Cancelar';

            var aceptar = document.createElement('button');
            aceptar.type = 'button';
            aceptar.className = 'pc-modal-btn aceptar';
            aceptar.textContent = 'Eliminar';

            acciones.appendChild(cancelar);
            acciones.appendChild(aceptar);
            caja.appendChild(p);
            caja.appendChild(acciones);
            fondo.appendChild(caja);
            document.body.appendChild(fondo);

            function cerrar(valor) {
                document.removeEventListener('keydown', onTecla);
                fondo.remove();
                resolve(valor);
            }

            function onTecla(e) {
                if (e.key === 'Escape') cerrar(false);
            }

            cancelar.addEventListener('click', function () { cerrar(false); });
            aceptar.addEventListener('click', function () { cerrar(true); });
            fondo.addEventListener('click', function (e) {
                if (e.target === fondo) cerrar(false);
            });
            document.addEventListener('keydown', onTecla);

            aceptar.focus();
        });
    }

    /* ================= CLIENTE, SESIÓN Y PERFIL ================= */

    async function obtenerCliente() {
        if (window.supabaseClient) return window.supabaseClient;
        if (window.supabaseReady && typeof window.supabaseReady.then === 'function') {
            try {
                var c = await conTimeout(window.supabaseReady, 5000, 'cliente lento');
                if (c) return c;
            } catch (e) { /* sin cliente */ }
        }
        return window.supabaseClient || null;
    }

    async function resolverSesion(client) {
        try {
            var r = await conTimeout(client.auth.getSession(), 4000, 'sesión lenta');
            return r && r.data && r.data.session ? r.data.session.user.id : null;
        } catch (e) {
            return null;
        }
    }

    function leerHandle() {
        var u = (new URLSearchParams(window.location.search).get('u') || '').trim().replace(/^@+/, '');
        return HANDLE_RE.test(u) ? u : null;
    }

    async function resolverPerfilId(client, handle) {
        var r = await conTimeout(
            client.rpc('perfil_publico_por_handle', { p_handle: handle }),
            TIMEOUT_MS,
            'perfil lento'
        );
        if (r.error) return null;
        var fila = Array.isArray(r.data) ? r.data[0] : r.data;
        return fila && fila.id ? String(fila.id) : null;
    }

    /* Nombre y avatar de los autores. Si la base no lo permite, se usa "Miembro". */
    async function cargarAutores(client, ids) {
        var mapa = new Map();
        if (!ids.length) return mapa;
        try {
            var r = await conTimeout(
                client.from('usuarios').select('id, nombre, handle, avatar_url').in('id', ids),
                TIMEOUT_MS,
                'autores lentos'
            );
            if (!r.error && Array.isArray(r.data)) {
                r.data.forEach(function (u) { mapa.set(String(u.id), u); });
            }
        } catch (e) { /* sin datos de autor */ }
        return mapa;
    }

    /* ================= LECTURA ================= */

    function puedeBorrar(f) {
        if (!estado.uid) return false;
        return String(f.autor_id) === estado.uid || String(estado.perfilId) === estado.uid;
    }

    function filaComentario(f, autor) {
        var nombre = (autor && (autor.nombre || autor.handle)) || 'Miembro';

        var item = document.createElement('div');
        item.className = 'pc-item';

        var av = document.createElement('div');
        av.className = 'pc-av';
        var url = safeHttps(autor && autor.avatar_url);
        if (url) {
            var img = document.createElement('img');
            img.alt = '';
            img.loading = 'lazy';
            img.src = url;
            img.onerror = function () {
                av.textContent = inicial(nombre);
                img.remove();
            };
            av.appendChild(img);
        } else {
            av.textContent = inicial(nombre);
        }

        var cuerpo = document.createElement('div');
        cuerpo.className = 'pc-cuerpo';

        var head = document.createElement('div');
        head.className = 'pc-head';

        var nom = document.createElement('span');
        nom.className = 'pc-nombre';
        nom.textContent = nombre;

        var hora = document.createElement('span');
        hora.className = 'pc-hora';
        hora.textContent = tiempoRelativo(f.created_at);

        head.appendChild(nom);
        head.appendChild(hora);

        if (puedeBorrar(f)) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pc-borrar';
            btn.innerHTML = ICONO_PAPELERA;
            btn.setAttribute('aria-label', 'Eliminar comentario');
            btn.title = 'Eliminar comentario';
            btn.addEventListener('click', function () { borrar(f.id, btn); });
            head.appendChild(btn);
        }

        var texto = document.createElement('div');
        texto.className = 'pc-texto';
        texto.textContent = f.contenido || '';

        cuerpo.appendChild(head);
        cuerpo.appendChild(texto);
        item.appendChild(av);
        item.appendChild(cuerpo);
        return item;
    }

    function pintar(filas, autores) {
        var lista = $('pcLista');
        if (!lista) return;
        lista.innerHTML = '';

        if (!filas.length) {
            var vacio = document.createElement('div');
            vacio.className = 'pc-vacio';
            vacio.textContent = 'Sé el primero en comentar.';
            lista.appendChild(vacio);
            return;
        }

        filas.forEach(function (f) {
            lista.appendChild(filaComentario(f, autores.get(String(f.autor_id))));
        });
    }

    async function cargarComentarios() {
        if (estado.cargando || !estado.client || !estado.perfilId) return;
        estado.cargando = true;

        try {
            var r = await conTimeout(
                estado.client.from(TABLA)
                    .select('id, autor_id, contenido, created_at')
                    .eq('perfil_usuario_id', estado.perfilId)
                    .order('created_at', { ascending: false })
                    .limit(LIMITE),
                TIMEOUT_MS,
                'comentarios lentos'
            );
            if (r.error) throw r.error;

            var filas = Array.isArray(r.data) ? r.data : [];
            var ids = Array.from(new Set(filas.map(function (f) { return String(f.autor_id); })));
            var autores = await cargarAutores(estado.client, ids);

            pintar(filas, autores);

            var cont = $('pcContador');
            if (cont) cont.textContent = filas.length ? String(filas.length) : '';
            mostrarMsg('');
        } catch (e) {
            console.warn('[PerfilComentarios] cargar:', e);
            mostrarMsg('No se pudieron cargar los comentarios.');
        } finally {
            estado.cargando = false;
        }
    }

    /* ================= ESCRITURA Y BORRADO ================= */

    function actualizarContador() {
        var txt = $('pcTexto');
        var c = $('pcCont');
        if (!txt || !c) return;
        var n = txt.value.length;
        c.textContent = n + ' / ' + MAX_CARACTERES;
        c.classList.toggle('cerca', n >= MAX_CARACTERES * 0.9 && n < MAX_CARACTERES);
        c.classList.toggle('lleno', n >= MAX_CARACTERES);
    }

    function pintarSesion() {
        var form = $('pcForm');
        var aviso = $('pcSesionMsg');
        var logueado = !!estado.uid;
        if (form) form.hidden = !logueado;
        if (aviso) aviso.hidden = logueado;
    }

    async function publicar(ev) {
        ev.preventDefault();
        if (estado.enviando) return;

        var txt = $('pcTexto');
        var btn = $('pcEnviar');
        var texto = (txt.value || '').trim();
        if (!texto) return;

        if (!estado.uid) {
            toast('Inicia sesión para comentar', 'error');
            return;
        }

        estado.enviando = true;
        btn.disabled = true;
        txt.disabled = true;

        try {
            var r = await conTimeout(
                estado.client.from(TABLA).insert({
                    perfil_usuario_id: estado.perfilId,
                    autor_id: estado.uid,
                    contenido: texto
                }),
                TIMEOUT_MS,
                'publicar lento'
            );
            if (r.error) throw r.error;

            txt.value = '';
            actualizarContador();
            toast('Comentario publicado', 'success');
            await cargarComentarios();
        } catch (e) {
            console.warn('[PerfilComentarios] publicar:', e);
            toast('No se pudo comentar: ' + msgError(e), 'error');
        } finally {
            estado.enviando = false;
            btn.disabled = false;
            txt.disabled = false;
            txt.focus();
        }
    }

    async function borrar(id, boton) {
        if (!estado.client) return;

        var confirmado = await confirmarModal('¿Eliminar este comentario?');
        if (!confirmado) return;

        boton.disabled = true;
        try {
            var r = await conTimeout(
                estado.client.from(TABLA).delete().eq('id', id).select('id'),
                TIMEOUT_MS,
                'borrar lento'
            );
            if (r.error) throw r.error;
            if (!r.data || !r.data.length) {
                toast('No tienes permiso para eliminar este comentario', 'error');
                return;
            }
            toast('Comentario eliminado', 'success');
            await cargarComentarios();
        } catch (e) {
            toast('No se pudo eliminar: ' + msgError(e), 'error');
        } finally {
            boton.disabled = false;
        }
    }

    /* ================= ARRANQUE ================= */

    async function init() {
        var sec = $('pcSection');
        if (!sec) return;

        inyectarEstilos();

        var handle = leerHandle();
        if (!handle) return;

        var client = await obtenerCliente();
        if (!client) return;
        estado.client = client;

        estado.uid = await resolverSesion(client);
        estado.perfilId = await resolverPerfilId(client, handle);

        /* Perfil restringido o inexistente: la sección queda oculta. */
        if (!estado.perfilId) return;

        sec.hidden = false;
        pintarSesion();
        actualizarContador();
        await cargarComentarios();

        estado.timer = setInterval(function () {
            if (!document.hidden) cargarComentarios();
        }, INTERVALO_MS);

        try {
            client.auth.onAuthStateChange(function (_e, s) {
                estado.uid = s && s.user ? s.user.id : null;
                pintarSesion();
                cargarComentarios();
            });
        } catch (e) { /* sin cambios de sesión */ }
    }

    function enlazar() {
        var form = $('pcForm');
        var txt = $('pcTexto');
        if (form) form.addEventListener('submit', publicar);
        if (txt) txt.addEventListener('input', actualizarContador);
    }

    function arrancar() {
        enlazar();
        init().catch(function (e) {
            console.warn('[PerfilComentarios]', e);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arrancar, { once: true });
    } else {
        arrancar();
    }
})();