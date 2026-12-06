// Exercise the actual React effect across source changes with controlled GPU cleanup.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { transformSync } = require('esbuild');
const lifecycle = require('../src/videoEnhancement.js');
const source = path.resolve(__dirname, '../src/components/VideoEnhancement.jsx');
const code = transformSync(fs.readFileSync(source, 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function fixture(factory) {
  const canvas = { style: { visibility: 'hidden' }, width: 640, height: 360 };
  const events = new Map(), statuses = [], created = [], session = lifecycle.createAnime4KSession();
  let effect, cleanup;
  const video = { style: {}, readyState: 2, videoWidth: 640, videoHeight: 360, paused: true,
    addEventListener: (name, callback) => events.set(name, callback), removeEventListener: name => events.delete(name) };
  const react = { createElement: () => null, useRef: () => ({ current: canvas }), useId: () => 'fixture',
    useLayoutEffect: callback => { effect = callback; } };
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, AbortController, console,
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    require: name => name === 'react' ? react : name.endsWith('.css') ? {} : {
      ...lifecycle, createAnime4KSession: () => session,
      createAnime4KRenderer: async (...args) => { created.push(args); return factory(created.length, ...args); },
    },
  });
  return { canvas, video, statuses, created, session, events,
    mount(source) {
      module.exports.default({ videoRef: { current: video }, source,
        enhancement: { mode: 'anime4k', strength: 50, setStatus: value => statuses.push(value) } });
      cleanup = effect();
    },
    unmount() { cleanup?.(); cleanup = null; },
  };
}
(async () => {
  const release = deferred(); let oldDraws = 0, newDraws = 0;
  const h = fixture(index => index === 1
    ? { draw: async () => { oldDraws++; return true; }, dispose: () => release.promise }
    : { draw: async () => { newDraws++; return true; }, dispose: async () => true });
  h.mount('first'); await flush(); assert.equal(oldDraws, 1);
  h.unmount(); h.mount('second'); await flush();
  assert.equal(h.created.length, 1, 'new renderer waits until old backing resources detach');
  assert.equal(h.canvas.style.visibility, 'hidden');
  release.resolve(true); await flush(); assert.equal(h.created.length, 2); assert.equal(newDraws, 1);
  assert.equal(h.canvas.style.visibility, 'visible'); h.unmount(); assert.equal(h.events.size, 0);
  console.log('PASS source changes wait for renderer disposal before showing a new canvas');

  const initialization = deferred(), staleRelease = deferred(); let staleDraws = 0;
  const stale = fixture(index => index === 1 ? initialization.promise
    : { draw: async () => true, dispose: async () => true });
  stale.mount('old'); await flush(); stale.unmount(); stale.mount('latest'); await flush();
  assert.equal(stale.created.length, 1);
  initialization.resolve({ draw: async () => { staleDraws++; return true; }, dispose: () => staleRelease.promise });
  await flush(); assert.equal(stale.created.length, 1); assert.equal(staleDraws, 0);
  staleRelease.resolve(true); await flush(); assert.equal(stale.created.length, 2); stale.unmount();
  console.log('PASS a superseded initialization is disposed and never draws into the new source');

  const blocked = fixture(() => ({ draw: async () => true, dispose: async () => false }));
  blocked.mount('first'); await flush(); blocked.unmount(); blocked.mount('second'); await flush();
  assert.equal(blocked.session.isBlocked(), true); assert.equal(blocked.created.length, 1);
  assert.equal(blocked.canvas.style.visibility, 'hidden');
  assert.ok(blocked.statuses.some(value => value?.state === 'error' && /显卡增强已暂停/.test(value.message)));
  blocked.unmount();
  console.log('PASS unsafe cleanup blocks further GPU initialization and restores the original picture');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
