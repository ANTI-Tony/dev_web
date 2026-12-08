DROP INDEX IF EXISTS blobs_backup_retained_idx;
DROP INDEX IF EXISTS blobs_backup_pending_idx;
ALTER TABLE blobs DROP COLUMN IF EXISTS purge_expedited;
ALTER TABLE blobs DROP COLUMN IF EXISTS backed_up_at;
