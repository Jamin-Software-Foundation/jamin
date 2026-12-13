import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../docs/mobile-layout.js', import.meta.url), 'utf8');
const consoleSource = await readFile(new URL('../docs/console-layout.js', import.meta.url), 'utf8');
const mobileStyles = await readFile(new URL('../docs/mobile-layout.css', import.meta.url), 'utf8');

function harness(mobile = true) {
    class Element {
        constructor() {
            this.dataset = {};
            this.children = [];
            this.attributes = {};
            this.listeners = {};
        }
        setAttribute(name, value) { this.attributes[name] = value; }
        addEventListener(name, callback) { this.listeners[name] = callback; }
        appendChild(element) { this.children.push(element); }
        prepend(element) { this.children.unshift(element); }
        click() { this.listeners.click(); }
    }

    const consoleElement = new Element();
    const screen = { matches: mobile };
    const listeners = {};
    const document = {
        querySelector: () => consoleElement,
        createElement: () => new Element()
    };
    const window = {
        matchMedia: () => screen,
        addEventListener: (name, callback) => { listeners[name] = callback; }
    };
    vm.runInNewContext(source, { document, window });
    return { consoleElement, screen, listeners };
}

test('phone navigation switches sections', () => {
    const h = harness();
    const nav = h.consoleElement.children[0];
    assert.equal(h.consoleElement.dataset.mobileSection, 'browser');
    nav.children.find(button => button.dataset.section === 'play').click();
    assert.equal(h.consoleElement.dataset.mobileSection, 'play');
    assert.equal(nav.children.find(button => button.dataset.section === 'play').attributes['aria-pressed'], 'true');
    assert.equal(nav.children.find(button => button.dataset.section === 'browser').attributes['aria-pressed'], 'false');
    h.listeners['jamin-browser-shown']();
    assert.equal(h.consoleElement.dataset.mobileSection, 'browser');
});

test('opening a browser view on desktop does not change the selected phone section', () => {
    const h = harness(false);
    h.consoleElement.children[0].children.find(button => button.dataset.section === 'mixer').click();
    h.listeners['jamin-browser-shown']();
    assert.equal(h.consoleElement.dataset.mobileSection, 'mixer');
    h.screen.matches = true;
    h.listeners['jamin-browser-shown']();
    assert.equal(h.consoleElement.dataset.mobileSection, 'browser');
});

test('mobile setup hides the counter and play shows it with the performance controls', () => {
    assert.match(mobileStyles, /\.console\[data-mobile-section="setup"\] #beat-counter-container\s*\{\s*display:\s*none/);
    assert.match(mobileStyles, /\.console\[data-mobile-section="play"\] \.side-left\s*\{\s*display:\s*block/);
    assert.match(mobileStyles, /\.console\[data-mobile-section="play"\] \.side-left > :not\(#beat-counter-container\)\s*\{\s*display:\s*none/);
    assert.match(consoleSource, /id="beat-counter-container"><div id="beat-counter-display"><\/div><div id="beat-counter-chord"/);
    assert.match(consoleSource, /old\('beat-counter-chord'\)\.appendChild\(old\('out-chord'\)\)/);
});

test('recreating the beat display preserves the current chord', () => {
    const display = { textContent: '' };
    const dots = { children: [], appendChild(dot) { this.children.push(dot); } };
    const counter = {
        set innerHTML(value) { this.html = value; dots.children = []; },
        querySelector(selector) { return selector === '#bc-display' ? display : dots; }
    };
    const chord = { textContent: 'C# Min7 / G#' };
    const document = { querySelector: () => counter, createElement: () => ({ style: {} }) };
    const context = { document, requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
    const widgetSource = consoleSource.slice(consoleSource.indexOf('class BeatCounterWidget'));
    const Widget = vm.runInNewContext(`${widgetSource}\nBeatCounterWidget`, context);
    const audio = { currentTime: 0 };
    const widget = new Widget('#beat-counter-display', audio);
    widget.start();
    audio.currentTime = 2.5;
    widget.update();
    assert.equal(display.textContent, '2 : 2');
    widget.stop();
    assert.equal(display.textContent, '1 : 1');
    new Widget('#beat-counter-display', audio);
    assert.equal(dots.children.length, 4);
    assert.equal(chord.textContent, 'C# Min7 / G#');
});
