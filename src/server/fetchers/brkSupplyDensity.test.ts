import { afterEach, describe, expect, it } from 'bun:test';
import { fetchBtcValuation, fetchSupplyDensitySeries, relRealizedLoss, zipDensity } from './brkSupplyDensity';
import { NonRetryableError } from './http';
import { rollingMean } from '../analytics/regime';

function day1<T>(data: T[], type: string) {
  return { index: 'day1', type, start: 0, data };
}
const DATES = day1(['2012-08-15', '2012-08-16', '2012-08-17'], 'Date');

describe('zipDensity', () => {
  it('按下标对日期,跳过 null(早年没价格)', () => {
    expect(zipDensity(day1([null, 1.3, 2.5], 'Percent'), DATES)).toEqual([
      { date: '2012-08-16', value: 1.3 },
      { date: '2012-08-17', value: 2.5 },
    ]);
  });

  it('density 比 date 短一格(跨日那一刻)照常对齐', () => {
    expect(zipDensity(day1([null, 1.3], 'Percent'), DATES)).toEqual([{ date: '2012-08-16', value: 1.3 }]);
  });

  it('格式漂移一律抛 NonRetryableError', () => {
    const ok = day1([1, 2, 3], 'Percent');
    const cases: [unknown, unknown][] = [
      [day1([1, 2, 3, 4], 'Percent'), DATES], // 比 date 长
      [day1([0.1, 0.2, 0.3], 'Ratio'), DATES], // 单位变了
      [day1([1, 101, 3], 'Percent'), DATES], // 越界
      [day1([1, '2', 3], 'Percent'), DATES], // 非数字
      [{ ...ok, start: 1 }, DATES], // 不从 0 开始
      [{ ...ok, index: 'day3' }, DATES],
      [null, DATES], // 响应体残缺
      [{ index: 'day1', start: 0 }, DATES],
      [ok, { ...DATES, data: 'x' }],
      [ok, day1(['2026-02-28', '2026-02-29', '2026-03-01'], 'Date')], // 不存在的日子
      [ok, day1(['2026-10-01', '2026-10-02', '2026-10-04'], 'Date')], // 断档 → 下标错位
    ];

    cases.forEach(([d, t]) => {
      expect(() => zipDensity(d, t)).toThrow(NonRetryableError);
    });
  });
});

describe('2012 年前的点', () => {
  it('不取、也不做越界检查(BRK 重算后 MVRV 2010-08 起头 20 天是 78 → 17 的合法大值)', () => {
    const dates = day1(['2011-12-30', '2011-12-31', '2012-01-01'], 'Date');

    expect(zipDensity(day1([101, 102, 3], 'Percent'), dates)).toEqual([{ date: '2012-01-01', value: 3 }]);
  });
});

describe('fetchSupplyDensitySeries', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });
  const stub = (respond: (url: string) => Response) => {
    globalThis.fetch = (async (url: string | URL | Request) => respond(String(url))) as typeof fetch;
  };

  it('两条序列按下标拼起来', async () => {
    stub((url) => Response.json(url.includes('/date/') ? DATES : day1([null, 1.3, 2.5], 'Percent')));

    expect(await fetchSupplyDensitySeries()).toEqual([
      { date: '2012-08-16', value: 1.3 },
      { date: '2012-08-17', value: 2.5 },
    ]);
  });

  it('404(序列改名)/ 非 JSON → NonRetryableError;其它 HTTP 错误 → 普通 Error', async () => {
    stub(() => new Response('', { status: 404 }));
    await expect(fetchSupplyDensitySeries()).rejects.toThrow(NonRetryableError);

    stub(() => new Response('<html>', { status: 200 }));
    await expect(fetchSupplyDensitySeries()).rejects.toThrow(NonRetryableError);

    stub(() => new Response('', { status: 503 }));
    const err = await fetchSupplyDensitySeries().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(NonRetryableError);
  });
});

describe('BTC 链上估值 MVRV / AVIV', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });

  it('两条按下标对日期;单位不是 Multiple → NonRetryableError', async () => {
    globalThis.fetch = (async (url: string | URL | Request) =>
      Response.json(
        String(url).includes('/date/')
          ? DATES
          : day1([null, 1.2, String(url).includes('/mvrv/') ? 0.9 : 0.7], 'Multiple'),
      )) as typeof fetch;
    expect(await fetchBtcValuation()).toEqual({
      mvrv: [
        { date: '2012-08-16', value: 1.2 },
        { date: '2012-08-17', value: 0.9 },
      ],
      aviv: [
        { date: '2012-08-16', value: 1.2 },
        { date: '2012-08-17', value: 0.7 },
      ],
    });

    globalThis.fetch = (async (url: string | URL | Request) =>
      Response.json(String(url).includes('/date/') ? DATES : day1([1, 2, 3], 'Percent'))) as typeof fetch;
    await expect(fetchBtcValuation()).rejects.toThrow(NonRetryableError);

    // 短一格(跨日那一刻)放行;末尾两格都没值 = 截短 / 停更 → 抛
    const tail = (data: (number | null)[]) => {
      globalThis.fetch = (async (url: string | URL | Request) =>
        Response.json(String(url).includes('/date/') ? DATES : day1(data, 'Multiple'))) as typeof fetch;
      return fetchBtcValuation();
    };
    expect((await tail([1, 1.2])).mvrv.at(-1)?.date).toBe('2012-08-16');
    await expect(tail([1.2, null, null])).rejects.toThrow('截短');
    await expect(tail([1.2])).rejects.toThrow('截短');
  });
});

describe('rollingMean', () => {
  it('窗口不足的前 n−1 点不输出', () => {
    const pts = [1, 2, 3, 4].map((value, i) => ({ date: `2026-10-0${i + 1}`, value }));

    expect(rollingMean(pts, 3)).toEqual([
      { date: '2026-10-03', value: 2 },
      { date: '2026-10-04', value: 3 },
    ]);
  });
});

describe('relRealizedLoss', () => {
  it('按日期对齐算 %,持仓成本缺 / 为 0 的日子跳过', () => {
    const loss = [
      { date: '2026-12-01', value: 2e9 },
      { date: '2026-12-02', value: 5e9 },
      { date: '2026-12-03', value: 1e9 },
    ];
    const cap = [
      { date: '2026-12-01', value: 1e12 },
      { date: '2026-12-03', value: 0 },
    ];
    expect(relRealizedLoss(loss, cap)).toEqual([{ date: '2026-12-01', value: 0.2 }]);
  });
});
