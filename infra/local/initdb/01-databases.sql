-- 只在数据卷第一次初始化时执行一次（卷里已有数据时不会再执行）。
-- damox_dev 由 POSTGRES_DB 创建；这里补上测试用的两个库，与 scripts/local-stack.sh 建的三个库一致：
--   damox_dev   npm run dev
--   damox_test  npm test（单元与集成测试，每个测试前清空）
--   damox_e2e   npm run test:e2e（每轮开始前清空）
-- 表结构不在这里建：由迁移命令创建（npm run dev、测试和端到端入口都会自动执行迁移）。
CREATE DATABASE damox_test;
CREATE DATABASE damox_e2e;
