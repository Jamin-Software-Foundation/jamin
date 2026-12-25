import test from 'node:test';
import assert from 'node:assert/strict';
import { createIRCabinet } from '../docs/ir-cabinet.js';

test('clearing an impulse response restores the dry cabinet path', () => {
  const nodes = [];
  const gain = () => ({ gain: { value: 0 }, connect() {} });
  const ctx = {
    sampleRate: 1,
    createBuffer: () => ({ getChannelData: () => new Float32Array(2) }),
    createGain: () => { const node = gain(); nodes.push(node); return node; },
    createConvolver: () => ({ connect() {}, buffer: null })
  };
  const cabinet = createIRCabinet(ctx, {});
  cabinet.setBypass(true);
  cabinet.setAudioBuffer({}, 'assets/USER_IR/test.wav');
  assert.equal(cabinet.getState().irPath, 'assets/USER_IR/test.wav');
  assert.equal(nodes[1].gain.value, 1);
  assert.equal(nodes[2].gain.value, 0);
  cabinet.clearIR();
  assert.equal(cabinet.getState().irPath, null);
  assert.equal(nodes[1].gain.value, 0);
  assert.equal(nodes[2].gain.value, 1);
});
