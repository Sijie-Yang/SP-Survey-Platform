/**
 * When the model provider refuses a request because of the researcher's model
 * ACCOUNT (no credit left, a wrong or revoked key, or the account's rate cap),
 * the Assistant says that in plain words instead of showing the provider's raw
 * error ("402: {"message":"This request's maximum cost exceeds…"}").
 *
 * Decided here in code only, from the HTTP status and the provider's own
 * wording (OpenRouter, OpenAI, DeepSeek, DashScope/Qwen, Moonshot, Anthropic,
 * Gemini and other OpenAI-compatible services). Used by the Worker (the run's error event and
 * whether a retry makes sense) and by the browser (the chat message).
 *
 * kinds:
 *   'credits' – the account has no money / quota left (top up, or use another model)
 *   'key'     – the key is wrong, revoked or not allowed (check the key)
 *   'rate'    – the account's request rate cap (wait a moment)
 */

const CREDIT_WORDS = [
  /insufficient[\s_-]*(credits?|balance|quota|funds?)/i,
  /exceeds?\s+your\s+available\s+credits?/i,
  /\bavailable\s+credits?\b/i,
  /\bout\s+of\s+credits?\b/i,
  /\bcredit\s+balance\b/i,
  /\bnot\s+enough\s+credits?\b/i,
  /\badd\s+(more\s+)?credits?\b/i,
  /openrouter_credits|in_flight_budget|weight_exceeds_budget/i,
  /exceeded\s+your\s+current\s+quota/i,
  /exceeded_current_quota|insufficient_quota|insufficientbalance/i,
  /\barrearage\b/i,
  /account\s+is\s+(not\s+)?in\s+good\s+standing/i,
  /\bpayment\s+required\b/i,
  /\bbilling\b.*\b(limit|hard\s+limit|not\s+active|inactive)\b/i,
  /quota\s+(has\s+been\s+)?(exceeded|exhausted|used\s+up)/i,
  /余额不足|欠费|额度(已)?(用完|用尽|不足)|资源包|账户余额|配额(已)?(用完|用尽|不足)/,
];

const KEY_WORDS = [
  /invalid[\s_-]*(api[\s_-]*)?key/i,
  /incorrect\s+api\s+key/i,
  /api[\s_-]*key\s+(is\s+)?(not\s+valid|invalid|expired|revoked|disabled)/i,
  /invalid_api_key|invalid_x_api_key|authentication_error|invalidapikey/i,
  /\bno\s+auth(entication)?\s+credentials?\b/i,
  /\bunauthori[sz]ed\b/i,
  /\buser\s+not\s+found\b/i,
  /\bapi\s+key\s+not\s+found\b/i,
  /令牌(已)?(过期|无效)|api\s*key\s*(无效|错误)|鉴权失败|身份验证失败/i,
];

const RATE_WORDS = [
  /\brate[\s_-]*limit/i,
  /too\s+many\s+requests/i,
  /requests?\s+per\s+(minute|day)/i,
  /请求(过于)?频繁|限流/,
];

function statusOf(error = {}) {
  const value = Number(error.status ?? error.statusCode);
  if (Number.isFinite(value) && value >= 100 && value <= 599) return value;
  const text = String(error.message || error.error || '');
  const lead = text.match(/^\s*([1-5]\d\d)\b/);
  if (lead) return Number(lead[1]);
  const inJson = text.match(/"code"\s*:\s*([1-5]\d\d)\b/);
  return inJson ? Number(inJson[1]) : null;
}

const KIND_FROM_CODE = { MODEL_CREDITS: 'credits', MODEL_KEY: 'key', MODEL_RATE_LIMIT: 'rate' };
export const MODEL_ACCOUNT_CODES = { credits: 'MODEL_CREDITS', key: 'MODEL_KEY', rate: 'MODEL_RATE_LIMIT' };

/**
 * @param {{ status?: number, code?: string, message?: string, error?: string }} error
 * @returns {'credits'|'key'|'rate'|null}
 */
export function modelAccountKind(error) {
  if (!error) return null;
  if (KIND_FROM_CODE[error.code]) return KIND_FROM_CODE[error.code];
  const text = String(error.message || error.error || '');
  const status = statusOf(error);
  const says = (list) => list.some((re) => re.test(text));
  if (status === 402 || says(CREDIT_WORDS)) return 'credits';
  if (status === 401) return 'key';
  if ((status === 403 || status === 400 || !status) && says(KEY_WORDS)) return 'key';
  if (status === 429 || error.code === 'RATE_LIMIT' || says(RATE_WORDS)) return 'rate';
  return null;
}

