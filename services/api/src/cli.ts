/**
 * 运维命令行。
 *
 *   npm run -w @damox/api cli -- migrate up            执行未执行的迁移
 *   npm run -w @damox/api cli -- migrate down [n]      回滚最近 n 个迁移（默认 1）
 *   npm run -w @damox/api cli -- migrate status        查看迁移状态
 *   npm run -w @damox/api cli -- ensure-bucket         本地与测试环境：创建对象存储的桶
 *   npm run -w @damox/api cli -- grant-admin <handle>  授予管理员角色
 *   npm run -w @damox/api cli -- revoke-admin <handle> 撤销管理员角色
 *   npm run -w @damox/api cli -- recount               按明细重建星标数与配额占用
 *   npm run -w @damox/api cli -- pause-uploads <理由>   暂停新上传
 *   npm run -w @damox/api cli -- resume-uploads        恢复新上传
 *
 * 数据库地址取自 DATABASE_URL；迁移命令可以用 MIGRATION_DATABASE_URL 指定一个
 * 有建表权限的账号（应用自己的账号只需要读写数据）。
 */
import { sql } from 'kysely';
import { loadConfig } from './config';
import { createContext, requireStore } from './context';
import { inTransaction } from './db/connection';
import { migrateDown, migrateUp, migrationStatus } from './db/migrate';
import { audit } from './domain/audit';
import { FLAG_UPLOADS_PAUSED, setFlag } from './domain/flags';
import { recountAll } from './domain/recount';

const print = (line: string) => process.stdout.write(`${line}\n`);

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === 'help' || command === '--help') {
    print('用法见 services/api/src/cli.ts 顶部的说明。');
    return;
  }

  if (command === 'migrate') {
    const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!url) fail('需要设置 DATABASE_URL（或 MIGRATION_DATABASE_URL）。');
    const action = args[0] ?? 'status';
    if (action === 'up') {
      const done = await migrateUp(url, { log: print });
      print(done.length === 0 ? '没有需要执行的迁移。' : `已执行 ${done.length} 个迁移。`);
    } else if (action === 'down') {
      const steps = args[1] ? Number(args[1]) : 1;
      if (!Number.isInteger(steps) || steps < 1) fail('回滚的个数应为正整数。');
      const done = await migrateDown(url, { steps, log: print });
      print(done.length === 0 ? '没有可以回滚的迁移。' : `已回滚 ${done.length} 个迁移。`);
    } else if (action === 'status') {
      for (const item of await migrationStatus(url)) {
        const state = item.appliedAt ? `已执行 ${item.appliedAt.toISOString()}` : '未执行';
        print(`${item.version}_${item.name}  ${state}${item.changed ? '  ⚠ 文件内容与执行时不同' : ''}`);
      }
    } else {
      fail(`不认识的迁移命令：${action}`);
    }
    return;
  }

  const ctx = createContext(loadConfig({ ...process.env, LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn' }));
  try {
    const now = ctx.now();
    if (command === 'ensure-bucket') {
      if (ctx.config.env === 'production') fail('生产环境的桶由基础设施配置创建，不在这里创建。');
      await requireStore(ctx).ensureBucket();
      print(`桶 ${ctx.config.storage!.bucket} 已就绪。`);
    } else if (command === 'grant-admin' || command === 'revoke-admin') {
      const handle = args[0]?.toLowerCase();
      if (!handle) fail('请给出用户名。');
      const role = command === 'grant-admin' ? 'admin' : 'user';
      await inTransaction(ctx.db, async (tx) => {
        const user = await tx.selectFrom('users').select(['id', 'role']).where('handle', '=', handle).executeTakeFirst();
        if (!user) fail(`没有用户 ${handle}。`);
        await tx.updateTable('users').set({ role, updated_at: now }).where('id', '=', user.id).execute();
        await audit(tx, now, {
          actorId: null,
          actorKind: 'system',
          action: role === 'admin' ? 'user.grant_admin' : 'user.revoke_admin',
          objectType: 'user',
          objectId: user.id,
          reason: '运维命令行',
        });
      });
      print(`${handle} 现在是${role === 'admin' ? '管理员' : '普通用户'}。`);
    } else if (command === 'recount') {
      const report = await recountAll(ctx, { fix: args.includes('--fix') });
      print(JSON.stringify(report, null, 2));
      if (!args.includes('--fix') && (report.starCountDrift > 0 || report.quotaDrift.length > 0)) {
        print('发现偏差。确认后加上 --fix 重新执行以修正。');
      }
    } else if (command === 'pause-uploads') {
      const reason = args.join(' ').trim() || '运维暂停。';
      await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: true, reason, since: now.toISOString(), source: 'manual' }, now);
      await audit(ctx.db, now, { actorId: null, actorKind: 'system', action: 'system.pause_uploads', objectType: 'system', objectId: 'uploads', reason });
      print('已暂停新上传。已有下载不受影响。');
    } else if (command === 'resume-uploads') {
      await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: false, reason: '', since: now.toISOString(), source: 'manual' }, now);
      await audit(ctx.db, now, { actorId: null, actorKind: 'system', action: 'system.resume_uploads', objectType: 'system', objectId: 'uploads', reason: '运维命令行' });
      print('已恢复新上传。');
    } else if (command === 'ping') {
      await sql`select 1`.execute(ctx.db);
      print('数据库连接正常。');
    } else {
      fail(`不认识的命令：${command}`);
    }
  } finally {
    await ctx.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
