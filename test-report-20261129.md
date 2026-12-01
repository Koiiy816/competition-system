# 新功能测试与全量检查记录

日期：2026年11月29日。

## 结果

本轮补充21条自动化测试：前端15条、后端单元测试5条、真实数据库与HTTP集成测试1条。此前已有的签名设置、项目状态灯等用例一并参加全量回归。

| 检查范围 | 数量 | 实际结果 |
| --- | ---: | --- |
| 前端全量自动化测试 | 135 | 全部通过，失败0、跳过0 |
| 后端全量单元测试 | 182 | 全部通过，失败0、跳过0 |
| 原有数据库与HTTP集成测试 | 29 | 全部在测试数据库连接阶段失败：`connect EACCES 127.0.0.1:27188` |
| 新增项目状态集成测试 | 1 | 同样在连接阶段失败；改用本机27017端口复核仍为`EACCES` |
| 独立注册编辑集成脚本 | 1 | 已尝试运行，临时MongoDB启动退出，退出码14，未执行业务断言 |
| 旧手工调试脚本语法检查 | 11个脚本 | 全部通过`node --check`，未直接连接业务库执行写入 |
| 前端生产构建 | 1次 | 通过，保留大文件分包提示 |
| Git差异格式检查 | 1次 | 通过；工作区存在LF转CRLF提示 |

合计317项前端和后端单元测试通过。30项数据库集成测试和1个独立集成脚本未能完成，不能计为通过。已执行的逻辑、组件及控制器测试未发现功能冲突；真实数据库和HTTP联调仍需在可访问本机端口的环境中完成。

## 新功能覆盖

| 功能 | 已验证的场景 | 用例位置 |
| --- | --- | --- |
| 总成绩册赛事标题 | 多项目、团体总分和签名页同时存在时只显示一次；移除签名页后仍保留一次标题 | `frontend/src/utils/bookletSignatures.test.mjs` |
| 赛事专区名称 | 武术、跳水、蹦床；规范`sportType`优先于旧`type`；武术奖项表 | 同上 |
| 项目间距 | 预览留白；打印分页；表头及表格行防拆分设置 | 同上 |
| 总成绩册项目场地 | 每项各自场地、跨场地汇总去重、无场地提示 | 同上 |
| 签名页自定义 | 增删栏目、改名、增删签名位、上传与清除图片、重新打开恢复、旧数据迁移、删除全部栏目、异步上传与删除互不覆盖 | 同上 |
| 签名异常处理 | 读取失败、非图片文件、存储空间不足、损坏存储回退、读取期间禁用打印 | 同上 |
| 打印成绩场地勾选 | 默认隐藏、勾选显示、取消隐藏；设置控件不参与打印；普通、跳水、素质力量及明细模式；团体总分不显示项目场地 | `frontend/src/utils/printPreviewSettings.test.mjs` |
| 打印设置兼容 | 标题和副标题编辑；签名栏文字保存与留空隐藏；勾选场地不覆盖其他设置 | 同上 |
| 场地数据 | 场地优先于场馆、旧数据回退、显式空场地列表、多场地排序去重、排除测试选手 | `frontend/src/utils/resultPrintCourts.test.mjs` |
| 打印按钮数据链路 | 分场项目的全部场地和选手正确传给打印组件；无公布成绩的批次场地不丢失；合并项目保留子项场地与总分 | `frontend/src/utils/resultsProjectStatusPage.test.mjs` |
| 项目状态灯 | 全部赛区、成绩列表与项目排名、绿灯和黄灯及文字提示、分场全部结束、合并子项结束规则 | 上述页面测试及`frontend/src/utils/resultProjectStatus.test.mjs` |
| 实时刷新 | 无新成绩时仍更新结束/恢复状态；有新成绩时仍更新成绩；禁止请求重叠；离开后旧请求不覆盖页面 | `frontend/src/utils/resultsProjectStatusPage.test.mjs` |
| 后端状态接口 | 结束及恢复、返回保存后的状态、原名单保留、缺参和不存在赛程的错误、精简查询的赛事范围及状态/场地字段 | `backend/test/resultsProjectStatus.test.js`、`backend/test/scheduleController.test.js` |
| 本地数据库隔离 | 默认27188和指定27017端口；每次随机独立测试库名；不使用业务库名称；非法端口在连接前拒绝 | `backend/test/identityFixtureConfig.test.js` |
| 真实数据库状态联调 | 三类赛事的结束与恢复、管理与公开列表、成绩版本不变时读取最新状态 | `backend/test/integration/resultsProjectStatus.test.js`，本次被环境阻塞 |

间距和打印内容通过组件输出与打印样式检查验证；本次未进行真实浏览器分页截图或物理打印，仍需人工确认纸面效果。

## 使用本机数据库复跑

集成测试已支持指定本机MongoDB端口。不会读取应用配置中的业务库地址；每次自动创建`athlete_identity_test_<随机编号>`测试数据库，使用模拟用户、赛事、选手和成绩，结束后清理该测试库。`TEST_MONGO_PORT`只改变连接端口。

在本机正常PowerShell终端中运行，确保本地MongoDB已监听27017端口：

```powershell
Set-Location 'D:\workSpace\competition-system\backend'
$env:TEST_MONGO_PORT = '27017'
node --test --test-concurrency=1 'test/integration/*.test.js'
```

重新运行单元测试：

```powershell
Set-Location 'D:\workSpace\competition-system\frontend'
node --test 'src/**/*.test.mjs'
Set-Location 'D:\workSpace\competition-system\backend'
node --test 'test/*.test.js'
```

独立注册编辑脚本使用自己启动的临时数据库：

```powershell
Set-Location 'D:\workSpace\competition-system\backend'
node 'test/registrationEdit.integration.js' 'D:\workSpace\competition-system\backend\.local\mongodb\mongodb-win32-x86_64-windows-8.3.7\bin\mongod.exe'
```

## 本次阻塞与检查边界

- 直接探测27017和27188两个端口均返回`EACCES`；使用真实Mongoose连接27017重新运行状态集成用例也得到相同错误。现有数据库或模拟数据不能解除当前执行环境的本地网络访问限制。
- 所有数据库集成测试失败均发生在测试夹具初始化阶段，尚未进入业务断言，不能据此判定业务逻辑通过或失败。
- 独立注册编辑脚本的临时MongoDB进程启动失败，退出码14。需在可正常启动MongoDB的环境中重新验证。
- `backend/scripts/test*.js`和`backend/testTemplateUpload.js`共11个旧调试脚本包含硬编码账号、赛事ID、5000端口或业务数据库地址；其中部分会创建用户、报名或模板。本次仅做语法检查，未对当前业务数据执行这些脚本。
- `identityFixture.js`、`browserIdentityFixture.js`等是测试夹具或交互调试工具，不是独立断言用例；说明文档、模板文本和依赖目录不作为可执行测试。
- 构建在当前环境遇到原生路径解析权限限制，本次使用仅作用于构建进程的路径解析兼容处理完成构建，未修改项目构建配置。

详细运行日志位于`.tmp/test-review-20261129/`。本轮新增及完善的测试均已直接写入当前项目目录，无需应用补丁。
