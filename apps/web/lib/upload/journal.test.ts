import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  JOURNAL_KEY_PREFIX,
  JOURNAL_MAX_AGE_MS,
  MemoryStore,
  createJournal,
  fingerprintOf,
  normalizeEtag,
  parseJournalEntry,
  type JournalEntry,
  type KeyValueStore,
} from './journal';

const SHA = 'a'.repeat(64);

function entry(uploadId: string, overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    uploadId,
    fileId: `file-${uploadId}`,
    releaseId: 'rel-1',
    path: 'model.gguf',
    sizeBytes: 1000,
    sha256: SHA,
    fingerprint: { name: 'model.gguf', sizeBytes: 1000, lastModified: 123 },
    partSizeBytes: 100,
    parts: {},
    createdAt: 10,
    updatedAt: 10,
    ...overrides,
  };
}

test('写入、读取、记录分片、整体替换、删除', () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  assert.equal(journal.get('u1'), null);
  journal.put(entry('u1'));
  assert.deepEqual(journal.get('u1'), entry('u1'));

  journal.recordPart('u1', 2, '"e2"', 20);
  journal.recordPart('u1', 1, null, 30);
  assert.deepEqual(journal.get('u1')?.parts, { '1': null, '2': '"e2"' });
  assert.equal(journal.get('u1')?.updatedAt, 30);

  journal.replaceParts('u1', { '3': '"e3"' }, 40);
  assert.deepEqual(journal.get('u1')?.parts, { '3': '"e3"' });

  // 没有这个会话的记录时，记录分片什么也不做（不会凭空造出一条不完整的记录）。
  journal.recordPart('missing', 1, '"e"', 50);
  journal.replaceParts('missing', {}, 50);
  assert.equal(journal.get('missing'), null);

  journal.remove('u1');
  assert.equal(journal.get('u1'), null);
  assert.equal(store.length, 0);
});

test('list 只列出自己的记录，按创建时间排序；别的键不受影响', () => {
  const store = new MemoryStore();
  store.setItem('damox_theme', 'dark');
  store.setItem('unrelated', '{"uploadId":"x"}');
  const journal = createJournal(() => store);
  journal.put(entry('later', { createdAt: 200 }));
  journal.put(entry('earlier', { createdAt: 100 }));
  assert.deepEqual(journal.list().map((item) => item.uploadId), ['earlier', 'later']);
  journal.remove('later');
  journal.remove('earlier');
  assert.equal(store.getItem('damox_theme'), 'dark');
  assert.equal(store.getItem('unrelated'), '{"uploadId":"x"}');
});

test('损坏或结构不对的记录当作不存在，prune 时清掉', () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  store.setItem(`${JOURNAL_KEY_PREFIX}broken`, '{not json');
  store.setItem(`${JOURNAL_KEY_PREFIX}wrong`, JSON.stringify({ uploadId: 'wrong', parts: [] }));
  store.setItem(`${JOURNAL_KEY_PREFIX}badsha`, JSON.stringify(entry('badsha', { sha256: 'xyz' })));
  store.setItem(`${JOURNAL_KEY_PREFIX}badpart`, JSON.stringify({ ...entry('badpart'), parts: { 'constructor': 'x' } }));
  journal.put(entry('good', { updatedAt: 1000 }));
  assert.equal(journal.get('broken'), null);
  assert.equal(journal.get('wrong'), null);
  assert.equal(journal.get('badsha'), null);
  assert.equal(journal.get('badpart'), null);
  assert.deepEqual(journal.list().map((item) => item.uploadId), ['good']);
  assert.equal(journal.prune(2000), 4);
  assert.equal(store.length, 1);
});

test('prune 删除长时间没有更新的记录', () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  const now = 100 * 24 * 60 * 60 * 1000;
  journal.put(entry('old', { updatedAt: now - JOURNAL_MAX_AGE_MS - 1 }));
  journal.put(entry('fresh', { updatedAt: now - 1000 }));
  assert.equal(journal.prune(now), 1);
  assert.deepEqual(journal.list().map((item) => item.uploadId), ['fresh']);
  assert.equal(journal.prune(now, 500), 1);
  assert.equal(journal.list().length, 0);
});

test('存储不可用、已满或抛错时静默退化', () => {
  const none = createJournal(() => null);
  none.put(entry('u1'));
  none.recordPart('u1', 1, 'e', 1);
  none.remove('u1');
  assert.equal(none.get('u1'), null);
  assert.deepEqual(none.list(), []);
  assert.equal(none.prune(1), 0);

  // 取存储本身就抛错（浏览器禁用了本地存储时访问 localStorage 会抛 SecurityError）。
  const denied = createJournal(() => {
    throw new Error('SecurityError');
  });
  denied.put(entry('u1'));
  assert.equal(denied.get('u1'), null);
  assert.deepEqual(denied.list(), []);

  // 配额已满：写入抛错，读取照常。
  const inner = new MemoryStore();
  inner.setItem(`${JOURNAL_KEY_PREFIX}kept`, JSON.stringify(entry('kept')));
  const full: KeyValueStore = {
    get length() {
      return inner.length;
    },
    key: (index) => inner.key(index),
    getItem: (key) => inner.getItem(key),
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: (key) => inner.removeItem(key),
  };
  const journal = createJournal(() => full);
  journal.put(entry('new'));
  journal.recordPart('kept', 1, '"e1"', 99);
  assert.equal(journal.get('new'), null);
  assert.deepEqual(journal.get('kept')?.parts, {}, '写不进去时保持原样');
});

test('parseJournalEntry 丢掉多余的字段，指纹缺失时为 null', () => {
  const parsed = parseJournalEntry(JSON.stringify({ ...entry('u1'), extra: 'x', fingerprint: 'nope' }));
  assert.ok(parsed, '应能解析');
  assert.equal((parsed as unknown as Record<string, unknown>).extra, undefined);
  assert.equal(parsed.fingerprint, null);
  assert.equal(parseJournalEntry(null), null);
  assert.equal(parseJournalEntry(''), null);
  assert.equal(parseJournalEntry('null'), null);
  assert.equal(parseJournalEntry('[]'), null);
});

test('文件指纹与 ETag 的比较', () => {
  const file = new File([new Uint8Array(5)], 'a.gguf', { lastModified: 1234 });
  assert.deepEqual(fingerprintOf(file), { name: 'a.gguf', sizeBytes: 5, lastModified: 1234 });
  assert.equal(fingerprintOf(new Blob([new Uint8Array(5)])), null, '没有文件名的数据块没有指纹');
  assert.equal(normalizeEtag('"ABCdef"'), 'abcdef');
  assert.equal(normalizeEtag('W/"abc"'), 'abc');
  assert.equal(normalizeEtag(' abc '), 'abc');
  assert.equal(normalizeEtag('"9b2cf535f27731c974343645a3985328-3"'), '9b2cf535f27731c974343645a3985328-3');
});
