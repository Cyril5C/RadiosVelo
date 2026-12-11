const STREAM = (mount) => `https://icecast.radiofrance.fr/${mount}-hifi.aac?id=radiofrance`;

const STATIONS = [
  { id: 'fipelectro', brand: 'FIP', name: 'Electro', color: 'var(--fip)' },
  { id: 'fipgroove', brand: 'FIP', name: 'Groove', color: 'var(--fip)' },
  { id: 'fipreggae', brand: 'FIP', name: 'Reggae', color: 'var(--fip)' },
  { id: 'fiphiphop', brand: 'FIP', name: 'Hip-Hop', color: 'var(--fip)' },
  { id: 'franceculture', brand: 'Radio France', name: 'France Culture', color: 'var(--culture)', logo: 'logos/franceculture.svg' },
  { id: 'franceinter', brand: 'Radio France', name: 'France Inter', color: 'var(--inter)', logo: 'logos/franceinter.svg' },
  { id: 'fip', brand: 'FIP', name: 'FIP', color: 'var(--fip)' },
  { id: 'fiprock', brand: 'FIP', name: 'Rock', color: 'var(--fip)' },
  { id: 'fipjazz', brand: 'FIP', name: 'Jazz', color: 'var(--fip)' },
  { id: 'fippop', brand: 'FIP', name: 'Pop', color: 'var(--fip)' },
  { id: 'fipworld', brand: 'FIP', name: 'Monde', color: 'var(--fip)' },
  { id: 'fipmetal', brand: 'FIP', name: 'Metal', color: 'var(--fip)' },
  { id: 'fipnouveautes', brand: 'FIP', name: 'Nouveautés', color: 'var(--fip)' },
  { id: 'fipcultes', brand: 'FIP', name: 'Cultes', color: 'var(--fip)' },
  { id: 'fipsacrefrancais', brand: 'FIP', name: 'Sacré Français', color: 'var(--fip)' },
  {
    id: 'radiomeuh',
    brand: 'Radio Meuh',
    name: 'Radio Meuh',
    color: 'var(--meuh)',
    logo: 'logos/radiomeuh.png',
    url: 'https://radiomeuh2.ice.infomaniak.ch/radiomeuh2-128.mp3',
    disabled: true, // pubs dans le flux
  },
].filter((s) => !s.disabled);
for (const s of STATIONS) s.logo ??= 'logos/fip.svg';
const DEFAULT_ID = 'fipelectro';
const ORDER_KEY = 'radiosvelo-order';
const COVER_KEY = 'radiosvelo-cover';
const COVER_SIZE = 512;
const DEFAULT_COVER = 'icons/icon-512.png';

const audio = document.getElementById('audio');
const grid = document.getElementById('grid');
const editBtn = document.getElementById('edit');
const resetBtn = document.getElementById('reset');
const coverTools = document.getElementById('cover-tools');
const holdTool = document.getElementById('hold-tool');
const holdSelect = document.getElementById('hold-select');
const coverInput = document.getElementById('cover-input');
const coverPreview = document.getElementById('cover-preview');
const coverResetBtn = document.getElementById('cover-reset');

let current = STATIONS.find((s) => s.id === DEFAULT_ID);
let wantPlaying = false;
let retryTimer = null;
const RETRY_MIN = 1000;
const RETRY_MAX = 5000;
// Sans progression du flux pendant ce délai, on considère la connexion perdue
const STALL_MS = 8000;
let retryDelay = RETRY_MIN;
// Dernier moment où le flux a réellement avancé (ou où une connexion a été lancée)
let lastProgress = 0;
let lastTime = 0;
let holding = false;
let holdTimer = null;
// Durée max d'une pause « silencieuse », réglable (minutes)
const HOLD_KEY = 'radiosvelo-hold';
const HOLD_STEPS = [10, 20, 30, 40, 50, 60];
let holdMinutes = loadHold();
// Fichier de 10 min joué en boucle : iOS ne garde « en cours de lecture »
// que les médias assez longs (un silence de 2 s ne suffisait pas)
const SILENCE = 'silence.m4a';
let switching = false;
let editing = false;
// Aucune radio n'est mise en avant tant qu'on n'en a pas touché une (ou que la lecture n'a pas démarré)
let started = false;
let status = { text: '', kind: '' };
let order = loadOrder();
let cover = loadCover();

const label = (s) => (s.brand === 'FIP' && s.name !== 'FIP' ? `FIP ${s.name}` : s.name);

