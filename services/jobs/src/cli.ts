/**
 * 后台任务的运维命令行。
 *
 *   npm run -w @damox/jobs cli -- status               队列概况与最近一次对账
 *   npm run -w @damox/jobs cli -- drain [秒]            处理一批积压的任务（默认最多 60 秒）
 *   npm run -w @damox/jobs cli -- reconcile [--dry-run] 立即对账；--dry-run 只报告、不改动任何东西
 *   npm run -w @damox/jobs cli -- gc                    立即回收到期的内容
 *   npm run -w @damox/jobs cli -- watch                 立即做一次预算与积压巡检
 *   npm run -w @damox/jobs cli -- maintenance           立即按保留期清理
 *   npm run -w @damox/jobs cli -- dead                  列出死信任务
 *   npm run -w @damox/jobs cli -- retry <任务编号>       把一个死信任务放回队列
 *   npm run -w @damox/jobs cli -- pause <理由>           暂停所有后台处理（恢复数据库后先执行这个）
 *   npm run -w @damox/jobs cli -- resume                恢复后台处理
 *
 * 对象备份（需要 BACKUP_S3_*；status 不带 --list 时不需要）：
 *   npm run -w @damox/jobs cli -- backup status [--list]            备份进度（awaitingPurge 是加急清除后还没清掉的副本）；
 *                                                                   --list 时列出备份桶逐个对照
 *   npm run -w @damox/jobs cli -- backup run [--limit N]            立即备份一轮（只复制还没有备份的）
 *   npm run -w @damox/jobs cli -- backup verify [--deep] [--sample N]
 *                                                                   恢复演练：以当前数据库为准核对备份桶；有问题时退出码为 1
 *   npm run -w @damox/jobs cli -- backup restore [--dry-run] [--blob <内容编号>]...
 *                                                                   把主桶里缺失的对象从备份复制回去；--dry-run 只列出将要取回的
 *   npm run -w @damox/jobs cli -- backup prune-unknown --older-than-days N [--dry-run]
 *                                                                   清掉备份桶里数据库不认识的旧对象
 *
 * 存储探测（只需要 S3_*，不需要数据库；--backup 时需要 BACKUP_S3_*）：
 *   npm run -w @damox/jobs cli -- storage-probe [--origin <站点来源>] [--backup]
 *                                                                   在真实的桶上把应用会发出的每一种请求走一遍，核对它依赖的行为，
 *                                                                   结束时清掉自己建的对象。接入新桶、换令牌之后执行；
 *                                                                   有不通过的项时退出码为 1
 */
import { S3ObjectStore, createContext, loadConfig } from '@damox/api';
import { backupStatus, pruneUnknown, restoreFromBackup, runBackup, verifyBackup } from './backup';
import { drainOnce } from './drain';
import { jobsPaused, setJobsPaused } from './flags';
import { gcBlobs } from './handlers/gc';
import { maintenance } from './handlers/maintenance';
import { reconcileStorage } from './handlers/reconcile';
import { watch } from './handlers/watch';
import { retryDead } from './queue';
import { runStorageProbe } from './storage-probe';

