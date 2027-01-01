import { freeModelExpiry, freeModelPrice, freeModelPriceText, freeModelPriceUsd, CNY_PER_USD } from './freeModelPrices';

describe('freeModelPrices', () => {
  it('knows the two shared DashScope routes and converts to dollars', () => {
    expect(freeModelPrice('qwen-dashscope', 'deepseek-v4.1-flash')).toMatchObject({ input: 2, output: 8 });
    expect(freeModelPriceUsd('qwen-dashscope', 'qwen3.8-flash').input).toBeCloseTo(0.8 / CNY_PER_USD, 5);
    expect(freeModelPriceUsd('other', 'x')).toBeNull();
  });

  it('writes one price line, and says so when a price is unknown', () => {
    expect(freeModelPriceText('qwen-dashscope', 'deepseek-v4.1-flash')).toMatch(/输入 ¥2 \/ 输出 ¥8.*闲时/);
    expect(freeModelPriceText('x', 'y')).toMatch(/价格未确认/);
    expect(freeModelPriceText('qwen-dashscope', 'qwen3.8-flash', false)).toMatch(/input ¥0.8 \/ output ¥2.7, cache hit ¥0.1/);
  });

  it('says when the free models have turned off or turn off within 7 days', () => {
    const now = Date.parse('2027-01-01T00:00:00Z');
    expect(freeModelExpiry({ enabled: true, expires_at: '2026-12-31T00:00:00Z' }, now)).toEqual({ state: 'expired', daysLeft: 0 });
    expect(freeModelExpiry({ enabled: true, expires_at: '2027-01-04T00:00:00Z' }, now)).toEqual({ state: 'soon', daysLeft: 3 });
    expect(freeModelExpiry({ enabled: true, expires_at: '2027-07-01T00:00:00Z' }, now)).toBeNull();
    expect(freeModelExpiry({ enabled: false, expires_at: '2026-12-31T00:00:00Z' }, now)).toBeNull();
    expect(freeModelExpiry({ enabled: true, expires_at: null }, now)).toBeNull();
  });
});
