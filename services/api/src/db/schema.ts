/**
 * 数据库表的类型定义，与 migrations/ 里的结构一一对应。
 * 改表结构时两边一起改。
 */
import type { ColumnType, Generated, Insertable, Selectable, Updateable } from 'kysely';
import type { Card, Manifest } from '@damox/contracts';

type Timestamp = ColumnType<Date, Date | string, Date | string>;
type NullableTimestamp = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
type DefaultedTimestamp = ColumnType<Date, Date | string | undefined, Date | string>;
/** jsonb：读出来是对象，写入时传 JSON 字符串（数组直接传会被驱动当成 Postgres 数组）。 */
type Json<T> = ColumnType<T, string, string>;
type DefaultedJson<T> = ColumnType<T, string | undefined, string>;
type NullableJson<T> = ColumnType<T | null, string | null | undefined, string | null>;
/** bigserial 主键：驱动把 int8 解析为 number。 */
type Serial = Generated<number>;

export type UserRole = 'user' | 'admin';
export type AccountStateDb = 'active' | 'frozen' | 'deleted';
export type RepoStateDb = 'active' | 'taken_down' | 'deleted';
export type ReleaseStateDb = 'draft' | 'published' | 'removed' | 'taken_down';
export type FileStateDb = 'uploading' | 'verifying' | 'ready' | 'failed' | 'quarantined';
export type UploadStateDb = 'uploading' | 'completing' | 'verifying' | 'verified' | 'failed' | 'aborted' | 'expired';
export type JobStateDb = 'queued' | 'running' | 'succeeded' | 'dead';

export interface PendingIdentity {
  provider: string;
  subject: string;
  login: string | null;
  displayName: string | null;
}

/** 格式检查结果在库里的形态（由 services/jobs 写入）。 */
export interface BlobInspection {
  details?: Record<string, string | number | boolean | null>;
  references?: Array<{ path: string; minSizeBytes?: number }>;
  shard?: { index: number; count: number };
}

export interface UsersTable {
  id: string;
  handle: string;
  display_name: Generated<string>;
  bio: Generated<string>;
  role: Generated<UserRole>;
  account_state: Generated<AccountStateDb>;
  frozen_reason: string | null;
  terms_version: string | null;
  terms_accepted_at: NullableTimestamp;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
  deleted_at: NullableTimestamp;
}

export interface IdentitiesTable {
  id: string;
  user_id: string;
  provider: string;
  subject: string;
  login: string | null;
  created_at: DefaultedTimestamp;
  last_login_at: DefaultedTimestamp;
}

export interface SessionsTable {
  id: string;
  token_hash: string;
  user_id: string | null;
  pending_identity: NullableJson<PendingIdentity>;
  created_at: DefaultedTimestamp;
  last_seen_at: DefaultedTimestamp;
  expires_at: Timestamp;
  revoked_at: NullableTimestamp;
}

export interface AuthFlowsTable {
  state_hash: string;
  provider: string;
  code_verifier: string;
  nonce: string;
  return_to: string;
  created_at: DefaultedTimestamp;
  expires_at: Timestamp;
}

export interface QuotasTable {
  user_id: string;
  storage_limit_bytes: number;
  max_file_bytes: number;
  max_release_bytes: number;
  max_concurrent_uploads: number;
  used_bytes: Generated<number>;
  reserved_bytes: Generated<number>;
  updated_at: DefaultedTimestamp;
}

export interface QuotaLedgerTable {
  id: Serial;
  user_id: string;
  kind: 'reserve' | 'commit' | 'release' | 'free' | 'adjust';
  used_delta: Generated<number>;
  reserved_delta: Generated<number>;
  ref_type: string;
  ref_id: string;
  note: string | null;
  created_at: DefaultedTimestamp;
}