const print = (line: string) => process.stdout.write(`${line}\n`);
const printJson = (value: unknown) => print(JSON.stringify(value, null, 2));

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help') {
    print('用法见 services/jobs/src/cli.ts 顶部的说明。');
    return;
  }
  const config = loadConfig(process.env);
  if (command === 'storage-probe') {
    // 只对着桶，不需要数据库。
    const backup = args.includes('--backup');
    const target = backup ? config.backup : config.storage;
    if (!target) fail(backup ? '没有配置备份桶（BACKUP_S3_*）。' : '没有配置对象存储（S3_*）。');
    const originAt = args.indexOf('--origin');
    if (originAt >= 0 && !args[originAt + 1]) fail('--origin 后面要跟站点的来源，例如 https://damox.dev。');
    // 备份桶不经过浏览器，不核对跨域。
    const origin = backup ? undefined : originAt >= 0 ? args[originAt + 1] : new URL(config.publicBaseUrl).origin;
    const result = await runStorageProbe(new S3ObjectStore(target, { timeoutMs: 10 * 60_000 }), {
      origin,
      expectForeignOriginBlocked: config.env === 'staging' || config.env === 'production',
    });
    for (const item of result.checks) print(`${item.ok ? '通过' : '失败'}  ${item.name}${item.detail ? `  [${item.detail}]` : ''}`);
    for (const note of result.notes) print(`注意  ${note}`);
    const failed = result.checks.filter((item) => !item.ok).length;
    print(failed === 0 ? `全部通过（${result.checks.length} 项）` : `有 ${failed} 项没有通过`);
    if (failed > 0) process.exitCode = 1;
    return;
  }
  if (!config.database.url) fail('需要设置 DATABASE_URL。');
  const ctx = createContext(config);
  try {
    switch (command) {
      case 'status': {
        const jobs = await ctx.db
          .selectFrom('jobs')
          .select((eb) => ['kind', 'state', eb.fn.countAll<number>().as('n')])
          .where('state', 'in', ['queued', 'running', 'dead'])
          .groupBy(['kind', 'state'])
          .orderBy('kind')
          .execute();
        const pending = await ctx.db
          .selectFrom('outbox')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('dispatched_at', 'is', null)
          .executeTakeFirstOrThrow();
        const lastRun = await ctx.db
          .selectFrom('reconciliation_runs')
          .select(['id', 'started_at', 'finished_at', 'report'])
          .orderBy('id', 'desc')
          .limit(1)
          .executeTakeFirst();
        printJson({
          paused: await jobsPaused(ctx),
          jobs: jobs.map((row) => ({ kind: row.kind, state: row.state, count: Number(row.n) })),
          undispatchedEvents: Number(pending.n),
          lastReconciliation: lastRun ?? null,
        });
        break;
      }
      case 'drain': {
        const seconds = args[0] ? Number(args[0]) : 60;
        if (!Number.isFinite(seconds) || seconds <= 0) fail('时间应为正数（秒）。');
        printJson(await drainOnce(ctx, { budgetMs: seconds * 1000 }));
        break;
      }
      case 'reconcile':
        printJson(await reconcileStorage(ctx, { dryRun: args.includes('--dry-run') }));
        break;
      case 'gc':
        printJson(await gcBlobs(ctx));
        break;
      case 'watch':
        printJson(await watch(ctx));
        break;
      case 'maintenance':
        printJson(await maintenance(ctx));
        break;
      case 'dead': {
        const rows = await ctx.db
          .selectFrom('jobs')
          .select(['id', 'kind', 'attempts', 'last_error', 'payload', 'finished_at'])
          .where('state', '=', 'dead')
          .orderBy('finished_at', 'desc')
          .limit(100)
          .execute();
        printJson(rows);
        break;
      }
      case 'retry': {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) fail('用法：retry <任务编号>');
        print((await retryDead(ctx.db, id, ctx.now())) ? `任务 ${id} 已放回队列。` : `没有编号为 ${id} 的死信任务。`);
        break;
      }
      case 'pause': {
        const reason = args.join(' ').trim();
        if (!reason) fail('用法：pause <理由>');
        await setJobsPaused(ctx, true, reason);
        print('已暂停所有后台处理。恢复时执行 resume。');
        break;
      }
      case 'resume':
        await setJobsPaused(ctx, false);
        print('已恢复后台处理。');
        break;
      case 'backup': {
        const [action, ...rest] = args;
        const has = (name: string) => rest.includes(name);
        /** 取 `--name 值` 形式的参数；可以出现多次。 */
        const values = (name: string) => rest.flatMap((item, index) => (item === name && rest[index + 1] ? [rest[index + 1]!] : []));
        const numberOf = (name: string): number | undefined => {
          const [raw] = values(name);
          if (raw === undefined) {
            if (has(name)) fail(`${name} 后面要跟一个数字。`);
            return undefined;
          }
          const value = Number(raw);
          if (!Number.isInteger(value) || value < 0) fail(`${name} 应为非负整数，实际是「${raw}」。`);
          return value;
        };
        if (action !== 'status' && !ctx.config.backup) {
          fail('没有配置备份桶：需要 BACKUP_S3_ENDPOINT、BACKUP_S3_BUCKET、BACKUP_S3_ACCESS_KEY_ID、BACKUP_S3_SECRET_ACCESS_KEY。');
        }
        if (action === 'status') {
          printJson(await backupStatus(ctx, { list: has('--list') }));
        } else if (action === 'run') {
          printJson(await runBackup(ctx, { limit: numberOf('--limit') }));
        } else if (action === 'verify') {
          const report = await verifyBackup(ctx, { deep: has('--deep'), sample: numberOf('--sample') });
          printJson(report);
          if (!report.ok) process.exitCode = 1;
        } else if (action === 'restore') {
          const blobIds = values('--blob');
          const report = await restoreFromBackup(ctx, { dryRun: has('--dry-run'), blobIds: blobIds.length > 0 ? blobIds : undefined });
          printJson(report);
          if (report.unrecoverable > 0) process.exitCode = 1;
        } else if (action === 'prune-unknown') {
          const days = numberOf('--older-than-days');
          if (days === undefined) fail('用法：backup prune-unknown --older-than-days N [--dry-run]');
          printJson(await pruneUnknown(ctx, { olderThanDays: days, dryRun: has('--dry-run') }));
        } else {
          fail('用法：backup status|run|verify|restore|prune-unknown（见 services/jobs/src/cli.ts 顶部的说明）');
        }
        break;
      }
      default:
        fail(`不认识的命令：${command}`);
    }
    if (ctx.storageOps.size > 0) await ctx.storageOps.flush(ctx.db, ctx.now());
  } finally {
    await ctx.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
