# Wealthfolio 与当前应用的投资图表对比

## 研究范围

- 上游仓库使用 Wealthfolio main 在 2026 年 12 月 17 日的 commit f6b68c2515c666d6e576215373118621af8c91e0。
- 当前应用使用本工作树现有代码，比较对象是当前工作树的实现，不包含尚未合并的其他分支。
- 只把确实渲染到页面的图表列为产品功能。单纯导出的组件、测试替身和未挂载的图表没有计入。
- 当前工作树在研究开始前已经有大量未提交改动。对比依据是这些改动后的文件，因此结论描述的是当前工作树状态。

## 后续进展

2026-12-22 已补上：标的价格历史（平均成本线与买卖标记）、多账户/标的收益对比、月度收益、已实现收益，以及按类型或标的的目标配置（当前/目标占比、允许偏离与差额）。下文是补齐之前的对比记录。

## 2026-12-24 更新

下文是 12 月 17 日的对比，其中列为缺失或部分覆盖的图表此后已补上：

- 标的价格历史、多系列收益比较、月度收益、已实现收益、目标配置偏离：`investmentCharts.tsx`。
- 账户历史的净投入线与买卖标记：`charts.tsx` 的 `ReturnChart`。
- 风险收益散点图、收入历史（去年同月、累计、按账户）、收入来源与币种、Treemap 着色切换、可钻取的组合视图（类型、标的、账户、币种、地区、行业）：`portfolioCharts.tsx`。
- 退休资产曲线、退休后每年的收入覆盖、早期与晚期崩盘的对比曲线：`plans.tsx`。

仍有差别：

- 地区和行业由用户在持仓详情里设置；股票和债券的地区默认取上市地，行情源不提供行业。
- 一只基金只归入一个地区和一个行业，不按底层持仓拆分。
- 组合视图不支持自定义分组和风险等级。

## 结论摘要

当前应用已经覆盖 Wealthfolio 的几类核心投资可视化，包括单账户收益率与账户价值图、持仓市值与未实现收益率分布、投资收入月度柱状图、按类型/币种/账户的敞口环图、账户配置环图、持仓盈亏柱状图，以及目标预测和 Monte Carlo 风险扇形图。

当前应用缺少或只部分覆盖的主要投资图表如下。

1. 账户或组合历史图，同时显示资产总值、净投入和快照/交易标记。
2. 单个标的价格历史图，包括平均成本线和买入、卖出、拆股等活动标记。
3. 可配置的多系列绩效比较图，能够同时比较多个账户、组合和标的。
4. 月度收益图和已实现收益图。
5. 风险收益散点图，以年化收益率和波动率定位多个系列，并显示 Sharpe 斜率线。
6. 投资收入累计曲线、按账户拆分的收入图和收入币种饼图。
7. 投资组合分类图的钻取交互，包括资产类别、地区、行业和账户的层级钻取。
8. 当前配置与目标配置对比环图，以及配置偏离目标的可视化。
9. 组合 Explorer 分段条，按账户、资产类别、行业、地区、风险、类型、币种或自定义分组查看组合。
10. 持仓份额 Donut、目标配置 rails 和前十大股息来源的比例条。
11. 退休规划的组合余额与目标曲线、退休收入覆盖曲线。
12. Sequence of Returns Risk 场景比较曲线。当前应用已有该结果的文本行，但没有曲线。

## 逐项对比

