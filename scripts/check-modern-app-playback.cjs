// Offline coverage for the signed App profiles restored after the November web change.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { gunzipSync } = require('node:zlib');
const native = path.join(__dirname, '../src/native');
const vid = '7706910198895479870', sid = '7706908220253555737';
const identity = { device_id: '7000000000000000001', iid: '7000000000000000002', cdid: 'fixture' };
const media = 'https://v3-reading.qznovelvod.com/fixture.mp4';
const model = { video_list: { hd: { codec_type: 'h264', encrypt: false, main_url: media,
  video_meta: { vwidth: 1080, vheight: 1920, definition: '1080p' } } } };
function load(file, dependencies = {}) {
  const module = { exports: {} };
  const context = { module, exports: module.exports, Buffer, URL, URLSearchParams, AbortSignal, AbortController,
    setTimeout, clearTimeout, console: { log() {}, warn() {} }, process: { env: {} },
    require: name => Object.hasOwn(dependencies, name) ? dependencies[name]
      : require(name.startsWith('./') ? path.join(native, name) : name) };
  vm.runInNewContext(fs.readFileSync(path.join(native, file), 'utf8'), context);
  return module.exports;
}
function transport(payload) {
  const calls = [], signatures = [];
  let registrations = 0;
  const app = load('app-source.js', {
    './playback-device': { getPlaybackDevice: async () => { registrations++; return identity; } },
    './playback-v5': { signPlaybackV5(input) {
      signatures.push(input); return { url: input.base + '?signed=fixture', headers: { 'x-medusa': 'fixture' } };
    } },
    axios: async config => { calls.push(config); return { status: 200, headers: {}, data: payload }; },
  });
  return { ...app, calls, signatures, registrations: () => registrations };
}
const failure = (code, extra) => Object.assign(new Error('PRIVATE_RESPONSE_SENTINEL'), { code, ...extra });
(async () => {
  for (const contentType of ['1001', '1004']) {
    for (const [route, data] of [
      ['preload-backup', { [contentType]: { [vid]: { video_model: model } } }],
      ['player', { [contentType]: { [vid]: { video_model: model } } }],
      ['preload', { [contentType]: { [vid]: { video_model: model } } }],
      ['video-tab-upstream', { video_model_data: { [vid]: { video_model: JSON.stringify(model) } } }],
      ['video-tab', { [vid]: { video_model: model } }],
    ]) {
      const app = transport({ code: 0, data });
      const result = await app.fetchModernAppPlayUrl(vid, { route, contentType, quality: '1080p' });
      assert.equal(result.url, media); assert.equal(result.width, 1080); assert.equal(result.height, 1920);
      assert.equal(result.recovery.route, route); assert.equal(app.calls.length, 1);
      const request = app.calls[0], signature = app.signatures[0];
      assert.ok(request.timeout > 0 && request.timeout <= (route === 'preload' ? 6000 : route === 'preload-backup' ? 3500 : 4000));
      assert.equal(signature.values.device_id, identity.device_id);
      assert.equal(signature.field21, route === 'video-tab-upstream' ? 377 : 312);
      assert.equal(signature.compactEnvelope, ['preload', 'video-tab-upstream'].includes(route));
      if (['preload', 'preload-backup', 'player'].includes(route)) {
        assert.match(request.url, new RegExp('multi_video_model/' + (route === 'player' ? 'player' : 'preload') + '/v1'));
        assert.equal(request.method, 'POST'); assert.equal(request.headers['Content-Encoding'], 'gzip');
        const body = JSON.parse(gunzipSync(request.data));
        assert.deepEqual(body.mixed_video_id_map, { [contentType]: [vid] });
        assert.equal(body.biz_param.need_all_video_definition, true);
        assert.equal(body.biz_param.device_level, route === 'preload-backup' ? 4 : 2);
        assert.equal(result.sourceProvider, { preload: 'app-current', 'preload-backup': 'app-preload-backup', player: 'app-player' }[route]);
        assert.ok(result.variants.every(variant => variant.sourceProvider === result.sourceProvider));
      } else {
        assert.equal(request.method, 'GET'); assert.equal(signature.values.video_id, vid);
        assert.match(request.url, /video_tab\/multi_video_model\/v1/);
      }
    }
  }
  for (const [payload, code] of [
    [{ code: 0, data: { video_model_data: { '999': { video_model: model } } } }, 'MISSING_MODEL'],
    [{ code: 9, data: { [vid]: { video_model: model } } }, 'BUSINESS_REJECTED'],
    [{ code: 0, data: { [vid]: { video_model: 'invalid' } } }, 'INVALID_RESPONSE'],
    [{ code: 0, data: { [vid]: { video_model: { video_list: { hd: {
      ...model.video_list.hd, main_url: 'https://127.0.0.1/private' } } } } } }, 'SECURITY_BLOCKED'],
    [{ code: 0, data: { [vid]: { video_model: { video_list: { hd: {
      ...model.video_list.hd, video_meta: { vwidth: 720, vheight: 1280 } } } } } } }, 'QUALITY_UNAVAILABLE'],
  ]) {
    await assert.rejects(transport(payload).fetchModernAppPlayUrl(vid, { quality: '1080p' }), { code });
  }
  const missingSupplement = transport({ code: 0, data: { [vid]: { video_model: {
    fallback_api: 'https://vod.snssdk.com/info',
  } } } });
  await assert.rejects(missingSupplement.fetchModernAppPlayUrl(vid), error =>
    error.code === 'MISSING_MODEL' && error.recovery?.stage === 'supplement');
  assert.equal(missingSupplement.calls.length, 2, 'a supplement failure ends this route');
  const invalid = transport({});
  await assert.rejects(invalid.fetchModernAppPlayUrl('v1_fake'), /编号/);
  await assert.rejects(invalid.fetchModernAppPlayUrl(vid, { deadline: Date.now() - 1 }), { code: 'ETIMEDOUT' });
  await assert.rejects(invalid.fetchModernAppPlayUrl(vid, { signal: AbortSignal.abort() }));
  assert.equal(invalid.registrations(), 0); assert.equal(invalid.calls.length, 0);

  // Retry only transport/empty-model failures, and preserve terminal security/quality decisions.
  const terminal = ['BUSINESS_REJECTED', 'INVALID_RESPONSE', 'SECURITY_BLOCKED', 'QUALITY_UNAVAILABLE',
    'INLINE_ENCRYPTION_MISSING', 'SUPPLEMENT_MISMATCH', 'ERR_CANCELED'];
  for (const code of [...terminal, 'EMPTY_RESPONSE']) {
    const calls = [];
    const hongguo = load('hongguo.js', { './app-source': {
      fetchModernAppPlayUrl: async (_vid, options) => {
        calls.push(options.route);
        throw failure(code, code === 'EMPTY_RESPONSE' ? { recovery: { stage: 'supplement' } } : {});
      },
      fetchAppPlayUrl: async () => assert.fail('terminal failures must not try a different profile'),
    } });
    const result = await hongguo.fetchPlayUrlSingle(vid, sid, { force: true, quality: '1080p' });
    assert.equal(result.url, null); assert.deepEqual(calls, ['preload']);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_RESPONSE_SENTINEL/);
  }
  const calls = [];
  const hongguo = load('hongguo.js', { './app-source': {
    fetchModernAppPlayUrl: async (_vid, options) => {
      calls.push(options.route);
      if (options.route === 'preload') throw failure('EMPTY_RESPONSE');
      assert.equal(options.contentType, '1001');
      return { url: media, source: 'app' };
    },
    fetchAppPlayUrl: async () => assert.fail('working modern routes must skip obsolete model requests'),
  } });
  assert.equal((await hongguo.fetchPlayUrlSingle(vid, sid, { contentType: '1001' })).url, media);
  assert.deepEqual(calls, ['preload', 'video-tab-upstream']);
  const exhausted = [];
  const unavailable = load('hongguo.js', { './app-source': {
    fetchModernAppPlayUrl: async (_vid, options) => { exhausted.push(options); throw failure('MISSING_MODEL'); },
    fetchAppPlayUrl: async (_vid, options) => { exhausted.push(options); throw failure('EMPTY_RESPONSE'); },
  } });
  assert.equal((await unavailable.fetchPlayUrlSingle(vid, sid, { force: true })).url, null);
  assert.deepEqual(exhausted.map(options => options.route), ['preload', 'video-tab-upstream', 'video-tab', 'preload-backup', 'player', 'legacy']);
  assert.ok(exhausted[5].deadline <= Date.now() + 12000);
  assert.equal(new Set(exhausted.slice(0, 5).map(options => options.deadline)).size, 1, 'routes share one deadline');

  const controller = new AbortController();
  let entered, cancelledCalls = 0;
  const started = new Promise(resolve => { entered = resolve; });
  const cancellable = load('hongguo.js', { './app-source': {
    fetchModernAppPlayUrl: async (_vid, { signal }) => {
      cancelledCalls++; entered();
      return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(failure('ERR_CANCELED')), { once: true }));
    },
    fetchAppPlayUrl: async () => assert.fail('cancelled requests must not continue'),
  } });
  const pending = cancellable.fetchPlayUrlSingle(vid, sid, { signal: controller.signal });
  await started; controller.abort();
  assert.equal((await pending).url, null);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cancelledCalls, 1);
  console.log('PASS modern App playback: V5 profiles, response identity, quality/security, bounded recovery and cancellation');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
