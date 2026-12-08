-- damox.dev 初始结构
-- 约定：主键是应用生成的 UUID（v7，按时间有序）；时间一律 timestamptz；
-- 字节数用 bigint；状态列都带 CHECK，状态机的合法迁移在应用里执行。

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------------------
-- 用户与身份
-- ---------------------------------------------------------------------------

CREATE TABLE users (
  id uuid PRIMARY KEY,
  -- 用户名：小写，唯一。账号删除后保留为墓碑，避免被他人接管后冒充。
  handle text NOT NULL,
  display_name text NOT NULL DEFAULT '',
  bio text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  account_state text NOT NULL DEFAULT 'active' CHECK (account_state IN ('active', 'frozen', 'deleted')),
  frozen_reason text,
  terms_version text,
  terms_accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT users_handle_lower CHECK (handle = lower(handle))
);
CREATE UNIQUE INDEX users_handle_key ON users (handle);

-- 登录身份：身份提供方与其 subject 的组合唯一。不使用邮箱作标识，也不保存邮箱。
CREATE TABLE identities (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  subject text NOT NULL,
  login text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT identities_provider_subject_key UNIQUE (provider, subject)
);
CREATE INDEX identities_user_idx ON identities (user_id);

-- 会话：Cookie 里是随机令牌，这里只存它的 SHA-256。
-- user_id 为空、pending_identity 非空表示已通过第三方登录但尚未完成注册。
CREATE TABLE sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL,
  user_id uuid REFERENCES users (id) ON DELETE CASCADE,
  pending_identity jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT sessions_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- 进行中的登录流程（state、PKCE、nonce），一次性使用。
