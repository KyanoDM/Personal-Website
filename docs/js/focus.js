// "Afleiding weg": de gekozen blokken draaien om (je ziet ze effectief draaien) en blijven weg.
// De aan/uit-stand en de gekozen blokken worden op dit toestel bewaard; staat het aan, dan draaien
// ze bij het openen van het dashboard automatisch weer weg.
(function () {
    'use strict';

    var PANELS = [
        ['habitsSection', 'Habits'],
        ['todoSection', 'To-Do'],
        ['weightSection', 'Gewicht'],
        ['timersSection', 'Tellers'],
        ['goalsSection', 'Doelen'],
        ['youtubeSection', 'YouTube'],
        ['herSection', 'Tatjana'],
        ['notepadSection', 'Kladblok'],
        ['gymProgressSection', 'Gym Progress']
    ];
    // Let op: niet met "dash:" beginnen, want die sleutels worden bij uitloggen gewist
    var KEY_ON = 'focus:on';
    var KEY_PANELS = 'focus:panels';

    var on = false;
    var chosen = ['herSection'];
    try {
        on = localStorage.getItem(KEY_ON) === '1';
        var saved = JSON.parse(localStorage.getItem(KEY_PANELS));
        if (Array.isArray(saved)) chosen = saved;
    } catch (e) { }

    function save() {
        try {
            localStorage.setItem(KEY_ON, on ? '1' : '0');
            localStorage.setItem(KEY_PANELS, JSON.stringify(chosen));
        } catch (e) { }
    }

    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var busy = {};   // blokken die op dit moment aan het draaien zijn
    // Telefoon of tablet: daar bestaat deze modus niet (zelfde regel als in dashboard.css)
    var phone = window.matchMedia('(max-width: 640px), (hover: none) and (pointer: coarse)');

    // Moet dit blok nu weg zijn? Wordt telkens opnieuw gevraagd, zodat snel klikken altijd goed eindigt.
    function wanted(id) {
        return !phone.matches && on && chosen.indexOf(id) >= 0;
    }

    // Draai een blok: eerst tot op zijn kant, dan wisselen voor- en achterkant, dan draait het verder
    function flip(el) {
        if (busy[el.id]) return;                                      // na afloop wordt opnieuw gekeken
        if (el.classList.contains('is-flipped') === wanted(el.id)) return;

        function swap() {
            if (wanted(el.id)) el.scrollTop = 0;
            el.classList.toggle('is-flipped', wanted(el.id));
        }
        if (reduceMotion || !el.animate) { swap(); return; }

        busy[el.id] = true;
        var half = el.animate(
            [{ transform: 'perspective(1400px) rotateY(0deg)' }, { transform: 'perspective(1400px) rotateY(90deg)' }],
            { duration: 300, easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)', fill: 'forwards' }
        );
        // Met een timer in plaats van onfinish: die loopt ook door als het tabblad op de achtergrond staat
        setTimeout(function () {
            swap();
            half.cancel();
            el.animate(
                [{ transform: 'perspective(1400px) rotateY(-90deg)' }, { transform: 'perspective(1400px) rotateY(0deg)' }],
                { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            );
            setTimeout(function () { busy[el.id] = false; flip(el); }, 380);
        }, 300);
    }

    function apply() {
        var i = 0;
        PANELS.forEach(function (p) {
            var el = document.getElementById(p[0]);
            if (!el || el.classList.contains('is-flipped') === wanted(el.id)) return;
            setTimeout(function () { flip(el); }, i++ * 110);   // na elkaar, zodat je ze ziet draaien
        });
    }

    function paintButton() {
        var btn = document.getElementById('focusToggle');
        if (!btn) return;
        var text = on ? 'Alles tonen' : 'Afleiding weg';
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.setAttribute('aria-label', text);
        btn.title = text;
        btn.querySelector('i').className = on ? 'fas fa-eye' : 'fas fa-eye-slash';
        btn.querySelector('.focus-label').textContent = text;
    }

    function buildSettings() {
        var box = document.getElementById('focusPanels');
        if (!box) return;
        box.innerHTML = '';
        PANELS.forEach(function (p) {
            var label = document.createElement('label');
            label.className = 'focus-option';
            var input = document.createElement('input');
            input.type = 'checkbox';
            input.className = 'focus-check';
            input.checked = chosen.indexOf(p[0]) >= 0;
            input.addEventListener('change', function () {
                chosen = chosen.filter(function (id) { return id !== p[0]; });
                if (input.checked) chosen.push(p[0]);
                save();
                apply();
            });
            var span = document.createElement('span');
            // De naam van het vriendin-blok kun je zelf aanpassen, dus die nemen we over
            var title = p[0] === 'herSection' && document.getElementById('herTitle');
            span.textContent = (title && title.textContent.trim()) || p[1];
            label.appendChild(input);
            label.appendChild(span);
            box.appendChild(label);
        });
    }

    function init() {
        var btn = document.getElementById('focusToggle');
        var dash = document.getElementById('dashboard');
        if (!btn || !dash) return;

        btn.addEventListener('click', function () {
            on = !on;
            save();
            paintButton();
            if (window.dashSound) window.dashSound.play(on ? 'hide' : 'reveal');
            apply();
        });
        var openSettings = document.getElementById('openSettings');
        if (openSettings) openSettings.addEventListener('click', buildSettings);

        paintButton();
        buildSettings();
        // Venster van grootte veranderd (breed of smal): meteen mee omschakelen
        if (phone.addEventListener) phone.addEventListener('change', apply);
        window.addEventListener('resize', apply);   // vangt ook gevallen waar 'change' niet afgaat

        // Bij het openen: pas draaien als het dashboard echt in beeld is (dus na het inloggen)
        function whenVisible() {
            if (on) setTimeout(apply, 500);
        }
        if (dash.style.display !== 'none') {
            whenVisible();
        } else if (window.MutationObserver) {
            var observer = new MutationObserver(function () {
                if (dash.style.display === 'none') return;
                observer.disconnect();
                whenVisible();
            });
            observer.observe(dash, { attributes: true, attributeFilter: ['style'] });
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
