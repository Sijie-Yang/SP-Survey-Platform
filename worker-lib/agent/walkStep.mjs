/**
 * The walk-through's helper for a screen it cannot work by itself (a map, a drawing, a drag board, a code
 * written on the screen): a model is told what is on the screen, every control numbered, and says what a
 * participant would do. The steps are done in the page by the walk (spSitePreviewTools.js); whether the
 * page then goes on, and whether the platform accepts the answers, is still checked by the platform.
 * Uses the researcher's own model, else the free one (as Results analysis does).
 */
import { usageMeter } from './usageLog.mjs';

const MAX_CONTROLS = 80;
const MAX_TEXT = 2500;
const MAX_STEPS = 20;
const STEP_KINDS = new Set(['click', 'type', 'choose', 'drag', 'draw', 'file', 'wait']);

export const WALK_STEP_PROMPT = `You help an automatic check of a web survey page. The check goes through the page as a participant would, and on one screen it got stuck: what it pressed or filled did not move the page on. You see that screen: its words, the page's own message if it shows one, and every control on it, numbered (n), with its kind, label, id, value and box [left, top, width, height] in pixels. You also see the questions not answered yet.

Say what a participant would do on this screen to answer it and go on, as steps on the numbered controls:
- {"do":"click","n":3}                    press a button, a choice, a checkbox, a picture
- {"do":"type","n":5,"text":"…"}          type into a text or number box (use what the screen asks for; when it names a value, use that value)
- {"do":"choose","n":4,"value":"…"}       pick an option of a drop-down by its value
- {"do":"drag","n":2,"to":7}              drag one control onto another
- {"do":"drag","n":2,"dx":0.4,"dy":0}     drag by a share of the control's own size (a slider handle, a divider)
- {"do":"draw","n":6}                     draw a box or mark a point on a picture, a map or a canvas
- {"do":"file","n":8}                     put a sample photo into a file box
- {"do":"wait","ms":5000}                 wait for a timer on the screen
End with the step that goes on (the forward or submit button), unless the screen moves on by itself.
Answer with JSON only: {"steps":[…],"why":"one short sentence"}. When nothing on the screen can be done, answer {"steps":[],"why":"…"}.`;

function clip(value, max) {
  return String(value == null ? '' : value).slice(0, max);
}

/** The request as the walk sends it, cleaned and cut to size. */
export function normalizeWalkStep(body = {}) {
  const controls = (Array.isArray(body.controls) ? body.controls : []).slice(0, MAX_CONTROLS).map((c, i) => {
    const out = { n: Number.isInteger(c?.n) ? c.n : i, tag: clip(c?.tag, 20) };
    if (c?.type) out.type = clip(c.type, 20);
    if (c?.label) out.label = clip(c.label, 80);
    if (c?.id) out.id = clip(c.id, 40);
    if (c?.value) out.value = clip(c.value, 40);
    if (typeof c?.checked === 'boolean') out.checked = c.checked;
    if (Array.isArray(c?.options)) out.options = c.options.slice(0, 20).map((o) => clip(o, 40));
    if (c?.disabled) out.disabled = true;
    if (c?.hasFile) out.hasFile = true;
    if (Array.isArray(c?.box)) out.box = c.box.slice(0, 4).map((v) => Math.round(Number(v) || 0));
    return out;
  });
  const unanswered = (Array.isArray(body.unanswered) ? body.unanswered : []).slice(0, 15).map((q) => ({
    name: clip(q?.name, 60),
    title: clip(q?.title, 160),
    kind: clip(q?.kind, 30),
    ...(q?.required ? { required: true } : {}),
    ...(Array.isArray(q?.choices) ? { choices: q.choices.slice(0, 15).map((v) => clip(v, 40)) } : {}),
  }));
  return {
    projectId: clip(body.projectId, 80) || null,
    screen: clip(body.screen, 120),
    screenTitle: clip(body.screenTitle, 120),
    text: clip(body.text, MAX_TEXT),
    message: clip(body.message, 400),
    controls,
    unanswered,
  };
}

