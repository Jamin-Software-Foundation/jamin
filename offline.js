(() => {
  const overlay = document.createElement('dialog');
  overlay.id = 'offline-blocker';
  overlay.setAttribute('aria-labelledby', 'offline-status-text');

  const style = document.createElement('style');
  style.textContent = `
    #offline-blocker {
      border: none;
      background: transparent;
      color: #ffffff;
      text-align: center;
      font-family: system-ui, sans-serif;
	  font-size: 24px;
	  font-weight: bold;	  
      padding: 20px;
      max-width: 90vw;
      width: 360px;
    }
    #offline-blocker::backdrop {
      background: rgba(0, 0, 0, 0.85);
    }
    #offline-status-text {
      margin: 0 0 14px 0;
      font-size: 1rem;
      line-height: 1.4;
    }
    #offline-progress {
      width: 100%;
      height: 10px;
      appearance: none;
      -webkit-appearance: none;
      border: none;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.2);
      overflow: hidden;
      display: block;
    }
    #offline-progress::-webkit-progress-bar {
      background: rgba(255, 255, 255, 0.2);
      border-radius: 999px;
    }
    #offline-progress::-webkit-progress-value {
      background: #4ade80;
      border-radius: 999px;
      transition: width 0.15s ease-out;
    }
    #offline-progress::-moz-progress-bar {
      background: #4ade80;
      border-radius: 999px;
    }
    #offline-retry-btn {
      margin-top: 16px;
      padding: 10px 20px;
      font-size: 1rem;
      cursor: pointer;
      border-radius: 6px;
      border: none;
      background: #ffffff;
      color: #000000;
      display: none;
    }
  `;
  document.head.appendChild(style);

  const status = document.createElement('p');
  status.id = 'offline-status-text';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const progress = document.createElement('progress');
  progress.id = 'offline-progress';
  progress.setAttribute('aria-labelledby', 'offline-status-text');

  const retryBtn = document.createElement('button');
  retryBtn.id = 'offline-retry-btn';
  retryBtn.textContent = 'Retry';
  retryBtn.onclick = () => window.location.reload();

  overlay.appendChild(status);
  overlay.appendChild(progress);
  overlay.appendChild(retryBtn);
  document.body.appendChild(overlay);

  overlay.addEventListener('cancel', event => event.preventDefault());

  const lockScreen = (message, { showRetry = false, done = null, total = null } = {}) => {
    status.textContent = message;
    retryBtn.style.display = showRetry ? 'inline-block' : 'none';

    if (showRetry) {
      progress.style.display = 'none';
    } else {
      progress.style.display = 'block';
      if (typeof done === 'number' && typeof total === 'number' && total > 0) {
        progress.max = total;
        progress.value = done;
      } else {
        // Indeterminate state while waiting for manifest or activation
        progress.removeAttribute('value');
      }
    }

    if (!overlay.open) overlay.showModal();
    document.body.style.overflow = 'hidden';
  };

  const unlockScreen = () => {
    if (overlay.open) overlay.close();
    document.body.style.overflow = '';
  };

  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;

  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      unlockScreen();
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  let failed = false;

  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.source !== 'jamin-offline') return;

    if (event.data.type === 'progress') {
      lockScreen(
        `Preparing offline: ${event.data.done}/${event.data.total} files. Keep this page open.`,
        { done: event.data.done, total: event.data.total }
      );
    } else if (event.data.type === 'error') {
      failed = true;
      lockScreen(
        `Offline preparation failed: ${event.data.message}. Check connection and storage, then retry.`,
        { showRetry: true }
      );
    }
  });

  navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' }).then(registration => {
    const showState = worker => {
      if (worker.state === 'installing') {
        lockScreen('Preparing offline download...');
      } else if (worker.state === 'installed') {
        lockScreen('Offline download complete; applying update...', { done: 1, total: 1 });
      } else if (worker.state === 'activated') {
        unlockScreen();
      } else if (worker.state === 'redundant' && !failed) {
        lockScreen(
          'Offline preparation failed. Check connection and storage, then retry.',
          { showRetry: true }
        );
      }
    };

    const watch = worker => {
      if (!worker) return;
      worker.addEventListener('statechange', () => showState(worker));
      showState(worker);
    };

    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      watch(registration.waiting);
    } else if (registration.installing) {
      watch(registration.installing);
    } else if (registration.active) {
      unlockScreen();
    } else {
      lockScreen('Preparing offline download...');
    }

    registration.addEventListener('updatefound', () => watch(registration.installing));
  }).catch(error => {
    console.error(`Offline registration failed: ${error.message}`);
    unlockScreen();
  });
})();
