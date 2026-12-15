(function () {
    const ALLOWED_EMAIL = 'kyanodemaertelaere@gmail.com';
    const TOTP_UID = 'kyano-totp';
    const EMA_ALPHA = 0.1;

    const firebaseConfig = {
        apiKey: "AIzaSyCmnq4ONXSRo_hcXOd8Zs5obiXdj5mOr-I",
        authDomain: "kyanodm-be.firebaseapp.com",
        projectId: "kyanodm-be",
        storageBucket: "kyanodm-be.firebasestorage.app",
        messagingSenderId: "360359979043",
        appId: "1:360359979043:web:d211bf1f5c90f0e51ea996"
    };

    firebase.initializeApp(firebaseConfig);
    var auth = firebase.auth();
    var db = firebase.firestore();
    auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function (err) {
        console.log('Auth persistence error:', err);
    });

    // Gym Progress App (separate Firebase project)
    var gymApp = firebase.initializeApp({
        apiKey: "AIzaSyAlmsUBdc7rDMFzt32FO1H3QOWdgO9FNzg",
        authDomain: "gymprogressapp-18807.firebaseapp.com",
        projectId: "gymprogressapp-18807",
        storageBucket: "gymprogressapp-18807.firebasestorage.app",
        messagingSenderId: "832434251038",
        appId: "1:832434251038:web:81e5d4241e00127639550f"
    }, 'gym');
    var gymDb = gymApp.firestore();
    var gymAuth = gymApp.auth();

    var currentWeekOffset = 0;
    var habits = [];
    var habitData = {};
    var weightChart = null;
    var weightEntriesAll = [];
    var weightRange = '6m';
    var weightGoalKg = null;

    // 2AM boundary: returns the "habit date" for a given moment
    function getHabitDate(date) {
        var d = new Date(date);
        if (d.getHours() < 2) {
            d.setDate(d.getDate() - 1);
        }
        return formatDate(d);
    }

    function formatDate(d) {
        var y = d.getFullYear();
        var m = String(d.getMonth() + 1).padStart(2, '0');
        var day = String(d.getDate()).padStart(2, '0');
        return y + '-' + m + '-' + day;
    }

    function parseDate(s) {
        var parts = s.split('-');
        return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
    }

    function getMonday(date) {
        var d = new Date(date);
        var day = d.getDay();
        var diff = d.getDate() - day + (day === 0 ? -6 : 1);
        d.setDate(diff);
        d.setHours(0, 0, 0, 0);
        return d;
    }

    function getWeekDays(offset) {
        var today = new Date();
        var monday = getMonday(today);
        monday.setDate(monday.getDate() + offset * 7);
        var days = [];
        for (var i = 0; i < 7; i++) {
            var d = new Date(monday);
            d.setDate(monday.getDate() + i);
            days.push(d);
        }
        return days;
    }

    var DAY_NAMES = ['Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za', 'Zo'];

    function escapeHtml(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // Laatst geziene data bewaren, zodat het dashboard bij het openen meteen gevuld is
    function saveDashCache(key, value) {
        try { localStorage.setItem('dash:' + key, typeof value === 'string' ? value : JSON.stringify(value)); } catch (e) { }
    }

    function readDashCache(key) {
        try { return JSON.parse(localStorage.getItem('dash:' + key)); } catch (e) { return null; }
    }

    function clearDashCache() {
        try {
            Object.keys(localStorage).forEach(function (k) {
                if (k.indexOf('dash:') === 0) localStorage.removeItem(k);
            });
        } catch (e) { }
    }

    // Auth
    auth.onAuthStateChanged(function (user) {
        document.getElementById('loading').style.display = 'none';
        if (user && (user.email === ALLOWED_EMAIL || user.uid === TOTP_UID)) {
            document.getElementById('dashboard').style.display = 'block';
            loadConfig();
            loadWeight();
            loadTimers().then(loadHer);
            loadChannels();
            loadNotepad();
            loadBirthday();
            loadWeather();
            initCalendar();
            initNotepadToggle();
            loadTodos();
            loadGoals();
            loadGymProgress();
            refreshPcStatus();
        } else {
            if (user) auth.signOut();
            clearDashCache();
            window.location.href = '/';
        }
    });

    document.getElementById('signOut').addEventListener('click', function () {
        clearDashCache();
        auth.signOut().then(function () {
            window.location.href = '/';
        });
    });

    // ─── PC WAKE + STATUS (groen=aan, rood=uit, grijs=server onbereikbaar) ──
    var WAKE_BASE = 'https://wake.kyanodm.be';
    var _wakePolling = false;

    function pcToken() {
        var u = auth.currentUser;
        return u ? u.getIdToken() : Promise.reject(new Error('niet ingelogd'));
    }

    function setPcState(state) {
        var btn = document.getElementById('wakePc');
        var icon = btn.querySelector('i');
        if (state === 'on') { btn.style.color = '#10b981'; icon.className = 'fas fa-power-off'; btn.title = 'PC is online'; }
        else if (state === 'off') { btn.style.color = '#ef4444'; icon.className = 'fas fa-power-off'; btn.title = 'PC aanzetten'; }
        else if (state === 'wait') { btn.style.color = '#f59e0b'; icon.className = 'fas fa-spinner fa-spin'; btn.title = 'Bezig...'; }
        else if (state === 'down') { btn.style.color = '#6b7280'; icon.className = 'fas fa-plug-circle-xmark'; btn.title = 'Server niet bereikbaar'; }
    }

    function checkStatus() {
        return pcToken()
            .then(function (t) { return fetch(WAKE_BASE + '/status', { headers: { Authorization: 'Bearer ' + t } }); })
            .then(function (r) {
                if (!r.ok) throw new Error('server ' + r.status);   // bv. Cloudflare 1033
                return r.json();
            })
            .then(function (d) { return d.online ? 'on' : 'off'; });
    }

    function refreshPcStatus() {
        checkStatus()
            .then(function (state) { if (!_wakePolling) setPcState(state); })
            .catch(function () { if (!_wakePolling) setPcState('down'); });
    }

    document.getElementById('wakePc').addEventListener('click', function () {
        var btn = this;
        if (btn.disabled) return;
        if (btn.style.color === 'rgb(16, 185, 129)') {
            // Staat op groen, maar die status kan verouderd zijn: eerst controleren of de pc echt aan is
            checkStatus()
                .then(function (state) { if (state === 'off') startWake(btn); else setPcState(state); })
                .catch(function () { setPcState('down'); });
            return;
        }
        startWake(btn);
    });

    function startWake(btn) {
        setPcState('wait');
        btn.disabled = true;
        _wakePolling = true;

        pcToken()
            .then(function (t) { return fetch(WAKE_BASE + '/wake', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }); })
            .then(function (r) {
                if (!r.ok) throw new Error('wake geweigerd (' + r.status + ')');
                var tries = 0;
                var iv;
                var finish = function (state) { clearInterval(iv); _wakePolling = false; btn.disabled = false; setPcState(state); };
                iv = setInterval(function () {
                    tries++;
                    checkStatus()
                        .then(function (state) {
                            if (state === 'on') finish('on');
                            else if (tries >= 20) finish('off');
                        })
                        .catch(function () { if (tries >= 20) finish('down'); });
                }, 3000);   // ~20 pogingen × 3s ≈ 60s
            })
            .catch(function (err) {
                _wakePolling = false; btn.disabled = false; setPcState('down');
                console.log('Wake fout:', err.message);
            });
    }

    // Status actueel houden: bij terugkeren naar het dashboard en elke 30 s terwijl het zichtbaar is
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden && auth.currentUser && !_wakePolling) refreshPcStatus();
    });
    setInterval(function () {
        if (!document.hidden && auth.currentUser && !_wakePolling) refreshPcStatus();
    }, 30000);

    // ─── SHAKE MODE (schud gsm = pc wekken, enkel actief terwijl deze tab open/zichtbaar is) ──
    // Een "slag" = lineaire versnelling (zonder zwaartekracht) boven SHAKE_PEAK. Drie slagen binnen
    // SHAKE_WINDOW telt als schudden. Onafhankelijk van hoe vaak de sensor meet.
    var SHAKE_PEAK = 12;    // m/s²
    var SHAKE_PEAKS = 3;
    var SHAKE_WINDOW = 1200;  // ms
    var SHAKE_MIN_GAP = 90;    // ms tussen twee slagen
    var SHAKE_COOLDOWN = 4000;  // ms tussen triggers
    var _lastShakeTime = 0;
    var _shakePeaks = [];
    var _shakeAbove = false;
    var _gravity = null;
    var _lastMotionAt = 0;
    var _shakeActive = false;

    // Versnelling zonder zwaartekracht: de sensor zelf, of anders de zwaartekracht eruit filteren
    function linearAcceleration(e, now) {
        var a = e.acceleration;
        if (a && a.x !== null && a.x !== undefined) return a;
        var g = e.accelerationIncludingGravity;
        if (!g || g.x === null || g.x === undefined) return null;
        if (!_gravity) {
            _gravity = { x: g.x, y: g.y, z: g.z };
        } else {
            var k = Math.exp(-((now - _lastMotionAt) / 1000) / 0.5);
            _gravity = { x: k * _gravity.x + (1 - k) * g.x, y: k * _gravity.y + (1 - k) * g.y, z: k * _gravity.z + (1 - k) * g.z };
        }
        return { x: g.x - _gravity.x, y: g.y - _gravity.y, z: g.z - _gravity.z };
    }

    function handleMotion(e) {
        var now = Date.now();
        var a = linearAcceleration(e, now);
        _lastMotionAt = now;
        if (!a) return;
        var mag = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);

        if (mag > SHAKE_PEAK && !_shakeAbove) {
            _shakeAbove = true;
            var last = _shakePeaks[_shakePeaks.length - 1];
            if (!last || now - last >= SHAKE_MIN_GAP) _shakePeaks.push(now);
        } else if (mag < SHAKE_PEAK * 0.5) {
            _shakeAbove = false;
        }

        _shakePeaks = _shakePeaks.filter(function (t) { return now - t <= SHAKE_WINDOW; });
        if (_shakePeaks.length >= SHAKE_PEAKS && now - _lastShakeTime > SHAKE_COOLDOWN) {
            _lastShakeTime = now;
            _shakePeaks = [];
            onShake();
        }
    }

    function onShake() {
        if (navigator.vibrate) navigator.vibrate(80);
        // Schudmodus gaat na één keer schudden vanzelf uit; opnieuw aanzetten kan in de instellingen
        disableShakeMode();
        document.getElementById('shakeModeToggle').checked = false;
        setShakeStatus('Geschud, pc wordt gewekt. Schudmodus staat nu uit.');
        document.getElementById('wakePc').click();
    }

    function startShakeListener() {
        if (_shakeActive) return;
        window.addEventListener('devicemotion', handleMotion);
        _shakeActive = true;
    }

    function stopShakeListener() {
        window.removeEventListener('devicemotion', handleMotion);
        _shakeActive = false;
        _shakePeaks = [];
        _shakeAbove = false;
        _gravity = null;
    }

    function setShakeStatus(msg) {
        var el = document.getElementById('shakeModeStatus');
        if (el) el.textContent = msg;
    }

    function needsMotionPermission() {
        return typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';
    }

    function enableShakeMode(fromToggle) {
        if (typeof DeviceMotionEvent === 'undefined') {
            setShakeStatus('Bewegingssensoren niet ondersteund op dit toestel.');
            document.getElementById('shakeModeToggle').checked = false;
            localStorage.setItem('shakeModeEnabled', 'false');
            return;
        }
        if (needsMotionPermission()) {
            DeviceMotionEvent.requestPermission().then(function (result) {
                if (result === 'granted') {
                    localStorage.setItem('shakeModeEnabled', 'true');
                    startShakeListener();
                    setShakeStatus('Actief — schud je telefoon om je pc te wekken.');
                } else {
                    document.getElementById('shakeModeToggle').checked = false;
                    localStorage.setItem('shakeModeEnabled', 'false');
                    setShakeStatus('Toestemming geweigerd voor bewegingssensoren.');
                }
            }).catch(function (err) {
                document.getElementById('shakeModeToggle').checked = false;
                localStorage.setItem('shakeModeEnabled', 'false');
                setShakeStatus(fromToggle ? 'Kon geen toestemming vragen.' : 'Tik om toestemming te geven.');
            });
        } else {
            localStorage.setItem('shakeModeEnabled', 'true');
            startShakeListener();
            setShakeStatus('Actief — schud je telefoon om je pc te wekken.');
        }
    }

    function disableShakeMode() {
        localStorage.setItem('shakeModeEnabled', 'false');
        stopShakeListener();
        setShakeStatus('Uit.');
    }

    document.getElementById('shakeModeToggle').addEventListener('change', function () {
        if (this.checked) enableShakeMode(true);
        else disableShakeMode();
    });

    (function initShakeMode() {
        var enabled = localStorage.getItem('shakeModeEnabled') === 'true';
        var toggle = document.getElementById('shakeModeToggle');
        toggle.checked = enabled;
        if (!enabled) { setShakeStatus('Uit.'); return; }

        if (needsMotionPermission()) {
            // iOS: bij een eerdere toestemming meestal geen nieuwe prompt nodig.
            DeviceMotionEvent.requestPermission().then(function (result) {
                if (result === 'granted') {
                    startShakeListener();
                    setShakeStatus('Actief — schud je telefoon om je pc te wekken.');
                } else {
                    toggle.checked = false;
                    setShakeStatus('Zet aan om opnieuw toestemming te geven.');
                }
            }).catch(function () {
                armShakePermissionOnTap();
            });
        } else {
            startShakeListener();
            setShakeStatus('Actief — schud je telefoon om je pc te wekken.');
        }
    })();

    // iOS vraagt toestemming voor bewegingssensoren alleen na een tik: bij de eerstvolgende tik alsnog vragen
    function armShakePermissionOnTap() {
        setShakeStatus('Tik ergens op het scherm om schudden te activeren.');
        var arm = function () {
            document.removeEventListener('click', arm, true);
            document.removeEventListener('touchend', arm, true);
            if (localStorage.getItem('shakeModeEnabled') === 'true') enableShakeMode(false);
        };
        document.addEventListener('click', arm, true);
        document.addEventListener('touchend', arm, true);
    }

    // ─── CONFIG (batch read: habits) ────

    function loadConfig() {
        db.collection('config').doc('habits').get().then(function (habitsDoc) {
            if (habitsDoc.exists) {
                habits = habitsDoc.data().list || [];
            } else {
                habits = [
                    { name: 'Gym', type: 'daily' },
                    { name: 'Lezen', type: 'daily' },
                    { name: 'Coderen', type: 'daily' }
                ];
                saveHabitConfig();
            }
            loadWeekData();
        });
    }

    // ─── HABITS ─────────────────────────────────────

    function saveHabitConfig() {
        db.collection('config').doc('habits').set({ list: habits });
    }

    var allHabitData = {};

    function loadWeekData() {
        var end = new Date();
        var start = new Date();
        start.setDate(start.getDate() - 90);
        // Extend range to cover navigated week if it's outside 90 days
        var days = getWeekDays(currentWeekOffset);
        var weekStart = days[0];
        var weekEnd = days[6];
        if (weekStart < start) start = weekStart;
        if (weekEnd > end) end = weekEnd;

        var startStr = formatDate(start);
        var endStr = formatDate(end);

        db.collection('habitData')
            .where(firebase.firestore.FieldPath.documentId(), '>=', startStr)
            .where(firebase.firestore.FieldPath.documentId(), '<=', endStr)
            .get().then(function (snapshot) {
                allHabitData = {};
                snapshot.forEach(function (doc) {
                    allHabitData[doc.id] = doc.data();
                });
                // Extract this week's subset for habit grid
                habitData = {};
                for (var i = 0; i < 7; i++) {
                    var ds = formatDate(days[i]);
                    if (allHabitData[ds]) habitData[ds] = allHabitData[ds];
                }
                renderHabits();
                renderHeatmap(allHabitData, start, end);
            });
    }

    function renderHabits() {
        var days = getWeekDays(currentWeekOffset);
        var todayStr = getHabitDate(new Date());
        var weekStartStr = formatDate(days[0]);
        var weekEndStr = formatDate(days[6]);

        // Enkel habits die deze week al bestonden (niet later aangemaakt) en nog actief waren
        // (niet gearchiveerd, of pas gearchiveerd na start van deze week)
        var visibleHabits = habits.filter(function (h) {
            var existedThisWeek = !h.createdDate || h.createdDate <= weekEndStr;
            var activeThisWeek = !h.archived || (h.archivedDate && h.archivedDate >= weekStartStr);
            return existedThisWeek && activeThisWeek;
        });
        var activeNames = habits.filter(function (h) { return !h.archived; }).map(function (h) { return h.name; });

        // Week label
        var d0 = days[0]; var d6 = days[6];
        document.getElementById('weekLabel').textContent =
            d0.getDate() + '/' + (d0.getMonth() + 1) + ' - ' + d6.getDate() + '/' + (d6.getMonth() + 1);

        // Table
        var html = '<table><thead><tr><th></th>';
        for (var i = 0; i < 7; i++) {
            var dateStr = formatDate(days[i]);
            var isToday = dateStr === todayStr;
            html += '<th class="' + (isToday ? 'today' : '') + '">' + DAY_NAMES[i] + '<br>' + days[i].getDate() + '</th>';
        }
        html += '<th></th></tr></thead><tbody>';

        visibleHabits.forEach(function (habit) {
            var weekCount = 0;
            for (var d = 0; d < 7; d++) {
                var ds = formatDate(days[d]);
                if (habitData[ds] && habitData[ds][habit.name]) weekCount++;
            }

            var targetLabel = '';
            if (habit.type === 'weekly') {
                var target = habit.target || 3;
                var met = weekCount >= target;
                targetLabel = '<span class="week-progress ' + (met ? 'met' : '') + '">' + weekCount + '/' + target + '</span>';
            }

            var moveButtons = '';
            if (!habit.archived) {
                var pos = activeNames.indexOf(habit.name);
                moveButtons =
                    '<button class="habit-move' + (pos <= 0 ? ' is-hidden' : '') + '" data-name="' + escapeHtml(habit.name) + '" data-dir="-1" title="Omhoog"><i class="fas fa-chevron-up"></i></button>' +
                    '<button class="habit-move' + (pos >= activeNames.length - 1 ? ' is-hidden' : '') + '" data-name="' + escapeHtml(habit.name) + '" data-dir="1" title="Omlaag"><i class="fas fa-chevron-down"></i></button>';
            }

            html += '<tr' + (habit.archived ? ' class="habit-archived"' : '') + '><td><div class="habit-name-cell">' +
                (habit.archived
                    ? '<span class="habit-archived-label" title="Gearchiveerd"><i class="fas fa-box-archive"></i></span>'
                    : '<button class="habit-delete" data-name="' + escapeHtml(habit.name) + '"><i class="fas fa-xmark"></i></button>') +
                '<span class="habit-move-group">' + moveButtons + '</span>' +
                escapeHtml(habit.name) +
                (habit.type === 'weekly' ? ' <span class="habit-type-label">' + (habit.target || 3) + 'x/week</span>' : '') +
                '</div></td>';

            for (var d = 0; d < 7; d++) {
                var dateStr = formatDate(days[d]);
                var checked = habitData[dateStr] && habitData[dateStr][habit.name];
                var cls = 'habit-check' + (checked ? ' checked' : '') + (habit.type === 'weekly' ? ' weekly-check' : '');
                html += '<td><div class="' + cls + '" data-habit="' + habit.name + '" data-date="' + dateStr + '">' +
                    '<i class="fas fa-check"></i></div></td>';
            }

            html += '<td>' + targetLabel + '</td>';
            html += '</tr>';
        });

        html += '</tbody></table>';
        document.getElementById('habitGrid').innerHTML = html;
        if (currentWeekOffset === 0) saveDashCache('habitRows', visibleHabits.length);

        // Click handlers
        document.querySelectorAll('.habit-check').forEach(function (el) {
            el.addEventListener('click', function () {
                var habitName = this.dataset.habit;
                var date = this.dataset.date;
                var isChecked = this.classList.contains('checked');
                toggleHabit(habitName, date, !isChecked);
                this.classList.toggle('checked');
                renderTodayCard();
            });
        });

        document.querySelectorAll('.habit-delete').forEach(function (el) {
            el.addEventListener('click', function () {
                var name = this.dataset.name;
                var habit = habits.find(function (h) { return h.name === name; });
                if (!habit) return;
                habit.archived = true;
                habit.archivedDate = getHabitDate(new Date());
                saveHabitConfig();
                renderHabits();
            });
        });

        document.querySelectorAll('.habit-move').forEach(function (el) {
            el.addEventListener('click', function () {
                moveHabit(this.dataset.name, parseInt(this.dataset.dir));
            });
        });

        renderTodayCard();
    }

    function moveHabit(name, direction) {
        var activeNames = habits.filter(function (h) { return !h.archived; }).map(function (h) { return h.name; });
        var pos = activeNames.indexOf(name);
        var newPos = pos + direction;
        if (pos === -1 || newPos < 0 || newPos >= activeNames.length) return;
        var i1 = habits.findIndex(function (h) { return h.name === name; });
        var i2 = habits.findIndex(function (h) { return h.name === activeNames[newPos]; });
        var tmp = habits[i1];
        habits[i1] = habits[i2];
        habits[i2] = tmp;
        saveHabitConfig();
        renderHabits();
    }

    function toggleHabit(habitName, date, value) {
        if (!habitData[date]) habitData[date] = {};
        habitData[date][habitName] = value;
        if (!allHabitData[date]) allHabitData[date] = {};
        allHabitData[date][habitName] = value;

        var update = {};
        update[habitName] = value;
        db.collection('habitData').doc(date).set(update, { merge: true });
    }

    // ─── HABITS: "VANDAAG"-KAART (grote tikknoppen, enkel op mobiel zichtbaar) ──
    function renderTodayCard() {
        var box = document.getElementById('habitToday');
        if (!box) return;
        var todayStr = getHabitDate(new Date());
        var weekDays = getWeekDays(0).map(formatDate);
        var list = habits.filter(function (h) {
            return !h.archived && (!h.createdDate || h.createdDate <= todayStr);
        });
        saveDashCache('habitActive', list.length);
        if (!list.length) { box.innerHTML = ''; return; }

        var tiles = list.map(function (h) {
            var done = !!(allHabitData[todayStr] && allHabitData[todayStr][h.name]);
            var progress = '';
            if (h.type === 'weekly') {
                var target = h.target || 3;
                var n = weekDays.filter(function (ds) { return allHabitData[ds] && allHabitData[ds][h.name]; }).length;
                progress = '<span class="today-progress' + (n >= target ? ' met' : '') + '">' + n + '/' + target + '</span>';
            }
            return '<button type="button" class="today-habit' + (done ? ' done' : '') + '" data-habit="' + escapeHtml(h.name) + '">' +
                '<span class="today-check"><i class="fas fa-check"></i></span>' +
                '<span class="today-name">' + escapeHtml(h.name) + '</span>' + progress + '</button>';
        }).join('');
        box.innerHTML = '<div class="today-title">Vandaag</div><div class="today-grid">' + tiles + '</div>';
    }

    document.getElementById('habitToday').addEventListener('click', function (e) {
        var tile = e.target.closest('.today-habit');
        if (!tile) return;
        var todayStr = getHabitDate(new Date());
        var name = tile.dataset.habit;
        var isDone = !!(allHabitData[todayStr] && allHabitData[todayStr][name]);
        toggleHabit(name, todayStr, !isDone);
        renderHabits();   // ververst ook de weektabel en deze kaart
    });

    // Streaks
    function renderStreaks() {
        var todayStr = getHabitDate(new Date());
        var html = '';

        habits.filter(function (h) { return h.type === 'daily'; }).forEach(function (habit) {
            var streak = 0;
            var d = new Date(parseDate(todayStr));

            while (true) {
                var ds = formatDate(d);
                var dayData = habitData[ds];
                if (dayData && dayData[habit.name]) {
                    streak++;
                    d.setDate(d.getDate() - 1);
                } else if (ds === todayStr) {
                    d.setDate(d.getDate() - 1);
                } else {
                    break;
                }
            }

            if (streak > 0) {
                html += '<div class="streak-badge"><span class="streak-fire"><i class="fas fa-fire"></i></span>' +
                    habit.name + ' <span class="streak-count">' + streak + 'd</span></div>';
            }
        });

        document.getElementById('streaksRow').innerHTML = html;
    }

    var MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mrt', 'Apr', 'Mei', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dec'];

    function renderHeatmap(allData, start, end) {
        document.getElementById('heatmap').classList.remove('sk');
        var heatmapHabits = habits;
        if (heatmapHabits.length === 0) {
            document.getElementById('heatmap').innerHTML = '';
            document.getElementById('heatmapMonths').innerHTML = '';
            return;
        }

        var cells = '';
        var months = '';
        var d = new Date(start);
        // Align to Monday
        while (d.getDay() !== 1) d.setDate(d.getDate() - 1);

        var col = 0;
        var lastMonth = null;
        // De week die hierboven in het rooster staat (maandag), zodat die in de geschiedenis gemarkeerd wordt
        var shownMonday = formatDate(getWeekDays(currentWeekOffset)[0]);

        while (d <= end) {
            // Elke kolom begint op een maandag: omlijsting om de getoonde week
            if (formatDate(d) === shownMonday) {
                cells += '<div class="heatmap-week" aria-hidden="true" style="grid-column:' + (col + 1) + ';grid-row:1 / 8"></div>';
            }
            if (d.getMonth() !== lastMonth) {
                months += '<span style="grid-column:' + (col + 1) + '">' + MONTH_NAMES_SHORT[d.getMonth()] + '</span>';
                lastMonth = d.getMonth();
            }

            for (var dow = 0; dow < 7 && d <= end; dow++) {
                var ds = formatDate(d);
                // Enkel habits die op déze specifieke dag al bestonden en nog actief waren
                var activeHabits = heatmapHabits.filter(function (h) {
                    var existed = !h.createdDate || h.createdDate <= ds;
                    var active = !h.archived || (h.archivedDate && h.archivedDate >= ds);
                    return existed && active;
                });
                var count = 0;
                if (allData[ds]) {
                    activeHabits.forEach(function (h) {
                        if (allData[ds][h.name]) count++;
                    });
                }
                var ratio = activeHabits.length ? count / activeHabits.length : 0;
                var level = ratio === 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.5 ? 2 : ratio < 1 ? 3 : 4;
                cells += '<div class="heatmap-cell" style="grid-column:' + (col + 1) + ';grid-row:' + (dow + 1) + ';background:var(--heat-' + level + ')" title="' +
                    ds + ': ' + count + '/' + activeHabits.length + '"></div>';
                d.setDate(d.getDate() + 1);
            }
            col++;
        }

        var heatmapEl = document.getElementById('heatmap');
        var monthsEl = document.getElementById('heatmapMonths');
        heatmapEl.style.gridTemplateColumns = 'repeat(' + col + ', 1fr)';
        monthsEl.style.gridTemplateColumns = 'repeat(' + col + ', 1fr)';
        heatmapEl.innerHTML = cells;
        monthsEl.innerHTML = months;
    }

    // Week nav
    document.getElementById('prevWeek').addEventListener('click', function () {
        currentWeekOffset--;
        loadWeekData();
    });
    document.getElementById('nextWeek').addEventListener('click', function () {
        currentWeekOffset++;
        loadWeekData();
    });

    // Add habit
    document.getElementById('addHabit').addEventListener('click', function () {
        var modal = new bootstrap.Modal(document.getElementById('addHabitModal'));
        document.getElementById('habitNameInput').value = '';
        modal.show();
    });

    // Show/hide target input based on type
    document.getElementById('habitTypeInput').addEventListener('change', function () {
        document.getElementById('targetRow').style.display = this.value === 'weekly' ? 'block' : 'none';
    });

    document.getElementById('confirmAddHabit').addEventListener('click', function () {
        var name = document.getElementById('habitNameInput').value.trim();
        var type = document.getElementById('habitTypeInput').value;
        if (!name) return;
        var habit = { name: name, type: type, createdDate: getHabitDate(new Date()) };
        if (type === 'weekly') {
            habit.target = parseInt(document.getElementById('habitTargetInput').value) || 3;
        }
        habits.push(habit);
        saveHabitConfig();
        bootstrap.Modal.getInstance(document.getElementById('addHabitModal')).hide();
        document.getElementById('targetRow').style.display = 'none';
        document.getElementById('habitTypeInput').value = 'daily';
        renderHabits();
    });

    // ─── WEIGHT ─────────────────────────────────────

    function loadWeight() {
        Promise.all([
            db.collection('weight').get(),
            db.collection('config').doc('weightGoal').get()
        ]).then(function (results) {
            var snapshot = results[0];
            var goalDoc = results[1];
            weightGoalKg = (goalDoc.exists && goalDoc.data().kg) ? goalDoc.data().kg : null;

            var entries = [];
            snapshot.forEach(function (doc) {
                var data = doc.data() || {};
                var rawDate = data.date != null ? data.date : doc.id;
                var dateStr = null;
                if (typeof rawDate === 'string') {
                    dateStr = rawDate.slice(0, 10);
                } else if (rawDate && typeof rawDate.toDate === 'function') {
                    dateStr = formatDate(rawDate.toDate());
                } else if (rawDate instanceof Date) {
                    dateStr = formatDate(rawDate);
                }
                var kg = Number(data.kg);
                if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || !isFinite(kg)) return;
                entries.push({ date: dateStr, kg: kg });
            });
            entries.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
            weightEntriesAll = entries;
            renderWeight(entries);
        });
    }

    function renderWeight(entries) {
        if (entries.length === 0) {
            document.getElementById('weightStats').innerHTML = '';
            renderWeightChart([], []);
            return;
        }

        if (weightRange === '6m' || weightRange === '1y') {
            var cutoffDate = new Date();
            cutoffDate.setMonth(cutoffDate.getMonth() - (weightRange === '1y' ? 12 : 6));
            cutoffDate.setHours(0, 0, 0, 0);
            var cutoff = formatDate(cutoffDate);
            entries = entries.filter(function (e) { return e.date >= cutoff; });
        }

        if (entries.length === 0) {
            document.getElementById('weightStats').innerHTML = '';
            renderWeightChart([], []);
            return;
        }

        var dateMap = {};
        entries.forEach(function (e) { dateMap[e.date] = e.kg; });

        var startDate = parseDate(entries[0].date);
        var endDate = parseDate(entries[entries.length - 1].date);
        var d = new Date(startDate);

        // Build daily series from first to last entry
        var allDays = [];
        while (d <= endDate) {
            var ds = formatDate(d);
            var kg = (dateMap.hasOwnProperty(ds) && isFinite(dateMap[ds])) ? dateMap[ds] : null;
            allDays.push({ date: ds, kg: kg });
            d.setDate(d.getDate() + 1);
        }

        // Linear interpolation for missing days
        for (var i = 0; i < allDays.length; i++) {
            if (allDays[i].kg === null) {
                var prev = null, next = null;
                for (var p = i - 1; p >= 0; p--) { if (allDays[p].kg !== null) { prev = p; break; } }
                for (var n = i + 1; n < allDays.length; n++) { if (allDays[n].kg !== null) { next = n; break; } }
                if (prev !== null && next !== null) {
                    var ratio = (i - prev) / (next - prev);
                    allDays[i].kg = allDays[prev].kg + (allDays[next].kg - allDays[prev].kg) * ratio;
                } else if (prev !== null) {
                    allDays[i].kg = allDays[prev].kg;
                }
            }
        }

        // EMA — seed from first real value
        var trend = [];
        var trendValue = null;
        allDays.forEach(function (day) {
            if (day.kg === null || !isFinite(day.kg)) return;
            if (trendValue === null) {
                trendValue = day.kg;
            } else {
                trendValue = trendValue * (1 - EMA_ALPHA) + day.kg * EMA_ALPHA;
            }
            trend.push({ date: day.date, kg: Math.round(trendValue * 100) / 100 });
        });

        if (trend.length === 0) {
            document.getElementById('weightStats').innerHTML = '';
            renderWeightChart([], []);
            return;
        }

        // Stats
        var latest = entries[entries.length - 1];
        var latestTrend = trend[trend.length - 1];
        var weekAgoTrend = trend.length > 7 ? trend[trend.length - 8] : trend[0];
        var diff = latestTrend.kg - weekAgoTrend.kg;
        var diffClass = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
        var diffSign = diff > 0 ? '+' : '';

        document.getElementById('weightStats').innerHTML =
            '<div class="weight-stat"><span class="stat-label">Vandaag</span><span class="stat-value">' + latest.kg + ' kg</span></div>' +
            '<div class="weight-stat"><span class="stat-label">Trend</span><span class="stat-value">' + latestTrend.kg.toFixed(1) + ' kg</span></div>' +
            '<div class="weight-stat"><span class="stat-label">7d verschil</span><span class="stat-value ' + diffClass + '">' + diffSign + diff.toFixed(2) + ' kg</span></div>';

        // Chart data
        var scalePoints = entries.map(function (e) { return { x: e.date, y: e.kg }; });
        var trendPoints = trend.map(function (t) { return { x: t.date, y: t.kg }; });
        renderWeightChart(scalePoints, trendPoints);
    }

    // ─── THEMA (donker/licht) ─────────────
    // Het gekozen thema staat lokaal in localStorage ('theme'); de <head> zet het al vóór het eerste beeld.
    function currentTheme() {
        return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    }

    function chartTheme() {
        if (currentTheme() === 'light') {
            return { grid: 'rgba(40,30,20,0.08)', tick: '#6f6a62', legend: '#1b1713', tipBg: '#ffffff', tipBorder: 'rgba(40,30,20,0.15)', tipText: '#1b1713', trend: '#1b1713', goal: 'rgba(90,80,70,0.55)' };
        }
        return { grid: 'rgba(255,255,255,0.05)', tick: '#8b8b96', legend: '#f3f1ec', tipBg: '#1a1a22', tipBorder: 'rgba(255,255,255,0.1)', tipText: '#f3f1ec', trend: '#f3f1ec', goal: 'rgba(178,178,188,0.6)' };
    }

    function applyTheme(theme) {
        document.documentElement.setAttribute('data-theme', theme);
        try { localStorage.setItem('theme', theme); } catch (e) { }
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', theme === 'light' ? '#f6f3ee' : '#0a0a0c');
        var btn = document.getElementById('themeToggle');
        if (btn) {
            btn.querySelector('i').className = theme === 'light' ? 'fas fa-moon' : 'fas fa-sun';
            btn.title = theme === 'light' ? 'Donkere modus' : 'Lichte modus';
            var label = btn.querySelector('.menu-label');
            if (label) label.textContent = btn.title;
        }
        if (weightChart) {
            var c = chartTheme(), o = weightChart.options;
            o.scales.x.grid.color = o.scales.y.grid.color = c.grid;
            o.scales.x.ticks.color = o.scales.y.ticks.color = c.tick;
            o.plugins.legend.labels.color = c.legend;
            o.plugins.tooltip.backgroundColor = c.tipBg;
            o.plugins.tooltip.borderColor = c.tipBorder;
            o.plugins.tooltip.titleColor = o.plugins.tooltip.bodyColor = c.tipText;
            // Trend- en doellijn wisselen mee met de lichte/donkere modus
            var ds = weightChart.data.datasets;
            if (ds[1]) ds[1].borderColor = c.trend;
            if (ds[2]) ds[2].borderColor = c.goal;
            weightChart.update();
        }
    }

    document.getElementById('themeToggle').addEventListener('click', function () {
        applyTheme(currentTheme() === 'light' ? 'dark' : 'light');
    });
    applyTheme(currentTheme());

    function renderWeightChart(scalePoints, trendPoints) {
        document.getElementById('weightChartBox').classList.remove('sk');
        var ctx = document.getElementById('weightChart').getContext('2d');

        if (weightChart) weightChart.destroy();

        var datasets = [
            {
                label: 'Gewicht',
                data: scalePoints,
                borderColor: 'rgba(255, 107, 74, 0.5)',
                backgroundColor: 'rgba(255, 107, 74, 0.9)',
                pointRadius: 4,
                pointHoverRadius: 6,
                showLine: false,
                order: 2
            },
            {
                label: 'Trend',
                data: trendPoints,
                borderColor: chartTheme().trend,
                borderWidth: 2.5,
                pointRadius: 0,
                tension: 0.3,
                order: 1
            }
        ];

        if (weightGoalKg && scalePoints.length >= 2) {
            datasets.push({
                label: 'Doel (' + weightGoalKg + ' kg)',
                data: [
                    { x: scalePoints[0].x, y: weightGoalKg },
                    { x: scalePoints[scalePoints.length - 1].x, y: weightGoalKg }
                ],
                borderColor: chartTheme().goal,
                borderWidth: 1.5,
                borderDash: [6, 4],
                pointRadius: 0,
                fill: false,
                order: 3
            });
        }

        var ct = chartTheme();
        weightChart = new Chart(ctx, {
            type: 'line',
            data: {
                datasets: datasets
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: {
                    mode: 'index',
                    intersect: false
                },
                scales: {
                    x: {
                        type: 'time',
                        time: { unit: 'week', displayFormats: { week: 'd MMM' } },
                        grid: { color: ct.grid },
                        ticks: { color: ct.tick, maxTicksLimit: 8 }
                    },
                    y: {
                        grid: { color: ct.grid },
                        ticks: { color: ct.tick, callback: function (v) { return v + ' kg'; } }
                    }
                },
                plugins: {
                    legend: {
                        labels: { color: ct.legend, usePointStyle: true, pointStyle: 'circle' }
                    },
                    tooltip: {
                        backgroundColor: ct.tipBg,
                        borderColor: ct.tipBorder,
                        borderWidth: 1,
                        titleColor: ct.tipText,
                        bodyColor: ct.tipText,
                        callbacks: {
                            label: function (ctx) { return ctx.dataset.label + ': ' + ctx.parsed.y.toFixed(1) + ' kg'; }
                        }
                    }
                }
            }
        });
    }

    // Range toggle (6m / 1y / All)
    document.getElementById('weightRange').addEventListener('click', function (e) {
        var btn = e.target.closest('.range-btn');
        if (!btn) return;
        var range = btn.dataset.range;
        if (range === weightRange) return;
        weightRange = range;
        document.querySelectorAll('#weightRange .range-btn').forEach(function (b) {
            b.classList.toggle('active', b.dataset.range === range);
        });
        renderWeight(weightEntriesAll);
    });

    // Save weight
    document.getElementById('saveWeight').addEventListener('click', function () {
        var val = parseFloat(document.getElementById('weightInput').value);
        if (!val || val < 30 || val > 300) return;

        var todayStr = getHabitDate(new Date());
        db.collection('weight').doc(todayStr).set({
            date: todayStr,
            kg: val
        }).then(function () {
            document.getElementById('weightInput').value = '';
            // Update locally instead of full re-fetch
            var existing = weightEntriesAll.findIndex(function (e) { return e.date === todayStr; });
            if (existing >= 0) {
                weightEntriesAll[existing].kg = val;
            } else {
                weightEntriesAll.push({ date: todayStr, kg: val });
                weightEntriesAll.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
            }
            renderWeight(weightEntriesAll);
        });
    });
    // ─── YOUTUBE ────────────────────────────────────

    var YT_API_KEY = 'AIzaSyAvjkk-sg2Nq0q5jd70b_wqx0DL9T8WJW8';
    var YT_BASE = 'https://www.googleapis.com/youtube/v3/';
    var ytChannels = [];
    var activeChannelIdx = 0;

    function getActiveChannel() {
        return ytChannels[activeChannelIdx] || { id: '', name: 'Geen channel' };
    }

    function loadChannels() {
        db.collection('config').doc('ytChannels').get().then(function (doc) {
            if (doc.exists && doc.data().list && doc.data().list.length) {
                ytChannels = doc.data().list;
                activeChannelIdx = doc.data().active || 0;
                if (activeChannelIdx >= ytChannels.length) activeChannelIdx = 0;
            } else {
                ytChannels = [{ id: 'UCotGYMK9Q_pUd-n3Smw_Xiw', name: 'Kyano' }];
                activeChannelIdx = 0;
                saveChannels();
            }
            renderChannelSelect();
            loadYouTubeStats();
        });
    }

    function saveChannels() {
        db.collection('config').doc('ytChannels').set({ list: ytChannels, active: activeChannelIdx });
    }

    function renderChannelSelect() {
        var sel = document.getElementById('channelSelect');
        sel.innerHTML = ytChannels.map(function (ch, idx) {
            return '<option value="' + idx + '"' + (idx === activeChannelIdx ? ' selected' : '') + '>' + escapeHtml(ch.name) + '</option>';
        }).join('');
        updateStudioLink();
    }

    function updateStudioLink() {
        var ch = getActiveChannel();
        document.getElementById('ytStudioLink').href = 'https://studio.youtube.com/channel/' + ch.id;
    }

    document.getElementById('channelSelect').addEventListener('change', function () {
        activeChannelIdx = parseInt(this.value);
        saveChannels();
        updateStudioLink();
        loadYouTubeStats();
    });


    function fmtNum(n) {
        n = parseInt(n || 0);
        if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
        if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
        return n.toString();
    }

    var ytStatsSkeleton = document.getElementById('ytStats').innerHTML;
    var ytVideosSkeleton = document.getElementById('ytVideos').innerHTML;

    function loadYouTubeStats() {
        var channelId = getActiveChannel().id;
        if (!channelId) return;
        fetch(YT_BASE + 'channels?part=statistics,contentDetails,snippet&id=' + channelId + '&key=' + YT_API_KEY)
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.items || !data.items.length) {
                    document.getElementById('ytStats').innerHTML = '';
                    document.getElementById('ytVideos').innerHTML = '';
                    return;
                }
                var ch = data.items[0];
                var s = ch.statistics;

                // Channel avatar & name
                var avatar = ch.snippet.thumbnails.default ? ch.snippet.thumbnails.default.url : '';
                document.getElementById('channelAvatar').src = avatar;
                var titleEl = document.getElementById('ytStudioLink');
                titleEl.textContent = ch.snippet.title;
                titleEl.href = 'https://studio.youtube.com/channel/' + channelId;

                document.getElementById('ytStats').innerHTML =
                    '<div class="yt-stat"><span class="stat-label">Abonnees</span><span class="stat-value">' + fmtNum(s.subscriberCount) + '</span></div>' +
                    '<div class="yt-stat"><span class="stat-label">Totaal views</span><span class="stat-value">' + fmtNum(s.viewCount) + '</span></div>';

                loadLatestVideos(ch.contentDetails.relatedPlaylists.uploads);
            })
            .catch(function () {
                document.getElementById('ytStats').innerHTML = '<span style="color:#ef4444;font-size:0.8rem">Kon stats niet laden.</span>';
                document.getElementById('ytVideos').innerHTML = '';
            });
    }

    // Shorts staan als smalle strook midden in een 16:9-thumbnail met zwarte balken ernaast; die zie je
    // in de lichte modus als zwart blok. Is een thumbnail zo, dan snijden we het midden eruit.
    function trimThumbBars(img) {
        try {
            var w = img.naturalWidth, h = img.naturalHeight;
            if (!w || !h) return;
            var c = document.createElement('canvas');
            c.width = w; c.height = h;
            var g = c.getContext('2d');
            g.drawImage(img, 0, 0);
            var bar = Math.round(w * 0.28), sum = 0, n = 0;
            [0, w - bar].forEach(function (x0) {
                var d = g.getImageData(x0, 0, bar, h).data;
                for (var i = 0; i < d.length; i += 16) { sum += Math.max(d[i], d[i + 1], d[i + 2]); n++; }
            });
            if (sum / n > 14) return;
            var sw = Math.round(w * 0.3), sh = Math.round(sw * 9 / 16);
            var o = document.createElement('canvas');
            o.width = 160; o.height = 90;
            o.getContext('2d').drawImage(img, Math.round((w - sw) / 2), Math.round((h - sh) / 2), sw, sh, 0, 0, 160, 90);
            img.src = o.toDataURL('image/jpeg', 0.9);
        } catch (e) { /* geen toegang tot de pixels: laat het beeld zoals het is */ }
    }

    function trimThumbs(root) {
        root.querySelectorAll('.yt-thumb').forEach(function (img) {
            if (img.complete && img.naturalWidth) trimThumbBars(img);
            else img.addEventListener('load', function () { trimThumbBars(img); }, { once: true });
        });
    }

    function loadLatestVideos(uploadsId) {
        fetch(YT_BASE + 'playlistItems?part=snippet&maxResults=5&playlistId=' + uploadsId + '&key=' + YT_API_KEY)
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.items) { document.getElementById('ytVideos').innerHTML = ''; return; }
                var ids = data.items.map(function (i) { return i.snippet.resourceId.videoId; });
                var items = data.items;
                fetch(YT_BASE + 'videos?part=statistics,snippet&id=' + ids.join(',') + '&key=' + YT_API_KEY)
                    .then(function (r) { return r.json(); })
                    .then(function (sd) {
                        var sm = {};
                        if (sd.items) sd.items.forEach(function (v) { sm[v.id] = { stats: v.statistics, published: v.snippet.publishedAt }; });

                        var now = Date.now();
                        var views48h = 0;
                        var html = '';
                        items.forEach(function (item) {
                            var sn = item.snippet;
                            var vid = sn.resourceId.videoId;
                            var info = sm[vid] || { stats: {}, published: '' };
                            var st = info.stats;
                            var thumb = sn.thumbnails.medium ? sn.thumbnails.medium.url : '';

                            var ageMs = now - new Date(info.published).getTime();
                            if (ageMs < 48 * 60 * 60 * 1000) {
                                views48h += parseInt(st.viewCount || 0);
                            }

                            var timeAgo = formatTimeAgo(info.published);
                            html += '<a href="https://youtube.com/watch?v=' + vid + '" target="_blank" class="yt-video-row">' +
                                '<img src="' + thumb + '" class="yt-thumb" crossorigin="anonymous" alt="">' +
                                '<div class="yt-video-info">' +
                                '<div class="yt-video-title">' + sn.title + '</div>' +
                                '<div class="yt-video-stats">' +
                                '<span><i class="fas fa-eye me-1"></i>' + fmtNum(st.viewCount) + '</span>' +
                                '<span><i class="fas fa-thumbs-up me-1"></i>' + fmtNum(st.likeCount) + '</span>' +
                                '<span><i class="fas fa-clock me-1"></i>' + timeAgo + '</span>' +
                                '</div>' +
                                '</div>' +
                                '</a>';
                        });
                        document.getElementById('ytVideos').innerHTML = html;
                        trimThumbs(document.getElementById('ytVideos'));

                        // Add 48h views to stats bar
                        var statsBar = document.getElementById('ytStats');
                        if (views48h > 0) {
                            statsBar.innerHTML += '<div class="yt-stat"><span class="stat-label">Views 48u</span><span class="stat-value">' + fmtNum(views48h) + '</span></div>';
                        }
                    });
            });
    }

    function formatTimeAgo(dateStr) {
        if (!dateStr) return '';
        var diff = Date.now() - new Date(dateStr).getTime();
        var mins = Math.floor(diff / 60000);
        if (mins < 60) return mins + 'm';
        var hours = Math.floor(mins / 60);
        if (hours < 24) return hours + 'u';
        var days = Math.floor(hours / 24);
        if (days < 30) return days + 'd';
        var months = Math.floor(days / 30);
        return months + 'mnd';
    }

    document.getElementById('refreshYT').addEventListener('click', function () {
        document.getElementById('ytStats').innerHTML = ytStatsSkeleton;
        document.getElementById('ytVideos').innerHTML = ytVideosSkeleton;
        loadYouTubeStats();
    });

    // ─── NOTEPAD ────────────────────────────────────

    var notepadTimer = null;

    function loadNotepad() {
        db.collection('config').doc('notepad').get().then(function (doc) {
            if (doc.exists && doc.data().text != null) {
                document.getElementById('notepadArea').value = doc.data().text;
            }
            autosizeNotepad();
        });
    }

    // Het kladblok is altijd open en is precies zo hoog als de tekst
    function autosizeNotepad() {
        var ta = document.getElementById('notepadArea');
        ta.style.height = 'auto';
        ta.style.height = ta.scrollHeight + 2 + 'px';
    }
    window.addEventListener('resize', autosizeNotepad);

    function saveNotepad() {
        var text = document.getElementById('notepadArea').value;
        document.getElementById('notepadStatus').textContent = 'Opslaan...';
        db.collection('config').doc('notepad').set({ text: text }).then(function () {
            document.getElementById('notepadStatus').textContent = 'Opgeslagen';
            setTimeout(function () { document.getElementById('notepadStatus').textContent = ''; }, 1500);
        });
    }

    document.getElementById('notepadArea').addEventListener('input', function () {
        autosizeNotepad();
        clearTimeout(notepadTimer);
        notepadTimer = setTimeout(saveNotepad, 800);
    });

    // ─── SETTINGS SIDEBAR ───────────────────────────

    function openSettings() {
        document.getElementById('settingsOverlay').classList.add('open');
        document.getElementById('settingsSidebar').classList.add('open');
        renderSettingsChannels();
    }

    function closeSettingsPanel() {
        document.getElementById('settingsOverlay').classList.remove('open');
        document.getElementById('settingsSidebar').classList.remove('open');
    }

    document.getElementById('openSettings').addEventListener('click', openSettings);

    // Menu in de header (mobiel): open/dicht met de knop, dicht bij tikken ernaast of kiezen van een item
    (function () {
        var menu = document.getElementById('headerMenu'), btn = document.getElementById('menuToggle');
        function setOpen(open) {
            menu.classList.toggle('open', open);
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        }
        btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!menu.classList.contains('open')); });
        menu.addEventListener('click', function () { setOpen(false); });
        document.addEventListener('click', function (e) { if (!menu.contains(e.target)) setOpen(false); });
    })();

    // Snelkoppelingen in de header (pc): uitklapmenu, dicht bij kiezen, buiten klikken of Escape
    (function () {
        var panel = document.getElementById('linksPanel'), btn = document.getElementById('linksToggle');
        function setOpen(open) {
            panel.classList.toggle('open', open);
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        }
        btn.addEventListener('click', function (e) { e.stopPropagation(); setOpen(!panel.classList.contains('open')); });
        panel.addEventListener('click', function () { setOpen(false); });
        document.addEventListener('click', function (e) { if (!panel.contains(e.target)) setOpen(false); });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setOpen(false); });
    })();
    document.getElementById('closeSettings').addEventListener('click', closeSettingsPanel);
    document.getElementById('settingsOverlay').addEventListener('click', closeSettingsPanel);

    // --- Channel management in settings ---

    function renderSettingsChannels() {
        var list = document.getElementById('settingsChannelList');
        if (!ytChannels.length) {
            list.innerHTML = '<span class="text-dim" style="font-size:0.8rem">Geen channels</span>';
            return;
        }
        list.innerHTML = ytChannels.map(function (ch, idx) {
            return '<div class="settings-channel-item">' +
                '<div class="channel-info"><span class="channel-name">' + escapeHtml(ch.name) + '</span>' +
                '<span class="channel-id">' + escapeHtml(ch.id) + '</span></div>' +
                '<button class="btn-icon settings-remove-channel" data-idx="' + idx + '" title="Verwijder"><i class="fas fa-trash"></i></button>' +
                '</div>';
        }).join('');
        list.querySelectorAll('.settings-remove-channel').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var idx = parseInt(this.dataset.idx);
                if (ytChannels.length <= 1) return;
                ytChannels.splice(idx, 1);
                if (activeChannelIdx >= ytChannels.length) activeChannelIdx = 0;
                saveChannels();
                renderChannelSelect();
                loadYouTubeStats();
                renderSettingsChannels();
            });
        });
    }

    document.getElementById('settingsAddChannel').addEventListener('click', function () {
        var name = document.getElementById('settingsChannelName').value.trim();
        var id = document.getElementById('settingsChannelId').value.trim();
        if (!name || !id) return;
        ytChannels.push({ id: id, name: name });
        activeChannelIdx = ytChannels.length - 1;
        saveChannels();
        renderChannelSelect();
        loadYouTubeStats();
        renderSettingsChannels();
        document.getElementById('settingsChannelName').value = '';
        document.getElementById('settingsChannelId').value = '';
    });


    // ─── GREETING ──────────────────────────────────────────────────
    var birthdayData = null;

    function loadBirthday() {
        db.collection('config').doc('birthday').get().then(function (doc) {
            if (doc.exists && doc.data().day) {
                birthdayData = doc.data();
            }
            renderGreeting();
        }).catch(function () { renderGreeting(); });
    }

    function renderGreeting() {
        var now = new Date();
        var month = now.getMonth() + 1;
        var date = now.getDate();
        var el = document.getElementById('greetingText');
        if (!el) return;

        if (birthdayData && birthdayData.day === date && birthdayData.month === month) {
            el.innerHTML = '🎂 <strong>Gelukkige verjaardag, Kyano!</strong>';
            return;
        }

        el.textContent = window.dashGreeting(now);
    }

    // ─── WEATHER ──────────────────────────────────────────────────
    function loadWeather() {
        var lat = 51.0543, lon = 3.7174;
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                function (pos) { fetchWeather(pos.coords.latitude, pos.coords.longitude); },
                function () { fetchWeather(lat, lon); },
                { timeout: 3000 }
            );
        } else {
            fetchWeather(lat, lon);
        }
    }

    function fetchWeather(lat, lon) {
        fetch('https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
            '&daily=temperature_2m_max,weathercode&timezone=auto&forecast_days=7')
            .then(function (r) { return r.json(); })
            .then(function (data) { renderWeatherStrip(data); })
            .catch(function () { document.getElementById('weatherStrip').innerHTML = ''; });
    }

    function weatherEmoji(code) {
        if (code === 0) return '☀️';
        if (code <= 3) return '⛅';
        if (code <= 48) return '🌫️';
        if (code <= 57) return '🌦️';
        if (code <= 67) return '🌧️';
        if (code <= 77) return '❄️';
        if (code <= 82) return '🌦️';
        if (code <= 86) return '🌨️';
        return '⛈️';
    }

    var DUTCH_SHORT_DAYS = ['Zo', 'Ma', 'Di', 'Wo', 'Do', 'Vr', 'Za'];

    function renderWeatherStrip(data) {
        var el = document.getElementById('weatherStrip');
        if (!data || !data.daily) { el.innerHTML = ''; return; }
        var html = '';
        data.daily.time.slice(0, 7).forEach(function (dateStr, i) {
            var d = new Date(dateStr + 'T12:00:00');
            var dayName = i === 0 ? 'Vandaag' : i === 1 ? 'Morgen' : DUTCH_SHORT_DAYS[d.getDay()];
            var emoji = weatherEmoji(data.daily.weathercode[i]);
            var temp = Math.round(data.daily.temperature_2m_max[i]);
            html += '<div class="weather-day' + (i === 0 ? ' today' : '') + '">' +
                '<span class="weather-day-name">' + dayName + '</span>' +
                '<span class="weather-emoji">' + emoji + '</span>' +
                '<span class="weather-temp">' + temp + '°</span>' +
                '</div>';
        });
        el.innerHTML = html;
    }

    // ─── CALENDAR (geheim iCal-adres, via Cloudflare Worker) ─────────
    var CAL_URL = 'https://notion-todo.kyanodemaertelaere.workers.dev/calendar';

    function setCalendarMessage(msg) {
        document.getElementById('calendarStrip').innerHTML =
            '<i class="fas fa-calendar-days"></i>' +
            '<span class="text-dim" style="font-size:0.72rem;margin-left:0.4rem">' + msg + '</span>';
    }

    function initCalendar() {
        localStorage.removeItem('gcalToken');
        showCachedCalendar();
        loadCalendarEvents();
        setInterval(loadCalendarEvents, 15 * 60 * 1000);
    }

    // Zet iCal-tekst om naar de komende afspraken (incl. terugkerende), vorm: {summary, start:{dateTime|date}}
    function parseIcsEvents(ics, from, to) {
        var root = new ICAL.Component(ICAL.parse(ics));
        root.getAllSubcomponents('vtimezone').forEach(function (tz) {
            ICAL.TimezoneService.register(tz);
        });

        var masters = {};
        var exceptions = [];
        root.getAllSubcomponents('vevent').forEach(function (c) {
            var ev = new ICAL.Event(c);
            if (ev.isRecurrenceException()) exceptions.push(ev);
            else masters[ev.uid] = ev;
        });
        exceptions.forEach(function (ex) {
            if (masters[ex.uid]) masters[ex.uid].relateException(ex);
        });

        var result = [];
        function add(details) {
            if (details.item.component.getFirstPropertyValue('status') === 'CANCELLED') return;
            var s = details.startDate;
            var e = details.endDate || s;
            if (e.toJSDate() <= from || s.toJSDate() >= to) return;
            result.push({
                summary: details.item.summary,
                start: s.isDate ? { date: s.toString() } : { dateTime: s.toJSDate().toISOString() },
                _t: s.toJSDate().getTime(),
                _e: e.toJSDate().getTime()
            });
        }

        Object.keys(masters).forEach(function (uid) {
            var ev = masters[uid];
            if (!ev.isRecurring()) {
                add({ item: ev, startDate: ev.startDate, endDate: ev.endDate });
                return;
            }
            var it = ev.iterator();
            var next;
            var guard = 0;
            while ((next = it.next()) && guard++ < 5000) {
                if (next.toJSDate() >= to) break;
                add(ev.getOccurrenceDetails(next));
            }
        });

        result.sort(function (a, b) { return a._t - b._t; });
        return result.slice(0, 20);
    }

    function showCachedCalendar() {
        var cached = readDashCache('calendar');
        if (!Array.isArray(cached)) return;
        var cutoff = Date.now() - 3 * 60 * 60 * 1000;
        var upcoming = cached.filter(function (e) { return e._t >= cutoff; });
        if (upcoming.length) renderCalendarStrip(upcoming);
    }

    function loadCalendarEvents() {
        pcToken()
            .then(function (t) { return fetch(CAL_URL, { headers: { Authorization: 'Bearer ' + t } }); })
            .then(function (r) {
                if (r.status === 503) { setCalendarMessage('Kalender nog niet gekoppeld'); return null; }
                if (!r.ok) throw new Error('kalender ' + r.status);
                return r.text();
            })
            .then(function (ics) {
                if (!ics) return;
                var now = new Date();
                var end = new Date(now);
                end.setDate(end.getDate() + 7);
                var events = parseIcsEvents(ics, now, end);
                saveDashCache('calendar', events);
                renderCalendarStrip(events);
            })
            .catch(function (err) {
                console.log('Calendar fetch error:', err);
                setCalendarMessage('Kalender niet bereikbaar');
            });
    }

    // ─── VOLGENDE AFSPRAAK (aftelling in de agendastrook) ────────────
    var calendarEvents = [];

    function nextEventChip(events) {
        var now = Date.now();
        var SOON = 60 * 60 * 1000;                                     // pas het laatste uur ervoor
        for (var i = 0; i < events.length; i++) {
            var ev = events[i];
            if (!ev.start || !ev.start.dateTime) continue;            // enkel afspraken met een tijd
            var s = ev._t;
            var e = ev._e || (s + 60 * 60 * 1000);
            if (e <= now) continue;                                    // al voorbij
            if (s - now > SOON) return '';                             // gesorteerd: de rest is nog later
            var when;
            if (s <= now) {
                when = 'Nu bezig';
            } else {
                var mins = Math.ceil((s - now) / 60000);
                if (mins <= 1) when = 'Zo meteen';
                else if (mins < 60) when = 'Over ' + mins + 'm';
                else when = 'Over ' + Math.floor(mins / 60) + 'u' + (mins % 60 ? ' ' + (mins % 60) + 'm' : '');
            }
            return '<span class="cal-next"><i class="fas fa-hourglass-half"></i>' +
                '<span class="cal-next-when">' + when + '</span>' +
                '<span class="cal-next-title">' + escapeHtml(ev.summary || 'Afspraak') + '</span></span>';
        }
        return '';
    }

    // Aftelling elke 30 s bijwerken zolang het dashboard zichtbaar is
    setInterval(function () {
        if (calendarEvents.length && !document.hidden) renderCalendarStrip(calendarEvents);
    }, 30000);

    function renderCalendarStrip(events) {
        calendarEvents = events;
        var el = document.getElementById('calendarStrip');
        if (!events.length) {
            el.innerHTML = '<i class="fas fa-calendar-days" style="color:var(--accent)"></i>' +
                '<span class="text-dim" style="font-size:0.72rem;margin-left:0.4rem">Geen afspraken komende 7 dagen</span>';
            return;
        }
        var today = new Date(); today.setHours(0, 0, 0, 0);
        var tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
        var html = '<i class="fas fa-calendar-days" style="color:var(--accent);margin-right:0.4rem;flex-shrink:0"></i>';
        html += nextEventChip(events);
        var shown = 0;
        var prevDay = null;
        events.forEach(function (ev) {
            if (shown >= 4) return;
            if (!ev.start) return;
            var raw = ev.start.dateTime || ev.start.date;
            if (!raw) return;
            var start = ev.start.dateTime ? new Date(ev.start.dateTime) : new Date(ev.start.date + 'T00:00:00');
            if (isNaN(start.getTime())) return;
            var startDay = new Date(start); startDay.setHours(0, 0, 0, 0);
            var dayLabel = startDay.getTime() === today.getTime() ? 'Vandaag' :
                startDay.getTime() === tomorrow.getTime() ? 'Morgen' :
                    DUTCH_SHORT_DAYS[startDay.getDay()] + ' ' + startDay.getDate() + '/' + (startDay.getMonth() + 1);
            var timeStr = ev.start.dateTime ?
                new Date(ev.start.dateTime).toLocaleTimeString('nl', { hour: '2-digit', minute: '2-digit' }) : '';
            // Op mobiel staat de dag maar één keer per groep afspraken (zie .cal-event-repeat)
            html += '<span class="cal-event' + (dayLabel === prevDay ? ' cal-event-repeat' : '') + '">' +
                '<span class="cal-event-day">' + dayLabel + '</span>' +
                '<span class="cal-event-time">' + timeStr + '</span>' +
                '<span class="cal-event-title">' + escapeHtml(ev.summary || 'Afspraak') + '</span>' +
                '</span>';
            prevDay = dayLabel;
            shown++;
        });
        el.innerHTML = html;
    }

    // ─── NOTEPAD TOGGLE ──────────────────────────────────────────────

    function initNotepadToggle() {
        // Niet meer in- en uitklapbaar; alleen de hoogte bijwerken nu het dashboard zichtbaar is
        autosizeNotepad();
    }

    // ─── TELLERS (dagen sinds / tot een datum) ──────────────────────
    var timers = [];
    var TIMER_MAX = 3;
    var TIMER_COLORS = ['129, 140, 248', '52, 211, 153', '251, 191, 36', '244, 114, 182'];
    var TIMER_MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
    var editingTimerId = null;
    var editingScope = 'own';   // 'own' = gewone tellers, 'her' = tellers bij "Voor haar"
    var _timerRenderedDay = null;

    function loadTimers() {
        return db.collection('config').doc('timers').get().then(function (doc) {
            timers = doc.exists ? (doc.data().list || []) : [];
            renderTimers();
        }).catch(function (err) { console.log('Tellers laden mislukt:', err); });
    }

    function saveTimers() {
        db.collection('config').doc('timers').set({ list: timers })
            .catch(function (err) { console.log('Tellers opslaan mislukt:', err); });
    }

    function todayMidnight() {
        var d = new Date();
        d.setHours(0, 0, 0, 0);
        return d;
    }

    function timerBreakdown(from, to) {
        var y = to.getFullYear() - from.getFullYear();
        var m = to.getMonth() - from.getMonth();
        var d = to.getDate() - from.getDate();
        if (d < 0) {
            m--;
            d += new Date(to.getFullYear(), to.getMonth(), 0).getDate();
        }
        if (m < 0) {
            y--;
            m += 12;
        }
        var parts = [];
        if (y > 0) parts.push(y + ' jaar');
        if (m > 0) parts.push(m + (m === 1 ? ' maand' : ' maanden'));
        if (d > 0) parts.push(d + (d === 1 ? ' dag' : ' dagen'));
        return parts.join(' · ');
    }

    // Eén tellerkaart (klik = bewerken)
    function timerCardHtml(t, i, today, simple) {
        var target = parseDate(t.date);
        var diff = Math.round((today - target) / 86400000);
        var abs = Math.abs(diff);
        var number = diff === 0
            ? '<span class="timer-number is-today">Vandaag!</span>'
            : '<span class="timer-number">' + abs + '</span>';
        var emoji = t.emoji ? '<span class="timer-emoji">' + escapeHtml(t.emoji) + '</span>' : '';
        var text = t.text ? '<span class="timer-text">' + escapeHtml(t.text) + '</span>' : '';
        // Vaste, simpele kaart (bij "Voor haar"): alleen aantal, eenheid en naam; niet aanklikbaar
        if (simple) {
            // Heel kleine regel: eenheid en de datum verkort (bv. "dagen · 1/12/26")
            var shortDate = target.getDate() + '/' + (target.getMonth() + 1) + '/' + String(target.getFullYear()).slice(-2);
            var short = '<span class="timer-meta">' + (diff === 0 ? '' : (abs === 1 ? 'dag' : 'dagen') + (diff < 0 ? ' te gaan' : '') + ' · ') + shortDate + '</span>';
            return '<div class="timer-card is-static" style="--tc:' + TIMER_COLORS[i % TIMER_COLORS.length] + '">' +
                '<span class="timer-head">' + number + emoji + '</span>' + short + text + '</div>';
        }
        var dateLabel = target.getDate() + ' ' + TIMER_MONTHS[target.getMonth()] + ' ' + target.getFullYear();
        var unit = diff === 0 ? '' :
            '<span class="timer-unit">' + (abs === 1 ? 'dag' : 'dagen') + (diff > 0 ? ' sinds' : ' te gaan') + '</span> · ';
        var breakdown = '';
        if (abs > 30) {
            var txt = diff > 0 ? timerBreakdown(target, today) : timerBreakdown(today, target);
            breakdown = '<span class="timer-meta">' + escapeHtml(txt) + '</span>';
        }
        return '<button type="button" class="timer-card" data-id="' + escapeHtml(t.id) + '" title="Bewerken"' +
            ' style="--tc:' + TIMER_COLORS[i % TIMER_COLORS.length] + '">' +
            '<span class="timer-head">' + number + emoji + '</span>' +
            text +
            '<span class="timer-meta">' + unit + escapeHtml(dateLabel) + '</span>' +
            breakdown +
            '</button>';
    }

    // ─── VOOR HAAR: naam, foto's en eigen tellers (staat in Firestore: config/her en config/herPhotos) ───
    var HER_BIRTHDAY = { year: 2005, month: 12, day: 16 };   // vast, niet aanpasbaar
    var FLOWERS_NUDGE_DAYS = 10;   // vanaf zoveel dagen na de laatste bloemen: "tijd voor nieuwe"

    // Zorgt dat er altijd een volledig object is (ook bij oude/ontbrekende velden)
    function normHer(d) {
        d = d || {};
        return {
            name: d.name || 'Tatjana',
            icon: Array.from(d.icon || '').slice(0, 8).join(''),   // letter/emoji naast de naam; leeg = hartje
            timers: d.timers || [],
            flowers: (d.flowers || []).slice()                                       // datums 'YYYY-MM-DD'
        };
    }

    var her = normHer(readDashCache('her'));
    var herPhotos = [];
    var HER_MAX_PHOTOS = 5;
    var HER_PHOTO_BUDGET = 900000;  // tekens; een Firestore-document mag zo'n 1 MB groot zijn
    var _herRenderedDay = null;
    var _herSlideTimer = null;

    function loadHer() {
        return Promise.all([
            db.collection('config').doc('her').get(),
            db.collection('config').doc('herPhotos').get()
        ]).then(function (r) {
            herPhotos = (r[1].exists ? (r[1].data().list || []) : []).filter(function (src) {
                return typeof src === 'string' && src.indexOf('data:image/') === 0;
            });
            if (r[0].exists) {
                var d = r[0].data();
                her = normHer(d);
                renderHer();
                renderHerPhotos();
                return;
            }
            // Eerste keer: de tellers die al bij "Tatjana" in je gewone lijst staan, nemen we over
            her = normHer({});
            renderHer();
            renderHerPhotos();
            var moved = timers.filter(function (t) { return /tatjana/i.test(t.text || ''); }).slice(0, TIMER_MAX);
            if (!moved.length) return;
            return db.collection('config').doc('her').set({ name: her.name, icon: her.icon, timers: moved, flowers: her.flowers }).then(function () {
                her.timers = moved;
                var ids = moved.map(function (t) { return t.id; });
                timers = timers.filter(function (t) { return ids.indexOf(t.id) === -1; });
                saveTimers();
                renderTimers();
                renderHer();
            });
        }).catch(function (err) {
            console.log('Voor haar laden mislukt:', err);
            renderHer();
            renderHerPhotos();
        });
    }

    function saveHer() {
        saveDashCache('her', her);
        return db.collection('config').doc('her').set({ name: her.name, icon: her.icon, timers: her.timers, flowers: her.flowers })
            .catch(function (err) { alert('Opslaan mislukt: ' + err.message); throw err; });
    }

    function renderHer() {
        var grid = document.getElementById('herGrid');
        if (!grid) return;
        _herRenderedDay = formatDate(new Date());
        document.getElementById('herTitle').textContent = her.name || 'Tatjana';
        document.getElementById('herIcon').innerHTML = her.icon ? escapeHtml(her.icon) : '<i class="fas fa-heart"></i>';
        saveDashCache('her', her);
        renderHerMini();
        var today = todayMidnight();
        grid.innerHTML = her.timers.map(function (t, i) { return timerCardHtml(t, i + 1, today, true); }).join('');
    }

    function shortDate(d) {
        return d.getDate() + ' ' + TIMER_MONTHS[d.getMonth()];
    }

    // Verjaardag (komende) en bloemen (laatste keer): twee subtiele chips op één regel
    function renderHerMini() {
        var box = document.getElementById('herMini');
        if (!box) return;
        var today = todayMidnight();

        var next = new Date(today.getFullYear(), HER_BIRTHDAY.month - 1, HER_BIRTHDAY.day);
        if (next < today) next = new Date(today.getFullYear() + 1, HER_BIRTHDAY.month - 1, HER_BIRTHDAY.day);
        var left = Math.round((next - today) / 86400000);
        // Zo kort mogelijk: alleen een icoon en een getal. De details staan in de tooltip.
        var birthday = '<span class="her-chip" title="Jarig op ' + shortDate(next) + '"><span class="her-chip-emoji">\uD83C\uDF82</span>' +
            '<span>' + (left === 0 ? '<b>Vandaag!</b>' : '<b>' + left + '</b> ' + (left === 1 ? 'dag' : 'dagen')) + '</span></span>';

        var last = her.flowers.length ? her.flowers.slice().sort().pop() : null;
        var ago = last ? Math.round((today - parseDate(last)) / 86400000) : null;
        var nudge = ago === null || ago >= FLOWERS_NUDGE_DAYS;
        var flowers = '<button type="button" class="her-chip' + (nudge ? ' is-nudge' : '') + '" id="herFlowers" title="' +
            (last ? 'Laatste bloemen: ' + shortDate(parseDate(last)) + ' (klik om te noteren)' : 'Bloemen invullen') + '">' +
            '<span class="her-chip-emoji">\uD83D\uDC90</span>' +
            '<span>' + (ago === null ? 'Invullen' : ago === 0 ? '<b>Vandaag</b>' : '<b>' + ago + '</b> ' + (ago === 1 ? 'dag' : 'dagen')) + '</span></button>';
        box.innerHTML = birthday + flowers;
    }

    function renderHerPhotos() {
        var box = document.getElementById('herPhotoBox');
        if (!box) return;
        clearInterval(_herSlideTimer);
        if (!herPhotos.length) {
            box.className = 'her-photo';
            box.innerHTML = '<i class="fas fa-heart"></i>';
            return;
        }
        box.className = 'her-photo has-photo';
        box.innerHTML = herPhotos.map(function (src, i) {
            return '<img class="her-slide' + (i === 0 ? ' active' : '') + '" src="' + src + '" alt="">';
        }).join('') + (herPhotos.length > 1 ? '<div class="her-dots">' + herPhotos.map(function (_, i) {
            return '<span' + (i === 0 ? ' class="active"' : '') + '></span>';
        }).join('') + '</div>' : '');
        if (herPhotos.length < 2) return;
        var idx = 0;
        _herSlideTimer = setInterval(function () {
            var slides = box.querySelectorAll('.her-slide'), dots = box.querySelectorAll('.her-dots span');
            if (slides.length < 2) return;
            slides[idx].classList.remove('active');
            dots[idx].classList.remove('active');
            idx = (idx + 1) % slides.length;
            slides[idx].classList.add('active');
            dots[idx].classList.add('active');
        }, 6000);
    }

    // Foto verkleinen en als JPEG-tekst bewaren (geen aparte opslag nodig)
    function shrinkPhoto(file, maxW, quality) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file), img = new Image();
            img.onload = function () {
                var scale = Math.min(1, maxW / img.naturalWidth);
                var cv = document.createElement('canvas');
                cv.width = Math.round(img.naturalWidth * scale);
                cv.height = Math.round(img.naturalHeight * scale);
                cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
                URL.revokeObjectURL(url);
                resolve(cv.toDataURL('image/jpeg', quality));
            };
            img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('geen afbeelding')); };
            img.src = url;
        });
    }

    var editHerPhotos = [];

    function photosSize(list) {
        return list.reduce(function (n, src) { return n + src.length; }, 0);
    }

    function renderHerThumbs() {
        document.getElementById('herThumbs').innerHTML = editHerPhotos.map(function (src, i) {
            return '<div class="her-thumb"><img src="' + src + '" alt="">' +
                '<button type="button" class="her-thumb-del" data-i="' + i + '" title="Verwijder">&times;</button></div>';
        }).join('');
        document.getElementById('herAddPhotoBtn').style.display = editHerPhotos.length >= HER_MAX_PHOTOS ? 'none' : '';
    }

    function openHerModal() {
        editHerPhotos = herPhotos.slice();
        document.getElementById('herNameInput').value = her.name || '';
        document.getElementById('herIconInput').value = her.icon || '';
        document.getElementById('herPhotoMsg').textContent = '';
        renderHerThumbs();
        bootstrap.Modal.getOrCreateInstance(document.getElementById('herModal')).show();
    }

    document.getElementById('herEditBtn').addEventListener('click', openHerModal);

    // Bloemen: datum invullen (standaard vandaag) en de laatste keren bekijken/verwijderen
    function renderFlowersHistory() {
        var list = her.flowers.slice().sort().reverse().slice(0, 5);
        document.getElementById('flowersHistory').innerHTML = list.map(function (d) {
            return '<div class="flower-row"><span>' + escapeHtml(shortDate(parseDate(d)) + ' ' + parseDate(d).getFullYear()) + '</span>' +
                '<button type="button" class="flower-del" data-date="' + escapeHtml(d) + '" title="Verwijder deze datum" aria-label="Verwijder deze datum"><i class="fas fa-trash-can" aria-hidden="true"></i></button></div>';
        }).join('');
    }

    function openFlowersModal() {
        var input = document.getElementById('flowersDateInput');
        input.max = formatDate(new Date());
        input.value = input.max;
        renderFlowersHistory();
        bootstrap.Modal.getOrCreateInstance(document.getElementById('flowersModal')).show();
    }

    document.getElementById('herMini').addEventListener('click', function (e) {
        if (e.target.closest('#herFlowers')) openFlowersModal();
    });

    document.getElementById('saveFlowers').addEventListener('click', function () {
        var date = document.getElementById('flowersDateInput').value;
        if (!date) { document.getElementById('flowersDateInput').focus(); return; }
        if (her.flowers.indexOf(date) === -1) her.flowers.push(date);
        her.flowers.sort();
        her.flowers = her.flowers.slice(-30);
        renderHer();
        saveHer().catch(function () { });
        bootstrap.Modal.getInstance(document.getElementById('flowersModal')).hide();
    });

    document.getElementById('flowersHistory').addEventListener('click', function (e) {
        var del = e.target.closest('.flower-del');
        if (!del) return;
        her.flowers = her.flowers.filter(function (d) { return d !== del.dataset.date; });
        renderFlowersHistory();
        renderHer();
        saveHer().catch(function () { });
    });
    document.getElementById('herAddPhotoBtn').addEventListener('click', function () {
        document.getElementById('herFileInput').click();
    });

    document.getElementById('herThumbs').addEventListener('click', function (e) {
        var del = e.target.closest('.her-thumb-del');
        if (!del) return;
        editHerPhotos.splice(parseInt(del.dataset.i, 10), 1);
        document.getElementById('herPhotoMsg').textContent = '';
        renderHerThumbs();
    });

    document.getElementById('herFileInput').addEventListener('change', function () {
        var files = Array.prototype.slice.call(this.files, 0, HER_MAX_PHOTOS - editHerPhotos.length);
        var input = this, msg = document.getElementById('herPhotoMsg');
        msg.textContent = files.length ? 'Foto\'s verwerken...' : '';
        files.reduce(function (chain, file) {
            return chain.then(function () {
                return shrinkPhoto(file, 1000, 0.8).then(function (src) {
                    if (photosSize(editHerPhotos) + src.length > HER_PHOTO_BUDGET) {
                        return shrinkPhoto(file, 760, 0.7);
                    }
                    return src;
                }).then(function (src) {
                    if (photosSize(editHerPhotos) + src.length > HER_PHOTO_BUDGET) {
                        msg.textContent = 'Past er niet meer bij: verwijder eerst een foto.';
                        return;
                    }
                    editHerPhotos.push(src);
                    renderHerThumbs();
                    msg.textContent = '';
                }).catch(function () { msg.textContent = 'Die foto kon niet gelezen worden.'; });
            });
        }, Promise.resolve()).then(function () { input.value = ''; });
    });

    document.getElementById('saveHer').addEventListener('click', function () {
        var btn = this;
        her.name = document.getElementById('herNameInput').value.trim() || 'Tatjana';
        her.icon = Array.from(document.getElementById('herIconInput').value.trim()).slice(0, 8).join('');
        btn.disabled = true;
        var saves = [saveHer()];
        if (JSON.stringify(editHerPhotos) !== JSON.stringify(herPhotos)) {
            saves.push(db.collection('config').doc('herPhotos').set({ list: editHerPhotos }).then(function () {
                herPhotos = editHerPhotos.slice();
            }).catch(function (err) { alert('Foto\'s opslaan mislukt: ' + err.message); throw err; }));
        }
        Promise.all(saves).then(function () {
            renderHer();
            renderHerPhotos();
            bootstrap.Modal.getInstance(document.getElementById('herModal')).hide();
        }).catch(function () { }).then(function () { btn.disabled = false; });
    });

    function renderTimers() {
        var grid = document.getElementById('timerGrid');
        if (!grid) return;
        _timerRenderedDay = formatDate(new Date());
        document.getElementById('addTimerBtn').style.display = timers.length >= TIMER_MAX ? 'none' : '';
        saveDashCache('timerCount', timers.length);

        if (!timers.length) {
            grid.innerHTML = '<button type="button" class="timer-empty" id="timerEmpty">' +
                '<i class="fas fa-plus"></i>Voeg je eerste teller toe</button>';
            rememberTimerHeight(grid);
            return;
        }

        var today = todayMidnight();
        grid.innerHTML = timers.map(function (t, i) { return timerCardHtml(t, i, today); }).join('');
        rememberTimerHeight(grid);
    }

    // Hoogte onthouden: het skelet reserveert de volgende keer precies evenveel ruimte
    function rememberTimerHeight(grid) {
        grid.style.height = '';
        grid.style.overflow = '';
        saveDashCache('timerH', Math.round(grid.getBoundingClientRect().height));
    }

    function timerList() {
        return editingScope === 'her' ? her.timers : timers;
    }

    function commitTimers() {
        if (editingScope === 'her') { renderHer(); saveHer().catch(function () { }); }
        else { saveTimers(); renderTimers(); }
    }

    function openTimerModal(id, scope) {
        editingScope = scope === 'her' ? 'her' : 'own';
        var t = id ? timerList().filter(function (x) { return x.id === id; })[0] : null;
        if (!t && timerList().length >= TIMER_MAX) return;
        editingTimerId = t ? t.id : null;
        document.getElementById('timerModalTitle').textContent = t ? 'Teller bewerken' : 'Nieuwe teller';
        document.getElementById('timerEmojiInput').value = t ? (t.emoji || '') : '';
        document.getElementById('timerTextInput').value = t ? (t.text || '') : '';
        document.getElementById('timerDateInput').value = t ? t.date : formatDate(new Date());
        document.getElementById('deleteTimer').style.display = t ? '' : 'none';
        bootstrap.Modal.getOrCreateInstance(document.getElementById('timerModal')).show();
    }

    document.getElementById('addTimerBtn').addEventListener('click', function () { openTimerModal(null, 'own'); });

    document.getElementById('timerGrid').addEventListener('click', function (e) {
        var card = e.target.closest('.timer-card');
        if (card) { openTimerModal(card.dataset.id, 'own'); return; }
        if (e.target.closest('#timerEmpty')) openTimerModal(null, 'own');
    });

    document.getElementById('herGrid').addEventListener('click', function (e) {
        // De tellers bij "Voor haar" zijn vast en niet meer te bewerken
        return;
    });

    document.getElementById('confirmTimer').addEventListener('click', function () {
        var text = document.getElementById('timerTextInput').value.trim();
        var date = document.getElementById('timerDateInput').value;
        var emoji = document.getElementById('timerEmojiInput').value.trim();
        if (!date) { document.getElementById('timerDateInput').focus(); return; }

        if (editingTimerId) {
            timerList().forEach(function (t) {
                if (t.id === editingTimerId) { t.text = text; t.date = date; t.emoji = emoji; }
            });
        } else {
            if (timerList().length >= TIMER_MAX) return;
            timerList().push({ id: Date.now().toString(36), text: text, date: date, emoji: emoji });
        }
        commitTimers();
        bootstrap.Modal.getInstance(document.getElementById('timerModal')).hide();
    });

    document.getElementById('deleteTimer').addEventListener('click', function () {
        if (!editingTimerId) return;
        var keep = timerList().filter(function (t) { return t.id !== editingTimerId; });
        if (editingScope === 'her') her.timers = keep; else timers = keep;
        commitTimers();
        bootstrap.Modal.getInstance(document.getElementById('timerModal')).hide();
    });

    // Dag-wissel: tellers verversen als het dashboard na middernacht open blijft staan
    setInterval(function () {
        if (_timerRenderedDay && _timerRenderedDay !== formatDate(new Date())) renderTimers();
        if (_herRenderedDay && _herRenderedDay !== formatDate(new Date())) renderHer();
    }, 10 * 60 * 1000);

    if (readDashCache('her')) renderHer();   // zonder bewaarde gegevens blijft het skelet staan tot ze geladen zijn

    // ─── TODO (gesynct met Notion via Cloudflare Worker) ────────────
    var TODO_BASE = 'https://notion-todo.kyanodemaertelaere.workers.dev';
    var _todoPollTimer = null;
    var currentTodos = [];
    var pendingDone = {};

    function cacheTodos(todos) {
        saveDashCache('todos', todos.map(function (t) { return { id: t.id, title: t.title }; }));
    }

    function loadTodos() {
        pcToken()
            .then(function (t) {
                return fetch(TODO_BASE + '/todos', { headers: { Authorization: 'Bearer ' + t } });
            })
            .then(function (r) {
                if (!r.ok) throw new Error('todos ' + r.status);
                return r.json();
            })
            .then(function (data) {
                // Taken die net zijn afgevinkt maar nog niet bevestigd zijn, blijven weg
                var todos = (data.todos || []).filter(function (t) { return !pendingDone[t.id]; });
                cacheTodos(todos);
                renderTodos(todos);
            })
            .catch(function (err) { console.log('Todo laden mislukt:', err); });

        if (!_todoPollTimer) {
            _todoPollTimer = setInterval(loadTodos, 60000);
        }
    }

    // Optimistisch: de taak verdwijnt meteen; mislukt het opslaan, dan komt hij bij het herladen terug
    function setTodoStatus(id, status) {
        pendingDone[id] = true;
        var rest = currentTodos.filter(function (t) { return t.id !== id; });
        cacheTodos(rest);
        renderTodos(rest);

        pcToken()
            .then(function (t) {
                return fetch(TODO_BASE + '/todos/' + id + '/status', {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status: status })
                });
            })
            .then(function (r) {
                if (!r.ok) throw new Error('status ' + r.status);
            })
            .catch(function (err) { console.log('Taak bijwerken mislukt:', err); })
            .then(function () {
                delete pendingDone[id];
                loadTodos();
            });
    }

    // Maakt van http(s)-adressen in een taak klikbare links (eerst escapen, dan pas linkjes toevoegen)
    function linkify(text) {
        return escapeHtml(text).replace(/https?:\/\/[^\s<]+/g, function (url) {
            var tail = (url.match(/[.,;:!?)\]]+$/) || [''])[0];
            var href = url.slice(0, url.length - tail.length);
            return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + href + '</a>' + tail;
        });
    }

    function renderTodos(todos) {
        currentTodos = todos;
        var list = document.getElementById('todoList');
        if (!list) return;
        if (!todos.length) {
            list.innerHTML = '<div class="text-dim" style="font-size:0.78rem;padding:0.4rem 0">Geen taken. Voeg er een toe!</div>';
            return;
        }
        var html = todos.map(function (todo) {
            return '<div class="todo-item">' +
                '<div class="todo-check" data-id="' + todo.id + '" title="Afronden">' +
                '<i class="fas fa-check"></i></div>' +
                '<span class="todo-text">' + linkify(todo.title) + '</span>' +
                '</div>';
        }).join('');
        list.innerHTML = html;
        list.querySelectorAll('.todo-check').forEach(function (el) {
            el.addEventListener('click', function () { setTodoStatus(this.dataset.id, 'Completed'); });
        });
    }

    document.getElementById('addTodoBtn').addEventListener('click', function () {
        var input = document.getElementById('todoInput');
        var text = input.value.trim();
        if (!text) return;
        input.value = '';
        pcToken()
            .then(function (t) {
                return fetch(TODO_BASE + '/todos', {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title: text })
                });
            })
            .then(function () { loadTodos(); })
            .catch(function (err) { console.log('Taak toevoegen mislukt:', err); });
    });

    document.getElementById('todoInput').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') document.getElementById('addTodoBtn').click();
    });

    document.getElementById('clearDoneTodos').addEventListener('click', function () {
        loadTodos();
    });

    // ─── DOELEN (Notion database "Doelen 2027" via de worker) ────────
    var GOALS_YEAR = 2027;
    var currentGoals = [];

    // ── Meetbare doelen: een doel met een streefgetal (geld, tijd, ...) heeft een invoerveld ──
    function clamp01(x) { return Math.max(0, Math.min(1, x)); }
    function pad2(n) { return (n < 10 ? '0' : '') + n; }

    function fmtTime(sec) {
        sec = Math.round(sec);
        return Math.floor(sec / 3600) + ':' + pad2(Math.floor(sec % 3600 / 60)) + ':' + pad2(sec % 60);
    }

    function fmtValue(g, v) {
        if (v === null || v === undefined) return '–';
        if (g.format === 'tijd') return fmtTime(v);
        if (g.format === 'euro') return new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v);
        return new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 2 }).format(v) + (g.unit ? ' ' + g.unit : '');
    }

    // Tekst uit het invoerveld naar een getal. Tijd: "2:05:30" (u:mm:ss) of "1:58" (u:mm). Geld/getal: "3.200,50", "3200", "€ 3200".
    function parseGoalValue(g, text) {
        text = String(text || '').trim();
        if (!text) return null;
        if (g.format === 'tijd') {
            var p = text.split(':').map(Number);
            if (p.length < 2 || p.length > 3 || p.some(function (x) { return isNaN(x) || x < 0; })) return null;
            var h = p[0], m = p[1], s = p.length === 3 ? p[2] : 0;
            if (m >= 60 || s >= 60) return null;
            return h * 3600 + m * 60 + s;
        }
        var t = text.replace(/[€\s]/g, '');
        if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
        else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
        var n = parseFloat(t);
        return isFinite(n) ? n : null;
    }

    // 0..1: hoe ver ben je van het begin naar het doel?
    function measureProgress(g) {
        if (g.current === null || g.current === undefined) return 0;
        if (g.direction === 'omlaag') {
            if (g.current <= g.target) return 1;
            var s = (g.start !== null && g.start !== undefined) ? g.start : g.current;
            return s <= g.target ? 0 : clamp01((s - g.current) / (s - g.target));
        }
        var s0 = (g.start !== null && g.start !== undefined) ? g.start : 0;
        if (g.target === s0) return g.current >= g.target ? 1 : 0;
        return clamp01((g.current - s0) / (g.target - s0));
    }

    function measureStatus(g) {
        if (g.current === null || g.current === undefined) return 'Niet gestart';
        var reached = g.direction === 'omlaag' ? g.current <= g.target : g.current >= g.target;
        return reached ? 'Gehaald' : 'Bezig';
    }

    // Eén getal 0..1 voor elk soort doel (voor de totaalbalk)
    function goalProgress(g) {
        if (g.target !== null && g.target !== undefined) return measureProgress(g);
        if (g.subgoals && g.subgoals.length) {
            return g.subgoals.filter(function (x) { return x.checked; }).length / g.subgoals.length;
        }
        return g.status === 'Gehaald' ? 1 : 0;
    }

    // Lijst van eerdere invoer, nieuwste bovenaan
    function historyHtml(g) {
        var h = g.history || [];
        if (!h.length) return '';
        return '<ul class="goal-history" aria-label="Eerdere waarden">' + h.slice().reverse().map(function (x) {
            var d = parseDate(x.d);
            return '<li><span>' + escapeHtml(shortDate(d) + ' ' + d.getFullYear()) + '</span>' +
                '<strong>' + escapeHtml(fmtValue(g, x.v)) + '</strong></li>';
        }).join('') + '</ul>';
    }

    // Welke doelen zijn opengeklapt (blijft bewaard als de lijst opnieuw getekend wordt)
    var goalOpen = {};

    function barHtml(pct) {
        return '<div class="goal-mbar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><div class="goal-mbar-fill" style="width:' + pct + '%"></div></div>';
    }

    // Eén compacte regel: naam, percentage en een pijltje. Klikken klapt het doel open of dicht.
    function headHtml(key, label, right, open) {
        return '<button type="button" class="goal-head" data-open="' + escapeHtml(key) + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
            '<span class="goal-name">' + label + '</span>' +
            '<span class="goal-count">' + right + '</span>' +
            '<i class="fas fa-chevron-down goal-chev" aria-hidden="true"></i></button>';
    }

    function measureHtml(g) {
        var pct = Math.round(measureProgress(g) * 100);
        var open = !!goalOpen[g.id];
        var hint = g.format === 'tijd' ? 'u:mm:ss' : (g.format === 'euro' ? '€' : (g.unit || 'getal'));
        return '<div class="goal-item' + (goalStatusOf(g) === 'Gehaald' ? ' is-done' : '') + (open ? ' is-open' : '') + '">' +
            headHtml(g.id, escapeHtml(g.note || g.title), pct + '%', open) +
            barHtml(pct) +
            '<div class="goal-body"><div class="goal-body-in">' +
            '<div class="goal-mline">' +
            '<span class="goal-mvals"><strong>' + escapeHtml(fmtValue(g, g.current)) + '</strong> / ' + escapeHtml(fmtValue(g, g.target)) + '</span>' +
            '<form class="goal-form" data-goal="' + g.id + '" autocomplete="off">' +
            '<input class="dash-input goal-input" type="text" inputmode="' + (g.format === 'tijd' ? 'text' : 'decimal') + '" placeholder="' + escapeHtml(hint) + '" aria-label="Nieuwe waarde voor ' + escapeHtml(g.title) + '">' +
            '<button class="btn-accent goal-save" type="submit" title="Opslaan" aria-label="Waarde opslaan"><i class="fas fa-check"></i></button>' +
            '</form></div>' + historyHtml(g) + '</div></div></div>';
    }

    function goalStatusOf(g) {
        if (g.target !== null && g.target !== undefined) return measureStatus(g);
        if (g.subgoals && g.subgoals.length) {
            var d = g.subgoals.filter(function (x) { return x.checked; }).length;
            return d === g.subgoals.length ? 'Gehaald' : (d > 0 ? 'Bezig' : 'Niet gestart');
        }
        return g.status;
    }

    function goalCheckHtml(checked, goalId, subId) {
        return '<div class="todo-check goal-check' + (checked ? ' is-checked' : '') + '" data-goal="' + goalId + '"' +
            (subId ? ' data-sub="' + subId + '"' : '') + '>' + (checked ? '<i class="fas fa-check"></i>' : '') + '</div>';
    }

    // Doelen met dezelfde groepsnaam (bv. Calisthenics) worden één kaart met onderdelen
    function buildGoalItems(goals) {
        var items = [], groups = {};
        goals.forEach(function (g) {
            if (g.group) {
                if (!groups[g.group]) { groups[g.group] = { title: g.group, children: [] }; items.push(groups[g.group]); }
                groups[g.group].children.push(g);
            } else {
                items.push(g);
            }
        });
        items.forEach(function (it) {
            if (it.children) it.children.sort(function (a, b) {
                var x = itemOrder(a), y = itemOrder(b);
                return x === y ? 0 : (x < y ? -1 : 1);
            });
        });
        return items;
    }

    // Een groep staat op de plek van zijn laagste nummer; geen nummer = Infinity
    function itemOrder(it) {
        if (it.children) return Math.min.apply(null, it.children.map(itemOrder));
        return typeof it.order === 'number' ? it.order : Infinity;
    }

    function itemProgress(it) {
        if (it.children) {
            return it.children.reduce(function (s, c) { return s + goalProgress(c); }, 0) / it.children.length;
        }
        return goalProgress(it);
    }

    function itemStatus(it) {
        if (!it.children) return goalStatusOf(it);
        var st = it.children.map(goalStatusOf);
        if (st.every(function (s) { return s === 'Gehaald'; })) return 'Gehaald';
        if (st.some(function (s) { return s !== 'Niet gestart'; }) || itemProgress(it) > 0) return 'Bezig';
        return 'Niet gestart';
    }

    function groupHtml(it) {
        var st = itemStatus(it);
        var pct = Math.round(itemProgress(it) * 100);
        var doneN = it.children.filter(function (c) { return goalStatusOf(c) === 'Gehaald'; }).length;
        var key = 'group:' + it.title;
        var open = !!goalOpen[key];
        return '<div class="goal-item goal-group' + (st === 'Gehaald' ? ' is-done' : '') + (open ? ' is-open' : '') + '">' +
            headHtml(key, escapeHtml(it.title), doneN + '/' + it.children.length + ' · ' + pct + '%', open) +
            barHtml(pct) +
            '<div class="goal-body"><div class="goal-body-in goal-subs">' + it.children.map(function (c) {
                if (c.target !== null && c.target !== undefined) return measureHtml(c);
                var cdone = goalStatusOf(c) === 'Gehaald';
                return '<div class="goal-item' + (cdone ? ' is-done' : '') + '"><div class="goal-row">' + goalCheckHtml(cdone, c.id) +
                    '<span class="goal-name">' + escapeHtml(c.note || c.title) + '</span></div></div>';
            }).join('') + '</div></div></div>';
    }

    function renderGoals(goals) {
        currentGoals = goals;
        var items = buildGoalItems(goals);
        var done = items.filter(function (it) { return itemStatus(it) === 'Gehaald'; }).length;
        // Balk: elk soort doel telt voor het deel dat af is (1 van 4 onderdelen = 25% van die groep)
        var progress = items.reduce(function (sum, it) { return sum + itemProgress(it); }, 0);
        var pct = items.length ? Math.round(progress / items.length * 100) : 0;
        // Eerst alles met een nummer in de Notion-kolom 'Volgorde' (1 = bovenaan).
        // Zonder nummer: daaronder, met groepen en doelen met subdoelen als laatste.
        var isBig = function (it) { return !!it.children || !!(it.subgoals && it.subgoals.length); };
        var numbered = items.filter(function (it) { return itemOrder(it) !== Infinity; })
            .sort(function (a, b) { return itemOrder(a) - itemOrder(b); });
        var rest = items.filter(function (it) { return itemOrder(it) === Infinity; });
        var ordered = numbered.concat(rest.filter(function (it) { return !isBig(it); }), rest.filter(isBig));
        document.getElementById('goalsTitle').textContent = 'Doelen ' + GOALS_YEAR;
        document.getElementById('goalsCount').textContent = done + ' van ' + items.length;
        document.getElementById('goalsBarFill').style.width = pct + '%';
        document.getElementById('goalsBar').setAttribute('aria-valuenow', pct);
        document.getElementById('goalsList').innerHTML = ordered.map(function (g) {
            if (g.children) return groupHtml(g);
            if (g.target !== null && g.target !== undefined) return measureHtml(g);
            var st = goalStatusOf(g);
            var html = '<div class="goal-item' + (st === 'Gehaald' ? ' is-done' : '') + '">';
            if (g.subgoals && g.subgoals.length) {
                var d = g.subgoals.filter(function (x) { return x.checked; }).length;
                html += '<div class="goal-row"><span class="goal-name">' + escapeHtml(g.note || g.title) + '</span>' +
                    '<span class="goal-count">' + d + '/' + g.subgoals.length + '</span></div>' +
                    '<div class="goal-subs">' + g.subgoals.map(function (sg) {
                        return '<div class="goal-sub' + (sg.checked ? ' is-done' : '') + '">' +
                            goalCheckHtml(sg.checked, g.id, sg.id) +
                            '<span class="goal-name">' + escapeHtml(sg.text) + '</span></div>';
                    }).join('') + '</div>';
            } else {
                html += '<div class="goal-row">' + goalCheckHtml(st === 'Gehaald', g.id) +
                    '<span class="goal-name">' + escapeHtml(g.note || g.title) + '</span></div>';
            }
            return html + '</div>';
        }).join('');
        document.querySelectorAll('#goalsList .goal-check').forEach(function (el) {
            el.addEventListener('click', function () { toggleGoal(this.dataset.goal, this.dataset.sub); });
        });
        document.querySelectorAll('#goalsList .goal-head').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var key = this.getAttribute('data-open');
                goalOpen[key] = !goalOpen[key];
                this.setAttribute('aria-expanded', goalOpen[key] ? 'true' : 'false');
                this.closest('.goal-item').classList.toggle('is-open', goalOpen[key]);
            });
        });
        document.querySelectorAll('#goalsList .goal-form').forEach(function (form) {
            form.addEventListener('submit', function (e) {
                e.preventDefault();
                var goal = currentGoals.filter(function (x) { return x.id === form.dataset.goal; })[0];
                var input = form.querySelector('input');
                var value = goal ? parseGoalValue(goal, input.value) : null;
                if (value === null) {
                    input.classList.add('invalid');
                    setTimeout(function () { input.classList.remove('invalid'); }, 600);
                    return;
                }
                setGoalValue(goal.id, value);
            });
        });
    }

    // Nieuwe waarde voor een meetbaar doel: meteen tonen, daarna naar Notion (met datum in de geschiedenis)
    function setGoalValue(goalId, value) {
        var goals = JSON.parse(JSON.stringify(currentGoals));
        var g = goals.filter(function (x) { return x.id === goalId; })[0];
        if (!g) return;
        var today = new Date().toLocaleDateString('sv-SE');
        g.current = value;
        if (g.direction === 'omlaag' && (g.start === null || g.start === undefined)) g.start = value;
        g.status = measureStatus(g);
        g.history = (g.history || []).concat([{ d: today, v: value }]);
        saveDashCache('goals', goals);
        renderGoals(goals);
        pcToken()
            .then(function (t) {
                return fetch(TODO_BASE + '/goals/' + goalId + '/value', {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ value: value })
                });
            })
            .then(function (r) { if (!r.ok) throw new Error('goal ' + r.status); })
            .catch(function (err) { console.log('Waarde opslaan mislukt:', err); loadGoals(); });
    }

    // Optimistisch: meteen aanpassen, daarna naar Notion schrijven
    function toggleGoal(goalId, subId) {
        var goals = JSON.parse(JSON.stringify(currentGoals));
        var g = goals.filter(function (x) { return x.id === goalId; })[0];
        if (!g) return;
        var path, payload;
        if (subId) {
            var sg = g.subgoals.filter(function (x) { return x.id === subId; })[0];
            sg.checked = !sg.checked;
            path = '/goals/' + goalId + '/subgoals/' + subId;
            payload = { checked: sg.checked };
        } else {
            var nowDone = g.status !== 'Gehaald';
            g.status = nowDone ? 'Gehaald' : 'Niet gestart';
            path = '/goals/' + goalId + '/status';
            payload = { done: nowDone };
        }
        saveDashCache('goals', goals);
        renderGoals(goals);
        pcToken()
            .then(function (t) {
                return fetch(TODO_BASE + path, {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
            })
            .then(function (r) { if (!r.ok) throw new Error('goal ' + r.status); })
            .catch(function (err) { console.log('Doel opslaan mislukt:', err); loadGoals(); });
    }

    function loadGoals() {
        pcToken()
            .then(function (t) {
                return fetch(TODO_BASE + '/goals?year=' + GOALS_YEAR, { headers: { Authorization: 'Bearer ' + t } });
            })
            .then(function (r) {
                if (!r.ok) throw new Error('goals ' + r.status);
                return r.json();
            })
            .then(function (data) {
                var goals = data.goals || [];
                saveDashCache('goals', goals);
                renderGoals(goals);
            })
            .catch(function (err) { console.log('Doelen laden mislukt:', err); });
    }

    var cachedGoals = readDashCache('goals');
    if (Array.isArray(cachedGoals)) renderGoals(cachedGoals);

    var cachedTodos = readDashCache('todos');
    if (Array.isArray(cachedTodos)) renderTodos(cachedTodos);

    // ─── GYM PROGRESS (from Gym-Progress-App Firebase) ────────────
    var IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

    function loadGymProgress() {
        gymAuth.getRedirectResult().then(function (result) {
            if (result && result.user) {
                fetchLatestGymMonth(result.user.uid);
            }
        }).catch(function (err) {
            console.log('Gym redirect auth error:', err);
        });

        gymAuth.onAuthStateChanged(function (user) {
            if (user) {
                fetchLatestGymMonth(user.uid);
            } else {
                showGymConnect();
            }
        });
    }

    function showGymConnect() {
        var el = document.getElementById('gymProgressContent');
        el.innerHTML = '<button id="connectGymBtn" class="btn-ghost" style="width:100%">' +
            '<i class="fas fa-link me-1"></i>Gym App verbinden</button>';
        document.getElementById('connectGymBtn').addEventListener('click', connectGymApp);
    }

    function connectGymApp() {
        var provider = new firebase.auth.GoogleAuthProvider();
        var btn = document.getElementById('connectGymBtn');
        if (btn) btn.textContent = 'Verbinden...';

        if (IS_MOBILE) {
            gymAuth.signInWithRedirect(provider);
            return;
        }

        gymAuth.signInWithPopup(provider).then(function (result) {
            fetchLatestGymMonth(result.user.uid);
        }).catch(function (err) {
            console.log('Gym auth error:', err);
            var el = document.getElementById('gymProgressContent');
            el.innerHTML = '<div class="text-dim" style="font-size:0.78rem">Kon niet verbinden. Voeg je domein toe aan de Gym Firebase authorized domains.</div>' +
                '<button id="connectGymBtn" class="btn-ghost" style="width:100%;margin-top:0.5rem">' +
                '<i class="fas fa-link me-1"></i>Opnieuw proberen</button>';
            document.getElementById('connectGymBtn').addEventListener('click', connectGymApp);
        });
    }

    function fetchLatestGymMonth(uid) {
        gymDb.collection('users').doc(uid).collection('months')
            .orderBy('createdAt', 'desc')
            .limit(2)
            .get()
            .then(function (snapshot) {
                if (snapshot.empty) {
                    document.getElementById('gymProgressContent').innerHTML =
                        '<div class="text-dim" style="font-size:0.78rem">Geen maanden gevonden.</div>';
                    return;
                }
                renderGymProgress(snapshot.docs.map(function (d) { return d.data(); }));
            })
            .catch(function () {
                document.getElementById('gymProgressContent').innerHTML =
                    '<div class="text-dim" style="font-size:0.78rem">Kon data niet laden.</div>';
            });
    }

    var GYM_MONTH_NAMES = {
        'january': 'Januari', 'february': 'Februari', 'march': 'Maart',
        'april': 'April', 'may': 'Mei', 'june': 'Juni',
        'july': 'Juli', 'august': 'Augustus', 'september': 'September',
        'october': 'Oktober', 'november': 'November', 'december': 'December'
    };

    function renderGymProgress(months) {
        var el = document.getElementById('gymProgressContent');
        el.innerHTML = months.map(function (m) {
            return '<div class="gym-month" style="margin-bottom:0.75rem">' + renderGymMonth(m) + '</div>';
        }).join('');
    }

    function renderGymMonth(month) {
        var monthName = GYM_MONTH_NAMES[(month.month || '').toLowerCase()] || month.month || '';

        var html = '<div class="gym-layout">';
        if (month.coverURL) {
            html += '<div class="gym-cover" style="background-image:url(\'' + escapeHtml(month.coverURL) + '\')"></div>';
        }
        html += '<div class="gym-progress-info">';
        html += '<div class="gym-progress-title">' + escapeHtml(monthName + ' ' + (month.year || '')) + '</div>';
        html += '<div class="gym-progress-stats">';
        if (month.weight) html += '<span class="gym-stat"><i class="fas fa-weight-scale me-1"></i>' + month.weight + ' kg</span>';
        if (month.gymVisits) html += '<span class="gym-stat"><i class="fas fa-calendar-check me-1"></i>' + month.gymVisits + ' bezoeken</span>';
        if (month.rating) {
            // Rating loopt van 1 tot 10 (zoals in de Gym Progress app zelf), getoond als 5 sterren met halve sterren: 9 = 4,5 ster
            var halves = Math.max(0, Math.min(10, Math.round(Number(month.rating) || 0)));
            var stars = '';
            for (var i = 1; i <= 5; i++) {
                stars += halves >= i * 2 ? '<i class="fas fa-star"></i>' :
                    (halves === i * 2 - 1 ? '<i class="fas fa-star-half-stroke"></i>' : '<i class="far fa-star"></i>');
            }
            html += '<span class="gym-stat gym-rating" title="Rating ' + halves + '/10" aria-label="Rating ' + halves + ' van 10">' + stars + '</span>';
        }
        html += '</div>';
        if (month.description) {
            html += '<div class="gym-progress-desc">' + escapeHtml(month.description) + '</div>';
        }
        html += '</div>';
        html += '</div>';
        return html;
    }

})();