import { Midi } from '@tonejs/midi';
import { outputToNotesPoly, noteFramesToTime } from '@spotify/basic-pitch/esm/toMidi.js';

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const SH = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const SOLF = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const SAY = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B'];
const SAYS = ['Doh', 'Doh sharp', 'Ray', 'Ray sharp', 'Me', 'Fah', 'Fah sharp', 'Soh', 'Soh sharp', 'Lah', 'Lah sharp', 'See'];
const isBlack = m => [1, 3, 6, 8, 10].includes(m % 12);
const oct = m => Math.floor(m / 12) - 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = v => Math.round(v * 1000) / 1000;
const fmt = s => { s = Math.max(0, s); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function nm(m, mode) {
  if (mode === 'off') return '';
  const pc = m % 12;
  if (mode === 'solfege') return SOLF[pc];
  if (mode === 'octave') return SH[pc] + oct(m);
  return SH[pc];
}
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let toastTimer;
function toast(msg, ms = 3800) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

/* ---------- settings ---------- */
const S = { speed: 1, hands: 'both', names: 'letter', sound: 'piano', say: false, loop: false, lastId: 'demo' };
try { Object.assign(S, JSON.parse(localStorage.getItem('keyglow') || '{}')); } catch (e) {}
const saveS = () => { try { localStorage.setItem('keyglow', JSON.stringify(S)); } catch (e) {} };

/* ---------- storage (IndexedDB, memory fallback) ---------- */
const mem = new Map();
const DB = {
  db: null,
  open() {
    if (!this.db) this.db = new Promise((res, rej) => {
      const r = indexedDB.open('keyglow', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('songs', { keyPath: 'id' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('songs', mode);
      const req = fn(t.objectStore('songs'));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  async all() { try { return await this.tx('readonly', s => s.getAll()); } catch (e) { return [...mem.values()]; } },
  async get(id) { try { return await this.tx('readonly', s => s.get(id)); } catch (e) { return mem.get(id); } },
  async put(x) { mem.set(x.id, x); try { await this.tx('readwrite', s => s.put(x)); } catch (e) { toast('Could not save on this device (storage full or private mode). The song stays until you close the page.'); } },
  async del(id) { mem.delete(id); try { await this.tx('readwrite', s => s.delete(id)); } catch (e) {} },
};

/* ---------- demo song: Für Elise opening (Beethoven, public domain) ---------- */
function demoNotes() {
  const s = 0.19, N = [];
  const R = (i, m, d = 1) => N.push({ t: r3(i * s), d: r3(d * s * 0.95), m, v: 0.7, h: 'R' });
  const L = (i, m, d) => N.push({ t: r3(i * s), d: r3(d * s), m, v: 0.5, h: 'L' });
  const turn = i => [76, 75, 76, 71, 74, 72].forEach((m, k) => R(i + k, m));
  const lhA = i => { L(i, 45, 6); L(i + 1, 52, 5); L(i + 2, 57, 4); };
  const lhE = i => { L(i, 40, 6); L(i + 1, 52, 5); L(i + 2, 56, 4); };
  const after = (i, ms) => ms.forEach((m, k) => R(i + 3 + k, m));
  R(0, 76); R(1, 75);
  let i = 2;
  for (let pass = 0; pass < 2; pass++) {
    turn(i); i += 6;
    R(i, 69, 2); lhA(i); after(i, [60, 64, 69]); i += 6;
    R(i, 71, 2); lhE(i); after(i, [64, 68, 71]); i += 6;
    R(i, 72, 2); lhA(i); after(i, [64, 76, 75]); i += 6;
    turn(i); i += 6;
    R(i, 69, 2); lhA(i); after(i, [60, 64, 69]); i += 6;
    R(i, 71, 2); lhE(i); after(i, [64, 72, 71]); i += 6;
    if (pass === 0) { R(i, 69, 2); lhA(i); R(i + 4, 76); R(i + 5, 75); i += 6; }
    else { R(i, 69, 6); L(i, 45, 8); L(i + 1, 52, 7); L(i + 2, 57, 6); }
  }
  return N;
}
const DEMO = { id: 'demo', title: 'Für Elise (demo)', source: 'demo', video: null, notes: demoNotes(), raw: null, sens: 0.5, split: 60, created: 0 };

/* ---------- piano sound (Salamander grand samples) ---------- */
const SAMPLES = ['A0', 'C1', 'Ds1', 'Fs1', 'A1', 'C2', 'Ds2', 'Fs2', 'A2', 'C3', 'Ds3', 'Fs3', 'A3', 'C4', 'Ds4', 'Fs4', 'A4', 'C5', 'Ds5', 'Fs5', 'A5', 'C6', 'Ds6', 'Fs6', 'A6', 'C7', 'Ds7', 'Fs7', 'A7', 'C8'];
const sampleMidi = n => { const x = n.match(/^([A-Z]s?)(\d)$/); return { C: 0, Ds: 3, Fs: 6, A: 9 }[x[1]] + (+x[2] + 1) * 12; };
const piano = {
  ctx: null, bufs: [], ready: null, voices: new Set(),
  ensure() {
    if (!this.ctx) {
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12; comp.ratio.value = 3;
      this.out = this.ctx.createGain(); this.out.gain.value = 0.85;
      this.out.connect(comp); comp.connect(this.ctx.destination);
      this.ready = Promise.all(SAMPLES.map(async n => {
        const r = await fetch('samples/' + n + '.mp3');
        const ab = await r.arrayBuffer();
        const b = await new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej));
        this.bufs.push({ m: sampleMidi(n), b });
      })).then(() => this.bufs.sort((a, b) => a.m - b.m)).catch(() => toast('Piano sound could not load. Notes still show.'));
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    return this.ready;
  },
  play(m, when, dur, vel) {
    if (!this.bufs.length) return;
    let best = this.bufs[0];
    for (const s of this.bufs) if (Math.abs(s.m - m) < Math.abs(best.m - m)) best = s;
    const c = this.ctx, src = c.createBufferSource(), g = c.createGain();
    src.buffer = best.b;
    src.playbackRate.value = 2 ** ((m - best.m) / 12);
    const peak = 0.15 + 0.6 * clamp(vel, 0, 1);
    const end = when + Math.max(0.1, dur);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.005);
    g.gain.setTargetAtTime(0, end, 0.16);
    src.connect(g); g.connect(this.out);
    src.start(when); src.stop(end + 1.4);
    const v = { src, g }; this.voices.add(v);
    src.onended = () => this.voices.delete(v);
  },
  stopAll() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, 0.03); v.src.stop(t + 0.25); } catch (e) {}
    }
    this.voices.clear();
  },
};

/* ---------- YouTube ---------- */
let ytP = null;
function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!ytP) ytP = new Promise((res, rej) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev && prev(); res(); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytP = null; rej(new Error('Could not reach YouTube.')); };
    document.head.appendChild(s);
  });
  return ytP;
}
function parseYT(u) {
  u = (u || '').trim();
  const m = u.match(/(?:v=|\/v\/|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/);
  if (m) return m[1];
  return /^[\w-]{11}$/.test(u) ? u : null;
}

/* ---------- song state ---------- */
let song = DEMO, notes = [], dur = 0, maxD = 0, groups = [], sheetEv = [];
let lo = 48, hi = 83;
const firstIdx = t => { let a = 0, b = notes.length; while (a < b) { const c = (a + b) >> 1; if (notes[c].t < t) a = c + 1; else b = c; } return a; };

function prepare() {
  const split = song.split || 60;
  notes = song.notes.map(n => ({ ...n, H: n.h || (n.m >= split ? 'R' : 'L') })).sort((a, b) => a.t - b.t || a.m - b.m);
  dur = notes.reduce((a, n) => Math.max(a, n.t + n.d), 0);
  maxD = notes.reduce((a, n) => Math.max(a, n.d), 0);
  let a = 108, b = 21;
  for (const n of notes) { a = Math.min(a, n.m); b = Math.max(b, n.m); }
  if (!notes.length) { a = 48; b = 83; }
  a -= a % 12; b += 11 - (b % 12);
  while (b - a + 1 < 36 && (a > 21 || b < 108)) { if (a > 21) a -= 12; if (b - a + 1 < 36 && b < 108) b += 12; }
  lo = Math.max(21, a); hi = Math.min(108, b);
  layout();
  buildGroups();
  if (stepMode) { stepIdx = clamp(stepIdx, 0, Math.max(0, groups.length - 1)); showStep(false); }
  renderSheet();
  $('#tEnd').textContent = fmt(dur);
  const fixed = song.notes.length && song.notes.every(n => n.h);
  $('#split').disabled = fixed;
  $('#splitNote').textContent = fixed ? 'This song already says which hand plays each note.' : 'Notes from this key up are right hand.';
  lastHud = { R: [], L: [] }; prevActive = new Set();
}
function buildGroups() {
  groups = []; let cur = null;
  for (const n of notes) {
    if (S.hands !== 'both' && n.H !== S.hands) continue;
    if (!cur || n.t - cur.t > 0.045) { cur = { t: n.t, notes: [] }; groups.push(cur); }
    cur.notes.push(n);
  }
}

/* ---------- playback engine ---------- */
const P = { playing: false, pos: 0, speed: +S.speed || 1, clock: 'audio', ctxStart: 0, songStart: 0, sched: 0, vLast: -1, vWall: 0, vOut: 0, vTarget: null, cmdAt: 0, tok: 0, starting: false };
const dock = { p: null, ready: false, id: null };
const videoSound = () => song.video && (S.sound === 'video' || S.sound === 'both');
const synthOn = () => S.sound === 'piano' || S.sound === 'both' || (S.sound === 'video' && P.clock !== 'video');

function curTime() {
  if (!P.playing) return P.pos;
  if (P.clock === 'video' && dock.ready) {
    const now = performance.now(), vt = dock.p.getCurrentTime(), st = dock.p.getPlayerState();
    // right after a seek the player still reports the old time: hold the target until it catches up
    if (P.vTarget !== null) {
      if ((st === 1 && Math.abs(vt - song.video.start - P.vTarget) < 0.75) || now - P.cmdAt > 5000) { P.vTarget = null; P.vLast = -1; }
      else return P.vTarget;
    }
    if (vt !== P.vLast) { P.vLast = vt; P.vWall = now; }
    const extra = st === 1 ? Math.min(0.6, (now - P.vWall) / 1000 * P.speed) : 0;
    let t = vt + extra - song.video.start;
    if (t < P.vOut && P.vOut - t < 0.4) t = P.vOut;
    P.vOut = t;
    return t;
  }
  return P.songStart + (piano.ctx.currentTime - P.ctxStart) * P.speed;
}
function setPlayIcon() {
  const on = P.playing || P.starting;
  $('#playIcon').innerHTML = on ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4v16l13-8z"/>';
  $('#btnPlay').setAttribute('aria-label', on ? 'Pause' : 'Play');
}
function startClock() {
  P.playing = true; P.starting = false;
  P.ctxStart = piano.ctx.currentTime + 0.06; P.songStart = P.pos;
  P.sched = firstIdx(P.pos);
  setPlayIcon();
}
function play() {
  if (!notes.length || P.playing || P.starting) return;
  if (stepMode) setStep(false);
  piano.ensure();
  $('#rotateHint').hidden = true;
  if (P.pos >= dur - 0.05) P.pos = 0;
  P.clock = 'audio';
  if (videoSound()) {
    if (dock.ready) {
      const target = Math.max(0, song.video.start + P.pos);
      P.cmdAt = performance.now();
      dock.p.seekTo(target, true);
      dock.p.setPlaybackRate(P.speed);
      dock.p.playVideo();
      P.clock = 'video'; P.vLast = -1; P.pos = target - song.video.start; P.vOut = P.pos; P.vTarget = P.pos;
    } else toast('The video is still loading, so you will hear the piano sound for now.');
  }
  // first play: wait for the piano samples so the opening notes aren't silent
  if (P.clock === 'audio' && S.sound !== 'mute' && !piano.bufs.length) {
    P.starting = true; setPlayIcon();
    const tok = ++P.tok;
    piano.ready.then(() => { if (tok === P.tok && P.starting) startClock(); });
    return;
  }
  startClock();
}
function pause() {
  if (P.playing) P.pos = clamp(curTime(), 0, dur);
  P.playing = false; P.starting = false; P.tok++;
  piano.stopAll();
  if (dock.ready && [1, 3].includes(dock.p.getPlayerState())) { P.cmdAt = performance.now(); dock.p.pauseVideo(); }
  setPlayIcon();
}
// The small video can also be tapped directly: follow it.
function onDockState(e) {
  if (!videoSound() || stepMode) return;
  const mine = performance.now() - P.cmdAt < 1200;
  if (e.data === 1 && !P.playing && !P.starting && !mine) {
    piano.ensure();
    P.clock = 'video'; P.vTarget = null; P.vLast = -1;
    P.pos = clamp(dock.p.getCurrentTime() - song.video.start, 0, dur); P.vOut = P.pos;
    startClock();
  } else if (e.data === 2 && P.playing && P.clock === 'video' && !mine) {
    P.pos = clamp(curTime(), 0, dur); P.playing = false; piano.stopAll(); setPlayIcon();
  } else if (e.data === 0 && P.playing && P.clock === 'video') pause();
}
function seek(t) {
  const was = P.playing;
  if (was) pause();
  P.pos = clamp(t, 0, dur);
  prevActive = new Set();
  if (was) play();
}
function setSpeed(v) {
  const was = P.playing;
  if (was) pause();
  P.speed = S.speed = v; saveS();
  if (dock.ready) dock.p.setPlaybackRate(v);
  if (was) play();
}
function schedule() {
  if (!P.playing) return;
  const t = curTime();
  if (t >= dur + 0.5 || (P.clock === 'video' && dock.ready && P.vTarget === null && dock.p.getPlayerState() === 0)) {
    if (S.loop) { seek(0); return; }
    pause(); P.pos = dur; return;
  }
  if (!synthOn() || S.sound === 'mute') { P.sched = Math.max(P.sched, firstIdx(t)); return; }
  const horizon = t + 0.3 * P.speed, c = piano.ctx;
  while (P.sched < notes.length && notes[P.sched].t < horizon) {
    const n = notes[P.sched++];
    if (n.t < t - 0.06) continue;
    if (S.hands !== 'both' && n.H !== S.hands) continue;
    const when = P.clock === 'audio' ? P.ctxStart + (n.t - P.songStart) / P.speed : c.currentTime + (n.t - t) / P.speed;
    piano.play(n.m, Math.max(when, c.currentTime), n.d / P.speed, n.v);
  }
}
setInterval(schedule, 40);

async function setupDock() {
  const box = $('#vidDock');
  const use = videoSound();
  box.hidden = !use;
  if (!use) { if (dock.ready && dock.p.getPlayerState() === 1) dock.p.pauseVideo(); return; }
  try { await loadYT(); } catch (e) { toast(e.message); return; }
  const id = song.video.id;
  if (!dock.p) {
    dock.p = new YT.Player('dockYT', {
      videoId: id, playerVars: { playsinline: 1, rel: 0, controls: 0, disablekb: 1, modestbranding: 1 },
      events: {
        onReady: () => { dock.ready = true; dock.id = id; if (song.video && song.video.id !== id) { dock.p.cueVideoById(song.video.id); dock.id = song.video.id; } },
        onStateChange: onDockState,
        onError: () => toast('This video can\'t play inside Keyglow. Switch Sound to Piano.'),
      },
    });
  } else if (dock.ready && dock.id !== id) { dock.p.cueVideoById(id); dock.id = id; }
}

/* ---------- canvas: falling notes + keyboard ---------- */
const cv = $('#cv'), cx = cv.getContext('2d'), stageEl = $('#stage');
let W = 0, H = 0, DPR = 1, ww = 10, kbH = 100;
const KX = [], KW = [];
const COL = { R: { main: '#46e0ff', dark: '#1aa8d8', ink: '#04161e', rgb: '70,224,255' }, L: { main: '#ff8f5a', dark: '#e45f27', ink: '#2a0f02', rgb: '255,143,90' } };
function layout() {
  let nWhite = 0;
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) nWhite++;
  ww = W / Math.max(1, nWhite);
  const bw = ww * 0.62;
  let wi = 0;
  for (let m = lo; m <= hi; m++) {
    if (isBlack(m)) { KX[m] = wi * ww - bw / 2; KW[m] = bw; }
    else { KX[m] = wi * ww; KW[m] = ww; wi++; }
  }
  kbH = clamp(Math.min(H * 0.24, ww * 6.2), 60, 180);
  stageEl.style.setProperty('--kb', kbH + 'px');
}
new ResizeObserver(() => {
  const w = stageEl.clientWidth, h = stageEl.clientHeight;
  if (!w || !h) return;
  W = w; H = h; DPR = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
  layout();
}).observe(stageEl);

