// registrations.js
export function createRegistrationManager({ getState, applyState, prepareState = async () => {}, voices, mixerState, mixerUpdaters, logger, canRecall = () => true }) {
  const regSelect = document.getElementById('reg-select');
  let recalling = false;
  let lastRecalled = null;
  let lastRecalledSlot = null;

  function refresh() {
    for (let n = 1; n <= 20; n++) {
      const saved = localStorage.getItem(`jamin-registration-${n}`);
      let label = '';
      if (saved) {
        try {
          const reg = JSON.parse(saved);
          label = typeof reg?.label === 'string' ? reg.label.trim() : '';
        } catch (err) {
          logger(`Registration ${n} error: ${err.message}`);
        }
      }
      regSelect.options[n - 1].textContent = `Reg ${n}${label ? ` - ${label}` : ''}${saved ? ' ●' : ''}`;
    }
  }

  let saving = false;

  async function save(n) {
	if (saving) return;
	
	saving = true;
	try {
		const saved = localStorage.getItem(`jamin-registration-${n}`);
		const previous = saved ? JSON.parse(saved) : null;
		const s = await getState();
		const payload = {
		  version: 1,
		  label: typeof previous?.label === 'string' ? previous.label : '',
		  style: s.selectedStyleInfo ? { path: s.selectedStyleInfo.path, name: s.selectedStyleInfo.name } : null,
		  performance: {
			key: s.key, tempoShift: s.tempoShift, autoFill: document.getElementById('auto-fill').checked,
			introEnding: s.introEnding, variation: s.currentVariation % 4, alt: s.altVariation, solo: s.soloActive
		  },
		  guitar: s.guitar || null,
		  wamInserts: s.wamInserts || null,
		  mixer: JSON.parse(JSON.stringify(mixerState)),
		  voices: await voices.getState()
		};
		localStorage.setItem(`jamin-registration-${n}`, JSON.stringify(payload, null, 2));
		logger(`Registration ${n} saved.`);
		refresh();
	} catch (err) {
		logger(`Registration ${n} save error: ${err.message}`);
	} finally {
		saving = false;
	}
  }


  async function recall(n) {
    if (!canRecall()) return logger('Registration recall is disabled during band mode.');
    if (recalling) return;
    const text = localStorage.getItem(`jamin-registration-${n}`);
    if (!text) return logger(`Registration ${n} is empty.`);
    recalling = true;
    try {
      const reg = JSON.parse(text);
      await applyRegistration(reg, n);
      lastRecalled = reg;
      lastRecalledSlot = n;
    } catch (err) {
      logger(`Registration ${n} error: ${err.message}`);
    } finally {
      recalling = false;
    }
  }

  function rename(n) {
    if (!canRecall()) return logger('Registration naming is disabled during band mode.');
    if (saving || recalling) return logger('Wait for the current registration operation to finish.');
    const text = localStorage.getItem(`jamin-registration-${n}`);
    if (!text) return logger(`Registration ${n} is empty. Save it before naming it.`);
    try {
      const reg = JSON.parse(text);
      const label = window.prompt(`Name registration ${n} (leave blank for the default):`, typeof reg.label === 'string' ? reg.label : '');
      if (label === null) return;
      reg.label = label.trim();
      localStorage.setItem(`jamin-registration-${n}`, JSON.stringify(reg, null, 2));
      if (lastRecalledSlot === n) lastRecalled.label = reg.label;
      refresh();
      logger(`Registration ${n} renamed.`);
    } catch (err) {
      logger(`Registration ${n} rename error: ${err.message}`);
    }
  }

  async function applyRegistration(reg, n = 'from band leader') {
      await prepareState(reg);
      for (const name of Object.keys(mixerState)) {
        if (!reg.mixer?.[name]) continue;
        mixerState[name].volume = Math.min(1, Math.max(0, Number(reg.mixer[name].volume) || 0));
        mixerState[name].muted = Boolean(reg.mixer[name].muted);
        mixerUpdaters[name]();
      }
      const missing = await voices.setState(reg.voices);
      await applyState(reg, n, missing);
      return missing;
  }

  document.getElementById('btn-reg-save').addEventListener('click', () => save(Number(regSelect.value)));
  document.getElementById('btn-reg-recall').addEventListener('click', () => recall(Number(regSelect.value)));
  document.getElementById('btn-reg-rename').addEventListener('click', () => rename(Number(regSelect.value)));
  refresh();

  return { recall, applyRegistration, getLastRecalled: () => lastRecalled, isRecalling: () => recalling };
}
