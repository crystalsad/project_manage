# project_manage

基于 nn_project_mgt 原型重建的新项目，目录位于 E:/Project_manage。

## 运行方式

1. 进入项目目录：`E:/Project_manage`
2. 启动服务：`npm.cmd start`
3. 打开页面：`http://localhost:3000`

## 数据库存储说明

所有页面数据都通过 NeDB 数据表（data 目录中的 .db 文件）读取与写入。

- `data/projects_2024_import.db`：项目主数据
- `data/project_basic.db`：项目基础信息域表
- `data/project_progress.db`：项目进度域表
- `data/project_cost.db`：项目成本域表
- `data/quality_reports.db`：质量检查报告数据
- `data/quality_metrics.db`：质量度量报告数据
- `data/tasks.db`：任务数据（已从内存数组迁移为数据库表）

## 已完成改造

- 新项目已从 `E:/nn_project_mgt` 复制并独立运行。
- 任务接口 `/api/projects/:projectId/tasks`、`/api/tasks` 已改为数据库读写。
- 删除项目时会同步删除该项目对应任务数据。