CREATE TABLE auth_flows (
  state_hash text PRIMARY KEY,
  provider text NOT NULL,
  code_verifier text NOT NULL,
  nonce text NOT NULL,
  return_to text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX auth_flows_expires_idx ON auth_flows (expires_at);

-- ---------------------------------------------------------------------------
-- 配额
-- ---------------------------------------------------------------------------

-- 每个账号一行。预留和归集都先锁这一行，保证并发创建不会突破额度。
CREATE TABLE quotas (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  storage_limit_bytes bigint NOT NULL CHECK (storage_limit_bytes >= 0),
  max_file_bytes bigint NOT NULL CHECK (max_file_bytes >= 0),
  max_release_bytes bigint NOT NULL CHECK (max_release_bytes >= 0),
  max_concurrent_uploads integer NOT NULL CHECK (max_concurrent_uploads >= 0),
  -- 已校验且仍被引用的内容
  used_bytes bigint NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  -- 进行中的上传预留
  reserved_bytes bigint NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 配额账本：只追加。quotas 里的两个计数应当等于账本的累计，对账作业据此发现偏差。
CREATE TABLE quota_ledger (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('reserve', 'commit', 'release', 'free', 'adjust')),
  used_delta bigint NOT NULL DEFAULT 0,
  reserved_delta bigint NOT NULL DEFAULT 0,
  ref_type text NOT NULL,
  ref_id text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quota_ledger_user_idx ON quota_ledger (user_id, id);

-- ---------------------------------------------------------------------------
-- 仓库与版本
-- ---------------------------------------------------------------------------

CREATE TABLE repositories (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES users (id),
  -- name 保留大小写用于展示；slug 是小写规范形式，用于网址和判重。
  name text NOT NULL,
  slug text NOT NULL,
  summary text NOT NULL DEFAULT '',
  task text NOT NULL,
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public')),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'taken_down', 'deleted')),
  -- 最新的公开版本；为空表示尚无公开版本（只有本人可见的草稿）。
  latest_release_id uuid,
  -- 以下几列是最新版本的冗余，供列表筛选与排序。
  license text,
  formats text[] NOT NULL DEFAULT '{}',
  total_size_bytes bigint NOT NULL DEFAULT 0,
  -- 可由 stars 表重建的缓存。
  star_count integer NOT NULL DEFAULT 0 CHECK (star_count >= 0),
  download_count bigint NOT NULL DEFAULT 0,
  search_text text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 1,
  first_published_at timestamptz,
  content_updated_at timestamptz,
  takedown_reason text,
  taken_down_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT repositories_slug_lower CHECK (slug = lower(slug))
);
-- 小写规范化后 owner/slug 唯一。删除且从未发布过的仓库让出名字；
-- 发布过的永久占用，保证旧的版本链接不会指向别的内容。
CREATE UNIQUE INDEX repositories_owner_slug_key ON repositories (owner_id, slug)
  WHERE state <> 'deleted' OR first_published_at IS NOT NULL;
CREATE INDEX repositories_owner_idx ON repositories (owner_id, created_at DESC, id DESC);
CREATE INDEX repositories_listing_updated_idx ON repositories (content_updated_at DESC, id DESC)
  WHERE state = 'active' AND latest_release_id IS NOT NULL;
CREATE INDEX repositories_listing_stars_idx ON repositories (star_count DESC, id DESC)
  WHERE state = 'active' AND latest_release_id IS NOT NULL;
-- 子串搜索（中文子串、英文前缀都走这个索引；词太短时退化为顺序扫描，结果不变）。
CREATE INDEX repositories_search_idx ON repositories USING gin (search_text gin_trgm_ops);

CREATE TABLE releases (
  id uuid PRIMARY KEY,
  repo_id uuid NOT NULL REFERENCES repositories (id),
  version text,
  version_key text,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published', 'removed', 'taken_down')),
  license text,
  license_name text,
  license_url text,
  -- 草稿阶段可修改；发布时连同 manifest 一起成为快照。
  card jsonb NOT NULL,
  manifest jsonb,
  total_size_bytes bigint NOT NULL DEFAULT 0,
  file_count integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  removed_at timestamptz,
  removed_by text CHECK (removed_by IN ('owner', 'admin')),
  removal_reason text,
  -- 加急处置清除了文件，无法再恢复。
  purged_at timestamptz,
  CONSTRAINT releases_version_key_lower CHECK (version_key IS NULL OR version_key = lower(version)),
  -- 不存在「半发布」的版本：离开草稿状态时版本号、许可证、清单和发布时间必须齐全。
  CONSTRAINT releases_published_complete CHECK (
    state = 'draft'
    OR (version IS NOT NULL AND version_key IS NOT NULL AND license IS NOT NULL
        AND manifest IS NOT NULL AND published_at IS NOT NULL)
  )
);
-- 每个仓库同时只有一份草稿。
CREATE UNIQUE INDEX releases_one_draft_key ON releases (repo_id) WHERE state = 'draft';
-- 版本号在仓库内唯一；撤下或下架之后也不能复用。
CREATE UNIQUE INDEX releases_repo_version_key ON releases (repo_id, version_key) WHERE state <> 'draft';
CREATE INDEX releases_repo_published_idx ON releases (repo_id, published_at DESC, id DESC)
  WHERE state = 'published';

ALTER TABLE repositories
  ADD CONSTRAINT repositories_latest_release_fk FOREIGN KEY (latest_release_id) REFERENCES releases (id);

-- ---------------------------------------------------------------------------
-- 文件内容
-- ---------------------------------------------------------------------------

-- 已通过校验的内容。作用域是仓库：同一仓库内按已验证的哈希复用，不跨租户去重。
-- 对象键由服务端随机生成，与哈希无关。
CREATE TABLE blobs (
  id uuid PRIMARY KEY,
  repo_id uuid NOT NULL REFERENCES repositories (id),
  owner_id uuid NOT NULL REFERENCES users (id),
  object_key text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  format text NOT NULL,
  verification_state text NOT NULL DEFAULT 'verified' CHECK (verification_state IN ('verified', 'quarantined')),
  -- 格式检查的结果：展示摘要、引用的其他文件、文件自述的分片信息。
  inspection jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  -- 引用归零的时间；之后进入回收期。
  orphaned_at timestamptz,
  purge_after timestamptz,
  deleting_at timestamptz,
  deleted_at timestamptz,
  CONSTRAINT blobs_object_key_key UNIQUE (object_key)
);
CREATE UNIQUE INDEX blobs_repo_hash_key ON blobs (repo_id, sha256, size_bytes)
  WHERE verification_state = 'verified' AND orphaned_at IS NULL AND deleted_at IS NULL;
CREATE INDEX blobs_gc_idx ON blobs (purge_after) WHERE orphaned_at IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX blobs_owner_idx ON blobs (owner_id) WHERE deleted_at IS NULL;

CREATE TABLE release_files (
  id uuid PRIMARY KEY,
  release_id uuid NOT NULL REFERENCES releases (id) ON DELETE CASCADE,
  -- path 是规范路径；path_key 是小写形式，用于版本内判重。
  path text NOT NULL,
  path_key text NOT NULL,
  blob_id uuid REFERENCES blobs (id),
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text,
  format text NOT NULL,
  state text NOT NULL CHECK (state IN ('uploading', 'verifying', 'ready', 'failed', 'quarantined')),
  failure_code text,
  failure_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT release_files_path_key UNIQUE (release_id, path_key),
  CONSTRAINT release_files_ready_has_blob CHECK (state <> 'ready' OR (blob_id IS NOT NULL AND sha256 IS NOT NULL))
);
CREATE INDEX release_files_blob_idx ON release_files (blob_id) WHERE blob_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 上传
-- ---------------------------------------------------------------------------

-- 上传会话。release_id 与 release_file_id 不建外键：草稿或文件条目被删除后，
-- 会话记录仍然保留，用于对账和清理对象。
CREATE TABLE uploads (
  id uuid PRIMARY KEY,
  repo_id uuid NOT NULL REFERENCES repositories (id),
  release_id uuid NOT NULL,
  release_file_id uuid,
  owner_id uuid NOT NULL REFERENCES users (id),
  provider_upload_id text NOT NULL,
  object_key text NOT NULL,
  path text NOT NULL,
  format text NOT NULL,
  declared_size_bytes bigint NOT NULL CHECK (declared_size_bytes > 0),
  declared_sha256 text,
  part_size_bytes bigint NOT NULL CHECK (part_size_bytes > 0),
  part_count integer NOT NULL CHECK (part_count >= 1),
  reserved_bytes bigint NOT NULL CHECK (reserved_bytes > 0),
  actual_bytes bigint,
  state text NOT NULL CHECK (state IN ('uploading', 'completing', 'verifying', 'verified', 'failed', 'aborted', 'expired')),
  failure_code text,
  failure_message text,
  -- 对象（或未完成的分片）已从存储清除的时间。校验通过并转为 blob 的会话保持为空。
  object_removed_at timestamptz,
  -- 会话期限：有活动时顺延，但不超过 hard_expires_at。
  expires_at timestamptz NOT NULL,
  hard_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  verified_at timestamptz,
  CONSTRAINT uploads_object_key_key UNIQUE (object_key)
);
CREATE INDEX uploads_owner_active_idx ON uploads (owner_id) WHERE state IN ('uploading', 'completing');
CREATE INDEX uploads_expiry_idx ON uploads (expires_at) WHERE state = 'uploading';
CREATE INDEX uploads_state_idx ON uploads (state, updated_at);
CREATE INDEX uploads_release_idx ON uploads (release_id);

-- 分片记录：分片号和 upload_id 唯一。记录签发次数（限制签名超用）
-- 以及完成时与存储侧核对过的 ETag 和大小。
CREATE TABLE upload_parts (
  upload_id uuid NOT NULL REFERENCES uploads (id) ON DELETE CASCADE,
  part_number integer NOT NULL CHECK (part_number >= 1),
  sign_count integer NOT NULL DEFAULT 0,
  last_signed_at timestamptz,
  etag text,
  size_bytes bigint,
  confirmed_at timestamptz,
  PRIMARY KEY (upload_id, part_number)
);

-- 配额预留：每个上传会话一条，结清时要么归集为实际用量，要么释放。
CREATE TABLE reservations (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id),
  upload_id uuid NOT NULL REFERENCES uploads (id),
  bytes bigint NOT NULL CHECK (bytes > 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'committed', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CONSTRAINT reservations_upload_key UNIQUE (upload_id)
);
CREATE INDEX reservations_active_idx ON reservations (user_id) WHERE state = 'active';

-- ---------------------------------------------------------------------------
-- 星标
-- ---------------------------------------------------------------------------

CREATE TABLE stars (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  repo_id uuid NOT NULL REFERENCES repositories (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, repo_id)
);
CREATE INDEX stars_user_created_idx ON stars (user_id, created_at DESC, repo_id);
CREATE INDEX stars_repo_idx ON stars (repo_id);

-- ---------------------------------------------------------------------------
-- 异步处理
-- ---------------------------------------------------------------------------

-- outbox：与业务数据在同一事务里写入，之后由转发器投递到队列。
CREATE TABLE outbox (
  id bigserial PRIMARY KEY,
  topic text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);
CREATE INDEX outbox_pending_idx ON outbox (id) WHERE dispatched_at IS NULL;

-- 持久队列：租约 + 重试 + 死信。dedupe_key 保证同一件事只入队一次。
CREATE TABLE jobs (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  dedupe_key text,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'succeeded', 'dead')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 8,
  run_at timestamptz NOT NULL DEFAULT now(),
  -- 需要处理的字节数。无服务器模式下据此把大文件留给容器里的 worker。
  size_hint bigint NOT NULL DEFAULT 0,
  locked_by text,
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT jobs_dedupe_key_key UNIQUE (dedupe_key)
);
CREATE INDEX jobs_ready_idx ON jobs (run_at, id) WHERE state = 'queued';
CREATE INDEX jobs_running_idx ON jobs (locked_until) WHERE state = 'running';
CREATE INDEX jobs_finished_idx ON jobs (finished_at) WHERE state = 'succeeded';

-- ---------------------------------------------------------------------------
-- 举报、审计与运行辅助
-- ---------------------------------------------------------------------------

CREATE TABLE reports (
  id uuid PRIMARY KEY,
  target_type text NOT NULL CHECK (target_type IN ('repo', 'release')),
  repo_id uuid NOT NULL REFERENCES repositories (id),
  release_id uuid REFERENCES releases (id),
  reporter_id uuid REFERENCES users (id) ON DELETE SET NULL,
  -- 未登录的举报人或权利人留下的联系方式，只用于回复处理结果。
  contact_email text,
  rights_holder boolean NOT NULL DEFAULT false,
  category text NOT NULL,
  details text NOT NULL,
  -- 查询凭证的哈希；凭证本身只在提交时返回一次。
  tracking_hash text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  decision_action text,
  decision_reason text,
  decided_by uuid REFERENCES users (id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reports_queue_idx ON reports (status, created_at, id);
CREATE INDEX reports_repo_idx ON reports (repo_id);

-- 审计：操作者、对象、理由与时间。只追加。
CREATE TABLE audit_events (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user', 'admin', 'system')),
  action text NOT NULL,
  object_type text NOT NULL,
  object_id text NOT NULL,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_object_idx ON audit_events (object_type, object_id, id DESC);
CREATE INDEX audit_events_action_idx ON audit_events (action, id DESC);

-- 幂等键：与业务写入在同一事务里提交，重试时原样返回当时的结果。
CREATE TABLE idempotency_keys (
  scope text NOT NULL,
  operation text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, operation, key)
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (created_at);

-- 下载会话：下载统计的口径是「成功签发的独立下载会话」。
CREATE TABLE download_sessions (
  id uuid PRIMARY KEY,
  repo_id uuid NOT NULL,
  release_id uuid NOT NULL,
  file_id uuid NOT NULL,
  user_id uuid,
  visitor_hash text NOT NULL,
  grant_count integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_grant_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX download_sessions_visitor_idx ON download_sessions (file_id, visitor_hash, created_at DESC);
CREATE INDEX download_sessions_created_idx ON download_sessions (created_at);

-- 固定窗口限流计数。
CREATE TABLE rate_limits (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX rate_limits_window_idx ON rate_limits (window_start);

-- 全局开关，例如预算触顶后暂停新上传。
CREATE TABLE system_flags (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 对象存储操作计数，用于估算费用（A 类、B 类与免费操作）。
CREATE TABLE storage_ops (
  day date NOT NULL,
  operation text NOT NULL,
  op_class text NOT NULL CHECK (op_class IN ('A', 'B', 'free')),
  hits bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, operation)
);

-- 每日对账的结果留档。
CREATE TABLE reconciliation_runs (
  id bigserial PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  report jsonb NOT NULL DEFAULT '{}'
);