const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';

function setStatus(text, kind = '') {
  status = { text, kind };
  updateUI();
}

// Ordre personnalisé : stations connues dans l'ordre enregistré, les nouvelles à la fin
function loadOrder() {
  let ids = [];
  try {
    ids = JSON.parse(localStorage.getItem(ORDER_KEY)) || [];
  } catch {}
  const byId = new Map(STATIONS.map((s) => [s.id, s]));
  const saved = ids.map((id) => byId.get(id)).filter(Boolean);
  return [...saved, ...STATIONS.filter((s) => !saved.includes(s))];
}

function saveOrder() {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order.map((s) => s.id)));
  } catch {}
}

// Durée de la pause silencieuse : valeur enregistrée si elle fait partie des paliers
function loadHold() {
  let n = NaN;
  try {
    n = Number(localStorage.getItem(HOLD_KEY));
  } catch {}
  return HOLD_STEPS.includes(n) ? n : HOLD_STEPS[0];
}

function saveHold(minutes) {
  holdMinutes = minutes;
  try {
    localStorage.setItem(HOLD_KEY, String(minutes));
  } catch {}
}

// Image de couverture (écran verrouillé) : stockée en data URL, déjà redimensionnée
function loadCover() {
  try {
    return localStorage.getItem(COVER_KEY);
  } catch {
    return null;
  }
}

function setCover(dataUrl) {
  cover = dataUrl;
  try {
    if (dataUrl) localStorage.setItem(COVER_KEY, dataUrl);
    else localStorage.removeItem(COVER_KEY);
  } catch {}
  render();
}

// Recadrage carré centré puis mise à COVER_SIZE × COVER_SIZE px
async function resizeCover(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const size = COVER_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      img,
      (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side,
      0, 0, size, size,
    );
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function move(station, delta) {
  const i = order.indexOf(station);
  const j = i + delta;
  if (j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  saveOrder();
  render();
}

function render() {
  grid.innerHTML = '';
  grid.classList.toggle('editing', editing);
  order.forEach((s, i) => {
    const tile = document.createElement(editing ? 'div' : 'button');
    tile.className = 'station';
    tile.style.setProperty('--c', s.color);
    tile.dataset.id = s.id;
    tile.innerHTML = `<img class="logo" src="${s.logo}" alt="">
      <span class="info"><span class="name">${s.name}</span><span class="status"></span></span>`;
    if (editing) {
      const controls = document.createElement('div');
      controls.className = 'move';
      for (const [delta, text, aria] of [[-1, '▲', 'Monter'], [1, '▼', 'Descendre']]) {
        const b = document.createElement('button');
        b.textContent = text;
        b.setAttribute('aria-label', `${aria} ${label(s)}`);
        b.disabled = i + delta < 0 || i + delta >= order.length;
        b.addEventListener('click', () => move(s, delta));
        controls.appendChild(b);
      }
      tile.appendChild(controls);
    } else {
      const toggle = document.createElement('span');
      toggle.className = 'toggle';
      toggle.setAttribute('aria-hidden', 'true');
      tile.appendChild(toggle);
      tile.addEventListener('click', () => {
        // Toucher la radio en cours = lecture/pause, une autre = changer de radio
        if (s === current && started && wantPlaying) pause();
        else play(s);
      });
    }
    grid.appendChild(tile);
  });
  editBtn.textContent = editing ? 'Terminé' : 'Réglages';
  editBtn.classList.toggle('primary', editing);
  resetBtn.hidden = !editing;
  coverTools.hidden = !editing;
  holdTool.hidden = !editing;
  holdSelect.value = String(holdMinutes);
  coverPreview.src = cover || DEFAULT_COVER;
  coverResetBtn.hidden = !cover;
  updateUI();
}

function updateUI() {
  for (const tile of grid.children) {
    const active = started && tile.dataset.id === current.id;
    tile.classList.toggle('active', active);
    const st = tile.querySelector('.status');
    st.textContent = active ? status.text : '';
    st.className = `status ${active ? status.kind : ''}`;
    const toggle = tile.querySelector('.toggle');
    if (toggle) toggle.innerHTML = active ? (wantPlaying ? ICON_PAUSE : ICON_PLAY) : '';
  }

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: label(current),
      artist: current.brand === 'FIP' ? 'Radio France' : current.brand,
      album: 'Radios Vélo',
      artwork: cover
        ? [{ src: cover, sizes: `${COVER_SIZE}x${COVER_SIZE}`, type: 'image/jpeg' }]
        : [{ src: DEFAULT_COVER, sizes: '512x512', type: 'image/png' }],
    });
    navigator.mediaSession.playbackState = wantPlaying ? 'playing' : 'paused';
  }
}