export interface RepositoriesTable {
  id: string;
  owner_id: string;
  name: string;
  slug: string;
  summary: Generated<string>;
  task: string;
  visibility: Generated<'public'>;
  state: Generated<RepoStateDb>;
  latest_release_id: string | null;
  license: string | null;
  formats: Generated<string[]>;
  total_size_bytes: Generated<number>;
  star_count: Generated<number>;
  download_count: Generated<number>;
  search_text: Generated<string>;
  revision: Generated<number>;
  first_published_at: NullableTimestamp;
  content_updated_at: NullableTimestamp;
  takedown_reason: string | null;
  taken_down_at: NullableTimestamp;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
  deleted_at: NullableTimestamp;
}

export interface ReleasesTable {
  id: string;
  repo_id: string;
  version: string | null;
  version_key: string | null;
  state: Generated<ReleaseStateDb>;
  license: string | null;
  license_name: string | null;
  license_url: string | null;
  card: Json<Card>;
  manifest: NullableJson<Manifest>;
  total_size_bytes: Generated<number>;
  file_count: Generated<number>;
  revision: Generated<number>;
  created_by: string;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
  published_at: NullableTimestamp;
  removed_at: NullableTimestamp;
  removed_by: 'owner' | 'admin' | null;
  removal_reason: string | null;
  purged_at: NullableTimestamp;
}

export interface BlobsTable {
  id: string;
  repo_id: string;
  owner_id: string;
  object_key: string;
  size_bytes: number;
  sha256: string;
  format: string;
  verification_state: Generated<'verified' | 'quarantined'>;
  inspection: DefaultedJson<BlobInspection>;
  created_at: DefaultedTimestamp;
  orphaned_at: NullableTimestamp;
  purge_after: NullableTimestamp;
  deleting_at: NullableTimestamp;
  deleted_at: NullableTimestamp;
  /** 备份桶里有这份内容的副本时不为空。 */
  backed_up_at: NullableTimestamp;
  /** 加急处置：对象删除后，备份里的副本不等保留期。 */
  purge_expedited: Generated<boolean>;
}

export interface ReleaseFilesTable {
  id: string;
  release_id: string;
  path: string;
  path_key: string;
  blob_id: string | null;
  size_bytes: number;
  sha256: string | null;
  format: string;
  state: FileStateDb;
  failure_code: string | null;
  failure_message: string | null;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
}

export interface UploadsTable {
  id: string;
  repo_id: string;
  release_id: string;
  release_file_id: string | null;
  owner_id: string;
  provider_upload_id: string;
  object_key: string;
  path: string;
  format: string;
  declared_size_bytes: number;
  declared_sha256: string | null;
  part_size_bytes: number;
  part_count: number;
  reserved_bytes: number;
  actual_bytes: number | null;
  state: UploadStateDb;
  failure_code: string | null;
  failure_message: string | null;
  object_removed_at: NullableTimestamp;
  expires_at: Timestamp;
  hard_expires_at: Timestamp;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
  completed_at: NullableTimestamp;
  verified_at: NullableTimestamp;
}

export interface UploadPartsTable {
  upload_id: string;
  part_number: number;
  sign_count: Generated<number>;
  last_signed_at: NullableTimestamp;
  etag: string | null;
  size_bytes: number | null;
  confirmed_at: NullableTimestamp;
}

export interface ReservationsTable {
  id: string;
  user_id: string;
  upload_id: string;
  bytes: number;
  state: Generated<'active' | 'committed' | 'released'>;
  created_at: DefaultedTimestamp;
  settled_at: NullableTimestamp;
}

export interface StarsTable {
  user_id: string;
  repo_id: string;
  created_at: DefaultedTimestamp;
}

export interface OutboxTable {
  id: Serial;
  topic: string;
  payload: Json<Record<string, unknown>>;
  created_at: DefaultedTimestamp;
  dispatched_at: NullableTimestamp;
}

export interface JobsTable {
  id: Serial;
  kind: string;
  payload: DefaultedJson<Record<string, unknown>>;
  dedupe_key: string | null;
  state: Generated<JobStateDb>;
  attempts: Generated<number>;
  max_attempts: Generated<number>;
  run_at: DefaultedTimestamp;
  size_hint: Generated<number>;
  locked_by: string | null;
  locked_until: NullableTimestamp;
  last_error: string | null;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
  finished_at: NullableTimestamp;
}

