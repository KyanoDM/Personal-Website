(function () {
    const KONAMI       = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'];
    const ALLOWED_EMAIL = 'kyanodemaertelaere@gmail.com';
    const TOTP_UID     = 'kyano-totp';
    const WORKER_URL   = 'https://qr-auth.kyanodemaertelaere.workers.dev';
    const FIREBASE_SRC = [
        'https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js',
        'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth-compat.js',
    ];
    let position = 0;

    const firebaseConfig = {
        apiKey:            'AIzaSyCmnq4ONXSRo_hcXOd8Zs5obiXdj5mOr-I',
        authDomain:        'kyanodm-be.firebaseapp.com',
        projectId:         'kyanodm-be',
        storageBucket:     'kyanodm-be.firebasestorage.app',
        messagingSenderId: '360359979043',
        appId:             '1:360359979043:web:d211bf1f5c90f0e51ea996',
    };

    // ── Firebase pas laden wanneer het nodig is ───────────────────────────────
    // Gewone bezoekers downloaden Firebase dus nooit (scheelt zo'n 150 KB aan scripts).
    let auth = null;
    let provider = null;
    let firebasePromise = null;

    function loadScripts(urls) {
        // Parallel downloaden, maar in de juiste volgorde uitvoeren (async = false)
        return Promise.all(urls.map(function (src) {
            return new Promise(function (resolve, reject) {
                const s = document.createElement('script');
                s.src = src;
                s.async = false;
                s.onload = resolve;
                s.onerror = function () { reject(new Error('Laden mislukt: ' + src)); };
                document.head.appendChild(s);
            });
        }));
    }

    function ensureFirebase() {
        if (!firebasePromise) {
            firebasePromise = loadScripts(FIREBASE_SRC).then(function () {
                firebase.initializeApp(firebaseConfig);
                auth     = firebase.auth();
                provider = new firebase.auth.GoogleAuthProvider();
                auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function (err) {
                    console.log('Auth persistence error:', err);
                });

                // Al ingelogd → meteen door
                auth.onAuthStateChanged(function (user) {
                    if (user && (user.email === ALLOWED_EMAIL || user.uid === TOTP_UID)) {
                        window.location.href = 'dashboard';
                    }
                });
                return auth;
            }).catch(function (err) {
                firebasePromise = null;
                throw err;
            });
        }
        return firebasePromise;
    }

    // Heeft deze browser al een Firebase-login bewaard? Dan meteen laden voor de automatische doorverwijzing.
    function hasSavedLogin() {
        if (!window.indexedDB || !indexedDB.databases) return Promise.resolve(true);   // oudere browsers: voor de zekerheid laden
        return indexedDB.databases().then(function (dbs) {
            return dbs.some(function (d) { return d.name === 'firebaseLocalStorageDb'; });
        }).catch(function () { return true; });
    }
    hasSavedLogin().then(function (saved) {
        if (saved) ensureFirebase().catch(function () { });
    });

    // Konami code (desktop)
    document.addEventListener('keydown', function (e) {
        if (e.key === KONAMI[position]) {
            position++;
            if (position === KONAMI.length) { position = 0; showLogin(); }
        } else {
            position = 0;
        }
    });

    // ?login → modal openen op mobiel
    if (window.location.search.includes('login')) {
        window.addEventListener('load', showLogin);
    }

    // Geheime tap-trigger (mobiel): 5x snel op het logo "Kyano" tikken
    var tapTarget = document.querySelector('.navbar-brand');
    var tapCount = 0;
    var tapTimer = null;
    if (tapTarget) {
        tapTarget.addEventListener('click', function () {
            tapCount++;
            clearTimeout(tapTimer);
            tapTimer = setTimeout(function () { tapCount = 0; }, 1500);
            if (tapCount >= 5) {
                tapCount = 0;
                showLogin();
            }
        });
    }

    function showLogin() {
        ensureFirebase().catch(function () { setHint('Inloggen is nu niet beschikbaar.'); });   // alvast laden
        bootstrap.Modal.getOrCreateInstance(document.getElementById('konamiModal')).show();
    }

    // ── Google Sign-In ────────────────────────────────────────────────────────
    document.getElementById('googleSignIn').addEventListener('click', function () {
        ensureFirebase()
            .then(function () { return auth.signInWithPopup(provider); })
            .then(function (result) {
                if (result.user.email === ALLOWED_EMAIL) {
                    window.location.href = 'dashboard';
                } else {
                    auth.signOut();
                    setHint('Geen toegang met dit account.');
                }
            })
            .catch(function (err) { setHint(err.message); });
    });

    // ── TOTP (Google Authenticator) ───────────────────────────────────────────
    document.getElementById('totpSubmit').addEventListener('click', submitTOTP);
    document.getElementById('totpInput').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') submitTOTP();
    });

    function submitTOTP() {
        var code = document.getElementById('totpInput').value.replace(/\D/g, '');
        if (code.length !== 6) { setHint('Vul een 6-cijferige code in.'); return; }

        var btn  = document.getElementById('totpSubmit');
        btn.disabled = true;
        btn.innerHTML = '<i aria-hidden="true" class="fas fa-spinner fa-spin"></i>';
        setHint('');

        fetch(WORKER_URL + '/totp-login', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ code: code }),
        })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            if (!data.customToken) throw new Error(data.error || 'Verkeerde code');
            return ensureFirebase().then(function () { return auth.signInWithCustomToken(data.customToken); });
        })
        .then(function () {
            window.location.href = 'dashboard';
        })
        .catch(function (err) {
            setHint(err.message === 'Verkeerde code' ? 'Verkeerde code, probeer opnieuw.' : err.message);
            btn.disabled = false;
            btn.innerHTML = '<i aria-hidden="true" class="fas fa-arrow-right"></i>';
            document.getElementById('totpInput').value = '';
            document.getElementById('totpInput').focus();
        });
    }

    function setHint(msg) {
        document.querySelector('.konami-hint').textContent = msg;
    }
})();
