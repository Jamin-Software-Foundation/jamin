import test from 'node:test';
import assert from 'node:assert/strict';
import { getBandMixerState, applyBandMixerState } from '../docs/band-mixer.js';

test('leader mixer snapshot applies volume and mute to every channel without sharing references', () => {
  const source = { drums: { volume: 0.25, muted: true }, voice2: { volume: 0.9, muted: false } };
  const snapshot = getBandMixerState(source);
  source.drums.volume = 1;
  const target = { drums: { volume: 1, muted: false }, voice2: { volume: 0, muted: true } };
  const updates = [];
  const updaters = { drums: () => updates.push('drums'), voice2: () => updates.push('voice2') };
  applyBandMixerState(snapshot, target, updaters);
  assert.deepEqual(target, { drums: { volume: 0.25, muted: true }, voice2: { volume: 0.9, muted: false } });
  assert.deepEqual(updates, ['drums', 'voice2']);
});

test('invalid mixer snapshot is rejected without partially changing channels', () => {
  const target = { drums: { volume: 1, muted: false }, voice2: { volume: 1, muted: false } };
  assert.throws(() => applyBandMixerState({
    drums: { volume: 0.25, muted: true }, voice2: { volume: 2, muted: false }
  }, target, { drums() {}, voice2() {} }), /Invalid mixer channel: voice2/);
  assert.deepEqual(target.drums, { volume: 1, muted: false });
});
