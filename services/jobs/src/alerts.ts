/**
 * 告警：写入日志，并在配置了 ALERT_WEBHOOK_URL 时推送给负责人。
 *
 * Webhook 收到的是一段 JSON：{ text, severity, kind, environment, details }。
 * text 字段可以直接被 Slack、飞书等的「自定义机器人」类入口显示。
 */
import { sql } from 'kysely';
import type { AppContext } from '@damox/api';

export interface Alert {
  kind: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  details?: Record<string, unknown>;
}

export async function sendAlert(ctx: AppContext, alert: Alert): Promise<boolean> {
  const fields = { kind: alert.kind, severity: alert.severity, ...alert.details };
  if (alert.severity === 'critical') ctx.log.error(`告警：${alert.title}`, fields);
  else ctx.log.warn(`告警：${alert.title}`, fields);

  const url = ctx.config.alertWebhookUrl;
  if (!url) return false;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      text: `[damox ${ctx.config.env}] ${alert.severity === 'critical' ? '严重' : alert.severity === 'warning' ? '注意' : '通知'}：${alert.title}`,
      severity: alert.severity,
      kind: alert.kind,
      environment: ctx.config.env,
      details: alert.details ?? {},
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`告警推送失败：HTTP ${response.status}`);
  return true;
}

/**
 * 同一类告警在 minIntervalSeconds 内只发一次，避免一个持续存在的问题把通知渠道刷屏。
 * 「这段时间内发过没有」记在数据库里，所以多个执行者之间也只会发一次。
 */
export async function sendAlertThrottled(
  ctx: AppContext,
  key: string,
  minIntervalSeconds: number,
  alert: Alert,
): Promise<boolean> {
  const now = ctx.now();
  const since = new Date(now.getTime() - minIntervalSeconds * 1000);
  const claimed = await sql<{ key: string }>`
    INSERT INTO system_flags (key, value, updated_at)
    VALUES (${`alert:${key}`}, ${JSON.stringify({ at: now.toISOString(), title: alert.title })}::jsonb, ${now})
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    WHERE system_flags.updated_at <= ${since}
    RETURNING key
  `.execute(ctx.db);
  if (claimed.rows.length === 0) return false;
  await sendAlert(ctx, alert);
  return true;
}
