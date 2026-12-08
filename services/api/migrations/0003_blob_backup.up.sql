-- 对象备份：记下每份内容什么时候复制到了备份桶，以及它是不是被加急清除的。
--   backed_up_at     备份桶里有这份内容的副本时不为空；副本被清掉后改回空。
--   purge_expedited  加急处置（违法内容等）：对象删除后，备份里的副本不等保留期，下一轮备份就清掉。
ALTER TABLE blobs ADD COLUMN backed_up_at timestamptz;
ALTER TABLE blobs ADD COLUMN purge_expedited boolean NOT NULL DEFAULT false;

-- 还没有备份的内容：备份任务每一轮从这里取。
CREATE INDEX blobs_backup_pending_idx ON blobs (id)
  WHERE backed_up_at IS NULL AND deleted_at IS NULL AND verification_state = 'verified';
-- 对象已经删除、备份里还留着副本的内容：到保留期后清理。
CREATE INDEX blobs_backup_retained_idx ON blobs (deleted_at)
  WHERE backed_up_at IS NOT NULL AND deleted_at IS NOT NULL;
