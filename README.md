# 永联央厨异常处置沙盘

「AI 入企黑客松·永联实业专场」赛前原型。页面使用合成业务数据和示意园区布局，可体验批次追溯、时间轴回放和补供方案对比。

[进入永联智膳 5D 运营决策演示](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/line.html) · [比赛路演](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/line.html?competition=1)

在「运营中心 → 接单决策」可以试算新增订单，展开压力测试，查看每个客户的迟供份数和备选排班。线上版支持模拟自动导入和自定义文件上传，调度在浏览器内计算。

项目源码、测试和本机服务位于 [app/](app/README.md)。在该目录运行 `npm ci`、`npm test` 和 `npm run build` 可重建演示。发布时将 `dist/line.html`、`lab.html`、`show.html`、`floor.html` 和 `workday.html` 的构建产物复制到仓库根目录，并将 `dist/永联央厨异常处置沙盘.html` 复制为根目录的 `index.html`。

此仓库托管 GitHub Pages 的静态演示文件。第三方素材与依赖许可见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)。

[赛前选题试验台](https://cuic19053-hue.github.io/yonglian-kitchen-sandbox/lab.html) 提供钢材精整插单、园区叉车错峰充电和团餐周转箱回收三个交互样例。页面可切换方案、修改约束并核对计算记录。案例灵感来自飞书 AI 先锋全国大赛，所有业务参数及推演结果均为合成演示。
