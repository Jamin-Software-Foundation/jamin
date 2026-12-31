// docs/wam-rack.js
import { listAvailableWams } from './wam-storage.js';

const initializedContexts = new WeakMap();

const REGISTER_GUARD_BOOTSTRAP = `
if (typeof AudioWorkletGlobalScope !== 'undefined' && typeof registerProcessor === 'function' && !globalThis.__jaminRegGuard) {
  globalThis.__jaminRegGuard = true;
  const origRegister = registerProcessor;
  const registered = new Set();
  globalThis.registerProcessor = (name, processorCtor) => {
    if (registered.has(name)) return;
    registered.add(name);
    return origRegister(name, processorCtor);
  };
}`;

const WORKLET_ENV_BOOTSTRAP = `
const root = typeof AudioWorkletGlobalScope !== 'undefined' ? AudioWorkletGlobalScope : globalThis;
if (!root.WamEnv) {
  const groups = new Map();
  const moduleScopes = new Map();
  root.WamEnv = {
    getGroup(groupId, groupKey) {
      let g = groups.get(groupId);
      if (!g) {
        const modules = new Map();
        g = {
          groupId, groupKey, modules,
          addWam(wam) { modules.set(wam.instanceId, wam); },
          removeWam(wam) { modules.delete(wam.instanceId); },
          connectEvents() {}, disconnectEvents() {}, emitEvents() {}
        };
        groups.set(groupId, g);
      }
      return g;
    },
    getModuleScope(moduleId) {
      let s = moduleScopes.get(moduleId);
      if (!s) { s = {}; moduleScopes.set(moduleId, s); }
      return s;
    },
    addWam(wam) { this.getGroup(wam.groupId).modules.set(wam.instanceId, wam); },
    removeWam(wam) { groups.get(wam.groupId)?.modules.delete(wam.instanceId); }
  };
  globalThis.WamEnv = root.WamEnv;
}`;

