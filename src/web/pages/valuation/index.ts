import { regimeTab, type Perspective } from '../tabs';

// CAPE = 十年平均实际盈利口径;ERP = 未来 12 个月一致预期口径,再减国债收益率
export const VALUATION: Perspective = {
  id: 'valuation',
  label: '估值',
  tabs: [regimeTab('valuation', 'CAPE', 'valuation'), regimeTab('valuation_erp', 'ERP', 'forwardErp')],
};
