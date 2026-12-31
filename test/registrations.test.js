import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistrationManager } from '../docs/registrations.js';

function setup(initial = {}) {
  const old = { document: globalThis.document, localStorage: globalThis.localStorage, window: globalThis.window };
  const storage = new Map(Object.entries(initial));
  const elements = Object.fromEntries(['btn-reg-save', 'btn-reg-recall', 'btn-reg-rename'].map(id => [id, {
    addEventListener(type, handler) { this[type] = handler; }
  }]));
  elements['reg-select'] = { value: '1', options: Array.from({ length: 20 }, () => ({})) };
  elements['auto-fill'] = { checked: false };
  const logs = [];
  let answer = null, allowed = true, stateCalls = 0;
  globalThis.document = { getElementById: id => elements[id] };
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  globalThis.window = { prompt: () => answer };
  const create = () => createRegistrationManager({
    getState: async () => { stateCalls++; return { key: 'C', currentVariation: 0 }; },
    applyState: async () => {}, voices: { getState: async () => ({}), setState: async () => [] },
    mixerState: {}, mixerUpdaters: {}, logger: message => logs.push(message), canRecall: () => allowed
  });
  return {
    create, elements, storage, logs,
    answer: value => { answer = value; }, allow: value => { allowed = value; },
    get stateCalls() { return stateCalls; },
    restore: () => Object.assign(globalThis, old)
  };
}

test('labels persist, survive saves and can be renamed or cleared without changing registration settings', async () => {
  const h = setup({ 'jamin-registration-1': JSON.stringify({ version: 1, performance: { key: 'D' }, voices: {} }) });
  try {
    const manager = h.create();
    const select = h.elements['reg-select'];
    assert.equal(select.options[0].textContent, 'Reg 1 ●');
    await manager.recall(1);
    h.answer('  Dance set  ');
    h.elements['btn-reg-rename'].click();
    assert.equal(select.options[0].textContent, 'Reg 1 - Dance set ●');
    assert.equal(JSON.parse(h.storage.get('jamin-registration-1')).performance.key, 'D');
    assert.equal(manager.getLastRecalled().label, 'Dance set');
    h.create();
    assert.equal(select.options[0].textContent, 'Reg 1 - Dance set ●');
    await h.elements['btn-reg-save'].click();
    assert.equal(JSON.parse(h.storage.get('jamin-registration-1')).label, 'Dance set');
    h.answer(null);
    h.elements['btn-reg-rename'].click();
    assert.equal(JSON.parse(h.storage.get('jamin-registration-1')).label, 'Dance set');
    h.answer('  ');
    h.elements['btn-reg-rename'].click();
    assert.equal(select.options[0].textContent, 'Reg 1 ●');
    assert.equal(JSON.parse(h.storage.get('jamin-registration-1')).label, '');
  } finally { h.restore(); }
});

test('naming requires a saved slot and is blocked during band mode; invalid saved data is not overwritten', async () => {
  const h = setup({ 'jamin-registration-2': 'invalid json' });
  try {
    h.create();
    h.answer('New name');
    h.elements['btn-reg-rename'].click();
    assert.match(h.logs.at(-1), /empty/);
    assert.equal(h.storage.has('jamin-registration-1'), false);
    h.elements['reg-select'].value = '2';
    await h.elements['btn-reg-save'].click();
    assert.equal(h.storage.get('jamin-registration-2'), 'invalid json');
    assert.equal(h.stateCalls, 0);
    assert.match(h.logs.at(-1), /save error/);
    h.allow(false);
    h.elements['btn-reg-rename'].click();
    assert.match(h.logs.at(-1), /band mode/);
  } finally { h.restore(); }
});

test('renaming another slot or applying a band registration does not change the recalled or local slots', async () => {
  const first = JSON.stringify({ version: 1, label: 'First', voices: {} });
  const second = JSON.stringify({ version: 1, label: 'Second', voices: {} });
  const h = setup({ 'jamin-registration-1': first, 'jamin-registration-2': second });
  try {
    const manager = h.create();
    await manager.recall(1);
    h.elements['reg-select'].value = '2';
    h.answer('Other');
    h.elements['btn-reg-rename'].click();
    assert.equal(manager.getLastRecalled().label, 'First');
    const stored = h.storage.get('jamin-registration-2');
    await manager.applyRegistration({ version: 1, label: 'Band leader', voices: {} });
    assert.equal(h.storage.get('jamin-registration-1'), first);
    assert.equal(h.storage.get('jamin-registration-2'), stored);
    assert.equal(h.elements['reg-select'].options[1].textContent, 'Reg 2 - Other ●');
  } finally { h.restore(); }
});