/** Where the researcher tops up (or checks the key) for a provider id of the model catalog. */
const PROVIDER_PAGES = {
  openrouter: { name: 'OpenRouter', billing: 'https://openrouter.ai/settings/credits', keys: 'https://openrouter.ai/settings/keys' },
  openai: { name: 'OpenAI', billing: 'https://platform.openai.com/settings/organization/billing/overview', keys: 'https://platform.openai.com/api-keys' },
  deepseek: { name: 'DeepSeek', billing: 'https://platform.deepseek.com/top_up', keys: 'https://platform.deepseek.com/api_keys' },
  'qwen-dashscope': { name: 'DashScope', billing: 'https://billing-cost.console.aliyun.com/', keys: 'https://bailian.console.aliyun.com/?apiKey=1' },
  moonshotai: { name: 'Moonshot (Kimi)', billing: 'https://platform.moonshot.ai/console/account', keys: 'https://platform.moonshot.ai/console/api-keys' },
  'moonshotai-cn': { name: 'Moonshot (Kimi)', billing: 'https://platform.moonshot.cn/console/account', keys: 'https://platform.moonshot.cn/console/api-keys' },
  anthropic: { name: 'Anthropic', billing: 'https://console.anthropic.com/settings/billing', keys: 'https://console.anthropic.com/settings/keys' },
  google: { name: 'Google AI Studio', billing: 'https://aistudio.google.com/', keys: 'https://aistudio.google.com/app/apikey' },
  groq: { name: 'Groq', billing: 'https://console.groq.com/settings/billing', keys: 'https://console.groq.com/keys' },
  mistral: { name: 'Mistral', billing: 'https://console.mistral.ai/billing/', keys: 'https://console.mistral.ai/api-keys/' },
  xai: { name: 'xAI', billing: 'https://console.x.ai/', keys: 'https://console.x.ai/' },
  opencode: { name: 'OpenCode', billing: 'https://opencode.ai/', keys: 'https://opencode.ai/' },
  nvidia: { name: 'NVIDIA', billing: 'https://build.nvidia.com/', keys: 'https://build.nvidia.com/' },
};

export function providerAccountPages(provider) {
  const id = String(provider || '').toLowerCase();
  return PROVIDER_PAGES[id] || { name: provider || '', billing: '', keys: '' };
}

/**
 * The Worker's description of a failed run: null unless the provider refused
 * because of the model account. `shared` = the platform's free model was used.
 */
export function modelAccountProblem(error, { provider = null, model = null, shared = false } = {}) {
  const kind = modelAccountKind(error);
  if (!kind) return null;
  return {
    kind,
    code: MODEL_ACCOUNT_CODES[kind],
    provider: provider || error?.provider || null,
    model: model || error?.model || null,
    shared: Boolean(shared),
  };
}

/**
 * The chat text for a model account problem, in the interface language.
 * `L(en, zh)` picks the language. `hasFree` = a free platform model is in the
 * model list that the researcher could switch to.
 */
export function modelAccountText(problem, L, { hasFree = false } = {}) {
  const pages = providerAccountPages(problem?.provider);
  const name = pages.name || L('your model provider', '你的模型服务商');
  const model = problem?.model ? `（${problem.model}）` : '';
  const modelEn = problem?.model ? ` (${problem.model})` : '';
  if (problem?.shared) {
    if (problem.kind === 'rate') {
      return L(
        'The free platform model is busy right now, so the AI wrote nothing. Wait a minute and send again, or use your own model (Settings → Models).',
        '平台免费模型现在太忙，AI 这次没有写任何东西。等一分钟再发一次，或者在设置 → 模型里接入你自己的模型。',
      );
    }
    return L(
      'The free platform model is not available right now (its allowance is used up), so the AI wrote nothing. Try again later, or use your own model (Settings → Models).',
      '平台免费模型的额度暂时用完了，AI 这次没有写任何东西。请稍后再试，或者在设置 → 模型里接入你自己的模型。',
    );
  }
  const free = hasFree
    ? L(' Or switch to the free platform model below.', '也可以点下面换成平台的免费模型。')
    : '';
  if (problem?.kind === 'credits') {
    return L(
      `Your ${name} account${modelEn} has run out of credit, so the AI wrote nothing. Nothing is wrong with your study. Top up at ${name}, then send again.${free}`,
      `你自己的 ${name} 账户${model}余额或额度不够了，AI 这次没有写任何东西。研究本身没有坏。去 ${name} 充值后再发一次即可。${free}`,
    );
  }
  if (problem?.kind === 'key') {
    return L(
      `${name} did not accept your API key${modelEn} (wrong, expired or revoked), so the AI wrote nothing. Check the key in Settings → Models, then send again.${free}`,
      `${name} 不认你的 API 钥匙${model}（填错了、过期了或被停用），AI 这次没有写任何东西。去设置 → 模型里检查钥匙，再发一次。${free}`,
    );
  }
  return L(
    `Your ${name} account${modelEn} hit its rate limit, so the AI wrote nothing. Wait a minute and send again.${free}`,
    `你的 ${name} 账户${model}请求太频繁、被限速了，AI 这次没有写任何东西。等一分钟再发一次。${free}`,
  );
}
