// Regression for upstream #217: obfuscated three-episode web previews are not a full directory.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { gunzipSync } = require('node:zlib');
const axios = require('axios');
const app = require('../src/native/app-source');
const hongguo = require('../src/native/hongguo');
const sid = '7706908220253555737';
const vid = '7706908220253555738';
const identity = { device_id: '7000000000000000001', iid: '7000000000000000002',
  cdid: '00000000-0000-4000-8000-000000000003' };
function transportFixture(respond) {
  const calls = [], signatures = [];
  let registrations = 0;
  const module = { exports: {} };
  const context = vm.createContext({ module, exports: module.exports, Buffer, URL, AbortSignal, console, setTimeout, clearTimeout,
    require(name) {
      if (name === './playback-device') return { getPlaybackDevice: async () => { registrations++; return identity; } };
      if (name === './playback-v5') return { signPlaybackV5(input) {
        signatures.push(input); return { url: input.base + '?signed=fixture', headers: { 'x-medusa': 'fixture' } };
      } };
      if (name === 'axios') return async options => { calls.push(options); return respond(options); };
      return require(name.startsWith('./') ? path.join(__dirname, '../src/native', name) : name);
    } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/native/app-source.js'), 'utf8'), context);
  return { ...module.exports, calls, signatures, registrations: () => registrations };
}
const page = (detail) => '<script>window._ROUTER_DATA=' + JSON.stringify({ loaderData: {
  'player_(series_id)/page': { isSuccess: true, series_id: sid, seriesDetail: { series_id: sid, ...detail } },
} }) + '</script>';
(async () => {
  const raw = `{"code":0,"data":{"video_data":{"series_id":${sid},"episode_cnt":2,"video_list":[` +
    `{"vid":${vid},"vid_index":1},{"vid":7706908220253555739,"vid_index":2}],` +
    `"series_title":${JSON.stringify('文字示例 "vid":7706908220253555740')}}}}`;
  const fixture = transportFixture(() => ({ status: 200, data: raw }));
  const detail = await fixture.fetchAppEpisodeList(sid);
  assert.equal(detail.series_id, sid);
  assert.equal(detail.video_list[0].vid, vid, '64-bit IDs must survive JSON parsing exactly');
  assert.equal(detail.video_list[1].vid, '7706908220253555739');
  assert.equal(detail.series_title, '文字示例 "vid":7706908220253555740', 'JSON-like text in titles must be unchanged');
  const request = fixture.calls[0];
  assert.match(request.url, /\/novel\/player\/video_detail\/v1\//);
  assert.equal(request.headers['Content-Encoding'], 'gzip');
  assert.equal(JSON.parse(gunzipSync(request.data)).series_id, sid);
  assert.equal(fixture.signatures[0].field21, 312);
  assert.equal(fixture.signatures[0].values.device_id, identity.device_id);
  assert.equal(request.preserveEpisodeIds, undefined, 'internal parsing option must not reach Axios');
  assert.equal(request.maxContentLength, 8 * 1024 * 1024);
  assert.ok(request.timeout > 0 && request.timeout <= 14000);
  for (const invalid of ['', 'v1_obfuscated', '1e9']) await assert.rejects(fixture.fetchAppEpisodeList(invalid), /编号/);
  await assert.rejects(fixture.fetchAppEpisodeList(sid, { deadline: Date.now() - 1 }), { code: 'ETIMEDOUT' });
  assert.equal(fixture.registrations(), 1, 'invalid or expired requests must not register a session');
  for (const [payload, pattern] of [
    [{ code: 0, data: { video_data: { series_id: '123' } } }, /不一致/],
    [{ code: 100, data: {} }, /拒绝/],
  ]) {
    const f = transportFixture(() => ({ status: 200, data: JSON.stringify(payload) }));
    await assert.rejects(f.fetchAppEpisodeList(sid), pattern);
  }
  const empty = transportFixture(() => ({ status: 200, data: '' }));
  await assert.rejects(empty.fetchAppEpisodeList(sid), { code: 'EMPTY_RESPONSE' });
  assert.equal(empty.calls.length, 1, 'empty detail responses must not spin');

  // 会话被拒时轮换匿名会话重试：新会话成功则整次调用成功；冷却拿到同一会话则如实失败。
  {
    const renewedIdentity = { ...identity, device_id: '7000000000000000009' };
    let current = identity, registrations = 0, detailCalls = 0;
    const moduleFixture = getPlaybackDeviceMock => {
      const module = { exports: {} };
      const context = vm.createContext({ module, exports: module.exports, Buffer, URL, AbortSignal, console, setTimeout, clearTimeout,
        require(name) {
          if (name === './playback-device') return { getPlaybackDevice: getPlaybackDeviceMock };
          if (name === './playback-v5') return { signPlaybackV5(input) { return { url: input.base + '?signed=fixture', headers: { 'x-medusa': 'fixture' } }; } };
          if (name === 'axios') return async () => {
            detailCalls++;
            return detailCalls === 1 ? { status: 200, data: JSON.stringify({ code: 8100035, message: 'verify' }) }
              : { status: 200, data: raw };
          };
          return require(name.startsWith('./') ? path.join(__dirname, '../src/native', name) : name);
        } });
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/native/app-source.js'), 'utf8'), context);
      return module.exports;
    };
    const detail = await moduleFixture(async (_requestJson, rejectedDevice) => {
      registrations++;
      if (rejectedDevice && current === identity) current = renewedIdentity;
      return current;
    }).fetchAppEpisodeList(sid);
    assert.equal(detail.series_id, sid, 'a renewed session must recover the directory');
    assert.equal(detail.video_list[0].vid, vid);
    assert.equal(detailCalls, 2, 'exactly one retry after session rotation');
    assert.equal(registrations, 2, 'renewal must go through the shared session manager');

    // 冷却期拿回同一会话：按原错误结束，不再重复请求。
    detailCalls = 0;
    await assert.rejects(moduleFixture(async () => identity).fetchAppEpisodeList(sid), { code: 'BUSINESS_REJECTED' });
    assert.equal(detailCalls, 1, 'no retry when the session manager returns the same identity');
  }

  const original = { get: axios.get, post: axios.post, detail: app.fetchAppEpisodeList, play: app.fetchAppPlayUrl, modern: app.fetchModernAppPlayUrl };
  try {
    const directory = { series_id: sid, series_title: '完整目录', episode_total_cnt: 2, video_list: [
      { vid: '7706908220253555739', vid_index: 2, content_type: 1001 },
      { vid, vid_index: 1, content_type: 1004 },
    ] };
    app.fetchAppEpisodeList = async () => directory;
    axios.get = async () => assert.fail('a complete App directory must not request web previews');
    axios.post = async () => assert.fail('a complete App directory must not request legacy preload');
    const result = await hongguo.fetchEpisodeList(sid, { force: true });
    assert.equal(result.source, 'app');
    assert.equal(result.total, 2);
    assert.deepEqual(result.episodes.map(e => [e.vid, e.vid_index, e.content_type]),
      [[vid, 1, '1004'], ['7706908220253555739', 2, '1001']]);
    app.fetchModernAppPlayUrl = app.fetchAppPlayUrl = async (id, options) => {
      assert.equal(id, directory.video_list[0].vid); assert.equal(options.contentType, '1001');
      return { url: 'https://v3-reading.qznovelvod.com/fixture.mp4', source: 'app' };
    };
    assert.ok((await hongguo.fetchPlayUrlSingle(directory.video_list[0].vid, sid, { force: true })).url);

    const cases = [
      { ...directory, series_id: '123' },
      { ...directory, video_list: [directory.video_list[0], directory.video_list[0]] },
      { ...directory, video_list: [{ vid: Number(vid), vid_index: 1 }] },
      { ...directory, episode_total_cnt: 3 },
      { ...directory, video_list: [{ vid, vid_index: 2 }] },
      { ...directory, video_list: [{ vid: 'v1_fake', vid_index: 1 }] },
      { ...directory, video_list: [{ vid, vid_index: 1, series_id: '123' }] },
    ];
    for (const invalid of cases) {
      app.fetchAppEpisodeList = async () => invalid;
      axios.get = async () => ({ data: page({ episode_cnt: 71, vid_list: ['11', '12', '13'] }) });
      axios.post = async () => ({ status: 200, headers: {}, data: Buffer.from(JSON.stringify({
        code: 0, data: { [sid]: { video_data: invalid } },
      })) });
      await assert.rejects(hongguo.fetchEpisodeList(sid, { force: true }), /不一致|无效|不完整/);
    }
    app.fetchAppEpisodeList = async () => { throw new Error('App unavailable'); };
    axios.get = async () => ({ data: page({ episode_cnt: 71, vid_list: ['v1_fake', 'v1_2', 'v1_3'] }) });
    axios.post = async () => ({ status: 200, headers: {}, data: Buffer.alloc(0) });
    await assert.rejects(hongguo.fetchEpisodeList(sid, { force: true }), /分集目录读取失败/);
  } finally {
    axios.get = original.get; axios.post = original.post; app.fetchAppEpisodeList = original.detail; app.fetchAppPlayUrl = original.play; app.fetchModernAppPlayUrl = original.modern;
  }
  console.log('PASS App episode directory: signed detail, exact IDs, complete ordering, identity and preview rejection');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
