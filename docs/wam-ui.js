// docs/wam-ui.js
import { listAvailableWams } from './wam-storage.js';
import { ensureWamGuiDialog } from './wam-dialog.js';

const CHANNEL_LABELS = Array.of(
  Array.of('master', 'Master Mix'), Array.of('drums', 'Drums'), Array.of('bass', 'Bass'),
  Array.of('chords', 'Chords'), Array.of('voice1', 'Voice 1'), Array.of('voice2', 'Voice 2')
);

const el = (tag, text = '', css = '') => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (css) node.style.cssText = css;
  if (tag === 'button') node.type = 'button';
  return node;
};

function fillSelect(sel, items, emptyText) {
  const prev = sel.value;
  sel.replaceChildren();
  if (!items.length) { sel.add(new Option(emptyText, '')); return false; }
  for (const w of items) sel.add(new Option(`${w.name} (${w.vendor})`, w.slug));
  if (items.some(w => w.slug === prev)) sel.value = prev;
  return true;
}

export function mountWamEffectsTab({ panel, getWamRack, getRootDir, logger = () => {} }) {
  panel.replaceChildren();
  const rack = getWamRack();
  const dialog = ensureWamGuiDialog(rack);

  const controls = el('div', '', 'display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:10px;');
  const channelSelect = el('select'), pluginSelect = el('select'), addBtn = el('button', 'Add Insert');
  for (const pair of CHANNEL_LABELS) channelSelect.add(new Option(pair[1], pair[0]));
  controls.append(channelSelect, pluginSelect, addBtn);

  const status = el('p'); status.setAttribute('role', 'status');
  const slotList = el('div', '', 'display:flex; flex-direction:column; gap:6px;');
  panel.append(controls, status, slotList);

  async function refresh() {
    const wams = await listAvailableWams(getRootDir?.());
    addBtn.disabled = !fillSelect(pluginSelect, wams.filter(w => !w.isInstrument), 'No WAM effects found');
  }

  function renderSlots() {
    const channel = channelSelect.value, slots = rack.getSlots(channel);
    slotList.replaceChildren();
    if (!slots.length) { slotList.textContent = `No WAM effects inserted on ${channel}.`; return; }

    for (const pair of slots.entries()) {
      const index = pair[0], slot = pair[1];
      const row = el('div', '', 'display:flex; align-items:center; justify-content:space-between; gap:8px; padding:6px 8px; border:1px solid #313244; border-radius:6px;');
      const actions = el('div', '', 'display:flex; align-items:center; gap:6px;');
      const upBtn = el('button', '▲'), downBtn = el('button', '▼'), uiBtn = el('button', 'Open UI'), removeBtn = el('button', 'Remove');
      upBtn.disabled = index === 0; downBtn.disabled = index === slots.length - 1;
      upBtn.addEventListener('click', () => rack.moveInsert(channel, slot.id, -1));
      downBtn.addEventListener('click', () => rack.moveInsert(channel, slot.id, 1));
      uiBtn.addEventListener('click', () => dialog.openSlot(channel, slot, rack).catch(err => { status.textContent = `UI error: ${err.message}`; logger(status.textContent); }));
      removeBtn.addEventListener('click', () => rack.removeInsert(channel, slot.id));

      const bypassLabel = el('label', '', 'display:flex; align-items:center; gap:4px; cursor:pointer;');
      const bypassCb = el('input'); bypassCb.type = 'checkbox'; bypassCb.checked = slot.bypassed;
      bypassCb.addEventListener('change', () => rack.setBypass(channel, slot.id, bypassCb.checked));
      bypassLabel.append(bypassCb, 'Bypass');

      actions.append(upBtn, downBtn, uiBtn, bypassLabel, removeBtn);
      row.append(el('span', slot.name, 'font-weight:600;'), actions);
      slotList.appendChild(row);
    }
  }

  addBtn.addEventListener('click', async () => {
    const slug = pluginSelect.value;
    if (!slug) return;
    addBtn.disabled = true; status.textContent = `Loading ${slug}...`;
    try { const slot = await rack.addInsert(channelSelect.value, slug); status.textContent = `Inserted ${slot.name} on ${channelSelect.value}.`; renderSlots(); }
    catch (err) { status.textContent = `Failed to load ${slug}: ${err.message}`; logger(status.textContent); }
    finally { addBtn.disabled = false; }
  });

  channelSelect.addEventListener('change', renderSlots);
  rack.onChange(renderSlots);
  refresh().then(renderSlots);
  return { refresh };
}

export function mountWamInstrumentsTab({ panel, getWamRack, getRootDir, voices, logger = () => {} }) {
  panel.replaceChildren();
  const dialog = ensureWamGuiDialog(getWamRack());

  const row = el('div', '', 'display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:10px;');
  const instSelect = el('select');
  const loadV1Btn = el('button', 'Load Voice 1'), loadV2Btn = el('button', 'Load Voice 2');
  const openV1Btn = el('button', 'Voice 1 UI'), openV2Btn = el('button', 'Voice 2 UI');
  row.append(instSelect, loadV1Btn, loadV2Btn, openV1Btn, openV2Btn);

  const status = el('p'); status.setAttribute('role', 'status');
  panel.append(row, status);

  async function refresh() {
    const wams = await listAvailableWams(getRootDir?.());
    const hasInst = fillSelect(instSelect, wams.filter(w => w.isInstrument), 'No WAM instruments found');
    loadV1Btn.disabled = !hasInst; loadV2Btn.disabled = !hasInst;
  }

  const assignVoice = async (idx) => {
    if (!instSelect.value || !voices?.loadWam) return;
    status.textContent = `Loading ${instSelect.value} onto Voice ${idx + 1}...`;
    await voices.loadWam(idx, instSelect.value);
    status.textContent = `Loaded ${instSelect.value} onto Voice ${idx + 1}.`;
  };
  const openVoiceGui = (idx) => {
    const wamVoice = voices?.getWamVoice?.(idx);
    if (!wamVoice) { status.textContent = `No WAM instrument active on Voice ${idx + 1}.`; return; }
    dialog.openSlot(null, wamVoice).catch(err => { status.textContent = `Synth UI error: ${err.message}`; logger(status.textContent); });
  };

  loadV1Btn.addEventListener('click', () => assignVoice(0));
  loadV2Btn.addEventListener('click', () => assignVoice(1));
  openV1Btn.addEventListener('click', () => openVoiceGui(0));
  openV2Btn.addEventListener('click', () => openVoiceGui(1));

  refresh();
  return { refresh };
}
