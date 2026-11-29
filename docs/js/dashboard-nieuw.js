// Kleine hulp voor dashboard-nieuw.html (dashboard.js blijft ongewijzigd).
// Voegt toegankelijkheid toe aan wat dashboard.js zelf opbouwt: labels voor icoonknoppen,
// verbergt decoratieve iconen voor schermlezers en maakt aanvinkvakjes met het toetsenbord bedienbaar.
(function () {
    'use strict';

    var CLICKABLE_BOXES = '.todo-check, .habit-check, .goal-check';

    function enhance(root) {
        // Icoonknoppen zonder tekst: gebruik de tooltip (title) als label
        root.querySelectorAll('button[title]:not([aria-label]), a[title]:not([aria-label])').forEach(function (el) {
            if (!el.textContent.trim()) el.setAttribute('aria-label', el.getAttribute('title'));
        });
        // Decoratieve Font Awesome-iconen
        root.querySelectorAll('i[class*="fa-"]:not([aria-hidden])').forEach(function (i) {
            i.setAttribute('aria-hidden', 'true');
        });
        // Aanvinkvakjes (div met klik) bedienbaar maken met toetsenbord
        root.querySelectorAll(CLICKABLE_BOXES).forEach(function (el) {
            if (!el.hasAttribute('role')) {
                el.setAttribute('role', 'checkbox');
                el.setAttribute('tabindex', '0');
            }
            el.setAttribute('aria-checked', el.classList.contains('checked') || el.classList.contains('is-checked') ? 'true' : 'false');
        });
    }

    document.addEventListener('keydown', function (e) {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches(CLICKABLE_BOXES)) {
            e.preventDefault();
            e.target.click();
        }
    });

    var timer = null;
    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(function () { enhance(document); }, 150);
    }

    // Snelmenu: markeer de groep waar je nu bent (hooguit één keer per frame)
    function initRail() {
        var links = Array.prototype.slice.call(document.querySelectorAll('#rail a[data-target]'));
        if (!links.length) return;
        var bands = links.map(function (a) { return document.getElementById(a.getAttribute('data-target')); });
        var ticking = false;

        function update() {
            ticking = false;
            var line = window.innerHeight * 0.4;
            var current = 0;
            bands.forEach(function (b, i) {
                if (b && b.getBoundingClientRect().top <= line) current = i;
            });
            // Helemaal bovenaan staat de begroeting: nog niets actief
            var atTop = window.scrollY < 60;
            links.forEach(function (a, i) {
                var on = !atTop && i === current;
                a.classList.toggle('active', on);
                if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
            });
        }
        window.addEventListener('scroll', function () {
            if (!ticking) { ticking = true; requestAnimationFrame(update); }
        }, { passive: true });
        update();
    }

    function start() {
        initRail();
        enhance(document);
        var target = document.getElementById('dashboard');
        if (target && 'MutationObserver' in window) {
            // dashboard.js bouwt veel onderdelen later op: telkens opnieuw labels toevoegen
            new MutationObserver(schedule).observe(target, { childList: true, subtree: true });
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
})();