function load(station) {
  clearTimeout(retryTimer);
  retryTimer = null;
  current = station;
  switching = true;
  // Paramètre anti-cache pour forcer une nouvelle connexion au flux live
  const url = station.url ?? STREAM(station.id);
  audio.src = `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`;
  lastProgress = Date.now();
  lastTime = 0;
}

async function play(station = current, auto = false, force = false) {
  if (!auto) started = true;
  const wasHolding = holding && !audio.paused && !audio.error;
  stopHold();
  wantPlaying = true;
  // Reprise après une pause : on relance d'abord l'élément tel quel. Écran
  // verrouillé, l'iPhone refuse de démarrer un média dont on vient de changer
  // la source, mais accepte de reprendre celui qui était en pause.
  const resume = !force && station === current && audio.paused && !audio.error && !!audio.currentSrc;
  // Sinon, toujours repartir du direct, jamais d'un tampon en différé
  // (le silence de pause joue encore : l'élément est actif, on peut changer la source)
  if (!resume && (wasHolding || force || station !== current || audio.paused || audio.error)) load(station);
  if (resume) {
    lastProgress = Date.now();
    lastTime = audio.currentTime;
  }
  updateUI();
  setStatus('Connexion…');
  try {
    await audio.play();
    // La lecture a repris (session audio réactivée) : on rebascule sur le direct
    if (resume && wantPlaying && current === station) {
      load(station);
      await audio.play();
    }
  } catch (err) {
    switching = false;
    if (err.name === 'NotAllowedError') {
      // Lecture auto bloquée (iPhone) : on attend un toucher sur une radio
      wantPlaying = false;
      setStatus('');
    } else if (err.name !== 'AbortError') {
      scheduleRetry();
    }
  }
}

function pause(full = false) {
  wantPlaying = false;
  clearTimeout(retryTimer);
  retryTimer = null;
  keepAlive(false);
  stopHold();
  if (!full && !audio.paused && !audio.error) {
    // Écran verrouillé, un lecteur réellement en pause laisse l'iPhone endormir
    // l'app, qui ne reçoit alors plus le « play » des écouteurs. Couper le son
    // ne suffit pas : un lecteur muet n'est plus « en cours de lecture » pour
    // iOS, qui envoie alors le play à une autre app (Podcasts…). On joue donc
    // un vrai silence en boucle, et on n'arrête la lecture qu'au bout du délai réglé.
    holding = true;
    switching = true;
    audio.loop = true;
    audio.src = SILENCE;
    audio.play().catch(() => {});
    holdTimer = setTimeout(() => {
      stopHold();
      audio.pause();
    }, holdMinutes * 60 * 1000);
  } else {
    audio.pause();
  }
  updateUI();
  setStatus('En pause');
}

function stopHold() {
  clearTimeout(holdTimer);
  holdTimer = null;
  holding = false;
  audio.loop = false;
}

// Nouvelle connexion au flux, même si l'élément audio croit encore lire
function reconnect() {
  clearTimeout(retryTimer);
  retryTimer = null;
  if (wantPlaying) play(current, true, true).catch(() => {});
}

function scheduleRetry() {
  if (!wantPlaying || retryTimer) return;
  keepAlive(true);
  const offline = navigator.onLine === false;
  setStatus(offline ? 'Pas de réseau, reprise auto…' : 'Reconnexion…', 'error');
  // Délais courts et plafonnés : en vélo le réseau revient souvent en quelques secondes
  retryTimer = setTimeout(reconnect, retryDelay);
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX);
}

// Surveillance : détecte un flux figé qui ne déclenche aucune erreur
setInterval(() => {
  if (!wantPlaying) return;
  if (audio.currentTime !== lastTime) {
    lastTime = audio.currentTime;
    lastProgress = Date.now();
    return;
  }
  if (!retryTimer && Date.now() - lastProgress > STALL_MS) {
    lastProgress = Date.now();
    scheduleRetry();
  }
}, 1000);

