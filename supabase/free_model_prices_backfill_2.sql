-- Second part of free_model_prices_backfill.sql: the other DashScope models found without a price on 2027-01-01
-- (same rule: CNY per million tokens, 7.2 CNY per USD, cache hits at the cache price where known). Safe to re-run.

UPDATE public.ai_usage_log SET cost_usd = round((GREATEST(prompt_tokens - cache_read_tokens, 0) * 1.2 + cache_read_tokens * 1.2 + completion_tokens * 7.2) / 7.2 / 1e6, 6)
WHERE cost_usd IS NULL AND provider = 'qwen-dashscope' AND model = 'qwen3.6-flash';

UPDATE public.ai_usage_log SET cost_usd = round((GREATEST(prompt_tokens - cache_read_tokens, 0) * 12 + cache_read_tokens * 1.5 + completion_tokens * 36) / 7.2 / 1e6, 6)
WHERE cost_usd IS NULL AND provider = 'qwen-dashscope' AND model = 'qwen3.8-max';

UPDATE public.ai_usage_log SET cost_usd = round((GREATEST(prompt_tokens - cache_read_tokens, 0) * 1 + cache_read_tokens * 0.2 + completion_tokens * 2) / 7.2 / 1e6, 6)
WHERE cost_usd IS NULL AND provider = 'qwen-dashscope' AND model = 'deepseek-v4-flash';

UPDATE public.ai_usage_log SET cost_usd = round((GREATEST(prompt_tokens - cache_read_tokens, 0) * 2 + cache_read_tokens * 2 + completion_tokens * 3) / 7.2 / 1e6, 6)
WHERE cost_usd IS NULL AND provider = 'qwen-dashscope' AND model = 'deepseek-v3.2';

-- Should now be empty.
SELECT provider, model, source, COUNT(*) AS calls
FROM public.ai_usage_log WHERE cost_usd IS NULL
GROUP BY provider, model, source ORDER BY calls DESC;
