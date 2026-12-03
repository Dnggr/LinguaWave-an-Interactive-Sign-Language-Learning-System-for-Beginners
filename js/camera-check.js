// Orientation camera check: camera on, enough light, a hand seen. Optional; never blocks Orientation completion.
// Loads only the camera + MediaPipe hand tracking (no sign models). Camera is stopped on finish, pagehide and tab hide.
import { startCamera, stopCamera, cameraErrorMessage } from './camera/cameraUtils.js';
import { initMediaPipe, processFrame, isModelReady } from './tracking/mediapipe.js';

const $ = (id) => document.getElementById(id);
const root = $('cam-check');
const video = $('cam-check-video');
const canvas = $('cam-check-canvas');
const startBtn = $('cam-check-start');
const statusEl = $('cam-check-status');

const CHECK_MS = 20000;
const HAND_FRAMES_NEEDED = 8;      // distinct detections, so one flicker doesn't pass
const DARK = 55, BRIGHT = 225;     // mean luma 0-255 on a 32x24 sample

let rafId = null, endTimer = null, running = false;
let handFrames = 0, lastFrame = null, lumaSamples = [];
const sample = Object.assign(document.createElement('canvas'), { width: 32, height: 24 });
const sampleCtx = sample.getContext('2d', { willReadFrequently: true });

function setItem(key, state, text) {
  const li = root.querySelector(`[data-check="${key}"]`);
  if (!li) return;
  li.dataset.state = state;
  li.querySelector('.cam-check__text').textContent = text;
}

function meanLuma() {
  sampleCtx.drawImage(video, 0, 0, sample.width, sample.height);
  const d = sampleCtx.getImageData(0, 0, sample.width, sample.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return sum / (d.length / 4);
}

function lightVerdict() {
  if (!lumaSamples.length) return null;
  const avg = lumaSamples.reduce((a, b) => a + b, 0) / lumaSamples.length;
  if (avg < DARK) return ['bad', 'Too dark. Face a window or turn on a light in front of you.'];
  if (avg > BRIGHT) return ['bad', 'Too bright. Move away from light behind or directly into the camera.'];
  return ['ok', 'Lighting looks good.'];
}

function loop() {
  if (!running) return;
  if (video.readyState >= 2) {
    lumaSamples.push(meanLuma());
    if (lumaSamples.length > 30) lumaSamples.shift();
    const [state, text] = lightVerdict();
    setItem('light', state === 'ok' ? 'ok' : 'warn', text);
    const frame = processFrame(video);
    if (frame !== lastFrame) {
      lastFrame = frame;
      if (frame.anyHandPresent) handFrames++;
      setItem('hand', handFrames >= HAND_FRAMES_NEEDED ? 'ok' : 'pending',
        handFrames >= HAND_FRAMES_NEEDED ? 'Hand tracked. You are ready to sign.' : 'Raise one hand so it is fully in view…');
      if (handFrames >= HAND_FRAMES_NEEDED && state === 'ok') { finish(); return; }
    }
  }
  rafId = requestAnimationFrame(loop);
}

function finish(abandoned = false) {
  if (!running) return;
  running = false;
  cancelAnimationFrame(rafId); rafId = null;
  clearTimeout(endTimer); endTimer = null;
  stopCamera(video);
  root.dataset.live = '';
  startBtn.disabled = false;
  startBtn.textContent = 'Check again';
  if (abandoned) { statusEl.textContent = 'Check stopped because you left the page.'; return; }
  const light = lightVerdict();
  const handOk = handFrames >= HAND_FRAMES_NEEDED;
  if (!handOk) setItem('hand', 'bad', 'No hand seen. Keep your whole hand inside the frame, about an arm\'s length away.');
  if (light && light[0] !== 'ok') setItem('light', 'bad', light[1]);
  statusEl.textContent = handOk && light?.[0] === 'ok'
    ? 'All set. Your camera is ready for practice.'
    : 'Fix the items above, then check again. You can still continue without a camera.';
}

async function start() {
  if (running) return;
  running = true; handFrames = 0; lastFrame = null; lumaSamples = [];
  startBtn.disabled = true; startBtn.textContent = 'Checking…';
  statusEl.textContent = '';
  setItem('camera', 'pending', 'Asking for camera access…');
  setItem('light', 'pending', 'Waiting for the camera…');
  setItem('hand', 'pending', 'Waiting for hand tracking…');
  try {
    await startCamera(video, canvas);
    if (!running) { stopCamera(video); return; }
    root.dataset.live = '1';
    setItem('camera', 'ok', 'Camera is on.');
    setItem('hand', 'pending', 'Loading hand tracking…');
    await initMediaPipe();
    if (!running) { stopCamera(video); return; }
    if (!isModelReady()) throw new Error('Hand tracking could not start. Refresh the page and try again.');
    setItem('hand', 'pending', 'Raise one hand so it is fully in view…');
    endTimer = setTimeout(() => finish(), CHECK_MS);
    rafId = requestAnimationFrame(loop);
  } catch (error) {
    console.warn('[camera-check] failed:', error);
    running = false;
    stopCamera(video);
    root.dataset.live = '';
    setItem('camera', 'bad', cameraErrorMessage(error));
    setItem('light', 'pending', 'Not checked.');
    setItem('hand', 'pending', 'Not checked.');
    statusEl.textContent = 'You can still continue without a camera and practice by watching.';
    startBtn.disabled = false; startBtn.textContent = 'Try again';
  }
}

if (root && video && canvas && startBtn) {
  startBtn.addEventListener('click', start);
  window.addEventListener('pagehide', () => finish(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish(true); });
}
