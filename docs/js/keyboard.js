// Telefoon: het schermtoetsenbord mag het invulveld niet half bedekken.
// Zodra je in een veld tikt, schuift de pagina zo ver op dat het veld (met wat ruimte eronder) boven het toetsenbord staat.
(function () {
    'use strict';

    var vv = window.visualViewport;
    // Alleen op touchschermen (telefoon/tablet); op pc is er geen schermtoetsenbord
    if (!vv || !window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;

    var FIELD_TYPES = /^(text|search|url|tel|email|number|password|date|time|datetime-local|month|week)?$/i;
    var MARGIN = 72;       // ruimte tussen het veld en het toetsenbord, zodat je ziet wat je typt
    var current = null;    // veld waar je nu in typt
    var raf = 0;

    function isField(el) {
        if (!el || !el.tagName) return false;
        if (el.tagName === 'TEXTAREA') return true;
        return el.tagName === 'INPUT' && FIELD_TYPES.test(el.getAttribute('type') || '');
    }

    // Hoogte van het toetsenbord = wat van het scherm niet meer zichtbaar is
    function keyboardHeight() {
        if (vv.scale > 1.01) return 0;   // ingezoomd: dan is een kleiner zichtbaar gebied geen toetsenbord
        return Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    }

    // Extra ruimte onderaan, anders kan de pagina niet ver genoeg omhoog scrollen
    function setPadding(kb) {
        document.body.style.paddingBottom = kb ? (kb + MARGIN) + 'px' : '';
        var modal = current && current.closest('.modal');
        if (modal) modal.style.paddingBottom = kb ? kb + 'px' : '';
    }

    function resetPadding() {
        document.body.style.paddingBottom = '';
        document.querySelectorAll('.modal').forEach(function (m) { m.style.paddingBottom = ''; });
    }

    function reveal() {
        raf = 0;
        if (!current || !document.contains(current)) return;
        var kb = keyboardHeight();
        setPadding(kb);

        // Popups en het instellingenpaneel scrollen zelf
        if (current.closest('.modal, .settings-sidebar')) {
            current.scrollIntoView({ block: 'center', behavior: 'smooth' });
            return;
        }

        var r = current.getBoundingClientRect();
        var visibleTop = vv.offsetTop;
        var visibleBottom = vv.offsetTop + vv.height;
        var overBottom = r.bottom + MARGIN - visibleBottom;
        if (overBottom > 0) {
            window.scrollBy({ top: overBottom, behavior: 'smooth' });
        } else if (r.top < visibleTop + 8) {
            window.scrollBy({ top: r.top - visibleTop - 80, behavior: 'smooth' });
        }
    }

    function scheduleReveal() {
        if (!raf) raf = setTimeout(reveal, 16);
    }

    document.addEventListener('focusin', function (e) {
        if (!isField(e.target)) return;
        current = e.target;
        // Het toetsenbord schuift pas na een moment omhoog: meteen en nog eens als het klaar is
        scheduleReveal();
        setTimeout(scheduleReveal, 350);
    });

    document.addEventListener('focusout', function () {
        setTimeout(function () {
            if (isField(document.activeElement)) return;
            current = null;
            resetPadding();
        }, 150);
    });

    // Toetsenbord komt of gaat (of verandert van hoogte)
    vv.addEventListener('resize', function () {
        if (current) scheduleReveal();
        else if (!keyboardHeight()) resetPadding();
    });
})();
