/* ================================================================
   CSARIEL'S · SELECTOR DE ZONA HORARIA (v1.0.0)
   Ruta: backend/public/features/shared/js/zona-horaria-selector.js

   Monta un selector de zona horaria dentro de #zonaHorariaSelector.
   - Lista las zonas del país del usuario (CsarielTZ.obtenerZonas).
   - Muestra la zona efectiva actual (CsarielTZ.zonaEfectiva) y la hora ahora.
   - Guarda con CsarielTZ.guardarZonaPreferida; "Automática" borra la preferencia.
   - Emite 'csariel:zona-cambiada' para que la píldora se repinte.

   Requiere timezone-global.js. Opcional: region-badge.js (repinta la píldora).
   Sin bloqueo: pinta una lista inicial de inmediato y la completa al llegar el catálogo.
   La preferencia se guarda en este dispositivo (localStorage). Sincronizarla
   entre dispositivos requiere una columna en usuarios (ver nota al final de la respuesta).
   ================================================================ */
(function (global) {
    'use strict';

    if (global.CsarielZonaSelector && global.CsarielZonaSelector.__version) return;

    var VERSION = '1.0.0';
    var ID_MONTAJE = 'zonaHorariaSelector';
    var CLAVE_ZONA_PREFERIDA = 'csariel_tz_v1_pref_zona';   // misma clave que timezone-global.js
    var INTERVALO_MS = 30000;
    var TIMEOUT_MS = 3000;

    var FALLBACK = {
        MX: { nombre: 'México', zona: 'America/Mexico_City' },
        GT: { nombre: 'Guatemala', zona: 'America/Guatemala' },
        CO: { nombre: 'Colombia', zona: 'America/Bogota' },
        VE: { nombre: 'Venezuela', zona: 'America/Caracas' },
        BR: { nombre: 'Brasil', zona: 'America/Sao_Paulo' },
        CL: { nombre: 'Chile', zona: 'America/Santiago' },
        AR: { nombre: 'Argentina', zona: 'America/Argentina/Buenos_Aires' }
    };

    var st = {
        montado: false,
        contenedor: null,
        select: null,
        vista: null,
        status: null,
        codigo: 'MX',
        intervalo: null
    };

    var ESTILOS = [
        '.zhs-titulo{font-family:Orbitron,monospace;font-size:.8rem;letter-spacing:1px;margin:0 0 6px;color:inherit;}',
        '.zhs-ayuda{font-size:.78rem;opacity:.75;line-height:1.45;margin:0 0 12px;}',
        '.zhs-label{display:block;font-size:.76rem;font-weight:600;margin-bottom:6px;opacity:.85;}',
        '.zhs-select{width:100%;height:44px;padding:0 12px;border-radius:12px;border:1px solid rgba(128,128,128,.4);background:transparent;color:inherit;font:inherit;font-size:.9rem;}',
        '.zhs-vista{margin-top:10px;font-size:.8rem;opacity:.85;}',
        '.zhs-nota{margin-top:8px;font-size:.74rem;opacity:.7;}',
        '.zhs-acciones{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;}',
        '.zhs-btn{height:38px;padding:0 16px;border-radius:999px;border:1px solid rgba(128,128,128,.5);background:transparent;color:inherit;font:inherit;font-size:.8rem;font-weight:700;cursor:pointer;}',
        '.zhs-btn-primario{background:currentColor;}',
        '.zhs-btn-primario span{color:transparent;}',
        '.zhs-status{margin-top:8px;font-size:.76rem;min-height:1em;}',
        '.zhs-status.error{color:#ff3366;}'
    ].join('');

    function $(id) { return document.getElementById(id); }

    function crear(tag, attrs, texto) {
        var n = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach(function (k) {
                if (k === 'class') n.className = attrs[k];
                else n.setAttribute(k, attrs[k]);
            });
        }
        if (texto !== undefined && texto !== null) n.textContent = String(texto);
        return n;
    }

    function injectarEstilos() {
        if (document.getElementById('zhs-estilos')) return;
        var st2 = document.createElement('style');
        st2.id = 'zhs-estilos';
        st2.textContent = ESTILOS;
        document.head.appendChild(st2);
    }

    function conTimeout(promesa, ms) {
        return Promise.race([
            promesa,
            new Promise(function (_, rechazar) {
                setTimeout(function () { rechazar(new Error('timeout')); }, ms);
            })
        ]);
    }

    function esZonaValida(z) {
        if (global.CsarielTZ && typeof global.CsarielTZ.esZonaValida === 'function') {
            return global.CsarielTZ.esZonaValida(z);
        }
        if (typeof z !== 'string' || !z) return false;
        try {
            new global.Intl.DateTimeFormat('en-US', { timeZone: z });
            return true;
        } catch (e) {
            return false;
        }
    }

    function zonaDispositivo() {
        try {
            var z = global.Intl.DateTimeFormat().resolvedOptions().timeZone;
            if (z) return z;
        } catch (e) { /* sin Intl */ }
        return 'America/Mexico_City';
    }

    /* Zona efectiva usando CsarielTZ.zonaEfectiva (preferida o navegador). */
    function zonaEfectiva() {
        if (global.CsarielTZ && typeof global.CsarielTZ.zonaEfectiva === 'function') {
            try {
                var z = global.CsarielTZ.zonaEfectiva();
                if (esZonaValida(z)) return z;
            } catch (e) { /* seguir */ }
        }
        var d = zonaDispositivo();
        return esZonaValida(d) ? d : 'America/Mexico_City';
    }

    function leerPreferida() {
        if (global.CsarielTZ && typeof global.CsarielTZ.leerZonaPreferida === 'function') {
            try { return global.CsarielTZ.leerZonaPreferida(); } catch (e) { return null; }
        }
        try {
            var v = global.localStorage.getItem(CLAVE_ZONA_PREFERIDA);
            return esZonaValida(v) ? v : null;
        } catch (e) {
            return null;
        }
    }

    /* Guarda con CsarielTZ.guardarZonaPreferida. Devuelve true si se guardó. */
    function guardarZona(zona) {
        if (global.CsarielTZ && typeof global.CsarielTZ.guardarZonaPreferida === 'function') {
            return global.CsarielTZ.guardarZonaPreferida(zona) === true;
        }
        if (!esZonaValida(zona)) return false;
        try {
            global.localStorage.setItem(CLAVE_ZONA_PREFERIDA, zona);
            return true;
        } catch (e) {
            return false;
        }
    }

    /* "Automática" borra la preferencia; la zona vuelve a ser la del dispositivo. */
    function limpiarZonaPreferida() {
        try { global.localStorage.removeItem(CLAVE_ZONA_PREFERIDA); } catch (e) { /* noop */ }
    }

    function codigoDesdeZona(zona) {
        if (!zona) return 'MX';
        if (zona.indexOf('Guatemala') !== -1) return 'GT';
        if (zona.indexOf('Bogota') !== -1) return 'CO';
        if (zona.indexOf('Caracas') !== -1) return 'VE';
        if (zona.indexOf('Sao_Paulo') !== -1) return 'BR';
        if (zona.indexOf('Santiago') !== -1 || zona.indexOf('Easter') !== -1 || zona.indexOf('Punta_Arenas') !== -1) return 'CL';
        if (zona.indexOf('Argentina') !== -1) return 'AR';
        return 'MX';
    }

    function normalizarZona(item) {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
            return item.zona || item.zona_horaria || item.iana || item.id || item.valor || null;
        }
        return null;
    }

    function etiquetaZona(item, zona) {
        if (item && typeof item === 'object' && (item.nombre || item.etiqueta)) {
            return item.nombre || item.etiqueta;
        }
        return zona.replace(/_/g, ' ');
    }

    /* Construye el mapa zona → etiqueta. Incluye la zona por defecto del país y la preferida. */
    function construirOpciones(datos, zonaPref) {
        var mapa = new Map();
        var lista = datos && Array.isArray(datos.zonas) ? datos.zonas : [];

        lista.forEach(function (it) {
            var z = normalizarZona(it);
            if (z && esZonaValida(z) && !mapa.has(z)) mapa.set(z, etiquetaZona(it, z));
        });

        var defecto = datos && datos.zona_horaria_defecto;
        if (defecto && esZonaValida(defecto) && !mapa.has(defecto)) {
            mapa.set(defecto, etiquetaZona(null, defecto));
        }
        if (zonaPref && esZonaValida(zonaPref) && !mapa.has(zonaPref)) {
            mapa.set(zonaPref, etiquetaZona(null, zonaPref));
        }
        return mapa;
    }

    /* Lista inicial mientras llega el catálogo: solo la zona por defecto del país. */
    function opcionesPorDefecto(codigo) {
        var mapa = new Map();
        var f = FALLBACK[codigo] || FALLBACK.MX;
        mapa.set(f.zona, f.zona.replace(/_/g, ' '));
        return mapa;
    }

    function textoHora(zona) {
        var ahora = new Date();
        try {
            if (global.CsarielTZ && typeof global.CsarielTZ.formatearHoraLocal === 'function') {
                var t = global.CsarielTZ.formatearHoraLocal(ahora, zona);
                if (t) return t;
            }
            return ahora.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: zona });
        } catch (e) {
            return '';
        }
    }

    function actualizarVista() {
        if (!st.vista || !st.select) return;
        var zona = st.select.value || zonaDispositivo();
        if (!esZonaValida(zona)) zona = zonaDispositivo();
        st.vista.textContent = 'Hora ahora en ' + zona.replace(/_/g, ' ') + ': ' + textoHora(zona);
    }

    function mostrarStatus(texto, esError) {
        if (!st.status) return;
        st.status.textContent = texto || '';
        st.status.classList.toggle('error', !!esError);
    }

    function guardar() {
        var zona = st.select.value;

        if (zona) {
            if (!guardarZona(zona)) {
                mostrarStatus('No se pudo guardar la zona.', true);
                return;
            }
        } else {
            limpiarZonaPreferida();
        }

        document.dispatchEvent(new CustomEvent('csariel:zona-cambiada', {
            detail: { zona: zonaEfectiva() }
        }));

        mostrarStatus('Zona guardada: ' + zonaEfectiva().replace(/_/g, ' '), false);
        actualizarVista();

        if (typeof global.showToast === 'function') {
            global.showToast('Zona horaria guardada', 'success');
        }
    }

    function usarAutomatica() {
        st.select.value = '';
        guardar();
    }

    /* Pinta el selector completo. Se llama dos veces: lista inicial y lista del catálogo. */
    function pintar(opciones, multiZona) {
        var c = st.contenedor;
        if (!c) return;

        var pref = leerPreferida();
        var dispositivo = zonaDispositivo();

        var select = crear('select', {
            id: 'zhsSelect',
            class: 'zhs-select',
            'aria-describedby': 'zhsAyuda'
        });
        select.appendChild(crear('option', { value: '' }, 'Automática (' + dispositivo.replace(/_/g, ' ') + ')'));
        opciones.forEach(function (etiqueta, zona) {
            select.appendChild(crear('option', { value: zona }, etiqueta));
        });
        select.value = pref && opciones.has(pref) ? pref : '';

        st.select = select;
        st.vista = crear('div', { class: 'zhs-vista', 'aria-live': 'polite' });
        st.status = crear('div', { class: 'zhs-status', 'aria-live': 'polite' });

        var btnGuardar = crear('button', { type: 'button', class: 'zhs-btn zhs-btn-primario' }, 'Guardar zona');
        var btnAuto = crear('button', { type: 'button', class: 'zhs-btn' }, 'Usar automática');

        btnGuardar.addEventListener('click', guardar);
        btnAuto.addEventListener('click', usarAutomatica);
        select.addEventListener('change', actualizarVista);

        var hijos = [
            crear('h3', { class: 'zhs-titulo' }, 'Zona horaria'),
            crear('p', { class: 'zhs-ayuda', id: 'zhsAyuda' },
                'Se usa para mostrar la hora local en el encabezado y en los horarios de la app. Se guarda en este dispositivo.'),
            crear('label', { class: 'zhs-label', for: 'zhsSelect' }, 'Tu zona horaria'),
            select,
            st.vista
        ];

        if (!multiZona) {
            hijos.push(crear('p', { class: 'zhs-nota' },
                'Tu país usa una sola zona horaria. La opción automática sigue disponible.'));
        }

        hijos.push(
            crear('div', { class: 'zhs-acciones' }, btnGuardar, btnAuto),
            st.status
        );

        c.replaceChildren.apply(c, hijos);
        actualizarVista();
    }

    async function cargarZonas(codigo) {
        if (!global.CsarielTZ || typeof global.CsarielTZ.obtenerZonas !== 'function') return null;
        try {
            return await conTimeout(global.CsarielTZ.obtenerZonas(codigo), TIMEOUT_MS);
        } catch (e) {
            return null;
        }
    }

    function iniciarReloj() {
        detenerReloj();
        st.intervalo = setInterval(function () {
            if (!document.hidden) actualizarVista();
        }, INTERVALO_MS);
    }

    function detenerReloj() {
        if (st.intervalo) {
            clearInterval(st.intervalo);
            st.intervalo = null;
        }
    }

    function montar() {
        if (st.montado) return true;

        var c = $(ID_MONTAJE);
        if (!c) return false;

        st.montado = true;
        st.contenedor = c;
        st.codigo = codigoDesdeZona(zonaEfectiva());

        injectarEstilos();

        /* Render inmediato con la zona por defecto; luego el catálogo del país. */
        pintar(opcionesPorDefecto(st.codigo), false);

        cargarZonas(st.codigo).then(function (datos) {
            if (!datos) return;
            var mapa = construirOpciones(datos, leerPreferida());
            pintar(mapa, datos.multi_zona === true);
        });

        iniciarReloj();
        return true;
    }

    document.addEventListener('visibilitychange', function () {
        if (!st.montado) return;
        if (document.hidden) detenerReloj();
        else { actualizarVista(); iniciarReloj(); }
    });

    function arrancar() {
        montar();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arrancar, { once: true });
    } else {
        setTimeout(arrancar, 0);
    }

    global.CsarielZonaSelector = {
        __version: VERSION,
        montar: montar,
        zonaEfectiva: zonaEfectiva,
        guardar: guardarZona,
        limpiar: limpiarZonaPreferida
    };

}(typeof window !== 'undefined' ? window : this));