export function buildWalkStepMessage(input) {
  const parts = [];
  parts.push(`SCREEN${input.screenTitle ? ` (in the page's contents: "${input.screenTitle}")` : ''}: ${input.screen || '(no heading)'}`);
  if (input.message) parts.push(`THE PAGE SAYS: ${input.message}`);
  parts.push(`WORDS ON THE SCREEN\n${input.text || '(none)'}`);
  parts.push(`CONTROLS\n${input.controls.map((c) => JSON.stringify(c)).join('\n') || '(none)'}`);
  if (input.unanswered.length) parts.push(`QUESTIONS NOT ANSWERED YET\n${input.unanswered.map((q) => JSON.stringify(q)).join('\n')}`);
  return parts.join('\n\n');
}

/** The steps in a model's answer, kept only when they name a control that is there. */
export function parseWalkSteps(content, controlCount) {
  const text = String(content || '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed;
  try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const list = Array.isArray(parsed?.steps) ? parsed.steps : null;
  if (!list) return null;
  const steps = [];
  list.slice(0, MAX_STEPS).forEach((step) => {
    const kind = String(step?.do || '');
    if (!STEP_KINDS.has(kind)) return;
    if (kind === 'wait') { steps.push({ do: 'wait', ms: Math.max(0, Math.min(900000, Number(step.ms) || 3000)) }); return; }
    const n = Number(step.n);
    if (!Number.isInteger(n) || n < 0 || n >= controlCount) return;
    const out = { do: kind, n };
    if (kind === 'type') out.text = clip(step.text, 400);
    if (kind === 'choose') out.value = clip(step.value, 200);
    if (kind === 'drag') {
      const to = Number(step.to);
      if (Number.isInteger(to) && to >= 0 && to < controlCount) out.to = to;
      else { out.dx = Math.max(-2, Math.min(2, Number(step.dx) || 0)); out.dy = Math.max(-2, Math.min(2, Number(step.dy) || 0)); }
    }
    steps.push(out);
  });
  return { steps, why: clip(parsed?.why, 300) };
}

export async function handleWalkStep(env, userId, body, deps = {}) {
  const input = normalizeWalkStep(body);
  const credentials = deps.loadUserAiSettings ? null : await import('./credentials.mjs');
  const loadSettings = deps.loadUserAiSettings || credentials.loadUserAiSettings;
  const listProfiles = deps.listProviderProfiles || credentials.listProviderProfiles;
  const resolveBinding = deps.resolveAssistantBinding || credentials.resolveAssistantBinding;
  const settings = await loadSettings(env, userId);
  const profiles = await listProfiles(env, userId);
  const provider = settings.assistant_provider || settings.default_provider || 'deepseek';
  const profile = profiles.find((row) => row.provider === provider) || {};
  const binding = await resolveBinding(env, userId, provider, settings.assistant_model || '', { receiverProfiles: profiles });
  const credential = binding?.credential;
  if (!credential?.apiKey) {
    throw Object.assign(new Error('No Assistant model is available. Add a model and key in AI & Integrations.'), { status: 400, code: 'CREDENTIALS_MISSING' });
  }
  const registry = deps.registry || await import('./runtime/registry.mjs');
  const validators = deps.validators || await import('./runtime/validators.mjs');
  const chat = deps.chatCompletions || (await import('./runtime/providers.mjs')).chatCompletions;
  const model = registry.availableModelId(provider, settings.assistant_model, { profile });
  const checked = validators.assertRoute({ provider, model, profile, requireConfigured: true, credential });
  const modelRecord = registry.resolveModel(provider, model, profile);
  const result = await chat({
    apiKey: credential.apiKey,
    provider,
    baseUrl: checked.route.baseUrl,
    model,
    modelRecord,
    protocol: checked.route.protocol,
    compat: modelRecord?.compat,
    extra: checked.route.headers,
    meter: usageMeter(env, { userId, binding, feature: 'walk-step', projectId: input.projectId }),
    temperature: 0,
    maxTokens: Math.min(Number(modelRecord?.maxTokens) || 2048, 2048),
    messages: [
      { role: 'system', content: WALK_STEP_PROMPT },
      { role: 'user', content: buildWalkStepMessage(input) },
    ],
  });
  const parsed = parseWalkSteps(result?.content, input.controls.length);
  if (!parsed) return { success: true, steps: [], why: 'The model did not answer with steps.', provider, model };
  return { success: true, steps: parsed.steps, why: parsed.why, provider, model };
}
