import { test, expect } from 'bun:test';
import { REGIME_SERIES } from '../../../shared/regimeSeries';

// 守的是枚举本身与后端实际产出漂移。类型只保证两端用同一份名单,不保证名单还对得上代码。
test('REGIME_SERIES:无重复、无 fund: 前缀(动态键不进枚举)', () => {
  expect(new Set(REGIME_SERIES).size).toBe(REGIME_SERIES.length);
  expect(REGIME_SERIES.filter((k) => k.startsWith('fund:'))).toEqual([]);
});
