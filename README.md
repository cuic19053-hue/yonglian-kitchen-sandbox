# 永联央厨异常处置沙盘

「AI 入企黑客松·永联实业专场」赛前原型。页面使用合成业务数据和示意园区布局，可体验批次追溯、时间轴回放和补供方案对比。

[打开 T02 学校改单仓库](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/rice.html?case=school-change) · [进入永联智膳 5D 运营决策演示](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/line.html) · [比赛路演](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/line.html?competition=1)

在「运营中心 → 接单决策」可以试算新增订单，展开压力测试，查看每个客户的迟供份数和备选排班。线上版支持模拟自动导入和自定义文件上传，调度在浏览器内计算。

学校改单案例打开后会载入两版学校订单和两张备货单。学校仍需 65 袋，品规有变，先核清已拣的 20 袋，再补拣新米。点击待发区或货位可查看原行，时间轴可回看处置前后的数量。支持用自己的 CSV 或 XLSX 替换示例，也可试只改交期和缺少新版的情况。

打开[多行仓库交接示例](rice.html?case=multi-line)可接手一张五行订单。先退回 6 袋籼米，再补拣 12 箱粳米，点「下一待处置行」继续核交期或退余量。点击待处置、已完成、需复核可定位订单行。对重复备货单可逐行核对商品与数量，登记备注后刷新可继续。交接清单带出已确认的动作、剩余待办和复核备注。

在 [app/](app/README.md) 目录执行 `npm ci`、`npm test`、`npm run pages:stage`、`npm start`，再打开[本机仓库演示](http://127.0.0.1:4186/rice.html?case=school-change)。服务启动后可用 `npm run test:rice` 复测学校改单。

仓库、接单和交接现场使用本项目的云端 SQLite 工作区存档。原件和处理进度保存后，同一浏览器刷新可继续。前端由 GitHub Pages 托管，开发和数据目录见 [app/README.md](app/README.md)。第三方素材与依赖许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。

[赛前选题试验台](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/lab.html) 提供钢材精整插单、园区叉车错峰充电和团餐周转箱回收三个交互样例。页面可切换方案、修改约束并核对计算记录。案例灵感来自飞书 AI 先锋全国大赛，所有业务参数及推演结果均为合成演示。
