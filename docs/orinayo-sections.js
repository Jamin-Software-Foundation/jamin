// docs/orinayo-sections.js
export const ALL_SECTION_NAMES = Array.of(
  'ARRA', 'ARRB', 'ARRC', 'ARRD', 'ARRE', 'ARRF', 'ARRG', 'ARRH',
  'FILA', 'FILB', 'FILC', 'FILD', 'BRKA', 'BRKB', 'BRKC', 'BRKD',
  'INT1', 'INT2', 'INT3', 'END1', 'END2', 'END3'
);

export function createEmptySectionPools() {
  return Object.fromEntries(
    ALL_SECTION_NAMES.map(s => Array.of(s, { drums: new Array(), bass: new Array(), chords: new Array() }))
  );
}

export function assignDrumSections({ sectionPools, entryId, sectionMs, barDurSec, totalBars, rmsList }) {
  const pushBars = (targetName, startBar, numBars, allowQuiet = false) => {
    const pool = sectionPools[targetName];
    if (!pool) return;
    for (let b = 0; b < numBars; b++) {
      const sIdx = startBar + b;
      if (sIdx >= 0 && sIdx < totalBars && (allowQuiet || rmsList[sIdx] >= 0.010)) {
        pool.drums.push({ entryId, sliceIdx: sIdx, rms: rmsList[sIdx] });
      }
    }
  };

  // Standard OrinAyo 5-value header: [msInt1, msArrX, msFilX, msBrk, msEnd1]
  // Total layout = INT1 + (ARRA + FILA) + (ARRB + FILB) + (ARRC + FILC) + (ARRD + FILD) + BRK + END1
  if (sectionMs.length >= 5) {
    const [msInt1, msArrX, msFilX, msBrk, msEnd1] = sectionMs;
    const toBars = (ms) => (ms <= 0 ? 0 : Math.max(1, Math.round((ms / 1000) / barDurSec)));

    const barsInt1 = toBars(msInt1);
    const barsArrX = Math.max(1, toBars(msArrX));
    const barsFilX = toBars(msFilX);
    const barsBrk  = toBars(msBrk);
    const barsEnd1 = Math.max(1, toBars(msEnd1));

    let cursor = 0;

    // 1. INT1 (and INT2/INT3)
    if (barsInt1 > 0) {
      pushBars('INT1', cursor, barsInt1, true);
      pushBars('INT2', cursor, barsInt1, true);
      pushBars('INT3', cursor, barsInt1, true);
      cursor += barsInt1;
    }

    // 2. ARRA..ARRD & FILA..FILD interleaved pairs starting right after INT1
    const letters = Array.of('A', 'B', 'C', 'D');
    for (const letter of letters) {
      pushBars(`ARR${letter}`, cursor, barsArrX, true);
      cursor += barsArrX;
      if (barsFilX > 0) {
        pushBars(`FIL${letter}`, cursor, barsFilX, true);
        cursor += barsFilX;
      }
    }

    // 3. BRKA..BRKD
    if (barsBrk > 0) {
      for (const letter of letters) {
        pushBars(`BRK${letter}`, cursor, barsBrk, true);
      }
      cursor += barsBrk;
    }

    // 4. END1 (final bar of ending section) & END2/END3 (full ending section)
    const endStart = Math.min(cursor, Math.max(0, totalBars - 1));
    const endCount = Math.max(1, Math.min(barsEnd1, totalBars - endStart));
    pushBars('END1', endStart + endCount - 1, 1, true);
    pushBars('END2', endStart, endCount, true);
    pushBars('END3', endStart, endCount, true);
    return;
  }

  const activeBars = [];
  for (let b = 0; b < totalBars; b++) {
    if (rmsList[b] < 0.015) continue;
    activeBars.push({ entryId, sliceIdx: b, rms: rmsList[b] });
  }
  if (!activeBars.length) {
    activeBars.push({ entryId, sliceIdx: 0, rms: rmsList[0] || 0 });
  }

  const letters = Array.of('A', 'B', 'C', 'D');
  const splitSize = Math.max(1, Math.ceil(activeBars.length / letters.length));
  for (let i = 0; i < letters.length; i++) {
    const start = i * splitSize;
    sectionPools[`ARR${letters[i]}`].drums.push(...activeBars.slice(start, start + splitSize));
  }

  sectionPools.INT1.drums.push({ entryId, sliceIdx: 0, rms: rmsList[0] || 0 });
  sectionPools.END1.drums.push(activeBars.at(-1));
  const fillBar = activeBars[Math.max(0, activeBars.length - 2)];
  for (const letter of letters) sectionPools[`FIL${letter}`].drums.push(fillBar);
}

export function finalizeSectionPools(sectionPools) {
  for (const hStem of Array.of('bass', 'chords')) {
    const items = sectionPools.ARRB[hStem].slice().sort((a, b) => a.rms - b.rms);
    if (items.length >= 2) {
      const mid = Math.ceil(items.length / 2);
      sectionPools.ARRA[hStem] = sectionPools.ARRE[hStem] = items.slice(0, mid);
      sectionPools.ARRB[hStem] = sectionPools.ARRF[hStem] = items;
      sectionPools.ARRC[hStem] = sectionPools.ARRG[hStem] = items.slice(mid - 1);
      sectionPools.ARRD[hStem] = sectionPools.ARRH[hStem] = items.slice(-1);
    }
  }

  const mirrorPairs = Array.of(
    Array.of('ARRE', 'ARRA'), Array.of('ARRF', 'ARRB'),
    Array.of('ARRG', 'ARRC'), Array.of('ARRH', 'ARRD')
  );
  for (const [altSec, baseSec] of mirrorPairs) {
    if (!sectionPools[altSec].drums.length && sectionPools[baseSec].drums.length) {
      sectionPools[altSec].drums.push(...sectionPools[baseSec].drums);
    }
  }

  const fallbackDrums = sectionPools.ARRB.drums.length ? sectionPools.ARRB.drums : sectionPools.ARRA.drums;
  for (const sec of ALL_SECTION_NAMES) {
    if (!sectionPools[sec].drums.length && fallbackDrums.length) {
      sectionPools[sec].drums.push(...fallbackDrums.slice(-2));
    }
  }
}
