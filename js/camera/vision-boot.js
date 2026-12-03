// Camera + hand tracking + sign model startup shared by the camera games (Wall Breaker, Time Attack).
// Camera starts first so permission/device errors surface directly; each loader is memoized per page and reset on failure so Retry works.
import { startCamera, stopCamera } from './cameraUtils.js';
import { initMediaPipe, isModelReady } from '../tracking/mediapipe.js';
import { loadModels, loadModelLabels } from '../engine/classifier.js';
import { withTimeout } from '../game-common.js';

let trackingP = null, modelsP = null, labelsP = null;
const once = (get, set, load) => get() || set(load().catch((e) => { set(null); throw e; }));

// stillWanted(): return false when the page abandoned this boot (e.g. tab hidden); the camera is then stopped and false returned.
// onStage(message): progress text for the loading UI. Throws on failure; the caller stops the camera and shows cameraErrorMessage().
export async function bootVision({ video, canvas, onStage = () => {}, stillWanted = () => true }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error('no camera API');
    error.name = window.isSecureContext ? 'NotSupportedError' : 'SecurityError';
    throw error;
  }
  onStage('Requesting camera access…');
  await withTimeout(startCamera(video, canvas), 12000, 'Starting camera');
  if (!stillWanted()) { stopCamera(video); return false; }
  const stream = video.srcObject;
  if (video.readyState < 2 || !stream?.getVideoTracks?.().some((t) => t.readyState === 'live')) {
    throw new Error('The camera did not produce a live video stream. Check camera permission and try again.');
  }

  onStage('Loading MediaPipe hand tracking and sign models…');
  const remaining = new Set(['MediaPipe hand tracking', 'ASL recognition models', 'model labels']);
  const done = (stage) => {
    remaining.delete(stage);
    if (remaining.size) onStage(`Loaded ${stage}. Still loading ${[...remaining].join(' and ')}…`);
  };
  await Promise.all([
    withTimeout(once(() => trackingP, (v) => (trackingP = v), initMediaPipe), 45000, 'Loading MediaPipe hand tracking').then(() => done('MediaPipe hand tracking')),
    withTimeout(once(() => modelsP, (v) => (modelsP = v), loadModels), 45000, 'Loading ASL recognition models').then(() => done('ASL recognition models')),
    withTimeout(once(() => labelsP, (v) => (labelsP = v), loadModelLabels), 20000, 'Loading sign model labels').then(() => done('model labels')),
  ]);
  if (!stillWanted()) { stopCamera(video); return false; }
  if (!isModelReady()) throw new Error('Hand tracking could not start. Refresh the page and try again.');
  return true;
}

const BLOCKED = 'Camera access was blocked. Click the camera / lock icon in the address bar, set Camera to Allow, then reload this page and press Start.';
const MESSAGES = {
  NotAllowedError: BLOCKED,
  PermissionDeniedError: BLOCKED,
  NotFoundError: 'No camera was found. Connect a camera and try again.',
  NotReadableError: 'The camera is already in use or unavailable. Close other camera apps and try again.',
  OverconstrainedError: 'The camera could not use the requested video settings. Try another camera.',
  NotSupportedError: 'This browser does not support camera access. Try an up-to-date browser.',
  SecurityError: 'Camera access requires HTTPS or localhost. Open LinguaWave from a secure local server.',
};

// Learner-facing text for a bootVision() failure.
export function cameraErrorMessage(error) {
  const details = MESSAGES[error?.name] || error?.message || 'Check your connection and try again.';
  return error?.name === 'CameraTimeoutError' ? details : `Startup failed: ${details}`;
}
