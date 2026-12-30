// 「估值」视角各 regime tab 的 ChartDoc(合进 pages/regimeDims 的 REGIME_DOCS)。
import type { RegimeDocs } from '../../views/regime/regimeChart.hooks';
import type { Layer } from '../../views/chartDoc/chartDoc';
import { RESONANCE } from '../../views/regime/descSnippets';
import { ruleMarks } from '../../views/chartDoc/ruleMarks';

// 两格共用的换源竖线
function switchLine(id: string): Layer {
  return {
    id,
    series: 'fwdPeSwitch',
    scale: 'right',
    color: '#a3a3a3',
    title: '市盈率换源日',
    render: { kind: 'events', opacity: 0.45 },
  };
}

export const VALUATION_DOCS = {
  // 估值:席勒 CAPE(PE10)。高=贵=未来回报低=风险(红);低=便宜=机会(绿)。
  valuation: {
    v: 1,
    panes: [
      {
        id: 'p1',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l1',
            series: 'cape',
            scale: 'right',
            color: '#eab308',
            title: '席勒 CAPE (PE10 周期调整市盈率)',
            // 图看 1990+(含互联网泡沫),但 CAPE 结构性抬升,分位只用 2000+ 才有说服力。
            ...ruleMarks('cape'),
          },
          { id: 'l3', series: 'capeDaily', scale: 'right', color: '#a3a3a3', title: '日频(自算)' },
        ],
        desc: [
          '定义:席勒 CAPE(周期调整市盈率 PE10)。股市长期估值,对象是整体大盘、不适合套个股。',
          '黄线 = Shiller 官方月度值(shillerdata.com 的 ie_data.xls,拉不到退 multpl);灰线 = 日频自算(2006-12 起):',
          '当日标普 500 收盘 × 当月 CAPE ÷ 当月均价,即当日实际价格 ÷ 十年平均实际盈利(E10)。月内日点的均值与官方月度值逐月相等。',
          '⚠️ E10 本身滞后:盈利要等财报,Shiller 文件最近 1~3 个月的盈利是他的插值 / 预估,文件更新后最近几个月会被改写;',
          '文件之后的日子沿用最后一个月的 E10 与 CPI,灰线只反映价格变动。当月那个黄点是 Shiller 更新文件那天的快照,不是月均。',
          '高 = 贵 = 未来 10 年回报低(风险端,红);低 = 便宜。约 40X = 系统性预警值。',
          '与 10Y 联动:预警区估值 + 杠杆集中的市场,承受不起 10Y 冲上 5%。',
          '',
          '⚠️ 40X 不是恒定阈值 —— 中枢随无风险利率与会计口径结构性抬升,利率环境变了要重定。',
          '(分位只用 2000+ 算,长历史比不公平。)',
          '⚠️ 单看高估值只值得关注。' + RESONANCE,
        ].join('\n'),
      },
      {
        id: 'p2',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l2',
            series: 'ecyDaily',
            scale: 'right',
            color: '#38bdf8',
            title: '超额 CAPE 收益率 ECY = 100/CAPE − 实际 10Y(%,日频)',
            render: { kind: 'line', baseline: 0 },
          },
        ],
        desc: [
          '定义:CAPE 盈利收益率(100 / 日频 CAPE)减当日 10Y TIPS 实际收益率(财政部)。日频,2018 起(实际利率腿从全站起点拉)。',
          '月度版(100 / 月度 CAPE − 同月实际利率日均)接口里另有 ecy,图表编辑器可搜。',
          '读法:股票相对实际债券多给的那部分收益。低 / 为负 = 股票相对债券没有补偿,估值靠增长预期撑着。',
          '',
          '⚠️ 只是「股权风险溢价 − 实际增长 g」的**代理**,不是 ERP 本身:CAPE 的盈利是 10 年实际均值,不含增长预期;',
          '盈利高增长期(如 AI 资本开支周期)它会系统性偏低。读走势和与历史的相对位置,别当绝对阈值。',
        ].join('\n'),
      },
    ],
  },
  // 前瞻 ERP:上格三种口径的股权风险溢价,下格它们用的前瞻市盈率(两段源、两种颜色)。
  forwardErp: {
    v: 1,
    panes: [
      {
        id: 'p1',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l1',
            series: 'erpFwdNominal',
            scale: 'right',
            color: '#3b82f6',
            title: '前瞻 ERP − 10Y 名义美债',
            render: { kind: 'line', baseline: 0 },
          },
          { id: 'l2', series: 'erpFwdReal', scale: 'right', color: '#a3a3a3', title: '前瞻 ERP − 10Y TIPS' },
          { id: 'l3', series: 'erpDamodaran', scale: 'right', color: '#ef4444', title: 'Damodaran 隐含 ERP' },
          switchLine('l4'),
        ],
        desc: [
          '定义:股权风险溢价(ERP)= 持有股票比持有国债多要的补偿,%。盈利收益率 = 100 ÷ 前瞻市盈率(未来 12 个月一致预期盈利)。',
          '蓝线 = 盈利收益率 − 10Y 名义美债(俗称「美联储模型」),1990 起;灰线 = 盈利收益率 − 10Y TIPS 实际收益率,1999 起。',
          '灰线的 TIPS 利率:2003 起是财政部曲线,1999–2002 是美联储研究用的拟合曲线(财政部那时还没发布),接缝处平均差 0.04 个百分点;早年 TIPS 成交少、利率可能偏高,灰线会略偏低。',
          '读法:低 / 为负 = 股票相对国债几乎没有补偿,估值靠盈利增长撑着,利率再上行时容错低。',
          '蓝线把含通胀的名义利率和随通胀长的盈利相减,通胀高时会偏低;灰线剔掉这一层。两线间距 = 10Y 盈亏平衡通胀。',
          '',
          '⚠️ 低 ERP 不是择时信号:1996–1999 年蓝线大多在 0 以下、1999 年底低到 −2.3,股市照涨。',
          '⚠️ 红线是 Damodaran 的隐含 ERP(按股价反推的内部收益率 − 10Y 美债,含长期增长假设,2016 起),',
          '只是付鹏文中红线(LSEG 事前复合模型,2026-12 图上 1.62)的**替代**,不是同一条,水位不可比;原红线没有公开源。',
          '⚠️ 竖线 = 市盈率换源日,前后口径不同(见下格),跨线比较零点几个百分点没有意义。',
          '点在市盈率的日期上(之前月末、之后每周四收盘),利率取当天;两次周报之间股价与利率的变动不体现。',
        ].join('\n'),
      },
      {
        id: 'p2',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          { id: 'l5', series: 'spxFwdPe', scale: 'right', color: '#eab308', title: '前瞻市盈率 (LSEG,美联储附表)' },
          { id: 'l6', series: 'spxFwdPeFactset', scale: 'right', color: '#22d3ee', title: '前瞻市盈率 (FactSet 周报)' },
          switchLine('l7'),
        ],
        desc: [
          '定义:标普 500 前瞻市盈率 = 指数 ÷ 未来 12 个月一致预期每股盈利,倍。',
          '黄线 = 美联储《金融稳定报告》附表(底层 LSEG I/B/E/S),月末值,1990 起;最后一点是那期报告的数据截止日,不是月末。',
          '青线 = 黄线之后的 FactSet Earnings Insight 周报,每周五发、按前一交易日收盘算;节假日前后有几周不发。',
          '竖线 = 换源日。报告一年两期(5 月 / 11 月),新一期出来后黄线往前延、竖线跟着右移。',
          '',
          '⚠️ 两家一致预期口径不同:2017 起计价日相同的 16 个月末里,13 个相差不超过 0.5 倍、平均只差 0.1 倍,但个别月差 1 倍多(2020-04、2021-09)。没有套系数硬拼,接缝处零点几倍的跳动别当行情。',
          '⚠️ 分母是分析师预期,衰退前往往下修得慢,那时市盈率看着偏低。',
        ].join('\n'),
      },
    ],
  },
} satisfies RegimeDocs;
