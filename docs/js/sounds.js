// Korte geluidjes voor de belangrijkste knoppen op het dashboard.
// Alles wordt met de Web Audio API zelf gemaakt: geen geluidsbestanden, dus niets extra om te laden.
// Aan/uit via de knop "Geluid" in het menu; de keuze wordt onthouden.
(function () {
    'use strict';

    var KEY = 'dash:sound';
    var enabled = true;
    try { enabled = localStorage.getItem(KEY) !== 'off'; } catch (e) { }

    var ctx = null;
    var master = null;

    function audio() {
        if (!ctx) {
            var C = window.AudioContext || window.webkitAudioContext;
            if (!C) return null;
            ctx = new C();
            // Eén volumeknop voor alles, rustig zodat het nooit schrikken is
            master = ctx.createGain();
            master.gain.value = 0.55;
            master.connect(ctx.destination);
        }
        if (ctx.state === 'suspended') ctx.resume();
        return ctx;
    }

    // Eén noot: snelle aanzet, zachte uitloop. "to" laat de toonhoogte glijden.
    function tone(o) {
        var c = audio();
        if (!c) return;
        var t0 = c.currentTime + (o.at || 0);
        var dur = o.dur || 0.12;
        var osc = c.createOscillator();
        var g = c.createGain();
        osc.type = o.type || 'sine';
        osc.frequency.setValueAtTime(o.freq, t0);
        if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(o.vol || 0.12, t0 + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(master);
        osc.start(t0);
        osc.stop(t0 + dur + 0.03);
    }

    // Zachte "woesj": gefilterde ruis waarvan de klank omhoog of omlaag glijdt
    var noiseBuffer = null;
    function whoosh(o) {
        var c = audio();
        if (!c) return;
        if (!noiseBuffer) {
            noiseBuffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
            var data = noiseBuffer.getChannelData(0);
            for (var i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        }
        var t0 = c.currentTime + (o.at || 0);
        var src = c.createBufferSource();
        var filter = c.createBiquadFilter();
        var g = c.createGain();
        src.buffer = noiseBuffer;
        filter.type = 'bandpass';
        filter.Q.value = 1.1;
        filter.frequency.setValueAtTime(o.from, t0);
        filter.frequency.exponentialRampToValueAtTime(o.to, t0 + o.dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(o.vol || 0.2, t0 + o.dur * 0.45);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
        src.connect(filter);
        filter.connect(g);
        g.connect(master);
        src.start(t0);
        src.stop(t0 + o.dur + 0.02);
    }

    function buzz(ms) {
        try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { }
    }

    var SOUNDS = {
        // Blokken draaien weg: woesj omlaag met een zachte, doffe landing
        hide: function () {
            whoosh({ from: 2600, to: 320, dur: 0.42, vol: 0.5 });
            tone({ freq: 190, to: 95, dur: 0.14, at: 0.32, vol: 0.16 });
            buzz(10);
        },
        // Blokken komen terug: woesj omhoog met een licht "tink"
        reveal: function () {
            whoosh({ from: 320, to: 2800, dur: 0.4, vol: 0.45 });
            tone({ freq: 1174.7, dur: 0.22, at: 0.3, vol: 0.07 });
            tone({ freq: 1760, dur: 0.18, at: 0.34, vol: 0.04 });
            buzz(10);
        },
        // Vinkje: korte stijgende "pop"
        check: function () {
            tone({ freq: 520, to: 900, dur: 0.1, vol: 0.15 });
            tone({ freq: 1350, dur: 0.08, at: 0.05, type: 'triangle', vol: 0.05 });
            buzz(8);
        },
        // Vinkje weghalen: zachte dalende tik
        uncheck: function () {
            tone({ freq: 620, to: 330, dur: 0.09, vol: 0.09 });
        },
        // Taak of doel af: vrolijk drieklankje omhoog
        done: function () {
            tone({ freq: 523.25, dur: 0.12, type: 'triangle', vol: 0.12 });
            tone({ freq: 659.25, dur: 0.12, at: 0.07, type: 'triangle', vol: 0.12 });
            tone({ freq: 783.99, dur: 0.22, at: 0.14, type: 'triangle', vol: 0.13 });
            tone({ freq: 1567.98, dur: 0.18, at: 0.14, vol: 0.03 });
            buzz(12);
        },
        // Toevoegen: helder "ding"
        add: function () {
            tone({ freq: 880, dur: 0.24, vol: 0.13 });
            tone({ freq: 1760, dur: 0.16, vol: 0.04 });
            buzz(8);
        },
        // Opslaan (gewicht): twee tonen, zoals een bevestiging
        save: function () {
            tone({ freq: 659.25, dur: 0.12, vol: 0.12 });
            tone({ freq: 987.77, dur: 0.28, at: 0.09, vol: 0.13 });
            tone({ freq: 1975.5, dur: 0.2, at: 0.09, vol: 0.03 });
            buzz(10);
        },
        // PC aanzetten: oplopende "power-up"
        power: function () {
            tone({ freq: 180, to: 760, dur: 0.28, type: 'sawtooth', vol: 0.07 });
            tone({ freq: 360, to: 1520, dur: 0.28, type: 'sine', vol: 0.05 });
            buzz(15);
        },
        // Schakelaar (thema, geluid aan): kleine klik
        toggle: function () {
            tone({ freq: 1100, to: 700, dur: 0.05, type: 'square', vol: 0.04 });
        }
    };

    function play(name) {
        if (!enabled || !SOUNDS[name]) return;
        try { SOUNDS[name](); } catch (e) { }
    }

    function hasValue(id) {
        var el = document.getElementById(id);
        return !!(el && el.value && el.value.trim());
    }

    // Luistert vóór de eigen klikafhandeling, zodat we nog de toestand van "voor de klik" zien
    document.addEventListener('click', function (e) {
        var t = e.target;
        if (!t || !t.closest) return;
        var el;

        if ((el = t.closest('.habit-check'))) {
            if (!el.classList.contains('sk')) play(el.classList.contains('checked') ? 'uncheck' : 'check');
            return;
        }
        if ((el = t.closest('.goal-check'))) {
            play(el.classList.contains('is-checked') ? 'uncheck' : 'done');
            return;
        }
        if (t.closest('.todo-check')) { play('done'); return; }
        if ((el = t.closest('.goal-save'))) {
            var inp = el.closest('form') && el.closest('form').querySelector('input');
            if (inp && inp.value.trim()) play('save');
            return;
        }
        if (t.closest('#addTodoBtn')) { if (hasValue('todoInput')) play('add'); return; }
        if (t.closest('#saveWeight')) { if (hasValue('weightInput')) play('save'); return; }
        if (t.closest('#confirmAddHabit')) { if (hasValue('habitNameInput')) play('add'); return; }
        if (t.closest('#confirmTimer')) { if (hasValue('timerTextInput')) play('add'); return; }
        if (t.closest('#wakePc')) { play('power'); return; }
        if (t.closest('#themeToggle')) { play('toggle'); return; }
    }, true);

    // Enter in het takenveld voegt ook toe
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target && e.target.id === 'todoInput' && hasValue('todoInput')) play('add');
    }, true);

    // ── Knop "Geluid" in het menu ──────────────────────────────────────────────
    function paintToggle() {
        var btn = document.getElementById('soundToggle');
        if (!btn) return;
        var icon = btn.querySelector('i');
        var label = btn.querySelector('.menu-label');
        if (icon) icon.className = enabled ? 'fas fa-volume-high' : 'fas fa-volume-xmark';
        var text = enabled ? 'Geluid uitzetten' : 'Geluid aanzetten';
        btn.title = text;
        btn.setAttribute('aria-label', text);
        btn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
        if (label) label.textContent = text;
    }

    function init() {
        var btn = document.getElementById('soundToggle');
        if (btn) {
            btn.addEventListener('click', function () {
                enabled = !enabled;
                try { localStorage.setItem(KEY, enabled ? 'on' : 'off'); } catch (e) { }
                paintToggle();
                if (enabled) play('toggle');
            });
        }
        paintToggle();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    // Voor testen en eventueel later gebruik
    window.dashSound = { play: play, isOn: function () { return enabled; } };
})();
