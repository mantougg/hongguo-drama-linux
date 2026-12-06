// Offline App route ordering and safe, narrowly scoped recent-URL retention.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const file = path.resolve(__dirname, '../src/native/hongguo.js'), req = createRequire(file);
const vid = '7706910198895479870', sid = '7706908220253555737';
const failure = (code, extra) => Object.assign(new Error('PRIVATE_RESPONSE_SENTINEL'), { code, ...extra });
function fixture() {
  let now = 1000000, respond;
  const calls = [], module = { exports: {} };
  const app = { fetchModernAppPlayUrl: fetch, fetchAppPlayUrl: fetch };
  async function fetch(id, options) {
    calls.push({ id, ...options });
    return respond(id, options);
  }
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    module, exports: module.exports, Buffer, URL, AbortController, setTimeout, clearTimeout,
    Date: class extends Date { static now() { return now; } },
    console: { log() {}, warn() {} }, process: { env: {} },
    require: name => name === './app-source' ? app : req(name),
  }, { filename: file });
  const usable = (id, options) => {
    const variant = { url: `https://cdn.example/${id}/${options.sourceProvider}.mp4`, vid: id,
      source: 'app', sourceProvider: options.sourceProvider, width: 1080, height: 1920, contentKey: null };
    return { ...variant, variants: [variant, { ...variant, url: variant.url + '?backup=1' }] };
  };
  respond = usable;
  return { api: module.exports, calls, usable, set: value => { respond = value; }, advance: ms => { now += ms; },
    get: options => module.exports.fetchPlayUrlSingle(vid, sid, options) };
}
const checks = [
  ['failed route moves behind other routes even while its cached URL is fresh', async () => {
    const h = fixture(); await h.get();
    const stage = () => {};
    const result = await h.get({ deferRoutes: ['app-current'], contentType: '1001', quality: '1080p',
      role: 'foreground', onStage: stage, supplementDeadline: 42 });
    assert.equal(result.sourceProvider, 'app-video-tab-upstream');
    const call = h.calls.at(-1);
    assert.equal(call.route, 'video-tab-upstream'); assert.equal(call.contentType, '1001');
    assert.equal(call.quality, '1080p'); assert.equal(call.role, 'foreground');
    assert.equal(call.onStage, stage); assert.equal(call.supplementDeadline, 42);
  }],
  ['only empty/missing-model refreshes can retain a recent same-quality URL, without renewing its age', async () => {
    const h = fixture(), original = await h.get({ quality: '1080p' });
    h.advance(40000);
    h.set((_id, options) => { throw failure(options.route === 'video-tab' ? 'MISSING_MODEL' : 'EMPTY_RESPONSE'); });
    const stale = await h.get({ quality: '1080p', force: true });
    assert.equal(stale.url, original.url); assert.equal(stale.stale, true);
    assert.equal(h.calls.length, 7, 'all six profiles share a single refresh');
    h.advance(120000);
    assert.equal((await h.get({ quality: '1080p', force: true })).url, null);
  }],
  ['denial, throttling, incompatible quality, cancellation and supplement outcomes never revive old media', async () => {
    for (const [code, extra] of [['BUSINESS_REJECTED'], ['QUALITY_UNAVAILABLE'], ['UNSUPPORTED_CODEC'],
      ['INVALID_RESPONSE'], ['ERR_CANCELED'], ['SECURITY_BLOCKED'], ['MISSING_MODEL'],
      ['HTTP_FAILURE', { status: 429 }], ['HTTP_FAILURE', { status: 403 }],
      ['EMPTY_RESPONSE', { recovery: { stage: 'supplement' }, exhausted: true }]]) {
      const h = fixture(); await h.get();
      h.set((_id, options) => { throw failure(code, extra); });
      const result = await h.get({ force: true });
      assert.equal(result.url, null, code); assert.equal(result.stale, undefined);
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_RESPONSE_SENTINEL/);
    }
    const h = fixture(); await h.get();
    h.set((_id, options) => { throw failure(options.route === 'preload' ? 'EMPTY_RESPONSE' : 'QUALITY_UNAVAILABLE'); });
    assert.equal((await h.get({ force: true })).url, null, 'one empty route does not erase a later terminal result');
  }],
  ['episode, quality and content type each isolate the recent URL', async () => {
    const h = fixture(); await h.get({ quality: '1080p', contentType: '1004' });
    h.set(() => { throw failure('EMPTY_RESPONSE'); });
    for (const options of [{ quality: '720p' }, { quality: '1080p', contentType: '1001' }]) {
      assert.equal((await h.get(options)).url, null);
    }
    assert.equal((await h.api.fetchPlayUrlSingle('123', sid, { quality: '1080p' })).url, null);
    assert.equal((await h.get({ quality: '1080p', force: true })).stale, true);
  }],
  ['a failed primary or backup invalidates recent media and a deferred route cannot return stale', async () => {
    for (const backup of [false, true]) {
      const h = fixture(), original = await h.get();
      h.api.markAppMediaFailure(backup ? original.variants[1] : original);
      h.set(() => { throw failure('EMPTY_RESPONSE'); });
      assert.equal((await h.get({ force: true })).url, null);
    }
    const h = fixture(); await h.get();
    h.set(() => { throw failure('EMPTY_RESPONSE'); });
    assert.equal((await h.get({ deferRoutes: ['app-current'] })).url, null);
  }],
  ['forced refresh owns the cache when an older request finishes later', async () => {
    const h = fixture(); let release, entered;
    const started = new Promise(resolve => { entered = resolve; });
    h.set((id, options) => new Promise(resolve => { release = () => resolve(h.usable(id, options)); entered(); }));
    const old = h.get(); await started;
    h.set((id, options) => ({ ...h.usable(id, options), url: 'https://cdn.example/fresh.mp4' }));
    const fresh = await h.get({ force: true });
    release(); await old;
    assert.equal((await h.get()).url, fresh.url);
  }],
  ['cancelling one shared waiter preserves the remaining waiter and cancellation never starts another route', async () => {
    const h = fixture(); await h.get(); let entered, release;
    h.advance(31000);
    const started = new Promise(resolve => { entered = resolve; });
    h.set((_id, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(failure('ERR_CANCELED')), { once: true });
      release = () => reject(failure('EMPTY_RESPONSE')); entered();
    }));
    const first = new AbortController(), second = new AbortController();
    const a = h.get({ signal: first.signal }), b = h.get({ signal: second.signal });
    await started; first.abort();
    assert.equal((await a).url, null);
    h.set(() => { throw failure('EMPTY_RESPONSE'); }); release();
    assert.equal((await b).stale, true, 'the surviving waiter may use the safe recent URL');
    let cancelledEntered;
    const enteredAgain = new Promise(resolve => { cancelledEntered = resolve; });
    h.set((_id, { signal }) => new Promise((_resolve, reject) => {
      cancelledEntered(); signal.addEventListener('abort', () => reject(failure('ERR_CANCELED')), { once: true });
    }));
    const abort = new AbortController(), cancelled = h.get({ force: true, signal: abort.signal });
    await enteredAgain; const count = h.calls.length; abort.abort();
    assert.equal((await cancelled).url, null); await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.calls.length, count);
  }],
];
(async () => {
  let failed = 0;
  for (const [name, check] of checks) {
    try { await check(); console.log('PASS ' + name); }
    catch (error) { failed++; console.error('FAIL ' + name + ': ' + error.stack); }
  }
  process.exitCode = failed ? 1 : 0;
})();
