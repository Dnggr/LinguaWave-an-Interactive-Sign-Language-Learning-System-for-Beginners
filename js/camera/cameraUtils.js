export async function startCamera(videoElement, canvasElement) {
  // Fail gracefully instead of a TypeError deep in onReady() if an element is missing.
  if (!videoElement || !canvasElement) {
    showCameraError('Camera setup is missing required page elements. Please reload the page.');
    throw new Error('startCamera: videoElement and canvasElement are required');
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraError('Your browser does not support camera access. Please use Chrome or Edge.');
    throw new Error('getUserMedia not supported');
  }

  // Resolution is only an `ideal` hint (hard constraints caused zoom/crop); css/lesson-camera.css uses object-fit: contain so mismatches letterbox.
  // 1280x720 gives Holistic a sharper hand crop; try 960x540 or 640x480 on slow machines.
  // Settings > Camera "Low-resolution mode" (lw-preferences.lowResCamera) trades crop sharpness for speed on weak devices.
  let lowRes = false;
  try { lowRes = !!JSON.parse(localStorage.getItem('lw-preferences') || '{}').lowResCamera; } catch { /* default resolution */ }
  const constraints = {
    video: {
      facingMode: 'user',
      width:  { ideal: lowRes ? 640 : 1280 },
      height: { ideal: lowRes ? 480 : 720 },
      frameRate: { ideal: 30, max: 30 },
    },
    audio: false,
  };

  try {
    // Permission prompts can hang indefinitely: bound the wait and stop a late-arriving stream so a retry can't leave an unowned camera running.
    const stream = await new Promise((resolve, reject) => {
      let settled = false;
      const timeoutId = setTimeout(() => {
        settled = true;
        const error = new Error('Camera permission or startup took too long. Check the browser permission prompt and try again.');
        error.name = 'CameraTimeoutError';
        reject(error);
      }, 12000);
      navigator.mediaDevices.getUserMedia(constraints).then((lateStream) => {
        if (settled) {
          lateStream.getTracks().forEach((track) => track.stop());
          return;
        }
        settled = true;
        clearTimeout(timeoutId);
        resolve(lateStream);
      }, (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        reject(error);
      });
    });

    // Some cameras/drivers default to digital zoom > 1x; set zoom to the capability minimum (widest view). Unsupported devices skip silently.
    try {
      const [track] = stream.getVideoTracks();
      const capabilities = track.getCapabilities?.();
      if (capabilities?.zoom) {
        await track.applyConstraints({ advanced: [{ zoom: capabilities.zoom.min }] });
        console.log(`[cameraUtils] Zoomed out to widest FOV (zoom=${capabilities.zoom.min}).`);
      }
    } catch (zoomErr) {
      // Non-fatal — camera still works, it just keeps its default zoom.
      console.log('[cameraUtils] Camera does not support zoom control; using default.', zoomErr);
    }

    await new Promise((resolve, reject) => {
      // Attach the listener BEFORE assigning srcObject: with autoplay, loadedmetadata can fire before a later-attached handler.

      let settled = false;

      const onReady = () => {
        if (settled) return;
        videoElement.play()
          .then(() => {
            if (settled) return;
            settled = true;
            // Only set canvas dimensions if they actually changed (prevents unnecessary clear)
            if (canvasElement.width  !== videoElement.videoWidth)  canvasElement.width  = videoElement.videoWidth;
            if (canvasElement.height !== videoElement.videoHeight) canvasElement.height = videoElement.videoHeight;
            cleanup();
            resolve();
          })
          .catch((playErr) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(playErr);
          });
      };

      const onError = (e) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(e);
      };

      function cleanup() {
        videoElement.removeEventListener('loadedmetadata', onReady);
        videoElement.removeEventListener('error', onError);
      }

      videoElement.addEventListener('loadedmetadata', onReady);
      videoElement.addEventListener('error', onError);

      videoElement.srcObject = stream;

      // Metadata may already be loaded (readyState >= 1), in which case the event never fires again.
      if (videoElement.readyState >= 1) {
        onReady();
      }

      // Some browsers stall indefinitely (tab backgrounded during permission, flaky hardware); don't hang on "Starting camera…".
      setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Camera took too long to start. Please reload and try again.'));
      }, 8000);
    });

    console.log(`[cameraUtils] Camera ready: ${videoElement.videoWidth}x${videoElement.videoHeight}`);

  } catch (err) {
    handleCameraError(err);
    throw err;
  }
}

// Call on page unload/visibilitychange to release the camera.
export function stopCamera(videoElement) {
  if (videoElement && videoElement.srcObject) {
    videoElement.srcObject.getTracks().forEach(track => track.stop());
    videoElement.srcObject = null;
    console.log('[cameraUtils] Camera stopped.');
  }
}

function handleCameraError(err) {
  let message = '';
  switch (err.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      message = 'Camera access was denied. Please allow camera permissions in your browser settings and reload.';
      break;
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      message = 'No webcam detected. Please connect a camera and reload.';
      break;
    case 'NotReadableError':
    case 'TrackStartError':
      message = 'Your camera is already in use by another app. Please close it and try again.';
      break;
    default:
      message = `Camera error: ${err.message || 'Unknown error'}. Please reload the page.`;
  }
  console.error('[cameraUtils]', err.name, err.message);
  showCameraError(message);
}

function showCameraError(message) {
  const el = document.getElementById('camera-status');
  if (el) {
    el.innerHTML = `<p style="color:var(--clr-red);font-size:var(--fs-sm);text-align:center;padding:1rem;">${window.LWIcons.markup('warning', { size: 'sm' })}<span class="lw-icon-label">${message}</span></p>`;
    el.style.display = 'flex';
    el.style.alignItems = 'center';
    el.style.justifyContent = 'center';
  }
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

// Learner-facing text for a camera/model startup failure (bootVision, Orientation camera check).
export function cameraErrorMessage(error) {
  const details = MESSAGES[error?.name] || error?.message || 'Check your connection and try again.';
  return error?.name === 'CameraTimeoutError' ? details : `Startup failed: ${details}`;
}
