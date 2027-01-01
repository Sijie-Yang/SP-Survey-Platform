-- Free-model cost: price the calls recorded before the checked price table (src/lib/freeModelPrices.js, PR #334).
-- Until then the model catalog listed 0 for the DashScope routes, so their rows kept cost_usd NULL and the
-- 平台增长 → 免费模型开销 panel showed $0. Same prices and rate as the table (CNY per million tokens at the busier
-- rate, 7.2 CNY per USD); cache hits at the cache price where the provider has one, else at the input price.
-- Safe to run again: only rows still without a cost are changed.

UPDATE public.ai_usage_log
SET cost_usd = round((
    GREATEST(prompt_tokens - cache_read_tokens, 0) * 2.0
  + cache_read_tokens * 2.0
  + completion_tokens * 8.0
) / 7.2 / 1e6, 6)
WHERE cost_usd IS NULL
  AND provider = 'qwen-dashscope'
  AND model = 'deepseek-v4.1-flash';

UPDATE public.ai_usage_log
SET cost_usd = round((
    GREATEST(prompt_tokens - cache_read_tokens, 0) * 0.8
  + cache_read_tokens * 0.1
  + completion_tokens * 2.7
) / 7.2 / 1e6, 6)
WHERE cost_usd IS NULL
  AND provider = 'qwen-dashscope'
  AND model = 'qwen3.8-flash';

-- What is still without a price (paste this result back if any rows show: those models need a row in the table).
SELECT provider, model, source, COUNT(*) AS calls,
       SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens
FROM public.ai_usage_log
WHERE cost_usd IS NULL
GROUP BY provider, model, source
ORDER BY calls DESC;