async function injectWorkletCode(audioCtx, code) {
  const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
  try {
    await audioCtx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function ensureWamHost(audioCtx, imported = false) {
  if (initializedContexts.has(audioCtx)) return initializedContexts.get(audioCtx);

  await injectWorkletCode(audioCtx, REGISTER_GUARD_BOOTSTRAP);

  const sdkRoots = imported ? ['USER_WAM/', 'assets/USER_WAM/'] : ['assets/USER_WAM/', 'USER_WAM/'];
  for (const root of sdkRoots) {
    try {
      const sdkUrl = new URL(`${root}sdk/src/initializeWamHost.js`, document.baseURI).href;
      const { default: initializeWamHost } = await import(sdkUrl);
      const pair = await initializeWamHost(audioCtx);
      const info = { hostGroupId: pair[0], hostGroupKey: pair[1] };
      initializedContexts.set(audioCtx, info);
      return info;
    } catch (_) {}
  }

  const hostGroupId = `jamin-${crypto.randomUUID()}`;
  const hostGroupKey = crypto.randomUUID();
  if (!window.WamEnv) {
    const groups = new Map();
    const moduleScopes = new Map();
    window.WamEnv = {
      getGroup(id = hostGroupId, key = hostGroupKey) {
        let g = groups.get(id);
        if (!g) {
          const modules = new Map();
          g = {
            groupId: id, groupKey: key, modules,
            addWam(wam) { modules.set(wam.instanceId, wam); },
            removeWam(wam) { modules.delete(wam.instanceId); },
            connectEvents() {}, disconnectEvents() {}, emitEvents() {}
          };
          groups.set(id, g);
        }
        return g;
      },
      getModuleScope(moduleId) {
        let s = moduleScopes.get(moduleId);
        if (!s) { s = {}; moduleScopes.set(moduleId, s); }
        return s;
      },
      addWam(wam) { this.getGroup(wam.groupId).modules.set(wam.instanceId, wam); },
      removeWam(wam) { groups.get(wam.groupId)?.modules.delete(wam.instanceId); }
    };
  }
  window.WamEnv.getGroup(hostGroupId, hostGroupKey);
  await injectWorkletCode(audioCtx, WORKLET_ENV_BOOTSTRAP);
  const info = { hostGroupId, hostGroupKey };
  initializedContexts.set(audioCtx, info);
  return info;
}

export function createWamRack({ getAudio, getRootDir, ensureMixer, getNodes, channelNames, loadModule = url => import(url), logger = () => {} }) {
  const listeners = new Set();
  const slots = Object.fromEntries(channelNames.map(n => Array.of(n, new Array())));
  const emit = () => listeners.forEach(fn => fn());

  function rewireChannel(channel) {
    const { mixer, insertOut } = getNodes();
    if (!mixer || !insertOut) return;
    const fader = mixer[channel];
    const out = insertOut[channel];
    const active = slots[channel].filter(s => !s.bypassed && s.instance?.audioNode);

    fader.disconnect();
    for (const s of slots[channel]) {
      try { s.instance?.audioNode?.disconnect(); } catch (_) {}
    }

    let cursor = fader;
    for (const s of active) {
      cursor.connect(s.instance.audioNode);
      cursor = s.instance.audioNode;
    }
    cursor.connect(out);
  }

  async function addInsert(channel, slug, initialState = null) {
    if (!slots[channel]) throw new Error(`Unknown mixer channel: ${channel}`);
    ensureMixer();
    const available = await listAvailableWams(getRootDir?.());
    const meta = available.find(w => w.slug === slug);
    const entryRelUrl = meta?.entryRelUrl || `assets/USER_WAM/${slug}/index.js`;

    const audioCtx = getAudio();
    const { hostGroupId } = await ensureWamHost(audioCtx, meta?.imported);
    const entryUrl = new URL(entryRelUrl, document.baseURI).href;
    const mod = await loadModule(entryUrl);
    const WamClass = mod.default || mod.WebAudioModule;
    if (!WamClass || typeof WamClass.createInstance !== 'function') {
      throw new Error(`Invalid WAM 2.0 module: ${slug}`);
    }

    const instance = await WamClass.createInstance(hostGroupId, audioCtx);
    if (initialState && instance.audioNode?.setState) {
      await instance.audioNode.setState(initialState);
    }

    const onAutomation = () => emit();
    instance.audioNode?.addEventListener?.('wam-automation', onAutomation);
    const slot = { id: crypto.randomUUID(), slug, name: meta?.name || slug, instance, bypassed: false, gui: null, onAutomation };
    slots[channel].push(slot);
    rewireChannel(channel);
    emit();
    return slot;
  }

  function removeInsert(channel, slotId) {
    const idx = slots[channel]?.findIndex(s => s.id === slotId) ?? -1;
    if (idx < 0) return;
    const [slot] = slots[channel].splice(idx, 1);
    document.getElementById('wam-gui-dialog')?.closeSlot?.(slot);
    rewireChannel(channel);
    slot.instance?.audioNode?.removeEventListener?.('wam-automation', slot.onAutomation);
    if (slot.gui && slot.instance?.destroyGui) slot.instance.destroyGui(slot.gui);
    try { slot.instance?.audioNode?.disconnect(); slot.instance?.audioNode?.destroy?.(); } catch (_) {}
    emit();
  }

  function moveInsert(channel, slotId, delta) {
    const list = slots[channel];
    const idx = list?.findIndex(s => s.id === slotId) ?? -1;
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const [slot] = list.splice(idx, 1);
    list.splice(target, 0, slot);
    rewireChannel(channel);
    emit();
  }

  function setBypass(channel, slotId, bypassed) {
    const slot = slots[channel]?.find(s => s.id === slotId);
    if (!slot) return;
    slot.bypassed = Boolean(bypassed);
    rewireChannel(channel);
    emit();
  }

  async function getState() {
    const out = {};
    for (const ch of channelNames) {
      out[ch] = await Promise.all(slots[ch].map(async s => ({
        slug: s.slug,
        bypassed: s.bypassed,
        state: s.instance?.audioNode?.getState ? await s.instance.audioNode.getState() : null
      })));
    }
    return out;
  }

  async function setState(saved, missing = new Array()) {
    for (const ch of channelNames) {
      const desired = Array.isArray(saved?.[ch]) ? saved[ch] : new Array();
      const current = slots[ch];
      if (current.length === desired.length && current.every((slot, i) => slot.slug === desired[i]?.slug)) {
        for (const [i, slot] of current.entries()) {
          const item = desired[i];
          try {
            if (item.state && slot.instance?.audioNode?.setState) await slot.instance.audioNode.setState(item.state);
            if (slot.bypassed !== Boolean(item.bypassed)) setBypass(ch, slot.id, item.bypassed);
          } catch (err) {
            logger(`WAM state update failed (${item.slug}): ${err.message}`);
            missing.push(`WAM: ${item.slug}`);
          }
        }
        continue;
      }
      while (slots[ch].length) removeInsert(ch, slots[ch][0].id);
      for (const item of desired) {
        try {
          const slot = await addInsert(ch, item.slug, item.state);
          if (item.bypassed) setBypass(ch, slot.id, true);
        } catch (err) {
          logger(`WAM load failed (${item.slug}): ${err.message}`);
          missing.push(`WAM: ${item.slug}`);
        }
      }
    }
  }

  return {
    addInsert, removeInsert, moveInsert, setBypass, getState, setState,
    getSlots: ch => [...(slots[ch] || new Array())],
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); }
  };
}
