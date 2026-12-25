// docs/wam-dialog.js
export function ensureWamGuiDialog(rack) {
  let dialog = document.getElementById('wam-gui-dialog');
  if (dialog) return dialog;

  dialog = document.createElement('dialog');
  dialog.id = 'wam-gui-dialog';
  dialog.style.cssText = 'border:1px solid #45475a; border-radius:8px; background:#111625; color:#cdd6f4; padding:0; max-width:95vw; max-height:90vh;';
  dialog.innerHTML = `
    <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:8px 12px; background:#181e30; border-bottom:1px solid #313244;">
      <strong id="wam-gui-title" style="font-size:0.95rem;">WAM Plugin</strong>
      <div style="display:flex; align-items:center; gap:10px;">
        <label id="wam-gui-bypass-wrap" style="display:flex; align-items:center; gap:4px; font-size:0.85rem; cursor:pointer;">
          <input type="checkbox" id="wam-gui-bypass" /> Bypass
        </label>
        <button type="button" id="wam-gui-close" aria-label="Close plugin UI" style="padding:2px 10px;">Close</button>
      </div>
    </div>
    <div id="wam-gui-mount" style="padding:12px; overflow:auto; display:flex; justify-content:center;"></div>
  `;
  document.body.appendChild(dialog);

  let active = null;
  dialog.querySelector('#wam-gui-close').addEventListener('click', () => { if (dialog.open) dialog.close(); });
  dialog.querySelector('#wam-gui-bypass').addEventListener('change', e => {
    if (active?.channel) active.rack.setBypass(active.channel, active.slot.id, e.target.checked);
  });
  function clearActive() {
    const mount = dialog.querySelector('#wam-gui-mount');
    if (active?.slot?.gui && active.slot.instance?.destroyGui) {
      try { active.slot.instance.destroyGui(active.slot.gui); } catch (_) {}
      active.slot.gui = null;
    }
    mount.replaceChildren();
    active = null;
  }
  dialog.addEventListener('close', () => { if (!dialog.open) clearActive(); });

  dialog.openSlot = async (channel, slot, slotRack = rack) => {
    if (active) clearActive();
    if (dialog.open) dialog.close();
    const mount = dialog.querySelector('#wam-gui-mount');
    dialog.querySelector('#wam-gui-title').textContent = `${channel ? channel.toUpperCase() + ' — ' : ''}${slot.name}`;
    dialog.querySelector('#wam-gui-bypass-wrap').style.display = channel ? 'flex' : 'none';
    dialog.querySelector('#wam-gui-bypass').checked = Boolean(slot.bypassed);
    mount.textContent = 'Loading plugin UI...';
    dialog.showModal();
    active = { channel, slot, rack: slotRack };
    let gui;
    try { gui = await slot.instance.createGui(); }
    catch (err) {
      if (active?.slot === slot && dialog.open) { clearActive(); dialog.close(); }
      throw err;
    }
    if (!dialog.open || active?.slot !== slot) { slot.instance.destroyGui?.(gui); return; }
    slot.gui = gui;
    mount.replaceChildren(gui);
  };

  dialog.closeSlot = slot => {
    if (dialog.open && active?.slot === slot) { clearActive(); dialog.close(); }
  };

  return dialog;
}