function rr(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
}

let parts = [], prevActive = new Set(), lastHud = { R: [], L: [] }, lastFrame = performance.now();
function activeAt(t) {
  const list = [];
  if (stepMode) return groups[stepIdx] ? groups[stepIdx].notes.slice() : list;
  for (let i = firstIdx(t - maxD - 0.05); i < notes.length; i++) {
    const n = notes[i];
    if (n.t > t) break;
    if (t < n.t + n.d && (S.hands === 'both' || n.H === S.hands)) list.push(n);
  }
  return list;
}
function burst(n, y) {
  if (reduceMotion || n.m < lo || n.m > hi) return;
  const x = KX[n.m] + KW[n.m] / 2;
  for (let i = 0; i < 9; i++) parts.push({ x, y, vx: (Math.random() - 0.5) * 90, vy: -70 - Math.random() * 160, life: 1, c: COL[n.H].rgb, r: 1 + Math.random() * 2 });
  if (parts.length > 500) parts.splice(0, parts.length - 500);
}
function updateHud(list) {
  const fresh = list.filter(n => !prevActive.has(n));
  for (const h of ['R', 'L']) {
    if (stepMode || fresh.some(n => n.H === h)) lastHud[h] = list.filter(n => n.H === h).map(n => n.m).sort((a, b) => b - a);
  }
  const txt = h => lastHud[h].map(m => nm(m, S.names)).join(' ');
  const html = S.names === 'off' ? '' :
    (lastHud.R.length ? `<div class="now"><small>Right</small><span class="r">${esc(txt('R'))}</span></div>` : '') +
    (lastHud.L.length ? `<div class="now"><small>Left</small><span class="l">${esc(txt('L'))}</span></div>` : '');
  const hud = $('#hud');
  if (hud.innerHTML !== html) hud.innerHTML = html;
}

