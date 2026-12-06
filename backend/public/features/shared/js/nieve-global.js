// ================================================================
// CSARIEL'S · NIEVE NAVIDEÑA GLOBAL · v1.1
// ================================================================
// Polvo luminoso dorado para todo el ecosistema.
// - Archivo autocontenido: no modifica ni depende de ningún otro
//   archivo, función, endpoint ni variable global existente.
// - Un solo <canvas> fijo, con pointer-events:none (no bloquea toques,
//   scroll ni botones) y z-index por debajo de modales y visores.
// - Micro-esferas muy pequeñas con halo suave y un leve titileo,
//   solo en tonos dorados cálidos (champagne, oro, ámbar).
// - Poca cantidad (22 a 60 partículas según la pantalla), caída lenta
//   y brisa suave, 3 capas de profundidad con distinta opacidad.
// - Eficiente: sprites pre-renderizados, ~45 fps máx., pausa si la
//   pestaña está oculta o la batería está en 15% o menos sin cargar,
//   respeta "reducir movimiento" y "ahorro de datos".
// - Se adapta al tema día/noche (html.tema-dia / html[data-tema="dia"]):
//   en tema claro usa un dorado/ámbar más profundo para verse sobre blanco.
// - Activa solo en temporada (1 dic - 6 ene) salvo que se fuerce.
//
// CARGA (una sola línea, en cada página, o desde el cargador global):
//   <script src="RUTA/nieve-global.js" defer></script>
//
// CONFIGURACIÓN OPCIONAL (definir ANTES de cargar el script):
//   window.CsNieveConfig = { densidad: 1, zIndex: 9000, siempre: false };
//
// API (consola o ajustes):
//   CsNieve.activar() · CsNieve.desactivar() · CsNieve.alternar()
//   CsNieve.estaActiva()
// Preferencia guardada en localStorage "csNieve" ("on" / "off").
//
// v1.1: micro-esferas doradas (sin cristales ni cyan), más lentas y sutiles.
// ================================================================
(function () {
    'use strict';

    if (window.CsNieve) return;

    var CFG = window.CsNieveConfig || {};
    var DENSIDAD = (typeof CFG.densidad === 'number' && CFG.densidad > 0) ? CFG.densidad : 1;
    var Z_INDEX = (typeof CFG.zIndex === 'number') ? CFG.zIndex : 9000;
    var SIEMPRE = !!CFG.siempre;
    var CLAVE_PREF = 'csNieve';

    // ------------------------------------------------------------
    // Estado
    // ------------------------------------------------------------
    var canvas = null;
    var ctx = null;
    var W = 0;
    var H = 0;
    var DPR = 1;
    var copos = [];
    var cache = {};
    var dia = false;
    var corriendo = false;
    var rafId = 0;
    var ultimo = 0;
    var ocultaPestana = false;
    var bateriaBaja = false;
    var movimientoReducido = false;
    var temporizadorResize = 0;

    // Capas de profundidad: r = radio del sprite (px), v = velocidad (px/s)
    var CAPAS = [
        { r0: 1.2, r1: 1.8, v0: 14, v1: 22, a: 0.35, prof: 0.5 },   // lejos
        { r0: 1.8, r1: 2.6, v0: 22, v1: 32, a: 0.55, prof: 1.0 },   // medio
        { r0: 2.6, r1: 3.6, v0: 34, v1: 48, a: 0.78, prof: 1.5 }    // cerca
    ];

    // Tonos dorados cálidos (tema oscuro)
    var COLORES_NOCHE = {
        champagne: [255, 238, 200],
        oro: [247, 217, 138],
        ambar: [236, 184, 96]
    };
    // Dorado / ámbar más profundo para verse sobre blanco sin chillar (tema día)
    var COLORES_DIA = {
        champagne: [196, 150, 52],
        oro: [184, 134, 30],
        ambar: [160, 108, 20]
    };
    var ESCALA_ALFA_DIA = 0.9;

    // ------------------------------------------------------------
    // Utilidades
    // ------------------------------------------------------------
    function rango(a, b) { return a + Math.random() * (b - a); }

    function leerPref() {
        try { return window.localStorage.getItem(CLAVE_PREF); } catch (e) { return null; }
    }

    function guardarPref(valor) {
        try { window.localStorage.setItem(CLAVE_PREF, valor); } catch (e) { /* sin acción */ }
    }

    function esTemporada() {
        var d = new Date();
        var mes = d.getMonth();   // 0 = enero, 11 = diciembre
        var diaMes = d.getDate();
        return mes === 11 || (mes === 0 && diaMes <= 6);
    }

    function deberiaActivarse() {
        var pref = leerPref();
        if (pref === 'off') return false;
        if (pref === 'on') return true;
        return SIEMPRE || esTemporada();
    }

    function esTemaDia() {
        var h = document.documentElement;
        return h.classList.contains('tema-dia') || h.getAttribute('data-tema') === 'dia';
    }

    function factorRendimiento() {
        var f = 1;
        try {
            if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4) f = Math.min(f, 0.7);
            if (navigator.deviceMemory && navigator.deviceMemory <= 2) f = Math.min(f, 0.6);
            var con = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
            if (con && con.saveData) f = Math.min(f, 0.5);
        } catch (e) { /* sin acción */ }
        return f;
    }
    var FACTOR_RENDIMIENTO = factorRendimiento();

    // ------------------------------------------------------------
    // Sprites pre-renderizados (clave: nombre del tono dorado)
    // ------------------------------------------------------------
    function crearSprite(clave) {
        var paleta = dia ? COLORES_DIA : COLORES_NOCHE;
        var rgb = (paleta[clave] || paleta.oro).join(',');
        var S = 32;
        var c = document.createElement('canvas');
        c.width = S;
        c.height = S;
        var g = c.getContext('2d');

        // Micro-esfera: núcleo brillante y halo suave
        var gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
        gr.addColorStop(0, 'rgba(' + rgb + ',1)');
        gr.addColorStop(0.30, 'rgba(' + rgb + ',0.95)');
        gr.addColorStop(0.55, 'rgba(' + rgb + ',0.28)');
        gr.addColorStop(1, 'rgba(' + rgb + ',0)');
        g.fillStyle = gr;
        g.fillRect(0, 0, S, S);

        cache[clave] = c;
        return c;
    }

    // ------------------------------------------------------------
    // Partículas
    // ------------------------------------------------------------
    function nuevoCopo(inicial) {
        var s = Math.random();
        var capa = s < 0.5 ? 0 : (s < 0.85 ? 1 : 2);
        var P = CAPAS[capa];

        var tono = 'champagne';
        var q = Math.random();
        if (q >= 0.85) tono = 'ambar';
        else if (q >= 0.45) tono = 'oro';

        var r = rango(P.r0, P.r1);

        return {
            x: Math.random() * W,
            y: inicial ? Math.random() * H : -r * 2 - Math.random() * 40,
            r: r,
            vy: rango(P.v0, P.v1),
            amp: rango(4, 10) * P.prof,
            fase: Math.random() * 6.283,
            vf: rango(0.5, 1.3),
            tw: Math.random() * 6.283,
            prof: P.prof,
            a: P.a * rango(0.85, 1),
            k: tono
        };
    }

    function objetivo() {
        var n = (W * H) / 26000;
        n = Math.max(22, Math.min(60, n));
        n *= DENSIDAD * FACTOR_RENDIMIENTO;
        return Math.max(8, Math.round(n));
    }

    function ajustarCantidad() {
        var obj = objetivo();
        while (copos.length < obj) copos.push(nuevoCopo(true));
        if (copos.length > obj) copos.length = obj;
        for (var i = 0; i < copos.length; i++) {
            if (copos[i].x > W) copos[i].x = Math.random() * W;
            if (copos[i].y > H) copos[i].y = Math.random() * H;
        }
    }

    // ------------------------------------------------------------
    // Canvas
    // ------------------------------------------------------------
    function medir(forzar) {
        if (!canvas || !ctx) return;
        var w = window.innerWidth || document.documentElement.clientWidth;
        var h = window.innerHeight || document.documentElement.clientHeight;
        // Evita redimensionar por los cambios pequeños de la barra del navegador móvil.
        if (!forzar && w === W && h <= H && (H - h) <= 150) return;
        W = w;
        H = h;
        DPR = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.round(W * DPR);
        canvas.height = Math.round(H * DPR);
        canvas.style.width = W + 'px';
        canvas.style.height = H + 'px';
        ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
        ajustarCantidad();
    }

    function crearCanvas() {
        if (canvas) return true;
        if (!document.body) return false;

        var c = document.createElement('canvas');
        var g = c.getContext ? c.getContext('2d') : null;
        if (!g) return false;

        c.setAttribute('aria-hidden', 'true');
        c.setAttribute('data-cs-nieve', '');
        c.style.cssText =
            'position:fixed;left:0;top:0;pointer-events:none;z-index:' + Z_INDEX + ';' +
            'opacity:0;transition:opacity .8s ease;';

        canvas = c;
        ctx = g;
        document.body.appendChild(canvas);
        medir(true);
        return true;
    }

    // ------------------------------------------------------------
    // Bucle de animación
    // ------------------------------------------------------------
    function bucle(t) {
        rafId = 0;
        if (!corriendo || ocultaPestana || bateriaBaja) return;
        rafId = window.requestAnimationFrame(bucle);

        var dt = (t - ultimo) / 1000;
        if (dt < 0.022) return;          // ~45 fps máx.
        if (dt > 0.1) dt = 0.1;          // evita saltos tras pausas
        ultimo = t;

        ctx.clearRect(0, 0, W, H);

        // Brisa suave y lenta (px/s)
        var viento = Math.sin(t / 4000) * 9 + Math.sin(t / 9000) * 5;
        var escalaAlfa = dia ? ESCALA_ALFA_DIA : 1;

        for (var i = 0; i < copos.length; i++) {
            var c = copos[i];

            c.fase += c.vf * dt;
            c.x += (viento * c.prof + Math.sin(c.fase) * c.amp) * dt;
            c.y += c.vy * dt;

            if (c.y - c.r > H) {
                c.y = -c.r * 2;
                c.x = Math.random() * W;
            }
            if (c.x < -12) c.x = W + 12;
            else if (c.x > W + 12) c.x = -12;

            var s = cache[c.k] || crearSprite(c.k);

            // Titileo muy leve (polvo luminoso)
            var brillo = 0.78 + 0.22 * Math.sin(c.fase * 1.7 + c.tw);
            ctx.globalAlpha = c.a * brillo * escalaAlfa;
            ctx.drawImage(s, c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
        }
        ctx.globalAlpha = 1;
    }

    function arrancarBucle() {
        if (rafId || !corriendo || ocultaPestana || bateriaBaja) return;
        ultimo = window.performance ? window.performance.now() : Date.now();
        rafId = window.requestAnimationFrame(bucle);
    }

    function pararBucle() {
        if (rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
        }
    }

    function evaluarPausa() {
        if (!corriendo) return;
        if (ocultaPestana || bateriaBaja) {
            pararBucle();
            if (bateriaBaja && ctx) ctx.clearRect(0, 0, W, H);
        } else {
            arrancarBucle();
        }
    }

    // ------------------------------------------------------------
    // Control
    // ------------------------------------------------------------
    function iniciar() {
        if (corriendo) return;
        if (movimientoReducido) return;
        if (!crearCanvas()) return;

        corriendo = true;
        void canvas.offsetWidth;          // fuerza reflow para el fundido
        canvas.style.opacity = '1';
        arrancarBucle();
    }

    function detener() {
        corriendo = false;
        pararBucle();
        if (canvas) {
            canvas.style.opacity = '0';
            window.setTimeout(function () {
                if (!corriendo && canvas && canvas.parentNode) {
                    canvas.parentNode.removeChild(canvas);
                    canvas = null;
                    ctx = null;
                    copos = [];
                }
            }, 800);
        }
    }

    // ------------------------------------------------------------
    // API pública
    // ------------------------------------------------------------
    window.CsNieve = {
        version: '1.1',
        activar: function () { guardarPref('on'); iniciar(); return corriendo; },
        desactivar: function () { guardarPref('off'); detener(); return corriendo; },
        alternar: function () {
            if (corriendo) { this.desactivar(); } else { this.activar(); }
            return corriendo;
        },
        estaActiva: function () { return corriendo; }
    };

    // ------------------------------------------------------------
    // Eventos del entorno
    // ------------------------------------------------------------
    document.addEventListener('visibilitychange', function () {
        ocultaPestana = document.hidden;
        evaluarPausa();
    });

    window.addEventListener('resize', function () {
        window.clearTimeout(temporizadorResize);
        temporizadorResize = window.setTimeout(function () { medir(false); }, 150);
    });

    window.addEventListener('orientationchange', function () {
        window.setTimeout(function () { medir(true); }, 250);
    });

    // Tema día / noche
    dia = esTemaDia();
    try {
        new MutationObserver(function () {
            var nuevo = esTemaDia();
            if (nuevo !== dia) {
                dia = nuevo;
                cache = {};
            }
        }).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'data-tema']
        });
    } catch (e) { /* sin acción */ }

    // Movimiento reducido (accesibilidad)
    try {
        var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        movimientoReducido = !!mq.matches;
        var alCambiarMovimiento = function (e) {
            movimientoReducido = !!e.matches;
            if (movimientoReducido) {
                detener();
            } else if (deberiaActivarse()) {
                iniciar();
            }
        };
        if (mq.addEventListener) mq.addEventListener('change', alCambiarMovimiento);
        else if (mq.addListener) mq.addListener(alCambiarMovimiento);
    } catch (e) { /* sin acción */ }

    // Batería baja (15% o menos y sin cargar): se pausa la animación
    try {
        if (navigator.getBattery) {
            navigator.getBattery().then(function (b) {
                var revisar = function () {
                    bateriaBaja = !b.charging && b.level <= 0.15;
                    evaluarPausa();
                };
                revisar();
                b.addEventListener('levelchange', revisar);
                b.addEventListener('chargingchange', revisar);
            }).catch(function () { /* sin acción */ });
        }
    } catch (e) { /* sin acción */ }

    // ------------------------------------------------------------
    // Arranque
    // ------------------------------------------------------------
    function arranque() {
        if (deberiaActivarse()) iniciar();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arranque);
    } else {
        arranque();
    }
})();
