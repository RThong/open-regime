import { regimeTab, type Perspective } from '../tabs';
import { LiquidityMarginal } from './marginal';

// tab id 'liquidity' 沿用单视图时期的(旧书签 #/liquidity/liquidity 仍有效)
export const LIQUIDITY: Perspective = {
  id: 'liquidity',
  label: '流动性',
  tabs: [
    { id: 'marginal', label: '边际', render: () => <LiquidityMarginal /> },
    regimeTab('liquidity', '水位', 'liquidity'),
  ],
};
