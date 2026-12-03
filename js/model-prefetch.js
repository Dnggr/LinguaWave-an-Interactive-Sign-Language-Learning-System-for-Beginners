import { warmAssets } from './mediapipe-assets.js';

(function () {
  const conn = navigator.connection || {};
  if (conn.saveData) return;
  if (navigator.onLine === false) return;
  if (!('caches' in self)) return;

  // TF_URL must equal the script URL in js/engine/classifier.js (sw.js caches that exact versioned URL). Model paths are document-relative
  // like classifier.js's, so this script must only be loaded from pages/*.html.
  const TF_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js';
  const SIGN_MODELS = ['../asl_static_model/', '../asl_motion_model/'];
  const low = { priority: 'low' };
  // Sign models go to the ordinary HTTP cache (revalidated by the browser), so a retrained model is never served stale.
  const warmSignModels = () => Promise.all(SIGN_MODELS.map(async (dir) => {
    const json = await (await fetch(dir + 'model.json', low)).json();
    const paths = (json.weightsManifest || []).flatMap((g) => g.paths || []);
    await Promise.all([...paths.map((f) => fetch(dir + f, low)), fetch(dir + 'labels.json', low)]);
  }));
  const run = () => warmAssets()
    .then(() => Promise.all([fetch(TF_URL, { ...low, mode: 'cors', credentials: 'omit' }), warmSignModels()]))
    .catch((e) => console.debug('[model-prefetch] skipped:', e && e.message));
  const schedule = () => {
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 5000 });
    else setTimeout(run, 2000);
  };

  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
})();