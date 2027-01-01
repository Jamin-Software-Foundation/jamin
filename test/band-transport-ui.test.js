// test/band-transport-ui.test.js
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.self = globalThis;
globalThis.window = globalThis;

const { createStyleAndTransportController } = await import('../docs/style-transport-controller.js');
const { createBandBridge } = await import('../docs/band-session-bridge.js');

function harness() {
  class Element {
    constructor(value = '') {
      this.value = value;
      this.textContent = '';
      this.style = {};
      this.handlers = {};
      this.attributes = {};
      this.dataset = {};
      this.options = Array.of();
      this.classList = { add() {}, remove() {}, toggle() {} };
    }
    addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
    dispatchEvent(event) { for (const handler of this.handlers[event.type] || []) handler({ target: this }); }
    setAttribute(name, value) { this.attributes[name] = value; }
    replaceChildren() {}
    appendChild() {}
    remove() {}
    querySelector() { return new Element(); }
  }
  const tempoInput = new Element('0'), keyInput = new Element('C');
  const elements = { 'lbl-tempo': new Element(), 'style-tempo': new Element() };
  const choices = Array.of(0, 1, 2).map(intro => Object.assign(new Element(), { dataset: { intro: String(intro) } }));
  const oldDoc = globalThis.document;
  globalThis.document = {
    getElementById: id => (elements[id] ||= new Element()),
    createElement: id => new Element(id),
    querySelectorAll: selector => selector === '.intro-choice' ? choices : Array.of()
  };

  const state = { tempo: 120, isPlaying: false, currentVariation: -1 };
  const calls = { publish: 0, restart: 0, sync: new Array(), rig: new Array(), key: 0, select: new Array(), wam: new Array() };
  const arranger = {
    getState: () => state,
    setIntroEnding: value => { state.introEnding = value; },
    restart: () => { calls.restart++; },
    syncPlayback: (playing, position) => { calls.sync.push(Array.of(playing, position)); state.isPlaying = playing; },
    setVariation: value => { state.currentVariation = value; }
  };

  const entry = { name: 'Song.kst' };
  const styleGroups = new Map(Array.of(Array.of('Pop', Array.of(entry))));
  let selectedStyleInfo = null, styleLoaded = false;

  const selectStyle = async (item, path) => {
    calls.select.push(Array.of(item.name, path));
    selectedStyleInfo = { name: item.name, path };
    styleLoaded = true;
  };

  const rigBridge = {
    regs: { isRecalling: () => false, getLastRecalled: () => null, applyRegistration: async () => {} },
    syncMode() {},
    syncTempo: bpm => calls.rig.push(bpm)
  };
  const bandStub = { publishState: () => { calls.publish++; }, active: () => false, isLeader: () => true };

  const ctrl = createStyleAndTransportController({
    tempoInput, keyInput, arranger,
    strummer: { clock: {}, voice: { stopPadChord() {}, muteAllStrings() {} } },
    kstMidiEngine: { setBpm() {} },
    getRigBridge: () => rigBridge,
    getBand: () => bandStub,
    noteNames: Array.of('C', 'D'),
    syncKeyToVoices: () => { calls.key++; },
    voices: { setTransposeBoth() {}, getState: async () => ({ voices: Array.of({}, {}) }), setState: async () => Array.of() }
  });

  const actionHandlers = {};
  const fakeRoom = {
    makeAction(name) {
      return {
        send: async () => {},
        onMessage: fn => { actionHandlers[name] = fn; },
        onReceive: () => {}
      };
    },
    onError() {},
    onPeerJoin: fn => { actionHandlers.join = fn; },
    onPeerLeave() {},
    onPeerStream() {},
    getSelf: async () => ({ peerId: 'guest', roomId: 'room~leader' }),
    leave: async () => {}
  };

  const oldLoc = globalThis.location;
  const oldHist = globalThis.history;
  globalThis.location = { href: 'https://example.test', hash: '#band=room~leader' };
  globalThis.history = { replaceState() {} };

  const bandSession = createBandBridge({
    getAudio: () => null,
    ensureMixer: () => ({ master: {} }),
    getWamRack: () => ({ setState: async s => calls.wam.push(s) }),
    broadcaster: { getDefaultRelayUrl: () => 'wss://relay.example.test' },
    joinRoomFn: () => fakeRoom,
    rolePlugin: () => ({}),
    guitar: { strummer: { stop() {} }, setEnabled() {} },
    midi: { clearActiveNotes() {}, disconnectMidi() {} },
    rigBridge,
    voices: { getState: async () => ({ voices: Array.of({}, {}) }), setState: async () => Array.of() },
    arranger,
    mixerState: {},
    mixerUpdaters: {},
    stylePreview: { stop() {} },
    voiceRouting: { setBandMode() {} },
    pptPresenter: { clear() {} },
    styleGroups,
    selectStyle,
    renderStyles() {},
    renderTempoLabel: ctrl.renderTempoLabel,
    syncKeyToVoices: () => { calls.key++; },
    initializeAssets: async () => {},
    getRootDir: () => ({}),
    ensureRootDir: async () => {},
    getSelectedStyle: () => selectedStyleInfo,
    clearSelectedStyle: ctrl.clearSelectedStyle,
    isStyleLoaded: () => styleLoaded,
    keyInput,
    tempoInput,
    noteNames: Array.of('C', 'D'),
    logger() {}
  });

  const applyLeaderState = async (kind, payload) => {
    await new Promise(r => setImmediate(r));
    actionHandlers.join?.({ peerId: 'leader', roles: Array.of('admin') });
    await actionHandlers['band-control']?.({ type: 'state', kind, value: payload }, { peerId: 'leader', roles: Array.of('admin') });
    await new Promise(r => setImmediate(r));
  };

  return {
    tempoInput, keyInput, elements, choices, state, calls, ctrl, applyLeaderState,
    restore: async () => {
      try { if (bandSession.active()) await elements['band-leave']?.handlers?.click?.[0]?.(); } catch {}
      globalThis.document = oldDoc;
      globalThis.location = oldLoc;
      globalThis.history = oldHist;
    }
  };
}