// Pendant une coupure, un son silencieux garde la session audio active,
// pour que l'iPhone ne suspende pas l'app (écran verrouillé) avant la reprise
let silence = null;
function keepAlive(on) {
  try {
    if (on && !silence) {
      beepCtx ??= new (window.AudioContext || window.webkitAudioContext)();
      if (beepCtx.state === 'suspended') beepCtx.resume();
      const osc = beepCtx.createOscillator();
      const gain = beepCtx.createGain();
      gain.gain.value = 0.0001;
      osc.connect(gain).connect(beepCtx.destination);
      osc.start();
      silence = osc;
    } else if (!on && silence) {
      silence.stop();
      silence = null;
      idleAudioContext();
    }
  } catch {}
}

// Un contexte Web Audio laissé actif fait passer la page pour un simple son
// d'ambiance aux yeux d'iOS : en pause, l'écran verrouillé et les écouteurs
// ne lui envoient alors plus « play ». On le suspend dès qu'il ne sert plus.
function idleAudioContext() {
  if (beepCtx && !silence && beepCtx.state === 'running') beepCtx.suspend().catch(() => {});
}

// Petit bip de confirmation au toucher (Web Audio, aucun fichier à charger)
let beepCtx = null;
function beep() {
  try {
    beepCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (beepCtx.state === 'suspended') beepCtx.resume();
    const t = beepCtx.currentTime;
    const osc = beepCtx.createOscillator();
    const gain = beepCtx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.25, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    osc.connect(gain).connect(beepCtx.destination);
    osc.onended = idleAudioContext;
    osc.start(t);
    osc.stop(t + 0.09);
  } catch {}
}

function step(delta) {
  const i = order.indexOf(current);
  play(order[(i + delta + order.length) % order.length]);
}

audio.addEventListener('playing', () => {
  if (holding) {
    switching = false;
    return;
  }
  started = true;
  switching = false;
  retryDelay = RETRY_MIN;
  lastProgress = Date.now();
  keepAlive(false);
  setStatus('En direct', 'live');
});
audio.addEventListener('waiting', () => wantPlaying && !retryTimer && setStatus('Chargement…'));
audio.addEventListener('error', () => wantPlaying && audio.src && scheduleRetry());
audio.addEventListener('ended', () => wantPlaying && scheduleRetry());
audio.addEventListener('stalled', () => wantPlaying && !retryTimer && setStatus('Réseau lent…'));
audio.addEventListener('pause', () => {
  if (!wantPlaying || switching || audio.ended || audio.error) return;
  // Coupure réseau qui se manifeste par une pause : on relance au lieu d'abandonner
  if (navigator.onLine === false || Date.now() - lastProgress > 2000) {
    scheduleRetry();
    return;
  }
  // Pause imposée par le système (appel, autre app…) : refléter l'état
  wantPlaying = false;
  keepAlive(false);
  updateUI();
  setStatus('En pause');
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (btn && !btn.disabled) beep();
}, true);

// Retour du réseau : reprise immédiate, sans attendre la fin du délai
window.addEventListener('online', () => {
  if (!wantPlaying) return;
  retryDelay = RETRY_MIN;
  reconnect();
});
window.addEventListener('offline', () => wantPlaying && scheduleRetry());
// Retour au premier plan avec un flux figé : reprise immédiate
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && wantPlaying && Date.now() - lastProgress > 3000) reconnect();
});

editBtn.addEventListener('click', () => {
  editing = !editing;
  render();
});
coverInput.addEventListener('change', async () => {
  const file = coverInput.files[0];
  coverInput.value = '';
  if (!file) return;
  try {
    setCover(await resizeCover(file));
  } catch {
    alert("Impossible de lire cette image.");
  }
});
coverResetBtn.addEventListener('click', () => setCover(null));
holdSelect.innerHTML = HOLD_STEPS.map((m) => `<option value="${m}">${m} min</option>`).join('');
holdSelect.addEventListener('change', () => saveHold(Number(holdSelect.value)));
resetBtn.addEventListener('click', () => {
  order = [...STATIONS];
  saveOrder();
  render();
});

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  // Pendant une pause muette, l'iPhone croit la lecture en cours et peut
  // envoyer « pause » au lieu de « play » : chaque commande bascule donc l'état.
  const toggle = () => (wantPlaying ? pause() : play());
  ms.setActionHandler('play', toggle);
  ms.setActionHandler('pause', toggle);
  ms.setActionHandler('stop', () => pause(true));
  ms.setActionHandler('nexttrack', () => step(1));
  ms.setActionHandler('previoustrack', () => step(-1));
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
}

document.getElementById('version').textContent = `Radios Vélo ${VERSION}`;
render();
play(current, true);
