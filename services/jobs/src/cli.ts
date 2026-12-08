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
 */
import { createContext, loadConfig } from '@damox/api';
import { drainOnce } from './drain';
import { jobsPaused, setJobsPaused } from './flags';
import { gcBlobs } from './handlers/gc';
import { maintenance } from './handlers/maintenance';
import { reconcileStorage } from './handlers/reconcile';
import { watch } from './handlers/watch';
import { retryDead } from './queue';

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
