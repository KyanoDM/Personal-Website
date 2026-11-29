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

    function start() {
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