| Wealthfolio 图表 | Wealthfolio 当前实现 | 当前应用状态 | 对比结论 |
|---|---|---|---|
| 多系列绩效比较图 | Performance 页面可以添加最多 5 个图表卡片。比较系列可以是账户、组合或标的，图表支持多条收益曲线、选中/隐藏系列和移动/复制/删除图表卡片 | ReturnChart 是单个账户的 TWR 曲线，基准是账户配置中的一个标的。当前没有多系列图表卡片，也没有按标的比较 | 缺失，现有收益图只能算单账户/单基准版本 |
| 月度收益 | Wealthfolio 有独立的月度收益卡片，展示按年分组的月度收益矩阵 | 当前只有绩效曲线和若干指标，没有月度收益矩阵 | 缺失 |
| 已实现收益 | Wealthfolio 有独立的已实现收益卡片，按所选账户或组合读取卖出交易、成本基础、收益和缺少成本的状态 | positions.tsx 只在持仓详情中显示 realized 数值，未提供已实现收益图表或独立卡片 | 缺失 |
| 账户/组合历史 | Wealthfolio 的 HistoryChart 同时绘制总值和净投入，支持快照、买入、卖出、拆股等日期标记，点击标记可打开活动详情 | 当前的 ReturnChart 有收益率和账户价值两个模式，但没有净投入曲线、快照标记或交易标记 | 缺失，已有部分数据表达能力 |
| 标的价格历史 | Wealthfolio 的标的历史图绘制价格走势，可叠加平均成本线和买入、卖出、拆股活动标记，点击标记可查看当日活动 | 当前仓位详情显示价格、平均成本、交易和 lot 列表，但没有标的价格历史图 | 缺失 |
| 风险收益散点图 | Wealthfolio 的 RiskReturnMap 用年化收益率作为 Y 轴、波动率作为 X 轴，每个账户/标的一个点，并以 Sharpe 比率绘制参考斜率线 | 当前显示 TWR、IRR、最大回撤、波动率、基准收益和超额收益等文字指标，PerformancePanel 没有风险收益散点图 | 缺失 |
| 投资收入历史 | Wealthfolio IncomeHistoryChart 绘制月度收入柱状图、累计收入面积，并可切换按账户堆叠 | 当前 MonthlyIncomeChart 只绘制月度收入柱状图，IncomePanel 没有累计面积和按账户切换 | 部分覆盖 |
| 收入币种分布 | Wealthfolio Income 页面用饼图展示收入按币种的分布 | 当前收入面板按类别显示金额并绘制月度柱状图，没有币种饼图 | 缺失 |
| 上一期间收入对比 | Wealthfolio 收入历史图会把当前月度收入和上一期间的月度收入并列显示 | 当前 IncomePanel 只按选择期间显示收入，没有上一期间对比序列 | 缺失 |
| 前十大股息来源比例条 | Wealthfolio Income 页面用水平比例条展示前五个股息来源和其余来源 | 当前应用按收入类别和月份汇总投资收入，没有按标的排名的股息来源比例条 | 缺失 |
| 持仓组合 Treemap | Wealthfolio Composition Treemap 按市值分配矩形面积，颜色可在日收益、盈亏和收益率之间切换，点击标的进入详情 | 当前 HoldingsMap 已有按市值和未实现收益率着色的 Treemap，但只有一个收益率模式，未提供日收益/盈亏切换，也未把矩形作为标的链接 | 部分覆盖 |
| 持仓份额 Donut | Wealthfolio Overview 有持仓份额 Donut，支持现金、前几大持仓和 Other，悬停或聚焦会同步突出环片与标签 | 当前有 AccountAllocationCard 的完整配置 Donut，但没有面向前几大持仓/Other 的高亮卡片 | 部分覆盖 |
| 资产类别/地区/行业钻取环图 | Wealthfolio 的钻取环图支持资产类别、地区和行业层级，点击后进入下一层并可返回上层 | 当前 ExposurePanel 有按类型、币种和账户的静态 Donut。没有地区、行业分类，也没有层级钻取 | 部分覆盖 |
| 账户钻取环图 | Wealthfolio 的账户环图支持多账户分组钻取和账户详情入口 | 当前 ExposurePanel 的账户 Donut 是静态分布图，不能钻取 | 部分覆盖 |
| 当前配置与目标配置环图 | Wealthfolio Allocation Targets 页面显示当前分配、目标分配和高于/低于目标的金额，悬停会突出分区 | 当前 AccountAllocationCard 只显示当前账户的持仓与现金配置，没有目标配置模型和偏离目标图 | 缺失 |
| Portfolio Explorer 分段条 | Wealthfolio Explorer 可按账户、资产类别、行业、地区、风险、类型、币种和自定义分组切换组合视角 | 当前应用有敞口 Donut 和持仓 Treemap，没有可切换 lens 的组合分段条 | 缺失 |
| 目标配置 rails | Wealthfolio Overview 用横向 rails 同时显示当前权重、目标权重、容差和偏离金额 | 当前应用没有 allocation target 数据模型和当前/目标权重 rails | 缺失 |
| 退休组合投影 | Wealthfolio 退休规划显示组合余额曲线、目标资本曲线、缴费、支出、提款和里程碑 | 当前 GoalProjectionChart 是通用目标的预计值、区间和目标线。它没有退休组合的缴费、支出、提款和里程碑注释 | 部分覆盖 |
| 退休收入覆盖 | Wealthfolio 显示计划支出、退休收入、组合提款、未覆盖缺口和覆盖率 | 当前 Fire 计划显示 coverage 百分比和月度缺口文本，FirePlanCard 没有收入/提款/缺口的时间序列图 | 部分覆盖 |
| Monte Carlo 风险扇形图 | Wealthfolio Risk Lab 用 P10–P90 分位带和 P50 中位线显示路径结果 | 当前 RiskFanChart 已实现分位带和中位线 | 已具备 |
| 压力场景终值图 | Wealthfolio 用横向条图比较基础、崩盘、长期低迷和费用场景 | 当前 RiskStressChart 已实现按存活/耗尽着色的横向条图 | 已具备 |
| SORR 场景比较曲线 | Wealthfolio Risk Lab 绘制早期崩盘与晚期崩盘等场景的时间序列曲线 | 当前显示早期/晚期成功率、中位终值和差值的文本行，没有场景曲线 | 缺失 |
| 敏感性矩阵 | Wealthfolio 用热力矩阵显示不同收益/支出或通胀/提款假设下的成功率 | 当前 RiskReportView 已有带基准边框和颜色的成功率矩阵 | 已具备 |

