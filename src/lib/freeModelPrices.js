/**
 * Prices of the models the admin opens to everyone (平台管理 → 免费模型), checked by hand
 * against the provider's own price page. The generated catalog lists 0 for these routes,
 * so without this table the free-model cost on the growth panel stayed empty.
 *
 * Prices are the provider's, in its own currency, per million tokens, at the busier
 * (dearer) rate where the provider has two. Cost estimates convert to US dollars at
 * CNY_PER_USD, so they are estimates, a little on the high side.
 * Update a row (and checkedAt) whenever the provider changes its price.
 */

export const CNY_PER_USD = 7.2;

const ALIYUN_PRICES = 'https://help.aliyun.com/zh/model-studio/model-pricing';

export const FREE_MODEL_PRICES = [
  {
    provider: 'qwen-dashscope',
    model: 'deepseek-v4.1-flash',
    currency: 'CNY',
    input: 2,
    output: 8,
    offPeak: { input: 1, output: 4, hours: '22:00–08:00 北京时间' },
    checkedAt: '2027-01-01',
    source: ALIYUN_PRICES,
  },
  {
    provider: 'qwen-dashscope',
    model: 'qwen3.8-flash',
    currency: 'CNY',
    input: 0.8,
    output: 2.7,
    cacheRead: 0.1,
    checkedAt: '2027-01-01',
    source: ALIYUN_PRICES,
  },
  // Models used before (own use or older free-model settings). Web-checked 2027-01-01; deepseek-v3.2 only
  // from an Alibaba developer-community article (no official row found).
  { provider: 'qwen-dashscope', model: 'qwen3.6-flash', currency: 'CNY', input: 1.2, output: 7.2, checkedAt: '2027-01-01', source: ALIYUN_PRICES },
  { provider: 'qwen-dashscope', model: 'qwen3.8-max', currency: 'CNY', input: 12, output: 36, cacheRead: 1.5, checkedAt: '2027-01-01', source: ALIYUN_PRICES },
  { provider: 'qwen-dashscope', model: 'deepseek-v4-flash', currency: 'CNY', input: 1, output: 2, cacheRead: 0.2, checkedAt: '2027-01-01', source: ALIYUN_PRICES },
  { provider: 'qwen-dashscope', model: 'deepseek-v3.2', currency: 'CNY', input: 2, output: 3, checkedAt: '2027-01-01', source: 'https://developer.aliyun.com/article/1763163' },
];

/** The checked price of a route, or null. */
export function freeModelPrice(provider, model) {
  return FREE_MODEL_PRICES.find((row) => row.provider === provider && row.model === model) || null;
}

/** The checked price in US dollars per million tokens ({ input, output, cacheRead? }), for cost estimates; or null. */
export function freeModelPriceUsd(provider, model) {
  const row = freeModelPrice(provider, model);
  if (!row) return null;
  const rate = row.currency === 'USD' ? 1 : CNY_PER_USD;
  const usd = (value) => Math.round((value / rate) * 1e6) / 1e6;
  return {
    input: usd(row.input),
    output: usd(row.output),
    ...(row.cacheRead != null ? { cacheRead: usd(row.cacheRead) } : {}),
  };
}

/** One line for the admin page, e.g. "输入 ¥2 / 输出 ¥8 每百万 token（闲时 22:00–08:00 减半）". */
export function freeModelPriceText(provider, model, zh = true) {
  const row = freeModelPrice(provider, model);
  if (!row) return zh ? '价格未确认，开销不计入统计' : 'Price not checked; not counted in the cost panel';
  const sign = row.currency === 'USD' ? '$' : '¥';
  const off = row.offPeak
    ? (zh ? `；闲时 ${row.offPeak.hours} 输入 ${sign}${row.offPeak.input} / 输出 ${sign}${row.offPeak.output}` : `; off-peak ${row.offPeak.hours}: input ${sign}${row.offPeak.input} / output ${sign}${row.offPeak.output}`)
    : '';
  const cache = row.cacheRead != null ? (zh ? `，缓存命中 ${sign}${row.cacheRead}` : `, cache hit ${sign}${row.cacheRead}`) : '';
  return zh
    ? `每百万 token：输入 ${sign}${row.input} / 输出 ${sign}${row.output}${cache}${off}（${row.checkedAt} 核对）`
    : `Per million tokens: input ${sign}${row.input} / output ${sign}${row.output}${cache}${off} (checked ${row.checkedAt})`;
}

/**
 * Whether the free models are about to switch themselves off, or already did:
 * { state: 'expired' | 'soon', daysLeft } or null. `settings` is the admin view
 * ({ enabled, expires_at }); only a switched-on setting with an end date counts.
 */
export function freeModelExpiry(settings, now = Date.now(), soonDays = 7) {
  if (!settings?.enabled || !settings.expires_at) return null;
  const end = Date.parse(settings.expires_at);
  if (!Number.isFinite(end)) return null;
  if (end <= now) return { state: 'expired', daysLeft: 0 };
  const daysLeft = Math.ceil((end - now) / 86400000);
  return daysLeft <= soonDays ? { state: 'soon', daysLeft } : null;
}