function draw(t, list) {
  const g = cx, now = performance.now(), dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  g.clearRect(0, 0, W, H);
  const hitY = H - kbH, look = 2.4, pps = hitY / look;
  // octave guides
  g.lineWidth = 1;
  for (let m = lo; m <= hi; m++) {
    const pc = m % 12;
    if (pc !== 0 && pc !== 5) continue;
    g.strokeStyle = pc === 0 ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.035)';
    const x = Math.round(KX[m]) + 0.5;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, hitY); g.stroke();
  }
  // falling bars
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const act = new Set(list);
  for (let i = firstIdx(t - maxD - 0.1); i < notes.length; i++) {
    const n = notes[i];
    if (n.t > t + look) break;
    if (n.t + n.d < t - 0.03 || n.m < lo || n.m > hi) continue;
    const yb = hitY - (n.t - t) * pps, yt = hitY - (n.t + n.d - t) * pps;
    const y1 = Math.min(yb, hitY), y0 = Math.max(yt, -20);
    if (y1 - y0 < 1) continue;
    const blk = isBlack(n.m), w = blk ? KW[n.m] - 2 : ww * 0.82, x = blk ? KX[n.m] + 1 : KX[n.m] + ww * 0.09;
    const col = COL[n.H], dim = S.hands !== 'both' && n.H !== S.hands;
    g.globalAlpha = dim ? 0.22 : 1;
    if (act.has(n) && !dim) { g.shadowColor = col.main; g.shadowBlur = 18; }
    g.fillStyle = blk ? col.dark : col.main;
    rr(g, x, y0, w, y1 - y0, Math.min(7, w / 2.5)); g.fill();
    g.shadowBlur = 0;
    if (act.has(n) && !dim) { g.fillStyle = 'rgba(255,255,255,.35)'; g.fill(); }
    const txt = nm(n.m, S.names);
    if (txt && y1 - y0 > 15 && w >= 9 && !dim) {
      const fs = clamp(w * (txt.length > 2 ? 0.36 : 0.54), 8, 17);
      g.font = `700 ${fs}px Outfit, system-ui, sans-serif`;
      g.fillStyle = col.ink;
      g.fillText(txt, x + w / 2, Math.max(y0 + fs * 0.75, y1 - fs * 0.85));
    }
  }
  g.globalAlpha = 1;
  // felt strip + hit line
  g.fillStyle = 'rgba(70,224,255,.28)'; g.fillRect(0, hitY - 2, W, 2);
  g.fillStyle = '#5c1530'; g.fillRect(0, hitY, W, 4);
  const lit = new Map(); for (const n of list) if (!lit.has(n.m) || n.H === 'R') lit.set(n.m, n.H);
  const ky = hitY + 4, kh = kbH - 4, bh = kh * 0.62;
  // white keys
  for (let m = lo; m <= hi; m++) {
    if (isBlack(m)) continue;
    const a = lit.get(m), x = KX[m];
    g.fillStyle = a ? COL[a].main : '#f4f2ec';
    rr(g, x + 0.5, ky - 6, ww - 1, kh + 6, Math.min(5, ww / 5)); g.fill();
    if (!a) { g.fillStyle = 'rgba(0,0,0,.07)'; g.fillRect(x + 0.5, ky + kh - 7, ww - 1, 7); }
    if (S.names !== 'off' && ww >= 11) {
      const txt = nm(m, S.names), fs = clamp(ww * (txt.length > 2 ? 0.3 : 0.42), 7, 15);
      g.font = `${a ? 800 : 600} ${fs}px Outfit, system-ui, sans-serif`;
      g.fillStyle = a ? COL[a].ink : '#868aa3';
      g.fillText(txt, x + ww / 2, ky + kh - fs * 0.95);
    }
    if (m === 60) { g.fillStyle = a ? COL[a].ink : '#c9c6bd'; g.beginPath(); g.arc(x + ww / 2, ky + kh - (ww >= 11 ? clamp(ww * 0.42, 7, 15) * 2.3 : 8), Math.max(2, ww * 0.08), 0, 7); g.fill(); }
  }
  // black keys
  for (let m = lo; m <= hi; m++) {
    if (!isBlack(m)) continue;
    const a = lit.get(m), x = KX[m], w = KW[m];
    g.fillStyle = a ? COL[a].dark : '#17181f';
    rr(g, x, ky - 6, w, bh + 6, Math.min(3, w / 4)); g.fill();
    if (!a) { g.fillStyle = 'rgba(255,255,255,.1)'; g.fillRect(x + w * 0.18, ky + bh - 8, w * 0.64, 3); }
    else if (S.names !== 'off' && w >= 9) {
      const txt = nm(m, S.names), fs = clamp(w * (txt.length > 2 ? 0.34 : 0.48), 7, 13);
      g.font = `800 ${fs}px Outfit, system-ui, sans-serif`; g.fillStyle = '#fff';
      g.fillText(txt, x + w / 2, ky + bh - fs);
    }
  }
  // glow + sparks
  g.globalCompositeOperation = 'lighter';
  for (const [m, h] of lit) {
    if (m < lo || m > hi) continue;
    const x = KX[m] + KW[m] / 2, rad = Math.max(ww * 1.7, 34);
    const gr = g.createRadialGradient(x, hitY, 0, x, hitY, rad);
    gr.addColorStop(0, `rgba(${COL[h].rgb},.55)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - rad, hitY - rad, rad * 2, rad);
  }
  for (const p of parts) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 120 * dt; p.life -= dt * 1.5;
    if (p.life <= 0) continue;
    g.fillStyle = `rgba(${p.c},${p.life.toFixed(2)})`;
    g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fill();
  }
  parts = parts.filter(p => p.life > 0);
  g.globalCompositeOperation = 'source-over';
}

/* ---------- main loop ---------- */
let view = 'stage', scrubbing = false, lastShown = -1;
function frame() {
  requestAnimationFrame(frame);
  schedule();
  const t = stepMode && groups[stepIdx] ? groups[stepIdx].t : curTime();
  if (!scrubbing && dur > 0) {
    $('#scrub').value = String(Math.round(clamp(t / dur, 0, 1) * 1000));
    const s = Math.floor(t); if (s !== lastShown) { lastShown = s; $('#tNow').textContent = fmt(t); }
  }
  if (view === 'stage' && W) {
    const list = activeAt(t);
    if (!stepMode) for (const n of list) if (!prevActive.has(n)) burst(n, H - kbH);
    updateHud(list);
    draw(t, list);
    prevActive = new Set(list);
  } else if (view === 'sheet') sheetCursor(t);
}
requestAnimationFrame(frame);

/* ---------- step by step ---------- */
let stepMode = false, stepIdx = 0;
function setStep(on) {
  if (on && P.playing) pause();
  stepMode = on;
  $('#btnStep').setAttribute('aria-pressed', String(on));
  $('#stepCard').hidden = !on;
  $('#hint').textContent = on ? 'Space or → = next note · ← = back' : 'Space = play/pause · ← → = skip';
  if (on) {
    buildGroups();
    stepIdx = Math.max(0, groups.findIndex(g => g.t >= P.pos - 0.01));
    if (stepIdx < 0 || !groups.length) stepIdx = 0;
    showStep(false);
  } else if (groups[stepIdx]) P.pos = groups[stepIdx].t;
  prevActive = new Set();
}
function speak(g) {
  if (!S.say || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const words = g.notes.slice().sort((a, b) => b.m - a.m).map(n => (S.names === 'solfege' ? SAYS : SAY)[n.m % 12]);
  const u = new SpeechSynthesisUtterance(words.join(', '));
  u.rate = 1.05; speechSynthesis.speak(u);
}
function playGroup(g) {
  if (S.sound === 'mute') return;
  piano.ensure().then(() => { const t0 = piano.ctx.currentTime + 0.02; g.notes.forEach(n => piano.play(n.m, t0, Math.min(n.d, 1.6), n.v)); });
}
function showStep(sound = true) {
  const g = groups[stepIdx];
  $('#stepCount').textContent = groups.length ? `${stepIdx + 1} / ${groups.length}` : '0 / 0';
  if (!g) return;
  P.pos = g.t;
  if (sound) { piano.stopAll(); playGroup(g); speak(g); }
}
function stepBy(d) {
  if (!stepMode) setStep(true);
  stepIdx = clamp(stepIdx + d, 0, Math.max(0, groups.length - 1));
  showStep(true);
}

/* ---------- note sheet ---------- */
let sheetOn = -1;
function chip(m) {
  const mode = S.names === 'solfege' ? 'solfege' : 'letter';
  return `<span>${nm(m, mode)}<sub>${oct(m)}</sub></span>`;
}
function renderSheet() {
  sheetEv = []; let cur = null;
  for (const n of notes) {
    if (!cur || n.t - cur.t > 0.06) { cur = { t: n.t, R: [], L: [] }; sheetEv.push(cur); }
    if (!cur[n.H].includes(n.m)) cur[n.H].push(n.m);
  }
  let html = `<div class="sheet-head"><h2>${esc(song.title)}</h2><div class="legend"><span><b style="background:var(--rh)"></b>Right hand (top row)</span><span><b style="background:var(--lh)"></b>Left hand (bottom row)</span></div></div>
  <p class="lane-key">Read left to right. Names stacked in one column are played together; the small number says which C-to-B group of keys (4 = the group starting at middle C). Tap any column to hear it.</p><div class="flow">`;
  let prev = null, nextMark = 15;
  sheetEv.forEach((e, i) => {
    if (e.t >= nextMark) { while (e.t >= nextMark) nextMark += 15; html += `<div class="mark">${fmt(nextMark - 15)}</div>`; }
    else if (prev && e.t - prev.t > 0.7) html += '<span class="gap" aria-hidden="true"></span>';
    html += `<button class="ev" data-i="${i}" aria-label="At ${fmt(e.t)}"><div class="r">${e.R.sort((a, b) => b - a).map(chip).join('')}</div><div class="l">${e.L.sort((a, b) => b - a).map(chip).join('')}</div></button>`;
    prev = e;
  });
  html += sheetEv.length ? '</div>' : '</div><p class="empty">No notes in this song yet.</p>';
  $('#sheet').innerHTML = html;
  sheetOn = -1;
}
function sheetCursor(t) {
  let a = 0, b = sheetEv.length;
  while (a < b) { const c = (a + b) >> 1; if (sheetEv[c].t <= t + 0.02) a = c + 1; else b = c; }
  const i = a - 1;
  if (i === sheetOn) return;
  const box = $('#sheet');
  const old = box.querySelector('.ev.on'); if (old) old.classList.remove('on');
  sheetOn = i;
  const el = i >= 0 && box.querySelector(`.ev[data-i="${i}"]`);
  if (el) {
    el.classList.add('on');
    const r = el.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (r.top < br.top || r.bottom > br.bottom) box.scrollTo({ top: box.scrollTop + r.top - br.top - br.height / 3, behavior: reduceMotion ? 'auto' : 'smooth' });
  }
}
$('#sheet').addEventListener('click', e => {
  const b = e.target.closest('.ev'); if (!b) return;
  const ev = sheetEv[+b.dataset.i]; if (!ev) return;
  if (P.playing) { seek(ev.t); return; }
  if (stepMode) { const k = groups.findIndex(g => g.t >= ev.t - 0.05); if (k >= 0) { stepIdx = k; showStep(true); } return; }
  P.pos = ev.t;
  playGroup({ notes: notes.filter(n => Math.abs(n.t - ev.t) <= 0.065) });
});

/* ---------- views ---------- */
function setView(v) {
  view = v;
  for (const id of ['stage', 'sheet', 'newView']) $('#' + id).hidden = id !== v;
  document.querySelectorAll('.tabs [data-view]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.view === v)));
  $('.barwrap').hidden = v === 'newView';
  if (v !== 'newView' && !rec.active && cap.ready && cap.p.getPlayerState() === 1) cap.p.pauseVideo();
  $('#more').hidden = true;
  if (v === 'sheet') sheetOn = -1;
}
document.querySelectorAll('.tabs [data-view]').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));

/* ---------- load a song ---------- */
function loadSong(s) {
  pause();
  if (stepMode) setStep(false);
  song = s; P.pos = 0;
  S.lastId = s.id; saveS();
  $('#songTitle').value = s.title;
  $('#sens').value = s.sens ?? 0.5;
  $('#sens').disabled = !s.raw;
  $('#sensNote').textContent = s.raw ? 'Left = fewer, cleaner notes. Right = catches quieter notes.' : 'Only for songs made from audio.';
  $('#split').value = s.split || 60; $('#splitName').textContent = nm(s.split || 60, 'octave');
  const sel = $('#sound');
  for (const o of sel.options) if (o.value === 'video' || o.value === 'both') o.disabled = !s.video;
  if (!s.video && (S.sound === 'video' || S.sound === 'both')) S.sound = 'piano';
  sel.value = S.sound;
  prepare();
  setupDock();
}

/* ---------- note detection post-processing ---------- */
function toNotes(raw, sens) {
  const { F, O, n } = raw, fr = new Array(n), on = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = new Array(88), b = new Array(88), k = i * 88;
    for (let j = 0; j < 88; j++) { a[j] = F[k + j] / 255; b[j] = O[k + j] / 255; }
    fr[i] = a; on[i] = b;
  }
  // slider middle (0.5) = strict-but-not-deaf; tuned on rendered piano audio
  const onset = sens < 0.5 ? 0.8 - 0.3 * sens : 0.65 - 0.54 * (sens - 0.5);
  const frameT = sens < 0.5 ? 0.5 - 0.24 * sens : 0.38 - 0.32 * (sens - 0.5);
  const minLen = Math.round(9 - 5 * sens);
  const ev = noteFramesToTime(outputToNotesPoly(fr, on, onset, frameT, minLen, true, null, null, false, 11));
  const ns = ev.map(e => ({ t: r3(Math.max(0, e.startTimeSeconds)), d: r3(Math.max(0.06, e.durationSeconds)), m: e.pitchMidi, a: e.amplitude }))
    .sort((a, b) => a.t - b.t || a.m - b.m);
  // drop ghosts: same key re-struck within 0.12 s, or a much weaker overtone (octave / 12th) of a note starting with it
  const keep = ns.filter((n, i) => {
    for (let j = i - 1; j >= 0 && n.t - ns[j].t < 0.12; j--) if (ns[j].m === n.m) return false;
    for (let j = i - 1; j >= 0 && n.t - ns[j].t < 0.06; j--) { const k = n.m - ns[j].m; if ((k === 12 || k === 19 || k === 24) && n.a < ns[j].a * 0.55) return false; }
    for (let j = i + 1; j < ns.length && ns[j].t - n.t < 0.06; j++) { const k = n.m - ns[j].m; if ((k === 12 || k === 19 || k === 24) && n.a < ns[j].a * 0.55) return false; }
    return true;
  });
  const top = keep.reduce((a, n) => Math.max(a, n.a), 0.01);
  return keep.map(n => ({ t: n.t, d: n.d, m: n.m, v: Math.round(clamp(0.25 + 0.75 * n.a / top, 0.2, 1) * 100) / 100 }));
}

/* ---------- new song: capture / upload / MIDI ---------- */
const cap = { p: null, ready: false, id: null, title: '' };
const rec = { active: false };
const MAXSEC = 600;
let working = false;
const isBusy = () => { if (rec.active || working) { toast('Keyglow is still working on the current song. Wait for it or press Cancel.'); return true; } return false; };
const busy = $('#busy');
function showBusy(html) { busy.hidden = false; busy.innerHTML = html; busy.scrollIntoView({ block: 'center' }); }
function busyError(msg) { showBusy(`<p class="err" style="margin:0">${esc(msg)}</p>`); }
function capTitle() { try { const d = cap.p.getVideoData(); if (d && d.title) cap.title = d.title; } catch (e) {} }

$('#urlForm').addEventListener('submit', async e => {
  e.preventDefault();
  const id = parseYT($('#url').value);
  if (!id) { busyError('That doesn\'t look like a YouTube link. Copy it from the Share button on YouTube and paste it here.'); return; }
  busy.hidden = true;
  try { await loadYT(); } catch (err) { busyError(err.message + ' Check your internet connection.'); return; }
  cap.id = id; cap.title = '';
  if (cap.p && cap.ready) { cap.p.cueVideoById(id); return; }
  if (cap.p) return;
  cap.p = new YT.Player('capYT', {
    videoId: id, playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
    events: {
      onReady: () => { cap.ready = true; if (cap.p.getVideoData().video_id !== cap.id) cap.p.cueVideoById(cap.id); capTitle(); },
      onStateChange: ev => {
        capTitle();
        if (ev.data === 1 && rec.active && !rec.video && rec.kind !== 'file') {
          rec.video = { id: cap.id, start: r3(cap.p.getCurrentTime() - (rec.ac.currentTime - rec.t0)) };
        }
        if (ev.data === 0 && rec.active) finishRecording();
      },
      onError: () => busyError('This video won\'t play inside Keyglow (its owner blocked it). Open it on YouTube instead, then use "Capture the video\'s sound" and pick the YouTube tab, or use the microphone.'),
    },
  });
});

async function startCapture(kind) {
  if (isBusy()) return;
  let stream;
  try {
    if (kind === 'tab') {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) throw new Error('This browser can\'t capture sound. Use Chrome or Edge on a computer, or the microphone.');
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        preferCurrentTab: true, selfBrowserSurface: 'include', systemAudio: 'include', surfaceSwitching: 'exclude',
      });
      if (!stream.getAudioTracks().length) {
        stream.getTracks().forEach(t => t.stop());
        throw new Error('No sound was shared. Try again: pick "This tab" (or the YouTube tab) and make sure "Share tab audio" is switched on. Safari and Firefox can\'t share tab sound, so use Chrome/Edge or the microphone.');
      }
    } else {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('This browser can\'t use the microphone. Try uploading a file instead.');
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    }
  } catch (e) {
    busyError(e.name === 'NotAllowedError' ? 'Keyglow wasn\'t allowed to listen. Allow it when your browser asks (or in the site settings) and try again.' : (e.message || 'Could not start listening.'));
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  const audioOnly = new MediaStream(stream.getAudioTracks());
  let ac, src;
  try { ac = new AC({ sampleRate: 22050 }); src = ac.createMediaStreamSource(audioOnly); }
  catch (e) { try { ac && ac.close(); } catch (x) {} ac = new AC(); src = ac.createMediaStreamSource(audioOnly); }
  if (ac.state !== 'running') ac.resume().catch(() => {});
  const proc = ac.createScriptProcessor(4096, 1, 1), mute = ac.createGain();
  mute.gain.value = 0;
  src.connect(proc); proc.connect(mute); mute.connect(ac.destination);
  Object.assign(rec, { active: true, kind, ac, stream, proc, chunks: [], len: 0, sr: ac.sampleRate, level: 0, peak: 0, video: null, t0: ac.currentTime });
  proc.onaudioprocess = e => {
    if (!rec.active) return;
    const d = e.inputBuffer.getChannelData(0);
    rec.chunks.push(new Float32Array(d)); rec.len += d.length;
    let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] * d[i];
    rec.level = Math.sqrt(s / (d.length / 4)); rec.peak = Math.max(rec.peak, rec.level);
    if (rec.len / rec.sr > MAXSEC) finishRecording();
  };
  stream.getTracks().forEach(t => (t.onended = () => { if (rec.active) finishRecording(); }));
  showBusy(`<div class="busy"><div class="rec-row"><span class="dot" aria-hidden="true"></span><span class="big" id="recTime">0:00</span><div class="meter" aria-label="Sound level"><i id="recLvl"></i></div></div>
    <p class="msg" id="recMsg" style="margin:0">${kind === 'tab' ? 'Listening to the video. If it doesn\'t start by itself, press play on it. Keyglow stops when the video ends.' : 'Listening through the microphone. Play the video out loud near your device (press play on it if it doesn\'t start).'}</p>
    <div class="rec-row"><button class="btn primary" id="recStop">Stop and make notes</button><button class="btn ghost" id="recCancel">Cancel</button></div></div>`);
  $('#recStop').onclick = () => finishRecording();
  $('#recCancel').onclick = () => finishRecording(true);
  if (cap.ready && cap.id) {
    try {
      const st = cap.p.getPlayerState();
      if (st === 1) rec.video = { id: cap.id, start: r3(cap.p.getCurrentTime()) };
      else { if (st === 0) cap.p.seekTo(0, true); cap.p.playVideo(); }
    } catch (e) {}
  }
  rec.timer = setInterval(() => {
    const secs = rec.len / rec.sr;
    const tEl = $('#recTime'), lEl = $('#recLvl'), mEl = $('#recMsg');
    if (tEl) tEl.textContent = fmt(secs);
    if (lEl) lEl.style.width = Math.min(100, rec.level * 500) + '%';
    if (mEl && secs > 6 && rec.peak < 0.004) mEl.innerHTML = '<span class="err">No sound is coming in yet.</span> Is the video playing' + (kind === 'tab' ? ' and was "Share tab audio" switched on?' : ' and loud enough?');
  }, 200);
}

function cleanupRec() {
  rec.active = false;
  clearInterval(rec.timer);
  try { rec.proc.disconnect(); } catch (e) {}
  try { rec.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
  try { rec.ac.close(); } catch (e) {}
  try { if (cap.ready && cap.p.getPlayerState() === 1) cap.p.pauseVideo(); } catch (e) {}
}
async function finishRecording(cancel = false) {
  if (!rec.active) return;
  cleanupRec();
  if (cancel) { busy.hidden = true; return; }
  const secs = rec.len / rec.sr;
  if (secs < 2) { busyError('That was too short. Let the music play for a few seconds before stopping.'); return; }
  const all = new Float32Array(rec.len); let o = 0;
  for (const c of rec.chunks) { all.set(c, o); o += c.length; }
  rec.chunks = [];
  let audio = all;
  if (rec.sr !== 22050) {
    const buf = new AudioBuffer({ length: all.length, sampleRate: rec.sr, numberOfChannels: 1 });
    buf.copyToChannel(all, 0);
    audio = await resample(buf);
  }
  capTitle();
  transcribe(audio, { title: cap.title || (rec.kind === 'tab' ? 'Captured song' : 'Microphone song'), source: rec.video ? 'youtube' : rec.kind, video: rec.video });
}
async function resample(buf) {
  const len = Math.ceil(buf.duration * 22050);
  const OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const oc = new OC(1, len, 22050);
  const s = oc.createBufferSource(); s.buffer = buf; s.connect(oc.destination); s.start();
  return (await oc.startRendering()).getChannelData(0);
}

async function transcribe(audio, meta) {
  working = true;
  try { await transcribeInner(audio, meta); } finally { working = false; }
}
async function transcribeInner(audio, meta) {
  let peak = 0; for (let i = 0; i < audio.length; i++) { const v = Math.abs(audio[i]); if (v > peak) peak = v; }
  if (peak < 0.002) { busyError('The recording is silent, so there were no notes to find. Check the video was playing and try again.'); return; }
  const gain = Math.min(30, 0.9 / peak); for (let i = 0; i < audio.length; i++) audio[i] *= gain;
  showBusy(`<div class="busy"><b style="font-size:18px">Finding the notes in "${esc(meta.title)}"</b>
    <div class="rec-row"><div class="prog"><i id="pBar"></i></div><span id="pPct" class="time">0%</span></div>
    <p class="msg" id="pMsg" style="margin:0">Loading the note finder…</p>
    <p class="msg" style="margin:0;font-size:14px">About ${fmt(audio.length / 22050)} of music. Phones can take a minute; keep this screen open.</p></div>`);
  try {
    const { analyze } = await import('./transcribe.js');
    const raw = await analyze(audio, new URL('model/model.json', location.href).href, (p, msg) => {
      const b = $('#pBar'), pc = $('#pPct'), m = $('#pMsg');
      if (b) b.style.width = Math.round(p * 100) + '%';
      if (pc) pc.textContent = Math.round(p * 100) + '%';
      if (m && msg) m.textContent = msg;
    });
    const m = $('#pMsg'); if (m) m.textContent = 'Writing the notes…';
    await new Promise(r => setTimeout(r, 30));
    const ns = toNotes(raw, 0.5);
    if (!ns.length) { busyError('No piano notes were found. Make sure the sound is a piano and is loud enough, then try again.'); return; }
    const s = { id: 's' + Date.now().toString(36), title: meta.title, source: meta.source, video: meta.video || null, notes: ns, raw, sens: 0.5, split: 60, created: Date.now() };
    await DB.put(s);
    busy.hidden = true;
    loadSong(s);
    setView('stage');
    toast(`Done! Found ${ns.length} notes. Press play, or try Step by step.`);
  } catch (e) {
    console.error(e);
    busyError('Something went wrong while finding notes: ' + (e.message || e) + '. Try a shorter part of the song, or another browser.');
  }
}

$('#wTab').addEventListener('click', () => startCapture('tab'));
$('#wMic').addEventListener('click', () => startCapture('mic'));
$('#wFile').addEventListener('click', () => { if (!isBusy()) $('#fileIn').click(); });
$('#wMidi').addEventListener('click', () => { if (!isBusy()) $('#midiIn').click(); });
if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || /iPhone|iPad|Android/i.test(navigator.userAgent)) {
  $('#wTab').disabled = true;
  $('#wTab').querySelector('small').textContent = 'Needs Chrome or Edge on a computer. On a phone, use the microphone or upload a screen recording.';
}

$('#fileIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  showBusy('<p class="msg" style="margin:0">Opening the file…</p>');
  try {
    const AC = window.AudioContext || window.webkitAudioContext, ac = new AC();
    const ab = await f.arrayBuffer();
    const buf = await new Promise((res, rej) => ac.decodeAudioData(ab, res, rej));
    ac.close();
    let audio = await resample(buf);
    if (audio.length > MAXSEC * 22050) { audio = audio.slice(0, MAXSEC * 22050); toast('Only the first 10 minutes are used.'); }
    transcribe(audio, { title: f.name.replace(/\.[^.]+$/, ''), source: 'file', video: null });
  } catch (err) {
    busyError('That file couldn\'t be opened as sound. Try an MP3, M4A, WAV or MP4 file.');
  }
});

$('#midiIn').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const midi = new Midi(await f.arrayBuffer());
    const tracks = midi.tracks.filter(t => t.notes.length && t.channel !== 9);
    if (!tracks.length) throw new Error('empty');
    let hands = null;
    if (tracks.length >= 2) {
      const avg = t => t.notes.reduce((a, n) => a + n.midi, 0) / t.notes.length;
      const sorted = tracks.slice(0, 2).sort((a, b) => avg(b) - avg(a));
      hands = new Map([[sorted[0], 'R'], [sorted[1], 'L']]);
    }
    const ns = [];
    for (const t of tracks) for (const n of t.notes) {
      if (n.midi < 21 || n.midi > 108) continue;
      const x = { t: r3(n.time), d: r3(Math.max(0.05, n.duration)), m: n.midi, v: Math.round(clamp(n.velocity, 0.15, 1) * 100) / 100 };
      if (hands && hands.has(t)) x.h = hands.get(t);
      ns.push(x);
    }
    const first = Math.min(...ns.map(n => n.t));
    if (first > 1) ns.forEach(n => (n.t = r3(n.t - first + 0.5)));
    const s = { id: 's' + Date.now().toString(36), title: (midi.name || f.name.replace(/\.[^.]+$/, '')).trim() || 'MIDI song', source: 'midi', video: null, notes: ns, raw: null, sens: 0.5, split: 60, created: Date.now() };
    await DB.put(s);
    loadSong(s); setView('stage');
    toast(`Opened ${ns.length} notes from the MIDI file.`);
  } catch (err) {
    busyError('That doesn\'t look like a MIDI file with piano notes in it.');
  }
});

/* ---------- library ---------- */
async function openLib() {
  const list = (await DB.all()).sort((a, b) => b.created - a.created);
  const src = { youtube: 'YouTube', tab: 'Captured', mic: 'Microphone', file: 'File', midi: 'MIDI', demo: 'Demo' };
  const all = [...list, DEMO];
  const ul = $('#songList');
  ul.innerHTML = all.map(s => {
    const d = s.notes.reduce((a, n) => Math.max(a, n.t + n.d), 0);
    return `<li class="${s.id === song.id ? 'cur' : ''}"><button class="open" data-id="${esc(s.id)}"><b>${esc(s.title)}</b><small>${src[s.source] || 'Song'} · ${fmt(d)} · ${s.notes.length} notes</small></button>${s.id === 'demo' ? '' : `<button class="btn small ghost" data-del="${esc(s.id)}">Delete</button>`}</li>`;
  }).join('') + (list.length ? '' : '<li class="empty">Songs you make are saved here on this device.</li>');
  $('#libDlg').showModal();
}
$('#songList').addEventListener('click', async e => {
  const o = e.target.closest('[data-id]'), d = e.target.closest('[data-del]');
  if (o) {
    const s = o.dataset.id === 'demo' ? DEMO : await DB.get(o.dataset.id);
    if (s) { loadSong(s); setView('stage'); }
    $('#libDlg').close();
  } else if (d) {
    if (d.dataset.sure) {
      await DB.del(d.dataset.del);
      if (song.id === d.dataset.del) loadSong(DEMO);
      d.closest('li').remove();
    } else {
      d.dataset.sure = '1'; d.textContent = 'Sure? Tap again';
      setTimeout(() => { if (d.isConnected) { delete d.dataset.sure; d.textContent = 'Delete'; } }, 3000);
    }
  }
});
$('#btnLib').addEventListener('click', openLib);
$('#libClose').addEventListener('click', () => $('#libDlg').close());
$('#libDlg').addEventListener('click', e => { if (e.target === $('#libDlg')) $('#libDlg').close(); });
$('#btnNew').addEventListener('click', () => { pause(); setView('newView'); });

/* ---------- controls ---------- */
$('#btnPlay').addEventListener('click', () => (P.playing ? pause() : play()));
$('#btnRestart').addEventListener('click', () => { if (stepMode) { stepIdx = 0; showStep(true); } else seek(0); });
const scrub = $('#scrub');
scrub.addEventListener('input', () => {
  scrubbing = true;
  const t = (+scrub.value / 1000) * dur;
  $('#tNow').textContent = fmt(t);
  if (stepMode) { const k = groups.findIndex(g => g.t >= t - 0.01); stepIdx = k < 0 ? groups.length - 1 : k; showStep(false); }
  else if (!P.playing) P.pos = t;
});
scrub.addEventListener('change', () => { if (!stepMode) seek((+scrub.value / 1000) * dur); scrubbing = false; });
const bindSel = (id, key, fn) => { const el = $(id); el.value = String(S[key]); el.addEventListener('change', () => { S[key] = el.value; saveS(); fn && fn(el.value); el.blur(); }); };
bindSel('#speed', 'speed', v => setSpeed(+v));
bindSel('#hands', 'hands', () => { const t = stepMode && groups[stepIdx] ? groups[stepIdx].t : P.pos; buildGroups(); if (stepMode) { stepIdx = Math.max(0, groups.findIndex(g => g.t >= t - 0.01)); showStep(false); } lastHud = { R: [], L: [] }; });
bindSel('#names', 'names', () => renderSheet());
bindSel('#sound', 'sound', () => { const was = P.playing; if (was) pause(); setupDock(); if (was) play(); });
$('#btnStep').addEventListener('click', () => setStep(!stepMode));
$('#stepNext').addEventListener('click', () => stepBy(1));
$('#stepPrev').addEventListener('click', () => stepBy(-1));
cv.addEventListener('click', () => { if (stepMode) stepBy(1); else if (P.playing) pause(); else play(); });
$('#say').checked = S.say; $('#say').addEventListener('change', e => { S.say = e.target.checked; saveS(); });
$('#loop').checked = S.loop; $('#loop').addEventListener('change', e => { S.loop = e.target.checked; saveS(); });
$('#btnMore').addEventListener('click', e => { e.stopPropagation(); const m = $('#more'); m.hidden = !m.hidden; $('#btnMore').setAttribute('aria-expanded', String(!m.hidden)); });
document.addEventListener('click', e => { const m = $('#more'); if (!m.hidden && !m.contains(e.target) && e.target !== $('#btnMore')) { m.hidden = true; $('#btnMore').setAttribute('aria-expanded', 'false'); } });

let sensT;
$('#sens').addEventListener('input', e => {
  if (!song.raw) return;
  clearTimeout(sensT);
  sensT = setTimeout(() => {
    const was = P.playing; if (was) pause();
    song.sens = +e.target.value;
    song.notes = toNotes(song.raw, song.sens);
    prepare(); DB.put(song);
    toast(`${song.notes.length} notes`, 1500);
    if (was) play();
  }, 250);
});
let splitT;
$('#split').addEventListener('input', e => {
  song.split = +e.target.value;
  $('#splitName').textContent = nm(song.split, 'octave');
  clearTimeout(splitT);
  splitT = setTimeout(() => { prepare(); if (song.id !== 'demo') DB.put(song); }, 120);
});
$('#songTitle').addEventListener('change', e => {
  const v = e.target.value.trim(); if (!v) { e.target.value = song.title; return; }
  song.title = v; renderSheet();
  if (song.id !== 'demo') DB.put(song);
});
$('#songTitle').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });

$('#btnMidiOut').addEventListener('click', () => {
  const midi = new Midi(); midi.name = song.title;
  const tr = { R: midi.addTrack(), L: midi.addTrack() };
  tr.R.name = 'Right hand'; tr.L.name = 'Left hand';
  tr.L.channel = 1;
  for (const n of notes) tr[n.H].addNote({ midi: n.m, time: n.t, duration: n.d, velocity: n.v });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([midi.toArray()], { type: 'audio/midi' }));
  a.download = (song.title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'song') + '.mid';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('#btnPrint').addEventListener('click', () => { setView('sheet'); setTimeout(() => window.print(), 150); });

document.addEventListener('keydown', e => {
  const tg = e.target instanceof Element ? e.target : document.body;
  if (tg.closest('button') && (e.key === ' ' || e.key === 'Enter')) return; // the button clicks itself
  if (tg.closest('input:not([type=range]),select,textarea,dialog') || e.metaKey || e.ctrlKey || e.altKey || view === 'newView') return;
  if (e.key === ' ' || e.key === 'k') { e.preventDefault(); if (stepMode) stepBy(1); else (P.playing ? pause() : play()); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepMode ? stepBy(1) : seek(curTime() + 5); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stepMode ? stepBy(-1) : seek(curTime() - 5); }
  else if (e.key === 'Escape') $('#more').hidden = true;
});

document.addEventListener('pointerdown', () => piano.ensure(), { once: true, capture: true });

/* ---------- start ---------- */
(async () => {
  let s = DEMO;
  if (S.lastId && S.lastId !== 'demo') { const x = await DB.get(S.lastId).catch(() => null); if (x) s = x; }
  loadSong(s);
})();
window.__keyglow = { toNotes, P, S, curTime, get song() { return song; }, get notes() { return notes; }, get groups() { return groups; }, get stepIdx() { return stepIdx; }, get dock() { return dock; }, get piano() { return piano; }, get range() { return [lo, hi]; }, drawAt(t) { draw(t, activeAt(t)); } };
