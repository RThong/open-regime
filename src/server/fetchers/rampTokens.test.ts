import { expect, test } from 'bun:test';
import { parseRampTokens } from './rampTokens';

function row(end: string, metric: string, maker: string, value: number, start?: string) {
  return {
    period_grain: 'weekly',
    period_start: start ?? new Date(Date.parse(`${end}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10),
    period_end: end,
    metric_key: metric,
    dimension_type: 'maker',
    series_key: maker,
    metric_value: value,
  };
}

function week(end: string) {
  return [
    row(end, 'token_spend', 'openai', 1),
    row(end, 'token_spend', 'anthropic', 2),
    row(end, 'token_volume', 'openai', 3),
    row(end, 'token_volume', 'anthropic', 4),
  ];
}

test('按周归集各厂商,按日期升序;按模型分 / 未知指标 / 非周频的行不收', () => {
  const rows = [
    ...week('2026-12-11'),
    ...week('2026-12-04'),
    row('2026-12-11', 'token_spend', 'google', 0.5),
    { ...row('2026-12-11', 'token_spend', 'gpt-5', 9), dimension_type: 'model' },
    row('2026-12-11', 'token_price', 'openai', 9),
    { ...row('2026-12-11', 'token_spend', 'xai', 9), period_grain: 'monthly' },
  ];
  expect(parseRampTokens(rows)).toEqual([
    { date: '2026-12-04', spend: { openai: 1, anthropic: 2 }, volume: { openai: 3, anthropic: 4 } },
    { date: '2026-12-11', spend: { openai: 1, anthropic: 2, google: 0.5 }, volume: { openai: 3, anthropic: 4 } },
  ]);
});

test('最新一周只发了一半就丢掉,前面照常返回', () => {
  const rows = [...week('2026-12-04'), ...week('2026-12-11').slice(0, 2)];
  expect(parseRampTokens(rows).map((w) => w.date)).toEqual(['2026-12-04']);
});

test('缺周 / 缺两大家 / 重复 / 不是周六起 / 负值 / 空表都抛', () => {
  expect(() => parseRampTokens([...week('2026-12-11'), ...week('2026-11-27')])).toThrow('缺周');
  expect(() => parseRampTokens(week('2026-12-11').slice(1))).toThrow('OpenAI');
  expect(() => parseRampTokens([...week('2026-12-11').slice(1), ...week('2026-12-04'), ...week('2026-12-18')])).toThrow(
    'OpenAI',
  );
  expect(() =>
    parseRampTokens([...week('2026-12-11'), row('2026-12-11', 'token_spend', 'constructor', 1)]),
  ).not.toThrow();
  expect(() => parseRampTokens([...week('2026-12-11'), row('2026-12-11', 'token_spend', 'openai', 1)])).toThrow('重复');
  expect(() => parseRampTokens([row('2026-12-11', 'token_spend', 'openai', 1, '2026-12-06')])).toThrow('周六');
  expect(() => parseRampTokens([row('2026-12-11', 'token_spend', 'openai', -1)])).toThrow('值异常');
  expect(() => parseRampTokens([])).toThrow('没有');
});
