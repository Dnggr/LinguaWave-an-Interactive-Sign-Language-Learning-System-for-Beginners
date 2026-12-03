// window.LWConfirmGuard(message, seconds = 5) -> Promise<boolean>. Confirm stays disabled for a countdown so a stray click can't
// change the account. Needs #guard-confirm-modal/-message/-btn/-cancel (read lazily); falls back to window.confirm() without them.
// Backdrop clicks deliberately do NOT dismiss; only Cancel or Escape do.
(function () {
  var DEFAULT_SECONDS = 5;
  var ui = null, timer = null, resolveActive = null;

  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  function onKeydown(e) { if (e.key === 'Escape') settle(false); }
  function settle(result) {
    stop();
    document.removeEventListener('keydown', onKeydown);
    ui.overlay.hidden = true;
    var resolve = resolveActive;
    resolveActive = null;
    if (resolve) resolve(result);
  }
  function bind() {
    if (ui) return ui;
    var overlay = document.getElementById('guard-confirm-modal');
    var message = document.getElementById('guard-confirm-message');
    var confirmBtn = document.getElementById('guard-confirm-btn');
    var cancelBtn = document.getElementById('guard-confirm-cancel');
    if (!overlay || !message || !confirmBtn || !cancelBtn) return null;
    confirmBtn.addEventListener('click', function () { if (!confirmBtn.disabled) settle(true); });
    cancelBtn.addEventListener('click', function () { settle(false); });
    ui = { overlay: overlay, message: message, confirmBtn: confirmBtn, modal: overlay.querySelector('.modal') };
    return ui;
  }

  window.LWConfirmGuard = function (message, seconds) {
    if (!bind()) return Promise.resolve(window.confirm(message));
    if (resolveActive) settle(false);
    return new Promise(function (resolve) {
      resolveActive = resolve;
      ui.message.textContent = message;
      ui.overlay.hidden = false;
      if (ui.modal) ui.modal.focus();
      document.addEventListener('keydown', onKeydown);
      var remaining = seconds > 0 ? Math.floor(seconds) : DEFAULT_SECONDS;
      var btn = ui.confirmBtn;
      btn.disabled = true;
      btn.textContent = 'Confirm (' + remaining + ')';
      stop();
      timer = setInterval(function () {
        remaining -= 1;
        if (remaining <= 0) { stop(); btn.disabled = false; btn.textContent = 'Confirm'; }
        else btn.textContent = 'Confirm (' + remaining + ')';
      }, 1000);
    });
  };
})();
