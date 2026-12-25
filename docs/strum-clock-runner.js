// strum-clock-runner.js
import { StrumSeqPattern } from './strumseq-parser.js';
import { executeHumanizedStep } from './strum-humanizer.js';

const WORKER_CODE = `
  let intervalId = null;
  self.onmessage = (e) => {
    if (e.data === 'start') {
      if (intervalId) clearInterval(intervalId);
      intervalId = setInterval(() => self.postMessage('tick'), 5);
    } else if (e.data === 'stop') {
      if (intervalId) clearInterval(intervalId);
      intervalId = null;
    }
  };
`;

export class StrumClockRunner {
  constructor(voice, onTick = () => {}) {
    this.suppressTickUntilSec = 0;
    this.voice = voice;
    this.onTick = onTick;
    this.pattern = new StrumSeqPattern();
    this.bpm = this.pattern.bpm;
    this.seqStep = 1;
    this.audioCtx = null;
    this.barStartTimeSec = null;
    this.nextStepTimeSec = 0;
    this.gridStepCounter = 0;
    this.isRunning = false;
    this.getVoicingFn = null;
    this.getNextVoicingFn = null;
    this.tapTimes = Array.of();
    this.variation = 0;

    const blob = new Blob([WORKER_CODE], { type: 'application/javascript' });
    this.worker = new Worker(URL.createObjectURL(blob));
    this.worker.onmessage = () => this.onWorkerTick();
  }

  setAudioContext(ctx) { this.audioCtx = ctx; }
  setVariation(varIdx) { this.variation = Math.max(0, Math.min(7, Number(varIdx) || 0)); }
  nowSec() { return this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000; }

  loadXML(xmlText) {
    if (!this.pattern.parse(xmlText)) return false;
    this.bpm = this.pattern.bpm;
    return true;
  }

  syncBarStart(timeSec = this.nowSec()) { this.barStartTimeSec = timeSec; }

  getNearestStep(timeSec = this.nowSec()) {
    const sixteenthSec = 60 / this.bpm / 4;
    if (this.barStartTimeSec === null) this.barStartTimeSec = timeSec;
    const totalSteps = Math.max(0, Math.round((timeSec - this.barStartTimeSec) / sixteenthSec));
    return { totalSteps, stepNum: (totalSteps % 16) + 1, sixteenthSec };
  }

  executeStep(stepNum, voicing, barIndex = 0) {
    executeHumanizedStep({
      voice: this.voice,
      stepData: this.pattern.getStepData(stepNum),
      stepNum,
      voicing,
      nextVoicing: this.getNextVoicingFn?.() || null,
      bpm: this.bpm,
      variation: this.variation,
      barIndex
    });
  }

  startClock(getVoicingFn, getNextVoicingFn = null) {
    this.getVoicingFn = getVoicingFn;
    this.getNextVoicingFn = getNextVoicingFn;
    const now = this.nowSec();
    const { totalSteps, sixteenthSec } = this.getNearestStep(now);

    this.gridStepCounter = totalSteps;
    this.seqStep = (this.gridStepCounter % 16) + 1;
    const voicing = this.getVoicingFn();

    if (voicing) this.executeStep(this.seqStep, voicing, Math.floor(this.gridStepCounter / 16));
    this.onTick(this.seqStep);

    this.gridStepCounter += 1;
    this.nextStepTimeSec = this.barStartTimeSec + (this.gridStepCounter * sixteenthSec);
    this.isRunning = true;
    this.worker.postMessage('start');
  }

  onWorkerTick() {
    if (!this.isRunning || !this.getVoicingFn) return;
    const now = this.nowSec();
    const sixteenthSec = 60 / this.bpm / 4;

    if (now >= this.nextStepTimeSec - 0.002) {
      this.seqStep = (this.gridStepCounter % 16) + 1;
      const voicing = this.getVoicingFn();

      if (voicing && now >= this.suppressTickUntilSec) {
        this.executeStep(this.seqStep, voicing, Math.floor(this.gridStepCounter / 16));
      }
      this.onTick(this.seqStep);

      this.gridStepCounter += 1;
      this.nextStepTimeSec += sixteenthSec;
    }
  }

  stopClock() {
    this.isRunning = false;
    this.worker.postMessage('stop');
  }

  registerTap() {
    const nowMs = performance.now();
    this.tapTimes = this.tapTimes.filter(t => nowMs - t < 2500);
    this.tapTimes.push(nowMs);
    if (this.tapTimes.length >= 2) {
      const avg = this.tapTimes.slice(1).reduce((s, t, i) => s + (t - this.tapTimes.at(i)), 0) / (this.tapTimes.length - 1);
      this.bpm = Math.round(Math.min(240, Math.max(50, 60000 / avg)));
      this.barStartTimeSec = this.nowSec();
      return true;
    }
    return false;
  }
}
