import { createWamRack } from './wam-rack.js';
import { listAvailableWams } from './wam-storage.js';
import { ensureWamGuiDialog } from './wam-dialog.js';

export function createBandInputWam({ getAudio, getRootDir, report }) {
  const select = document.getElementById('band-ext-wam');
  const load = document.getElementById('band-ext-wam-load');
  const open = document.getElementById('band-ext-wam-ui');
  const bypass = document.getElementById('band-ext-wam-bypass');
  const remove = document.getElementById('band-ext-wam-remove');
  const current = document.getElementById('band-ext-wam-current');
  let input, output, available = false, busy = false, generation = 0;

  function ensureNodes() {
    if (!input) {
      input = getAudio().createGain();
      output = getAudio().createGain();
      input.connect(output);
    }
    return { input, output };
  }

  const rack = createWamRack({
    getAudio, getRootDir, ensureMixer: ensureNodes,
    getNodes: () => ({ mixer: { input }, insertOut: { input: output } }),
    channelNames: ['input']
  });
  const slot = () => rack.getSlots('input')[0];

  function render() {
    const effect = slot();
    select.disabled = !available || busy || !select.value;
    load.disabled = select.disabled;
    open.disabled = bypass.disabled = remove.disabled = !available || busy || !effect;
    bypass.setAttribute('aria-pressed', String(Boolean(effect?.bypassed)));
    current.textContent = effect ? `${effect.name}${effect.bypassed ? ' (bypassed)' : ''}` : 'No input effect';
  }
  rack.onChange(render);

  function removeSlot(effect) {
    if (!effect) return;
    document.getElementById('wam-gui-dialog')?.closeSlot?.(effect);
    rack.removeInsert('input', effect.id);
  }

  load.addEventListener('click', async () => {
    if (!available || busy || !select.value) return;
    const token = generation, slug = select.value, previous = slot();
    busy = true;
    render();
    try {
      const effect = await rack.addInsert('input', slug);
      if (token !== generation) removeSlot(effect);
      else {
        removeSlot(previous);
        report(`Input effect active: ${effect.name}`);
      }
    } catch (err) {
      if (token === generation) report(`Could not load input effect ${slug}: ${err.message}`);
    } finally {
      busy = false;
      render();
    }
  });
  open.addEventListener('click', () => {
    const effect = slot();
    if (effect) ensureWamGuiDialog(rack).openSlot('input', effect, rack)
      .catch(err => report(`Input effect UI failed: ${err.message}`));
  });
  bypass.addEventListener('click', () => {
    const effect = slot();
    if (effect) rack.setBypass('input', effect.id, !effect.bypassed);
  });
  remove.addEventListener('click', () => removeSlot(slot()));

  return {
    ensureNodes,
    async setAvailable(value) {
      available = value;
      const token = ++generation;
      render();
      if (!value) return;
      try {
        const effects = (await listAvailableWams(getRootDir?.())).filter(w => !w.isInstrument);
        if (token !== generation) return;
        const previous = select.value;
        select.replaceChildren();
        if (!effects.length) select.add(new Option('No WAM effects found', ''));
        else {
          for (const effect of effects) select.add(new Option(`${effect.name} (${effect.vendor})`, effect.slug));
          if (effects.some(effect => effect.slug === previous)) select.value = previous;
        }
        render();
      } catch (err) {
        if (token === generation) report(`Could not list input effects: ${err.message}`);
      }
    },
    reset() {
      available = false;
      generation++;
      for (const effect of rack.getSlots('input')) removeSlot(effect);
      render();
    }
  };
}
