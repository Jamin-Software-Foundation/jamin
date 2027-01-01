// test/helpers/mock-wam-env.js
export function createMockAudioContext() {
  const modules = new Array();
  function makeNode(name) {
    const targets = new Set();
    const events = new Array();
    const listeners = new Map();
    return {
      name,
      targets,
      events,
      addEventListener(type, fn) {
        let handlers = listeners.get(type);
        if (!handlers) listeners.set(type, handlers = new Set());
        handlers.add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); },
      connect(dest) { targets.add(dest); return dest; },
      disconnect(dest) { if (dest) targets.delete(dest); else targets.clear(); },
      scheduleEvents(...evts) { events.push(...evts); },
      destroy() { this.destroyed = true; }
    };
  }
  return {
    currentTime: 1.25,
    modules,
    makeNode,
    audioWorklet: {
      async addModule(url) { modules.push(url); }
    }
  };
}

export function createFakeWamDataUrl({ name, initialState = { mix: 0.5 } }) {
  const code = `
    export default class FakeWam {
      static async createInstance(groupId, audioCtx) {
        let state = ${JSON.stringify(initialState)};
        const node = audioCtx.makeNode(${JSON.stringify(name)});
        node.getState = async () => ({ ...state });
        node.setState = async next => { state = { ...state, ...next }; };
        return { groupId, audioNode: node };
      }
    }
  `;
  return `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
}
