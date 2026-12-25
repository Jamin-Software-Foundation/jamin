globalThis.self ??= globalThis;
globalThis.window ??= globalThis;
globalThis.document ??= {
  addEventListener() {},
  getElementById() { return null; }
};
