import { expect, test } from 'bun:test';
import type { ChartDoc, Layer } from './chartDoc';
import { snapshotLegend } from './Legend';

test('图例标签:倒轴 + 对数只标真画在这根轴上的线,成交量、标记图层、只有箭头 / 背景的指标不标', () => {
  const layer = (id: string, extra: Partial<Layer> = {}): Layer => ({
    id,
    series: 'yh:NVDA',
    color: '#fff',
    scale: 'right',
    ...extra,
  });
  const doc: ChartDoc = {
    v: 1,
    panes: [
      {
        id: 'p1',
        stretch: 1,
        scales: [
          { id: 'right', side: 'right', invert: true, log: true },
          { id: 'left', side: 'left' },
        ],
        layers: [
          layer('line'),
          layer('volume', { indicator: { id: 'volume' } }),
          layer('events', { render: { kind: 'events' } }),
          layer('rotation', { indicator: { id: 'rotationPhase' } }),
          layer('ema', { indicator: { id: 'ema' } }),
          layer('other', { scale: 'left' }),
        ],
      },
    ],
  };
  const data = { line: { display: [{ time: '2026-01-02', value: 10 }] } };

  expect(snapshotLegend(doc, data)[0].map((i) => i.tags)).toEqual([['倒轴', '对数'], [], [], [], ['倒轴', '对数'], []]);
});
