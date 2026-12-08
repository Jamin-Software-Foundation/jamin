import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../mobile-layout.js', import.meta.url), 'utf8');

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
