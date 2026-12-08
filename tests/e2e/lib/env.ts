/** 测试环境的地址与本轮运行的标识。 */
export const BASE_URL = (process.env.E2E_BASE_URL ?? 'http://localhost:3210').replace(/\/$/, '');
export const API_URL = `${BASE_URL}/api/v1`;

/** 本轮运行的后缀，见 playwright.config.ts。 */
export const RUN_ID = (process.env.E2E_RUN_ID ?? Date.now().toString(36).slice(-6)).toLowerCase();

/** 数据库在这一轮开始前被清空过（由 run.ts 设置）：可以断言「全站还没有任何仓库」这类状态。 */
export const FRESH_DATABASE = process.env.E2E_FRESH === '1';

/** 要不要跑 1 GiB 以上的大文件用例（耗时、占磁盘，默认不跑）。 */
export const LARGE_UPLOAD = process.env.E2E_LARGE === '1';

/** 带上本轮后缀的名字。 */
export function unique(name: string): string {
  return `${name}-${RUN_ID}`;
}

export interface Account {
  /** 测试身份服务里的账号标识。 */
  sub: string;
  /** 站内用户名。 */
  handle: string;
}

/** 本轮专用的普通账号。 */
export function account(name: string): Account {
  const handle = unique(name);
  return { sub: handle, handle };
}

/** 管理员：run.ts 把 ADMIN_IDENTITIES 配成了 local:admin。用户名只在第一次登录（注册）时生效。 */
export const ADMIN: Account = { sub: 'admin', handle: 'site-ops' };
