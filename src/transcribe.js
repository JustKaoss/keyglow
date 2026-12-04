// Runs Spotify's Basic Pitch model in the browser (TensorFlow.js).
// Loaded lazily: only when a song is being turned into notes.
import * as tf from '@tensorflow/tfjs';

const SR = 22050, HOP = 256, FPS = Math.floor(SR / HOP);
const WIN = SR * 2 - HOP;          // samples per model window
const N_OVER = 30, HALF = 15;      // overlapping frames trimmed on each side
const OVERLAP = N_OVER * HOP;
const STEP = WIN - OVERLAP;

let modelPromise = null;
// Let the page breathe between windows. MessageChannel isn't throttled in background tabs
// the way setTimeout is, so switching tabs doesn't stall the work.
const yieldNow = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
function getModel(url) {
  if (!modelPromise) {
    modelPromise = (async () => {
      try { await tf.setBackend('webgl'); await tf.ready(); }
      catch (e) { await tf.setBackend('cpu'); await tf.ready(); }
      tf.enableProdMode();
      return tf.loadGraphModel(url);
    })();
    modelPromise.catch(() => { modelPromise = null; });
  }
  return modelPromise;
}

// audio: mono Float32Array at 22050 Hz.
// Returns note-probability frames and onset frames, 88 keys per frame, as Uint8 (0-255).
export async function analyze(audio, modelUrl, onProgress = () => {}) {
  onProgress(0, 'Loading the note finder…');
  const model = await getModel(modelUrl);
  const nOut = Math.floor(audio.length * (FPS / SR));
  const padded = new Float32Array(OVERLAP / 2 + audio.length);
  padded.set(audio, OVERLAP / 2);
  // Same windows as tf.signal.frame(padEnd=true), but cut one at a time on the CPU so
  // long songs never need one giant GPU tensor (phones have small texture limits).
  const nWin = Math.ceil(padded.length / STEP);
  const win = new Float32Array(WIN);
  const F = new Uint8Array(nOut * 88), O = new Uint8Array(nOut * 88);
  let done = 0;
  {
    for (let i = 0; i < nWin && done < nOut; i++) {
      onProgress(i / nWin, 'Listening for notes…');
      const start = i * STEP;
      win.fill(0);
      win.set(padded.subarray(start, Math.min(start + WIN, padded.length)));
      const [fr, on] = tf.tidy(() => {
        const out = model.execute(tf.tensor3d(win.slice(), [1, WIN, 1]), ['Identity_1', 'Identity_2']);
        return out.map(t => {
          const s = t.shape;
          return t.slice([0, HALF, 0], [-1, s[1] - 2 * HALF, -1]).reshape([-1, s[2]]);
        });
      });
      const rows = fr.shape[0];
      const fd = await fr.data(), od = await on.data();
      fr.dispose(); on.dispose();
      const take = Math.min(rows, nOut - done);
      for (let j = 0; j < take * 88; j++) {
        F[done * 88 + j] = Math.round(fd[j] * 255);
        O[done * 88 + j] = Math.round(od[j] * 255);
      }
      done += take;
      await yieldNow();
    }
  }
  onProgress(1, 'Done');
  return { F, O, n: done };
}
