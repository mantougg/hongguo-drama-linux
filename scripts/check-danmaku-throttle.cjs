// 弹幕网关限流的离线回归：限流响应形态（code 0 + 空列表 + 游标停滞/缺失）
// 必须触发原地重试而不是「未返回有效分页」，真实稀疏剧集不受重试影响。
const assert = require('node:assert/strict');
const danmaku = require('../src/native/danmaku.js');

const SERIES = '770000000000000001';
const VID = '770000000000000002';

/** 构造一页上游响应。rows 为原始弹幕行；cursor 与 extra 可控。 */
const page = ({ rows = 0, hasMore = true, cursor = 30000, extra = cursor, status = '1' } = {}) => ({
  code: 0,
  data: {
    common_list_info: { has_more: hasMore, cursor: JSON.stringify({ end_offset_time: cursor }), total: rows * 3 },
    ...(extra === null ? {} : { extra: { next_query_danmaku_list_time: extra } }),
    data_list: Array.from({ length: rows }, (_, i) => ({
      comment: {
        comment_id: `c${i}`,
        offset_time: (i + 1) * 1000,
        common: { group_id: VID, status, content: { text: `弹幕${i}` } },
        expand: {},
      },
    })),
  },
});

/** 记录每次 transport 收到的 start_offset_time，返回可编程的假传输层。 */
function fakeTransport(script) {
  const calls = [];
  const transport = async (url, body) => {
    const parsed = JSON.parse(body);
    calls.push(parsed.business_param.start_offset_time);
    const step = script[Math.min(calls.length - 1, script.length - 1)];
    return { data: typeof step === 'function' ? step(calls.length - 1, parsed) : step };
  };
  return { transport, calls };
}

const run = options => danmaku.fetchDanmaku({
  seriesId: SERIES, vid: VID, transport: options.transport,
  firstWindowRetryMs: 0, ...options,
});

(async () => {
  // 1) 限流形态：首页空（游标 30000），推进一页后游标停滞 → 原地重试后拿到数据
  {
    danmaku.resetDanmakuCache();
    const { transport, calls } = fakeTransport([
      page({ rows: 0 }),                    // 首页：空列表，游标 30000
      page({ rows: 2, hasMore: false, cursor: 60000, extra: null }), // 停滞窗口原地重试后恢复并收尾
    ]);
    const r = await run({ transport });
    assert.equal(r.success, true, `限流恢复后应成功：${r.error}`);
    assert.equal(r.total, 2);
    assert.equal(calls.length, 2, `应恰好请求 2 次，实际 ${calls.length}`);
    assert.deepEqual(calls, [0, 30000], '重试必须停留在停滞窗口（start=30000）');
  }

  // 2) 限流持续：游标每页都一样 → 原地重试两次后如实失败，且不再误报「分页」
  {
    danmaku.resetDanmakuCache();
    const { transport, calls } = fakeTransport([page({ rows: 0 })]);
    const r = await run({ transport });
    assert.equal(r.success, false);
    assert.match(r.error, /限流/);
    assert.equal(r.items.length, 0);
    assert.equal(calls.length, 4, `前进一页 + 原地重试两次，应共 4 次请求，实际 ${calls.length}`);
    assert.deepEqual(calls, [0, 30000, 30000, 30000], '首次空页照常推进，停滞页原地重试');
  }

  // 3) 缺失游标的限流形态（has_more=true 但无 cursor/extra）→ 原地重试后恢复
  {
    danmaku.resetDanmakuCache();
    const { transport, calls } = fakeTransport([
      page({ rows: 0, cursor: null, extra: null }),
      page({ rows: 1, hasMore: false, cursor: null, extra: null }),
    ]);
    const r = await run({ transport });
    assert.equal(r.success, true, `缺失游标也应重试恢复：${r.error}`);
    assert.equal(r.total, 1);
    assert.deepEqual(calls, [0, 0]);
  }

  // 4) 真实稀疏剧集：空窗口但游标正常前进 → 不触发原地重试
  {
    danmaku.resetDanmakuCache();
    const { transport, calls } = fakeTransport([
      page({ rows: 0, cursor: 30000 }),     // 首个窗口真没弹幕，游标前进
      page({ rows: 1, cursor: 60000 }),     // 下一窗口有弹幕
      page({ rows: 0, hasMore: false, cursor: 60000, extra: null }), // 收尾
    ]);
    const r = await run({ transport });
    assert.equal(r.success, true);
    assert.equal(r.total, 1);
    assert.deepEqual(calls, [0, 30000, 60000], `稀疏剧集不应原地重试：${JSON.stringify(calls)}`);
  }

  // 5) 本集真的没有弹幕（has_more=false）→ 不重试，如实报「暂无弹幕」
  {
    danmaku.resetDanmakuCache();
    const { transport, calls } = fakeTransport([page({ rows: 0, hasMore: false, cursor: null, extra: null })]);
    const r = await run({ transport });
    assert.equal(r.success, true);
    assert.equal(r.total, 0);
    assert.equal(r.notice, '本集暂无弹幕');
    assert.equal(calls.length, 1);
  }

  // 6) 已拿到部分弹幕后的停滞页：不重试、不判失败（沿用既有截断语义）
  {
    danmaku.resetDanmakuCache();
    const { transport, calls } = fakeTransport([
      page({ rows: 2, cursor: 30000 }),
      page({ rows: 0, cursor: 30000 }),     // 游标停滞，但已有数据
    ]);
    const r = await run({ transport });
    assert.equal(r.success, true, `部分数据不应判失败：${r.error}`);
    assert.equal(r.total, 2);
    assert.equal(r.partial, false);
    assert.deepEqual(calls, [0, 30000]);
  }

  danmaku.resetDanmakuCache();
  console.log('PASS danmaku throttle: static-cursor empty pages retry in place, honest failure, sparse episodes unaffected');
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
