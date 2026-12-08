/**
 * 清空集成测试用的桶。
 *
 * 接口与异步任务的测试每跑一轮都会在桶里留下对象。本地的对象存储空间有限时（比如数据放在内存盘里），
 * 跑上几轮就会写满，表现为分片上传随机失败（存储返回「no space left on device」）。
 * 各工作区在跑测试之前（pretest）调用这个脚本；对象存储没有运行时什么都不做，纯单元测试不受影响。
 */
import { S3ObjectStore, loadConfig } from '@damox/api';
import { testEnv } from '@damox/api/testing';
import { emptyBucket } from './local-env';

async function main(): Promise<void> {
  const storage = loadConfig(testEnv()).storage;
  if (!storage) return;
  const store = new S3ObjectStore(storage);
  try {
    await store.ensureBucket();
  } catch {
    return;
  }
  const removed = await emptyBucket(store);
  if (removed > 0) process.stdout.write(`已清空测试桶 ${storage.bucket}（删除了 ${removed} 个对象）\n`);
}

main().catch((error: unknown) => {
  // 清理失败不应该挡住测试：真有问题，测试自己会报出来。
  process.stderr.write(`清空测试桶失败：${error instanceof Error ? error.message : String(error)}\n`);
});
