# Keyglow

Turn piano videos into falling notes with every note named, plus a letter-name note sheet. No sheet-music reading needed.

- Note detection: Spotify's [Basic Pitch](https://github.com/spotify/basic-pitch-ts) model, run in the browser with TensorFlow.js (nothing is uploaded).
- Piano sound: Salamander Grand Piano samples (CC-BY 3.0, Alexander Holm) via the Tone.js audio repo.

Build: `npm install && ./build.sh` (bundles `src/` into `assets/`).
