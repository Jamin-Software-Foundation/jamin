// docs/orinayo-sections.js
export const ALL_SECTION_NAMES = Array.of(
  'ARRA', 'ARRB', 'ARRC', 'ARRD', 'ARRE', 'ARRF', 'ARRG', 'ARRH',
  'FILA', 'FILB', 'FILC', 'FILD', 'INT1', 'INT2', 'INT3', 'END1', 'END2', 'END3'
);

export function createEmptySectionPools() {
  return Object.fromEntries(
    ALL_SECTION_NAMES.map(s => Array.of(s, { drums: new Array(), bass: new Array(), chords: new Array() }))
  );
}

export function assignDrumSections({ sectionPools, entryId, sectionMs, barDurSec, totalBars, rmsList }) {
  const sortedRms = rmsList.filter(r => r > 0.005).sort((a, b) => a - b);
  const medianRms = sortedRms[Math.floor(sortedRms.length / 2)] || 0.1;

  // Bar 0 is the 1-bar count-in (INT1) when its RMS is lower than the main drum kit
  const hasCountInBar = totalBars > 4 && rmsList[0] < medianRms * 0.65;
  const startOffsetBars = hasCountInBar ? 1 : 0;

  if (hasCountInBar) {
    sectionPools.INT1.drums.push({ entryId, sliceIdx: 0, rms: rmsList[0] });
  }

  // Find the very last active crash/ending bar at the tail of the file for END1
  let lastCrashBar = totalBars - 1;
  while (lastCrashBar > startOffsetBars && rmsList[lastCrashBar] < medianRms * 0.45) {
    lastCrashBar--;
  }

  if (sectionMs.length <= 1) {
    for (let b = startOffsetBars; b < totalBars; b++) {
      if (rmsList[b] < 0.015) continue;
      const ref = { entryId, sliceIdx: b, rms: rmsList[b] };
      for (const sec of ALL_SECTION_NAMES) {
        if (sec === 'INT1' && hasCountInBar) continue;
        sectionPools[sec].drums.push(ref);
      }
    }
    sectionPools.END1.drums = Array.of({ entryId, sliceIdx: lastCrashBar, rms: rmsList[lastCrashBar] });
    return;
  }

  let cursorBars = startOffsetBars;
  const multiBarSecs = new Array();
  const oneBarFills = new Array();

  for (const ms of sectionMs) {
    const barsInSec = Math.max(1, Math.round((ms / 1000) / barDurSec));
    if (cursorBars < totalBars) {
      const clampedBars = Math.min(barsInSec, totalBars - cursorBars);
      if (clampedBars === 1) oneBarFills.push(cursorBars);
      else multiBarSecs.push({ startBar: cursorBars, numBars: clampedBars });
    }
    cursorBars += barsInSec;
  }

  const pushSecBars = (targetName, secObj) => {
    if (!secObj) return;
    for (let b = 0; b < secObj.numBars; b++) {
      const sIdx = secObj.startBar + b;
      if (sIdx < totalBars && rmsList[sIdx] >= 0.015) {
        sectionPools[targetName].drums.push({ entryId, sliceIdx: sIdx, rms: rmsList[sIdx] });
      }
    }
  };

  // END1 gets the final crash/cadence bar; END2/END3 get the last multi-bar section
  sectionPools.END1.drums.push({ entryId, sliceIdx: lastCrashBar, rms: rmsList[lastCrashBar] });
  if (multiBarSecs.length >= 2) {
    const endSec = multiBarSecs[multiBarSecs.length - 1];
    for (const endName of Array.of('END2', 'END3')) pushSecBars(endName, endSec);
  }

  // Map multi-bar sections across ARRA, ARRB, ARRC, ARRD, ARRE..ARRH
  const grooveSecs = multiBarSecs.length >= 3 ? multiBarSecs.slice(0, -1) : multiBarSecs;
  const arrTargets = Array.of('ARRA', 'ARRB', 'ARRC', 'ARRD', 'ARRE', 'ARRF', 'ARRG', 'ARRH');

  if (grooveSecs.length >= 4) {
    for (let idx = 0; idx < 8; idx++) {
      pushSecBars(arrTargets[idx], grooveSecs[idx % grooveSecs.length]);
    }
  } else {
    const mainBarIndices = new Array();
    for (const sec of grooveSecs) {
      for (let b = 0; b < sec.numBars; b++) {
        const sIdx = sec.startBar + b;
        if (sIdx < totalBars && rmsList[sIdx] >= 0.015) mainBarIndices.push(sIdx);
      }
    }
    const chunk = Math.max(1, Math.floor(mainBarIndices.length / 4));
    for (let v = 0; v < 4; v++) {
      const s = Math.min(v * chunk, Math.max(0, mainBarIndices.length - 1));
      const e = v === 3 ? mainBarIndices.length : Math.min(mainBarIndices.length, (v + 1) * chunk);
      for (let k = s; k < e; k++) {
        const sIdx = mainBarIndices[k];
        sectionPools[arrTargets[v]].drums.push({ entryId, sliceIdx: sIdx, rms: rmsList[sIdx] });
      }
    }
  }

  const sparseSec = grooveSecs.length >= 5 ? grooveSecs[4] : grooveSecs[0];
  for (const intName of Array.of('INT2', 'INT3')) pushSecBars(intName, sparseSec);

  for (const fIdx of oneBarFills) {
    if (rmsList[fIdx] >= 0.015) {
      const fRef = { entryId, sliceIdx: fIdx, rms: rmsList[fIdx] };
      for (const fName of Array.of('FILA', 'FILB', 'FILC', 'FILD')) sectionPools[fName].drums.push(fRef);
    }
  }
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
