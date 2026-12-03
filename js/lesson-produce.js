// Optional, ungraded camera check inside a lesson's "Try it yourself" step (loaded on demand by lesson.js).
// Static, trained signs only (motion needs camera-practice's recording flow). Never records results or blocks Continue.
// Camera stops on success, timeout, Stop, slide change (root disconnected), pagehide and tab hide.
import { stopCamera, cameraErrorMessage } from './camera/cameraUtils.js';
import { bootVision } from './camera/vision-boot.js';
import { processFrame } from './tracking/mediapipe.js';
import { classifyGesture, getAllowedLabelsForSign } from './engine/classifier.js';
import { getDetectionType } from './engine/dictionary.js';
import { drawSkeleton, clearCanvas } from './engine/renderer.js';
import { loadTrainedLabelSets, getSignTrainingStatus } from './engine/training-status.js';

const HOLD_MS = 600;          // correct label held this long counts
const HOLD_GRACE_MS = 220;    // a single off frame doesn't reset the hold (same as Time Attack)
const CHECK_MS = 20000;

export async function canProduce(signId) {
  if (getDetectionType(signId) !== 'static') return false;
  const sets = await loadTrainedLabelSets();
  return getSignTrainingStatus(signId, sets).trained;
}

let active = null;   // one check per page; starting a new one stops the old

export function mountProduceCheck(root, signId, signTitle) {
  root.innerHTML = `
    <button type="button" class="btn btn--secondary lesson-produce__start">Check it with my camera (optional)</button>
    <div class="lesson-produce__panel" hidden>
      <div class="lesson-produce__view camera-viewport">
        <video playsinline muted></video>
        <canvas aria-hidden="true"></canvas>
      </div>
      <p class="lesson-produce__status" aria-live="polite"></p>
      <button type="button" class="btn btn--ghost btn--sm lesson-produce__stop">Stop camera</button>
    </div>
  `;
  const startBtn = root.querySelector('.lesson-produce__start');
  const panel = root.querySelector('.lesson-produce__panel');
  const video = root.querySelector('video');
  const canvas = root.querySelector('canvas');
  const statusEl = root.querySelector('.lesson-produce__status');
  const stopBtn = root.querySelector('.lesson-produce__stop');
  const ctx = canvas.getContext('2d');
  let allowed = null;

  let rafId = null, endTimer = null, running = false, heldSince = 0, lastGoodAt = 0, lastFrame = null;
  const setStatus = (text, state = '') => { statusEl.textContent = text; statusEl.dataset.state = state; };

  function stop(message, state) {
    if (!running && !rafId) return;
    running = false;
    cancelAnimationFrame(rafId); rafId = null;
    clearTimeout(endTimer); endTimer = null;
    stopCamera(video);
    if (active === stop) active = null;
    startBtn.hidden = false; startBtn.disabled = false; startBtn.textContent = 'Check again';
    stopBtn.hidden = true;
    if (message) setStatus(message, state);
    else panel.hidden = true;
  }

  function loop() {
    if (!running) return;
    if (!root.isConnected) { stop(); return; }
    rafId = requestAnimationFrame(loop);
    if (video.readyState < 2) return;
    const frame = processFrame(video);
    const { leftHandLandmarks: left, rightHandLandmarks: right, faceLandmarks: face, poseLandmarks: pose, anyHandPresent } = frame;
    const hands = [left, right].filter(Boolean);
    if (hands.length) drawSkeleton(ctx, hands, canvas.width, canvas.height); else clearCanvas(ctx, canvas.width, canvas.height);
    if (frame === lastFrame) return;
    lastFrame = frame;
    const now = Date.now();
    if (!anyHandPresent) { heldSince = 0; setStatus(`Raise your hand and sign "${signTitle}".`); return; }
    const result = classifyGesture(left, right, face, allowed, pose, signId);
    if (result?.matched && result.label === signId) {
      if (!heldSince) heldSince = now;
      lastGoodAt = now;
      setStatus('That looks right, hold it…');
      if (now - heldSince >= HOLD_MS) stop(`Nice! The camera recognized "${signTitle}".`, 'ok');
      return;
    }
    if (heldSince && now - lastGoodAt > HOLD_GRACE_MS) heldSince = 0;
    setStatus(`Keep adjusting your hand to match "${signTitle}".`);
  }

  async function start() {
    if (active) active();
    active = stop;
    running = true; heldSince = 0; lastFrame = null;
    startBtn.hidden = true; panel.hidden = false; stopBtn.hidden = false;
    setStatus('Starting the camera and loading sign models…');
    try {
      const ok = await bootVision({ video, canvas, onStage: (m) => setStatus(m), stillWanted: () => running && root.isConnected });
      if (!ok || !running) return;
      allowed ??= getAllowedLabelsForSign(signId);
      setStatus(`Sign "${signTitle}" and hold it steady.`);
      endTimer = setTimeout(() => stop("The camera couldn't confirm it this time. That's okay: this step isn't graded.", 'warn'), CHECK_MS);
      rafId = requestAnimationFrame(loop);
    } catch (error) {
      console.warn('[lesson-produce] camera check failed:', error);
      running = true;   // let stop() run its cleanup
      stop(cameraErrorMessage(error), 'warn');
    }
  }

  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', () => stop());
  return stop;
}

window.addEventListener('pagehide', () => active?.());
document.addEventListener('visibilitychange', () => { if (document.hidden) active?.(); });
