import { modelAccountKind, modelAccountProblem, modelAccountText, providerAccountPages } from './modelAccountError';

const zh = (en, zhText) => zhText;
const en = (enText) => enText;

// The two refusals a real researcher got on 2026-12-18 (own OpenRouter key, qwen/qwen-plus).
const OPENROUTER_BUDGET = '402: {"message":"This request\'s maximum cost exceeds your available credits. Add credits, or lower max_tokens or prompt size.","code":402,"metadata":{"reason":"weight_exceeds_budget","limit_source":"openrouter_credits"}}';
const OPENROUTER_IN_FLIGHT = '402: {"message":"This request would exceed your available credits given your current in-flight requests. Retry after in-flight requests settle, or add credits.","code":402,"metadata":{"reason":"in_flight_budget_exhausted"}}';

test('credit refusals of the providers researchers use', () => {
  expect(modelAccountKind({ message: OPENROUTER_BUDGET })).toBe('credits');
  expect(modelAccountKind({ message: OPENROUTER_IN_FLIGHT })).toBe('credits');
  expect(modelAccountKind({ status: 402, message: 'Insufficient Balance' })).toBe('credits'); // DeepSeek
  expect(modelAccountKind({ status: 429, message: 'You exceeded your current quota, please check your plan and billing details. insufficient_quota' })).toBe('credits'); // OpenAI
  expect(modelAccountKind({ status: 400, message: 'Arrearage: Access denied, please make sure your account is in good standing.' })).toBe('credits'); // DashScope
  expect(modelAccountKind({ status: 429, message: '余额不足或无可用资源包,请充值。' })).toBe('credits'); // Zhipu
  expect(modelAccountKind({ status: 429, message: 'exceeded_current_quota_error' })).toBe('credits'); // Moonshot
});

test('key refusals', () => {
  expect(modelAccountKind({ status: 401, message: 'No auth credentials found' })).toBe('key');
  expect(modelAccountKind({ message: '401: {"error":{"message":"Incorrect API key provided"}}' })).toBe('key');
  expect(modelAccountKind({ status: 400, message: 'API key not valid. Please pass a valid API key.' })).toBe('key'); // Gemini
  expect(modelAccountKind({ status: 403, message: 'invalid_api_key' })).toBe('key');
});

test('rate caps, and errors that are not about the account', () => {
  expect(modelAccountKind({ status: 429, message: 'Rate limit exceeded: free-models-per-day' })).toBe('rate');
  expect(modelAccountKind({ code: 'RATE_LIMIT', message: 'busy' })).toBe('rate');
  expect(modelAccountKind({ status: 500, message: 'Internal server error' })).toBe(null);
  expect(modelAccountKind({ status: 403, message: 'This model is not available in your region.' })).toBe(null);
  expect(modelAccountKind({ status: 400, message: 'max_tokens is too large' })).toBe(null);
  expect(modelAccountKind({ message: 'The draft changed after this review.' })).toBe(null);
  expect(modelAccountKind(null)).toBe(null);
});

test('the server codes are understood as they are', () => {
  expect(modelAccountKind({ code: 'MODEL_CREDITS', message: '' })).toBe('credits');
  expect(modelAccountKind({ code: 'MODEL_KEY', message: '' })).toBe('key');
});

test('the problem keeps provider, model and whether the free model was used', () => {
  expect(modelAccountProblem({ message: OPENROUTER_BUDGET }, { provider: 'openrouter', model: 'qwen/qwen-plus' }))
    .toEqual({ kind: 'credits', code: 'MODEL_CREDITS', provider: 'openrouter', model: 'qwen/qwen-plus', shared: false });
  expect(modelAccountProblem({ status: 500, message: 'x' })).toBe(null);
});

test('the words say it is the researcher\'s own account, in both languages', () => {
  const problem = { kind: 'credits', provider: 'openrouter', model: 'qwen/qwen-plus', shared: false };
  const zhText = modelAccountText(problem, zh, { hasFree: true });
  expect(zhText).toContain('你自己的 OpenRouter 账户');
  expect(zhText).toContain('余额或额度不够');
  expect(zhText).toContain('充值');
  expect(zhText).toContain('免费模型');
  expect(zhText).not.toMatch(/402|\{/);
  const enText = modelAccountText(problem, en, { hasFree: false });
  expect(enText).toContain('Your OpenRouter account (qwen/qwen-plus) has run out of credit');
  expect(enText).not.toContain('free platform model');
  expect(modelAccountText({ kind: 'key', provider: 'deepseek' }, zh)).toContain('DeepSeek 不认你的 API 钥匙');
  // The platform's free model ran out: not the researcher's account.
  const shared = modelAccountText({ kind: 'credits', provider: 'qwen-dashscope', shared: true }, zh, { hasFree: true });
  expect(shared).toContain('平台免费模型');
  expect(shared).not.toContain('充值');
});

test('top-up and key pages', () => {
  expect(providerAccountPages('openrouter').billing).toBe('https://openrouter.ai/settings/credits');
  expect(providerAccountPages('qwen-dashscope').keys).toMatch(/^https:\/\//);
  expect(providerAccountPages('unknown-x')).toEqual({ name: 'unknown-x', billing: '', keys: '' });
});