test('guest applies transport metadata before any local tempo input', async () => {
  const h = harness();
  try {
    const transport = {
      style: { path: 'Pop', name: 'Song.kst' }, key: 'D', tempoShift: 2,
      introEnding: 1, playing: true, playbackId: 7, position: 3
    };
    await h.applyLeaderState('transport', transport);
    assert.equal(h.tempoInput.value, '2');
    assert.equal(h.keyInput.value, 'D');
    assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: +2');
    assert.equal(h.elements['style-tempo'].textContent, '135 BPM');
    assert.equal(h.choices[1].attributes['aria-pressed'], 'true');
    assert.deepEqual(h.calls.select, Array.of(Array.of('Song.kst', 'Pop')));
    assert.equal(h.calls.key, 1);
    assert.equal(h.calls.rig.at(-1), 135);
    assert.equal(h.calls.sync.length, 1);
    assert.equal(h.calls.sync[0][0], true);
    assert.ok(h.calls.sync[0][1] >= 3);
    assert.equal(h.calls.publish, 0);

    await h.applyLeaderState('transport', { ...transport, tempoShift: -2, playing: false });
    assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: -2');
    assert.equal(h.elements['style-tempo'].textContent, '107 BPM');
    assert.equal(h.calls.sync.at(-1)[0], false);
    assert.equal(h.calls.select.length, 1);
  } finally { await h.restore(); }
});

test('tempo input and reset each update transport once', async () => {
  const h = harness();
  try {
    assert.equal(h.elements['lbl-tempo'].style.cursor, 'pointer');
    h.tempoInput.value = '2';
    h.tempoInput.dispatchEvent({ type: 'input' });
    assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: +2');
    assert.equal(h.elements['style-tempo'].textContent, '135 BPM');
    assert.equal(h.calls.publish, 1);

    h.tempoInput.value = '-2';
    h.tempoInput.dispatchEvent({ type: 'input' });
    assert.equal(h.calls.publish, 2);
    h.state.isPlaying = true;
    h.elements['lbl-tempo'].dispatchEvent({ type: 'click' });
    assert.equal(h.tempoInput.value, '0');
    assert.equal(h.elements['lbl-tempo'].textContent, 'Tempo Shift Step: 0');
    assert.equal(h.calls.restart, 1);
    h.elements['lbl-tempo'].dispatchEvent({ type: 'click' });
    assert.equal(h.calls.restart, 1);
    assert.equal(h.tempoInput.handlers.input.length, 1);
    assert.equal(h.elements['lbl-tempo'].handlers.click.length, 1);
  } finally { await h.restore(); }
});

test('guest loads the leader WAM effect rack state', async () => {
  const h = harness();
  try {
    const state = Object.fromEntries(Array.of('master', 'drums', 'bass', 'chords', 'voice1', 'voice2').map(channel => Array.of(channel, Array.of())));
    state.master = Array.of({ slug: 'reverb', bypassed: true, state: { mix: 0.5 } });
    await h.applyLeaderState('wam', state);
    assert.deepEqual(h.calls.wam, Array.of(state));
  } finally { await h.restore(); }
});