## 优先级建议

如果目标是补齐最有投资分析价值的缺口，优先级可以按以下顺序执行。

1. 标的价格历史图。这是当前应用最明显的资产详情缺口，平均成本线和交易标记能直接连接价格走势与交易记录。
2. 可配置多系列绩效比较图。当前已经有 TWR、基准和风险指标数据，补齐多系列选择后可以复用现有计算结果。
3. 账户/组合历史图。总值、净投入和活动标记适合放在账户详情页，能补足当前只有收益率曲线的体验。
4. 收入累计、按账户拆分和币种饼图。现有月度收入数据已经存在，主要工作是扩展数据聚合和视图。
5. 目标配置对比与钻取分类图。这需要当前应用先补充分类法、地区/行业映射和目标配置数据模型。
6. 风险收益散点图与 SORR 曲线。两者需要更完整的风险数据和对场景时间序列的 UI 表达。

## 关键源码依据

- Wealthfolio 当前 HEAD 的提交信息和固定版本来自 GitHub API。  
  <https://api.github.com/repos/wealthfolio/wealthfolio/commits/main>
- Wealthfolio 多性能图表配置和默认月度收益、已实现收益卡片。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/performance/performance-charts.ts#L1-L100>
- Wealthfolio 性能页挂载月度收益、已实现收益和性能图表。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/performance/performance-page.tsx#L360-L410>
- Wealthfolio 账户历史图。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/components/history-chart.tsx#L1-L442>
- Wealthfolio 标的历史图和平均成本参数。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/components/history-chart-symbol.tsx#L1-L298>
- Wealthfolio 收入历史和币种饼图。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/income/income-history-chart.tsx#L60-L459>  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/income/income-page.tsx#L300-L365>
- Wealthfolio 前一期间收入对比和前十大股息来源比例条。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/income/income-history-chart.tsx#L60-L459>  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/income/income-page.tsx#L450-L535>
- Wealthfolio 持仓 Treemap。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/holdings/components/composition-chart.tsx#L195-L433>
- Wealthfolio 持仓份额 Donut、分类钻取和紧凑配置条。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/insights/overview/holdings-donut-card.tsx#L1-L240>  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/holdings/components/drillable-donut-chart.tsx#L1-L220>  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/holdings/components/compact-allocation-strip.tsx#L1-L150>
- Wealthfolio Portfolio Explorer 和目标配置 rails。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/insights/overview/portfolio-explorer.tsx#L160-L300>  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/insights/overview/target-rails-card.tsx#L1-L330>
- Wealthfolio 目标配置环图。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/allocation-targets/components/allocation-donut.tsx#L1-L158>
- Wealthfolio 风险收益散点图。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/pages/performance/risk-detail-sheet.tsx#L372-L470>
- Wealthfolio 退休投影和退休覆盖图。  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/features/goals/retirement-planner/components/retirement-portfolio-chart.tsx>  
  <https://github.com/wealthfolio/wealthfolio/blob/f6b68c2515c666d6e576215373118621af8c91e0/apps/frontend/src/features/goals/retirement-planner/components/retirement-coverage-chart.tsx>