export interface ReportsTable {
  id: string;
  target_type: 'repo' | 'release';
  repo_id: string;
  release_id: string | null;
  reporter_id: string | null;
  contact_email: string | null;
  rights_holder: Generated<boolean>;
  category: string;
  details: string;
  tracking_hash: string;
  status: Generated<'open' | 'actioned' | 'dismissed'>;
  decision_action: string | null;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: NullableTimestamp;
  created_at: DefaultedTimestamp;
}

export interface AuditEventsTable {
  id: Serial;
  actor_id: string | null;
  actor_kind: 'user' | 'admin' | 'system';
  action: string;
  object_type: string;
  object_id: string;
  reason: string | null;
  metadata: DefaultedJson<Record<string, unknown>>;
  request_id: string | null;
  created_at: DefaultedTimestamp;
}

export interface IdempotencyKeysTable {
  scope: string;
  operation: string;
  key: string;
  request_hash: string;
  response_status: number | null;
  response_body: NullableJson<unknown>;
  created_at: DefaultedTimestamp;
}

export interface DownloadSessionsTable {
  id: string;
  repo_id: string;
  release_id: string;
  file_id: string;
  user_id: string | null;
  visitor_hash: string;
  grant_count: Generated<number>;
  created_at: DefaultedTimestamp;
  last_grant_at: DefaultedTimestamp;
  completed_at: NullableTimestamp;
}

export interface RateLimitsTable {
  bucket: string;
  window_start: Timestamp;
  hits: Generated<number>;
}

export interface SystemFlagsTable {
  key: string;
  value: Json<unknown>;
  updated_at: DefaultedTimestamp;
}

export interface StorageOpsTable {
  /** date 列：驱动原样返回 'YYYY-MM-DD' 字符串。 */
  day: string;
  operation: string;
  op_class: 'A' | 'B' | 'free';
  hits: Generated<number>;
}

export interface MetricCountersTable {
  /** 5 分钟一格的起点（UTC）。 */
  bucket_start: Timestamp;
  name: string;
  hits: Generated<number>;
}

export interface ReconciliationRunsTable {
  id: Serial;
  started_at: DefaultedTimestamp;
  finished_at: NullableTimestamp;
  report: DefaultedJson<Record<string, unknown>>;
}

export interface Database {
  users: UsersTable;
  identities: IdentitiesTable;
  sessions: SessionsTable;
  auth_flows: AuthFlowsTable;
  quotas: QuotasTable;
  quota_ledger: QuotaLedgerTable;
  repositories: RepositoriesTable;
  releases: ReleasesTable;
  blobs: BlobsTable;
  release_files: ReleaseFilesTable;
  uploads: UploadsTable;
  upload_parts: UploadPartsTable;
  reservations: ReservationsTable;
  stars: StarsTable;
  outbox: OutboxTable;
  jobs: JobsTable;
  reports: ReportsTable;
  audit_events: AuditEventsTable;
  idempotency_keys: IdempotencyKeysTable;
  download_sessions: DownloadSessionsTable;
  rate_limits: RateLimitsTable;
  system_flags: SystemFlagsTable;
  storage_ops: StorageOpsTable;
  metric_counters: MetricCountersTable;
  reconciliation_runs: ReconciliationRunsTable;
}

export type UserRow = Selectable<UsersTable>;
export type QuotaRow = Selectable<QuotasTable>;
export type RepoRow = Selectable<RepositoriesTable>;
export type ReleaseRow = Selectable<ReleasesTable>;
export type BlobRow = Selectable<BlobsTable>;
export type ReleaseFileRow = Selectable<ReleaseFilesTable>;
export type UploadRow = Selectable<UploadsTable>;
export type SessionRow = Selectable<SessionsTable>;
export type ReportRow = Selectable<ReportsTable>;
export type JobRow = Selectable<JobsTable>;
export type AuditRow = Selectable<AuditEventsTable>;

export type NewRepo = Insertable<RepositoriesTable>;
export type RepoUpdate = Updateable<RepositoriesTable>;
export type ReleaseUpdate = Updateable<ReleasesTable>;
