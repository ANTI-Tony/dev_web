import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, failureFrom, goneTitle, isTakedown, issuesByPath, networkFailure, toApiError } from './api-error';

test('接口的错误格式原样带到页面：编码、说明、请求编号、逐项问题', () => {
  const failure = failureFrom(422, {
    error: {
      code: 'not_publishable',
      message: '还不能发布，请先处理下面的问题。',
      requestId: 'req_abc123',
      details: { problems: [{ code: 'license_required' }] },
      issues: [{ path: 'license', code: 'required', message: '请选择许可证。' }],
      retryAfterSeconds: 30,
    },
  });
  assert.deepEqual(failure, {
    status: 422,
    code: 'not_publishable',
    message: '还不能发布，请先处理下面的问题。',
    requestId: 'req_abc123',
    details: { problems: [{ code: 'license_required' }] },
    issues: [{ path: 'license', code: 'required', message: '请选择许可证。' }],
    retryAfterSeconds: 30,
  });

  // 响应体里没有请求编号时，用响应头里的。
  assert.equal(failureFrom(404, { error: { code: 'not_found', message: '没有找到这个仓库。' } }, 'req_from_header').requestId, 'req_from_header');
  assert.equal(failureFrom(404, { error: { code: 'not_found', message: '没有找到这个仓库。', requestId: 'req_body' } }, 'req_from_header').requestId, 'req_body');
  // 类型不对的可选字段忽略，不带进结果。
  const loose = failureFrom(429, { error: { code: 'rate_limited', message: '太频繁了。', issues: 'oops', retryAfterSeconds: '30', requestId: 42 } });
  assert.equal(loose.issues, undefined);
  assert.equal(loose.retryAfterSeconds, undefined);
  assert.equal(loose.requestId, null);
});

test('响应不是约定的格式时（网关报错页、空响应），按状态码给出能看懂的说明', () => {
  const malformed: unknown[] = [null, undefined, '', '<html>502 Bad Gateway</html>', 42, [], {}, { error: null }, { error: 'boom' }, { error: { code: 500, message: 'x' } }, { error: { code: 'x' } }];
  for (const body of malformed) {
    const failure = failureFrom(503, body, 'req_1');
    assert.equal(failure.status, 503);
    assert.equal(failure.code, 'http_503', JSON.stringify(body));
    assert.match(failure.message, /[一-鿿]/, '说明是中文的');
    assert.equal(failure.requestId, 'req_1');
  }
  // 每个常见状态码都有各自的说明；没见过的状态码带上数字。
  const messages = [401, 403, 404, 410, 413, 429, 500, 503].map((status) => failureFrom(status, null).message);
  assert.equal(new Set(messages).size, messages.length, '常见状态码的说明互不相同');
  assert.match(failureFrom(418, null).message, /418/);
  assert.equal(failureFrom(418, null).code, 'http_418');
});

test('请求没有到达服务：状态码记为 0，编码是 network_error', () => {
  const failure = networkFailure();
  assert.equal(failure.status, 0);
  assert.equal(failure.code, 'network_error');
  assert.match(failure.message, /网络/);
  assert.equal(failure.requestId, null);
});

test('ApiError：带着完整的错误信息，断网、限流和网关故障算作可以自动重试', () => {
  const error = new ApiError(failureFrom(413, { error: { code: 'quota_exceeded', message: '账号剩余空间不足。', requestId: 'req_q' } }));
  assert.ok(error instanceof Error, 'ApiError 是 Error');
  assert.equal(error.name, 'ApiError');
  assert.equal(error.message, '账号剩余空间不足。');
  assert.equal(error.status, 413);
  assert.equal(error.code, 'quota_exceeded');
  assert.equal(error.requestId, 'req_q');

  const transient = (status: number) => new ApiError(failureFrom(status, null)).transient;
  for (const status of [0, 429, 502, 503, 504]) assert.equal(transient(status), true, String(status));
  // 请求本身有问题时重试没有意义。
  for (const status of [400, 401, 403, 404, 409, 410, 413, 422]) assert.equal(transient(status), false, String(status));
});

test('toApiError：已经是 ApiError 的原样返回；取消和其他异常各有编码', () => {
  const original = new ApiError(failureFrom(409, { error: { code: 'path_exists', message: '这个路径已经有文件了。' } }));
  assert.equal(toApiError(original), original);

  const aborted = toApiError(new DOMException('The operation was aborted.', 'AbortError'));
  assert.equal(aborted.code, 'aborted');
  assert.equal(aborted.status, 0);

  for (const thrown of [new TypeError('Failed to fetch'), new Error('boom'), 'string', null, undefined, { status: 500 }]) {
    const error = toApiError(thrown);
    assert.ok(error instanceof ApiError, 'toApiError 总是返回 ApiError');
    assert.equal(error.code, 'network_error');
    assert.equal(error.transient, true);
  }
});

test('issuesByPath：每个字段取第一条说明，方便显示在对应的输入框下', () => {
  assert.deepEqual(issuesByPath(null), {});
  assert.deepEqual(issuesByPath(undefined), {});
  assert.deepEqual(issuesByPath({}), {});
  assert.deepEqual(issuesByPath({ issues: [] }), {});
  assert.deepEqual(
    issuesByPath({
      issues: [
        { path: 'name', code: 'too_big', message: '名称太长。' },
        { path: 'card.provenance.weightsSource', code: 'required', message: '请填写权重来源。' },
        { path: 'name', code: 'invalid', message: '第二条不显示。' },
      ],
    }),
    { name: '名称太长。', 'card.provenance.weightsSource': '请填写权重来源。' },
  );
});

test('410 的标题按原因区分：管理员下架，还是发布者自己删除或撤下', () => {
  // 管理员处置。
  assert.equal(goneTitle({ code: 'repo_taken_down' }, '仓库'), '这个仓库已下架');
  assert.equal(goneTitle({ code: 'release_taken_down' }, '版本'), '这个版本已下架');
  assert.equal(isTakedown({ code: 'repo_taken_down' }), true);
  assert.equal(isTakedown({ code: 'release_taken_down' }), true);

  // 发布者自己的操作：不说成「下架」。
  for (const code of ['repo_removed', 'release_removed', 'repo_no_public_release']) {
    assert.equal(isTakedown({ code }), false, code);
    assert.ok(!goneTitle({ code }, '仓库').includes('下架'), `${code} 的标题不应说成下架`);
  }
  assert.equal(goneTitle({ code: 'repo_removed' }, '仓库'), '这个仓库已被发布者删除');

  // 不认识的编码：中性的说法，带上对象的称呼。
  const fallback = goneTitle({ code: 'something_new' }, '版本');
  assert.ok(fallback.includes('版本') && !fallback.includes('下架'), fallback);
  assert.equal(isTakedown({ code: 'something_new' }), false);
});
