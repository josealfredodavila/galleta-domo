/* ================================================================
   CSARIEL'S · REGIÓN Y HORA LOCAL (v1.0.0)
   Ruta: backend/public/features/shared/js/region-badge.js

   Pinta la píldora de región del encabezado con:
     - bandera y nombre del país (catálogo /api/launch/config)
     - zona horaria efectiva (preferida del usuario o la del navegador)
     - hora local, actualizada cada 30 s (se pausa si la pestaña no está visible)

   Requiere timezone-global.js (window.CsarielTZ) cargado antes.
   Si CsarielTZ no existe, usa Intl directamente.

   Sin bloqueo: pinta primero el respaldo (México) y la zona en el
   siguiente tick, y después consulta el catálogo. Si el catálogo
   falla o tarda más de 3 s, se queda el respaldo.

   Elementos (si falta la hora, se crea dentro de la píldora):
     #launchRegionBadge   contenedor
     #launchRegionFlag    bandera
     #launchRegionName    nombre del país
     #launchRegionTz      zona horaria
     #launchRegionHora    hora local

   API pública: window.CsarielRegionBadge
     .montar()           monta la píldora (se llama sola al cargar)
     .refrescar()        repinta región, zona y hora
     .zonaActual()       zona efectiva
     .setZona(zona)      guarda zona preferida (valida IANA) y repinta
     .limpiarZona()      vuelve a la zona del dispositivo

   Evento: 'csariel:zona-cambiada' en document (detail: { zona }).
   Lo emiten este módulo y zona-horaria-selector.js.
   ================================================================ */
