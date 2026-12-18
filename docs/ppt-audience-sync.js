// docs/ppt-audience-sync.js

export function createAudienceSync({ audienceBtn, logger = () => {}, onAudienceReady = null } = {}) {
  const channel = new BroadcastChannel('jamin-ppt-sync');
  let audienceWindow = null;

  function isOpen() {
    return Boolean(audienceWindow && !audienceWindow.closed);
  }

  function updateButton() {
    if (!audienceBtn) return;
    const open = isOpen();
    audienceBtn.textContent = open ? 'Close 2nd Screen' : '2nd Screen';
    audienceBtn.classList.toggle('active', open);
  }

  async function toggle() {
    if (isOpen()) {
      audienceWindow.close();
      audienceWindow = null;
      updateButton();
      return;
    }

    let targetScreen = window.screen;
    if ('getScreenDetails' in window) {
      try {
        const details = await window.getScreenDetails();
        targetScreen = details.screens.find(s => !s.isPrimary) || details.currentScreen;
      } catch {
        logger('Multi-screen permission denied; opening audience window on current screen.');
      }
    }

    audienceWindow = window.open(
      './audience.html',
      'JaminAudienceView',
      `left=${targetScreen.availLeft},top=${targetScreen.availTop},width=${targetScreen.availWidth},height=${targetScreen.availHeight}`
    );

    updateButton();
    if (audienceWindow) {
      audienceWindow.addEventListener('beforeunload', () => {
        setTimeout(updateButton, 50);
      });
    }
  }

  channel.onmessage = e => {
    if (e.data?.type === 'AUDIENCE_READY' && onAudienceReady) {
      onAudienceReady();
    }
  };

  if (audienceBtn) {
    audienceBtn.addEventListener('click', toggle);
  }

  return {
    isOpen,
    loadDeck(buffer, index = 0) {
      if (isOpen() && buffer) {
        channel.postMessage({ type: 'LOAD_DECK', buffer, index });
      }
    },
    goToSlide(index) {
      channel.postMessage({ type: 'GOTO_SLIDE', index });
    },
    clearDeck() {
      channel.postMessage({ type: 'CLEAR_DECK' });
    },
  };
}
