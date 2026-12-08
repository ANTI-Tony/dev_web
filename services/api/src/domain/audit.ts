import type { DbOrTx } from '../db/connection';

export interface AuditInput {
  actorId: string | null;
  actorKind: 'user' | 'admin' | 'system';
  /** 形如 repo.create、release.publish、admin.repo.takedown。 */
  action: string;
  objectType: 'user' | 'repo' | 'release' | 'file' | 'blob' | 'upload' | 'report' | 'quota' | 'system';
  objectId: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  requestId?: string | null;
}

/** 审计记录：操作者、对象、理由与时间。与业务写入在同一事务里提交。 */
export async function audit(db: DbOrTx, now: Date, input: AuditInput): Promise<void> {
  await db
    .insertInto('audit_events')
    .values({
      actor_id: input.actorId,
      actor_kind: input.actorKind,
      action: input.action,
      object_type: input.objectType,
      object_id: input.objectId,
      reason: input.reason ?? null,
      metadata: JSON.stringify(input.metadata ?? {}),
      request_id: input.requestId ?? null,
      created_at: now,
    })
    .execute();
}
