// 「流动性」视角各 regime tab 的 ChartDoc(合进 pages/regimeDims 的 REGIME_DOCS)。
import type { RegimeDocs } from '../../views/regime/regimeChart.hooks';

// 跨格复用的框架文本:同一判据被多个 desc 引用,抽常量避免改一处漏一处。
// 一律写成条件判据,不写「某年某月读数」——快照会过期,而图上就有当期值。
const FIVE_STEPS =
  '五步观测:① 净流动性转头(预警)→ ② RRP 见底(缓冲耗尽)→ ③ IORB−SOFR 跌破 0 + ④ repo 冒尖(咬人)→ ⑤ canary 齐跌(系统性)。';

export const LIQUIDITY_DOCS = {
  liquidity: {
    v: 1,
    panes: [
      {
        id: 'p0',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l0',
            series: 'rmpPlanned',
            scale: 'right',
            color: '#0ea5e9',
            title: '储备管理购买 RMP 计划量 (纽约联储,十亿美元/期)',
            render: { kind: 'line', step: true },
          },
          {
            id: 'l0b',
            series: 'tsyReinvestPlanned',
            scale: 'right',
            color: '#94a3b8',
            title: '国债再投资计划量 (参照,十亿美元/期)',
            render: { kind: 'line', step: true },
          },
        ],
        desc: [
          '定义:纽约联储操作台每月(约每月中旬到下月中旬为一期)公布的国债二级市场购买**计划量**,分储备管理购买(RMP)与到期再投资两块。',
          'RMP > 0 = 美联储主动买短债新增准备金,去抵货币流通 / TGA 的自然抽水;RMP = 0 = 这一侧不再补,准备金只能靠 TGA 回落 / RRP 释放。',
          '再投资只是把到期的持仓滚回去,资产负债表规模不变,作参照。',
          '',
          '⚠️ 是计划量,不是执行量(实际成交看纽约联储逐场结果)。',
          '⚠️ RMP 为零 ≠ 准备金不够 —— 是「联储不再主动加」;缺不缺水看准备金水位和回购压力那两格。',
          '⚠️ 2022-10 起画:之前是 QE 大额购买(既非 RMP 也非再投资),2019-10 ~ 2020-03 那轮每月 600 亿的 RMP 不在图上。',
          '⚠️ 每期一点落在起始日,阶梯一直延到下一期;表里空着的月份 = 那月没有购买计划。',
        ].join('\n'),
      },
      {
        id: 'p0b',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l0c',
            series: 'fedLongHoldings',
            scale: 'right',
            color: '#f97316',
            title: '联储长债 + MBS 持仓 (不含短债,十亿美元)',
          },
          {
            id: 'l0d',
            series: 'fedSecurities',
            scale: 'right',
            color: '#94a3b8',
            title: '联储国债 + MBS 合计 (含短债,十亿美元)',
          },
        ],
        desc: [
          '定义:美联储自己账上的债券(H.4.1,周三时点,周频)。橙线 = 中长期国债 + MBS,QE 买的就是这些;灰线再加上短债(T-bills)。',
          '橙线持续往上 = QE(放水);灰线持续往下 = 缩表(收水)。',
          '橙线走平、灰线慢慢往上 = 只买短债补准备金(RMP / 本金再投资),不是 QE。两线间距 = 短债持仓。',
          '和上一格的分工:上一格是计划买多少短债,这格是账上实际持有多少、买的是哪一类。',
          '',
          '⚠️ QE 期间准备金不一定同步涨:钱可能先停在 TGA / RRP(2020 下半年、2021 下半年),所以判断有没有 QE 看这格,不看准备金。',
          '⚠️ 「边际」tab 背景里的 QE / 缩表 / 维持就按这两条线的 13 周变化判。',
        ].join('\n'),
      },
      {
        id: 'p1',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l1',
            series: 'netLiquidity',
            scale: 'right',
            color: '#22c55e',
            title: '净流动性 (WALCL−TGA−RRP,十亿美元)',
          },
        ],
        desc: [
          '定义:净流动性(粗略代理)= 总资产 WALCL − 财政部账户 TGA − 逆回购 RRP,周三时点,周频。',
          '升 = 宽松倾向(利多风险资产);降 = 收紧倾向。',
          '看拐点不看水平——绝对水位无普适阈值,高点转头 = 量边际收紧 = 最早预警。',
          '',
          '⚠️ 是启发式存量代理,**不是实际流入市场的资金量**。',
          '⚠️ 降息 ≠ 宽松:短端降息 + 长期缩表 = 利率松而总量紧,流动性仍在收。',
          '⚠️ 储备管理阶段(RMP)最易出假信号:补储抬升 WALCL,不等于政策转向宽松。',
          '⚠️ 含 ~2.5T 流通现金与海外官方回购池(周波动可达 ±30B),水位看准备金那格。',
          '⚠️ TGA 是单日时点:缴税日(4/15·6/15·9/15·12/15)/ 季末那周的单周大跌先认日历,几周内回吐的不算转头。',
          FIVE_STEPS,
        ].join('\n'),
      },
      {
        id: 'p2',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l2',
            series: 'reserves',
            scale: 'right',
            color: '#3b82f6',
            title: '准备金 (WRBWFRBL 周三时点,十亿美元)',
          },
        ],
        desc: [
          '定义:银行存在美联储的准备金余额,周三时点,周频(H.4.1 周四发)。',
          '升 = 银行体系现金变多;降 = 被 TGA 回补 / 缩表 / RRP 上升(资金停回联储)抽走。',
          '和净流动性的分工:净流动性看拐点方向,准备金看**水位** —— 离「充裕下沿」多远要拿它比(联储不公布下沿,各方估计不一,故不画线)。',
          '',
          '⚠️ 单周跳变先认日历:企业缴税日(4/15·6/15·9/15·12/15)、季末、国债大额结算。',
          '⚠️ RRP ≈ 0 之后 TGA 每涨 1 美元准备金几乎就少 1 美元 —— 要提前看,看下一格日度 TGA。',
        ].join('\n'),
      },
      {
        id: 'p2b',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l2b',
            series: 'tgaDaily',
            scale: 'right',
            color: '#f59e0b',
            title: 'TGA 日度余额 (财政部 DTS,十亿美元)',
          },
        ],
        desc: [
          '定义:财政部存在美联储的现金账户(TGA)日终余额,来自财政部日报 DTS,T+1(下午发前一个工作日)。',
          '升 = 财政部从银行体系抽走现金(缴税 / 发债净融资大于支出),准备金同步减少;降 = 现金回流。',
          '和准备金那格的分工:准备金只有周三时点,TGA 补库是周中发生的 —— 看这格能提前几天知道准备金要被抽多少。',
          '',
          '⚠️ 只单独看:净流动性那格的 TGA 仍是周三时点 WDTGAL(和 WALCL 同口径),周三两者逐日一致。',
          '⚠️ 缴税日(4/15·6/15·9/15·12/15)、月末 / 季末发债结算日的跳升先认日历;RRP ≈ 0 时这类跳升才会直接打在准备金上。',
          '⚠️ 2008 年前 TGA 只放少量现金(大部分在商业银行的 TT&L 账户),早年水位不可比。',
        ].join('\n'),
      },
      {
        id: 'p3',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [{ id: 'l3', series: 'reverseRepo', scale: 'right', color: '#14b8a6', title: '逆回购 RRP (十亿美元)' }],
        desc: [
          '定义:货币基金等把现金隔夜停在美联储的量(ON RRP)。过剩流动性的泄洪垫。',
          '高 = 缓冲厚;下降 = 现金回到货币市场、同时缓冲在消耗;',
          '见底 ≈ 0 = 缓冲耗尽,此后任何冲击直接打在准备金上。',
          '',
          '⚠️ 下降本身偏释放,但常被 TGA 重建 / QT 抵消 —— 后两者才是真正收紧。',
          '⚠️ 归零 ≠ 已缺水,含义是「缓冲没了」——它把后续冲击的传导时间压到最短。',
          '⚠️ 它测缓冲、不测分布;分布看回购用量那格。',
          FIVE_STEPS,
        ].join('\n'),
      },
      {
        id: 'p4',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l4',
            series: 'repoUsage',
            scale: 'right',
            color: '#ec4899',
            title: '回购用量 (隔夜正回购全口径 RPONTTLD)',
          },
        ],
        desc: [
          '定义:美联储临时公开市场操作的隔夜正回购总量(国债 + 机构债 + MBS 抵押;含常备回购便利 SRF,不等于纯 SRF;不含期限回购)。',
          '安全阀 —— 动用 = 联储后备融资相对私人市场变得划算。',
          '低 / 近零 = 后备融资少被调用;集群 / 持续抬升 = 市场融资相对变贵,结构性咬人。',
          '最敏感的一盏灯——它测「分布」,比利差更早暴露碎片化。',
          '',
          '⚠️ SRF 是常设工具,有经济性时本就会被用 —— 单次动用不等于私人市场已失灵。',
          '⚠️ 剔除月末 / 季末 / 缴税日的技术性尖刺,只在这些日子冒尖不算信号。',
          '⚠️ 别只看国债抵押(RPONTSYD):月末大头常是 MBS 抵押,只看国债会严重低估。',
          FIVE_STEPS,
        ].join('\n'),
      },
      {
        id: 'p5',
        stretch: 1,
        scales: [{ id: 'right', side: 'right' }],
        layers: [
          {
            id: 'l5',
            series: 'iorb',
            calc: { op: '-', series: 'sofr' },
            scale: 'right',
            color: '#a855f7',
            title: '回购压力 (IORB−SOFR)',
            render: { kind: 'line', baseline: 0 },
          },
        ],
        desc: [
          '定义:准备金利率 IORB − 隔夜 SOFR。正 = SOFR 低于 IORB = 融资宽松。',
          '收窄 = 融资边际趋紧;跌破 0 = 从「摩擦」升级到「缺氧」,继续走负 = SOFR 上冲(2019 钱荒型)。',
          '',
          '⚠️ 别拿固定区间当基准 —— 中枢随准备金变稀缺整体下移,要比的是相对自身近年中枢有没有收窄。',
          '⚠️ 它测「融资可用性」,不测「储备总量」;回到正值区 ≠ 流动性已恢复。',
        ].join('\n'),
      },
    ],
  },
} satisfies RegimeDocs;
