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
      update(fret);

      if (autoHold) {
        assert.equal(calls.filter(call => call[0] === 'off').length, 0);
        update();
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
  update(fret);
  await new Promise(resolve => setTimeout(resolve, 70));
  assertReleased(calls);
  assert.equal(calls.filter(call => call[0] === 'on' && call[1] === 0).length, 1);
  engine.stop();
});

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

for (const mode of ['STRUMSEQ', 'BOOM_CHICK', 'ARP_YELLOW', 'ARP_BLUE', 'ARP_ORANGE']) {
  test(`${mode} releases only old auto-held strings one bar after a chord change`, t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { engine, calls } = setup(mode, true);
    engine.clock.bpm = 120;
    engine.handleFretChange(4);
    engine.handleStrum('down');
    engine.voice.muteAllStrings();
    engine.voice.pluckString(5, 90, 100);
    engine.handleFretChange(8);
    engine.handleStrum('down');
    engine.voice.pluckString(4, 91, 100);
    t.mock.timers.tick(1999);
    assert.equal(calls.filter(call => call[0] === 'off' && call[2] === 90).length, 0);
    t.mock.timers.tick(1);
    assert.equal(calls.filter(call => call[0] === 'off' && call[2] === 90).length, 1);
    assert.equal(engine.voice.activeStrings[4], 91);
    engine.stop();
  });
}

test('old chord cleanup does not stop a retriggered or shared pitch', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, calls } = setup('ARP_YELLOW', true);
  engine.clock.bpm = 60;
  engine.handleFretChange(4);
  engine.handleStrum('down');
  engine.voice.muteAllStrings();
  engine.voice.pluckString(4, 90, 100);
  engine.voice.pluckString(5, 91, 100);
  engine.handleFretChange(8);
  engine.handleStrum('down');
  engine.voice.pluckString(4, 90, 100);
  engine.voice.pluckString(3, 91, 100);
  const before = calls.length;
  t.mock.timers.tick(4000);
  assert.equal(calls.slice(before).filter(call => call[0] === 'off' && [90, 91].includes(call[2])).length, 0);
  assert.equal(engine.voice.activeStrings[4], 90);
  assert.equal(engine.voice.activeStrings[3], 91);
  assert.equal(engine.voice.activeStrings[5], null);
  engine.stop();
});

test('whammy stops previous and current notes and cancels pending chord cleanup', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, calls } = setup('ARP_YELLOW', true);
  engine.handleFretChange(4);
  engine.handleStrum('down');
  engine.voice.pluckString(5, 90, 100);
  engine.handleFretChange(8);
  engine.handleStrum('down');
  engine.executeWhammyCommand(0);
  assert.equal(engine.voice.activeStrings[5], null);
  assert.deepEqual(engine.voice.activePadNotes, []);
  assert.equal(engine.voice.chordReleaseTimers.size, 0);
  const before = calls.length;
  t.mock.timers.tick(5000);
  assert.equal(calls.length, before);
  engine.stop();
});

test('successive chord changes retain independent one-bar deadlines', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, calls } = setup('ARP_YELLOW', true);
  engine.clock.bpm = 120;
  engine.handleFretChange(4);
  engine.handleStrum('down');
  engine.voice.muteAllStrings();
  engine.voice.pluckString(5, 90, 100);
  engine.handleFretChange(8);
  engine.handleStrum('down');
  t.mock.timers.tick(1000);
  engine.voice.pluckString(4, 91, 100);
  engine.handleFretChange(16);
  engine.handleStrum('down');
  t.mock.timers.tick(1000);
  assert.equal(calls.filter(call => call[0] === 'off' && call[2] === 90).length, 1);
  assert.equal(calls.filter(call => call[0] === 'off' && call[2] === 91).length, 0);
  t.mock.timers.tick(1000);
  assert.equal(calls.filter(call => call[0] === 'off' && call[2] === 91).length, 1);
  engine.stop();
});

test('a chord change cancels pending strums from the prior chord', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { engine, calls } = setup('STRUMSEQ', true, false);
  engine.handleFretChange(4);
  engine.handleStrum('down');
  assert.ok(engine.voice.pendingStrums.size > 0);
  engine.handleFretChange(8);
  engine.handleStrum('down');
  const before = calls.length;
  t.mock.timers.tick(100);
  const currentNotes = engine.getCommittedVoicing().strings.filter(note => note !== null);
  assert.ok(calls.slice(before).filter(call => call[0] === 'on' && call[1] === 0)
    .every(call => currentNotes.includes(call[2])));
  engine.stop();
});

test('without auto-hold, chord changes do not schedule delayed cleanup', () => {
  const { engine } = setup('ARP_YELLOW', false);
  engine.handleFretChange(4);
  engine.handleStrum('down');
  engine.handleFretChange(8);
  engine.handleStrum('down');
  assert.equal(engine.voice.chordReleaseTimers.size, 0);
  engine.stop();
});