(function (global) {
    'use strict';

    if (global.CsarielRegionBadge && global.CsarielRegionBadge.__version) return;

    var VERSION = '1.0.0';
    var CLAVE_ZONA_PREFERIDA = 'csariel_tz_v1_pref_zona';   // misma clave que timezone-global.js
    var INTERVALO_HORA_MS = 30000;
    var TIMEOUT_CATALOGO_MS = 3000;

    var FALLBACK = {
        MX: { bandera: '🇲🇽', nombre: 'México', zona: 'America/Mexico_City' },
        GT: { bandera: '🇬🇹', nombre: 'Guatemala', zona: 'America/Guatemala' },
        CO: { bandera: '🇨🇴', nombre: 'Colombia', zona: 'America/Bogota' },
        VE: { bandera: '🇻🇪', nombre: 'Venezuela', zona: 'America/Caracas' },
        BR: { bandera: '🇧🇷', nombre: 'Brasil', zona: 'America/Sao_Paulo' },
        CL: { bandera: '🇨🇱', nombre: 'Chile', zona: 'America/Santiago' },
        AR: { bandera: '🇦🇷', nombre: 'Argentina', zona: 'America/Argentina/Buenos_Aires' }
    };

    var estado = {
        catalogo: null,      // array de países cuando llega
        intervalo: null,
        montado: false
    };

    function $(id) { return document.getElementById(id); }

    function zonaDelDispositivo() {
        try {
            var z = global.Intl.DateTimeFormat().resolvedOptions().timeZone;
            if (z) return z;
        } catch (e) { /* sin Intl */ }
        return 'America/Mexico_City';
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

    /* Zona efectiva: la preferida si existe; si no, la del dispositivo. */
    function zonaActual() {
        if (global.CsarielTZ && typeof global.CsarielTZ.zonaEfectiva === 'function') {
            try {
                var z = global.CsarielTZ.zonaEfectiva();
                if (esZonaValida(z)) return z;
            } catch (e) { /* seguir con el respaldo */ }
        }
        var d = zonaDelDispositivo();
        return esZonaValida(d) ? d : 'America/Mexico_City';
    }

    /* Heurística por nombre de zona, igual que el resto de páginas. */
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

    function buscarEnCatalogo(codigo) {
        if (!estado.catalogo) return null;
        for (var i = 0; i < estado.catalogo.length; i++) {
            var p = estado.catalogo[i];
            if (p && p.codigo === codigo) return p;
        }
        return null;
    }

    function aplicarRegion(bandera, nombre, zona) {
        var flag = $('launchRegionFlag');
        var name = $('launchRegionName');
        var tzEl = $('launchRegionTz');
        if (flag && bandera) flag.textContent = bandera;
        if (name && nombre) name.textContent = nombre;
        if (tzEl && zona) tzEl.textContent = '· ' + zona;
    }

    /* Crea el nodo de hora dentro de la píldora si la página no lo trae. */
    function asegurarNodoHora() {
        var pill = $('launchRegionBadge');
        if (!pill) return null;
        var hora = $('launchRegionHora');
        if (hora) return hora;

        hora = document.createElement('span');
        hora.id = 'launchRegionHora';
        hora.setAttribute('aria-label', 'Hora local');
        hora.style.cssText =
            'font-variant-numeric:tabular-nums;padding-left:6px;' +
            'border-left:1px solid rgba(212,175,55,.28);';
        pill.appendChild(hora);
        return hora;
    }

    function textoHora(zona) {
        var ahora = new Date();
        try {
            if (global.CsarielTZ && typeof global.CsarielTZ.formatearHoraLocal === 'function') {
                var t = global.CsarielTZ.formatearHoraLocal(ahora, zona);
                if (t) return t;
            }
            return ahora.toLocaleTimeString('es-MX', {
                hour: '2-digit',
                minute: '2-digit',
                timeZone: zona
            });
        } catch (e) {
            return '';
        }
    }

    function pintarHora() {
        var nodo = asegurarNodoHora();
        if (!nodo) return;
        nodo.textContent = textoHora(zonaActual());
    }

    /* Pinta región, zona y hora con los datos disponibles (catálogo o respaldo). */
    function pintarRespaldo() {
        var zona = zonaActual();
        var codigo = codigoDesdeZona(zona);
        var base = FALLBACK[codigo] || FALLBACK.MX;
        var fila = buscarEnCatalogo(codigo);

        aplicarRegion(
            (fila && fila.bandera) || base.bandera,
            (fila && fila.nombre) || base.nombre,
            zona
        );
        pintarHora();
    }

    function conTimeout(promesa, ms) {
        return Promise.race([
            promesa,
            new Promise(function (_, rechazar) {
                setTimeout(function () { rechazar(new Error('timeout')); }, ms);
            })
        ]);
    }

    /* Consulta el catálogo sin bloquear. Si falla, se queda el respaldo. */
    async function cargarCatalogo() {
        if (!global.CsarielTZ || typeof global.CsarielTZ.obtenerConfig !== 'function') return;
        try {
            var datos = await conTimeout(
                global.CsarielTZ.obtenerConfig({ visibles: true }),
                TIMEOUT_CATALOGO_MS
            );
            var paises = datos && Array.isArray(datos.paises) ? datos.paises : null;
            if (paises && paises.length) {
                estado.catalogo = paises;
                pintarRespaldo();
            }
        } catch (e) {
            /* sin catálogo: se mantiene el respaldo */
        }
    }

    function iniciarReloj() {
        detenerReloj();
        estado.intervalo = setInterval(function () {
            if (!document.hidden) pintarHora();
        }, INTERVALO_HORA_MS);
    }

    function detenerReloj() {
        if (estado.intervalo) {
            clearInterval(estado.intervalo);
            estado.intervalo = null;
        }
    }

    function montar() {
        if (estado.montado) return true;
        if (!$('launchRegionBadge')) return false;

        estado.montado = true;
        pintarRespaldo();
        cargarCatalogo();
        iniciarReloj();
        return true;
    }

    /* Guarda la zona preferida usando CsarielTZ y repinta. */
    function setZona(zona) {
        if (!esZonaValida(zona)) return false;

        if (global.CsarielTZ && typeof global.CsarielTZ.guardarZonaPreferida === 'function') {
            if (!global.CsarielTZ.guardarZonaPreferida(zona)) return false;
        } else {
            try { global.localStorage.setItem(CLAVE_ZONA_PREFERIDA, zona); }
            catch (e) { return false; }
        }

        pintarRespaldo();
        document.dispatchEvent(new CustomEvent('csariel:zona-cambiada', { detail: { zona: zona } }));
        return true;
    }

    function limpiarZona() {
        try { global.localStorage.removeItem(CLAVE_ZONA_PREFERIDA); } catch (e) { /* noop */ }
        pintarRespaldo();
        document.dispatchEvent(new CustomEvent('csariel:zona-cambiada', { detail: { zona: zonaActual() } }));
        return true;
    }

    /* Pausar el reloj cuando la pestaña está oculta y reanudar al volver. */
    document.addEventListener('visibilitychange', function () {
        if (!estado.montado) return;
        if (document.hidden) {
            detenerReloj();
        } else {
            pintarHora();
            iniciarReloj();
        }
    });

    /* Cualquier cambio de zona (de este módulo o del selector) repinta la píldora. */
    document.addEventListener('csariel:zona-cambiada', function () {
        if (estado.montado) pintarRespaldo();
    });

    function arrancar() {
        montar();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arrancar, { once: true });
    } else {
        /* Diferido un tick: el render de la página no espera a este script. */
        setTimeout(arrancar, 0);
    }

    global.CsarielRegionBadge = {
        __version: VERSION,
        montar: montar,
        refrescar: function () { pintarRespaldo(); return true; },
        zonaActual: zonaActual,
        setZona: setZona,
        limpiarZona: limpiarZona,
        CLAVE_ZONA_PREFERIDA: CLAVE_ZONA_PREFERIDA
    };

}(typeof window !== 'undefined' ? window : this));