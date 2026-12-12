import test from 'node:test';
import assert from 'node:assert/strict';
import { CRKDStrummerEngine } from '../docs/crkd-strummer-engine.js';
import { crkdProfile } from '../docs/crkd-gamepad.js';

globalThis.DOMParser = class {
  parseFromString() {
    return {
      querySelector: () => ({ getAttribute: () => null }),
      querySelectorAll: () => []
    };
  }
};
globalThis.Worker = class {
  postMessage() {}
};

function setup(mode, autoHold, autoStrum = true) {
  const calls = [];
  const engine = new CRKDStrummerEngine({
    voices: {
      noteOnVoice: (...args) => calls.push(['on', ...args]),
      noteOffVoice: (...args) => calls.push(['off', ...args])
    }
  });
  engine.playMode = mode;
  engine.autoHold = autoHold;
  engine.autoStrum = autoStrum;
  engine.clock.pattern.events = [{ articulation: 72, velocity: 100, begin: 1, end: 2 }];
  const update = (...pressed) => engine.gamepad.update({
    buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: pressed.includes(index) }))
  });
  return { engine, calls, update };
}

function assertReleased(calls) {
  for (const voice of [0, 1]) {
    const on = calls.filter(call => call[0] === 'on' && call[1] === voice).map(call => call[2]).sort();
    const off = calls.filter(call => call[0] === 'off' && call[1] === voice).map(call => call[2]).sort();
    assert.ok(on.length, `voice ${voice} played notes`);
    assert.deepEqual(off, on, `voice ${voice} released every note`);
  }
}

for (const mode of ['STRUMSEQ', 'BOOM_CHICK', 'ARP_YELLOW', 'ARP_BLUE', 'ARP_ORANGE']) {
  test(`${mode} releases both voices at neutral unless auto-hold is enabled`, async () => {
    for (const autoHold of [false, true]) {
      const { engine, calls, update } = setup(mode, autoHold);
      const fret = crkdProfile.frets[2];
      update(fret);
      update(fret, crkdProfile.strum[1]);
      update();

      if (autoHold) {
        assert.equal(calls.filter(call => call[0] === 'off').length, 0);
        update(crkdProfile.whammy);
        update();
      }

      await new Promise(resolve => setTimeout(resolve, 70));
      assertReleased(calls);
      assert.equal(engine.clock.isRunning, false);
      assert.deepEqual(engine.voice.activeStrings, [null, null, null, null, null, null]);
      assert.deepEqual(engine.voice.activePadNotes, []);
      engine.stop();
    }
  });
}

test('manual STRUMSEQ cancels delayed strum notes when released', async () => {
  const { engine, calls, update } = setup('STRUMSEQ', false, false);
  const fret = crkdProfile.frets[2];
  update(fret);
  update(fret, crkdProfile.strum[1]);
  update();
  await new Promise(resolve => setTimeout(resolve, 70));
  assertReleased(calls);
  assert.equal(calls.filter(call => call[0] === 'on' && call[1] === 0).length, 1);
  engine.stop();
});

for (const mode of ['STRUMSEQ', 'BOOM_CHICK', 'ARP_YELLOW', 'ARP_BLUE', 'ARP_ORANGE']) {
  test(`${mode} keeps notes sounding when neutral with a fret held`, async () => {
    const { engine, calls, update } = setup(mode, false);
    const fret = crkdProfile.frets[2];
    update(fret);
    update(fret, crkdProfile.strum[1]);
    update(fret);
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.ok(calls.some(call => call[0] === 'on' && call[1] === 0));
    assert.ok(calls.some(call => call[0] === 'on' && call[1] === 1));
    assert.equal(calls.filter(call => call[0] === 'off').length, 0);
    assert.equal(engine.clock.isRunning, mode === 'STRUMSEQ');
    engine.stop();
  });
}

test('strum release is detected while the whammy is held', () => {
  const { engine, calls, update } = setup('ARP_YELLOW', false);
  const fret = crkdProfile.frets[2];
  update(fret);
  update(fret, crkdProfile.strum[1]);
  update(crkdProfile.whammy);
  assertReleased(calls);
  update();
  engine.stop();
});

test('strum release uses physical frets while whammy commands suppress fret updates', () => {
  const { engine, calls, update } = setup('ARP_YELLOW', false);
  const fret = crkdProfile.frets[2];
  update(fret);
  update(fret, crkdProfile.strum[1]);
  update(crkdProfile.strum[1]);
  update(crkdProfile.whammy, fret, crkdProfile.strum[1]);
  update(crkdProfile.whammy, fret);
  assert.equal(calls.filter(call => call[0] === 'off').length, 0);
  update();
  engine.stop();
});

test('no-fret whammy stops an auto-held sequence until the next strum', () => {
  const { engine, update } = setup('STRUMSEQ', true);
  const fret = crkdProfile.frets[2];
  update(fret);
  update(fret, crkdProfile.strum[1]);
  update();
  assert.equal(engine.clock.isRunning, true);
  update(crkdProfile.whammy);
  update();
  assert.equal(engine.clock.isRunning, false);
  update(fret);
  update(fret, crkdProfile.strum[1]);
  assert.equal(engine.clock.isRunning, true);
  engine.stop();
});

test('old duration timers do not silence retriggered notes', async () => {
  for (const mute of [false, true]) {
    const { engine, calls } = setup('ARP_YELLOW', false);
    engine.voice.pluckString(0, 60, 100, 30);
    if (mute) engine.voice.muteAllStrings();
    engine.voice.pluckString(0, 60, 100);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.deepEqual(calls, [['on', 0, 60, 100], ['off', 0, 60], ['on', 0, 60, 100]]);
    assert.equal(engine.voice.activeStrings[0], 60);
    engine.stop();
  }
});

test('duration-limited notes still release normally', async () => {
  const { engine, calls } = setup('ARP_YELLOW', false);
  engine.voice.pluckString(0, 60, 100, 20);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(calls, [['on', 0, 60, 100], ['off', 0, 60]]);
  assert.equal(engine.voice.activeStrings[0], null);
  engine.stop();
});
