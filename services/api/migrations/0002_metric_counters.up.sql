-- 运行计数：按 5 分钟一格累计，用于「运行状态」里的 API 错误率和分片失败率，以及巡检告警。
-- 只有总数，不含任何与用户有关的信息。名字目前有：
--   api.requests / api.server_errors      接口请求数，以及其中服务端出错（5xx，主动停用的功能除外）的次数
--   parts.attempts / parts.failures       浏览器上报的分片上传次数，以及其中失败的次数
CREATE TABLE metric_counters (
  bucket_start timestamptz NOT NULL,
  name text NOT NULL,
  hits bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket_start, name)
);
