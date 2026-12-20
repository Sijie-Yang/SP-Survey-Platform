import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildWalkStepMessage, handleWalkStep, normalizeWalkStep, parseWalkSteps } from './walkStep.mjs';

describe('the walk-through asks a model about one screen', () => {
  const screen = {
    projectId: 'p1',
    screen: 'Code',
    screenTitle: 'On-site code',
    text: 'Type the code written on the device (it is 4711).',
    message: 'Wrong code.',
    controls: [{ n: 0, tag: 'input', type: 'text', id: 'c', box: [10, 40, 200, 30] }, { n: 1, tag: 'button', label: 'Continue', box: [10, 80, 90, 30] }],
    unanswered: [{ name: 'code', title: 'code', kind: 'text', required: true }],
  };

  it('tells the model the screen, the page\'s message, the numbered controls and what is unanswered', () => {
    const text = buildWalkStepMessage(normalizeWalkStep(screen));
    assert.match(text, /"On-site code"/);
    assert.match(text, /THE PAGE SAYS: Wrong code\./);
    assert.match(text, /"n":1,"tag":"button","label":"Continue"/);
    assert.match(text, /"name":"code"/);
  });

  it('keeps only steps on controls that are there, of a known kind', () => {
    const parsed = parseWalkSteps('Sure:\n{"steps":[{"do":"type","n":0,"text":"4711"},{"do":"click","n":1},{"do":"click","n":9},{"do":"hack","n":0},{"do":"drag","n":0,"to":1},{"do":"drag","n":1,"dx":5}],"why":"type the code"}', 2);
    assert.deepEqual(parsed.steps, [{ do: 'type', n: 0, text: '4711' }, { do: 'click', n: 1 }, { do: 'drag', n: 0, to: 1 }, { do: 'drag', n: 1, dx: 2, dy: 0 }]);
    assert.equal(parsed.why, 'type the code');
    assert.equal(parseWalkSteps('no json here', 2), null);
  });

  it('answers with the steps of the user\'s own model, or the free one', async () => {
    let sent = null;
    const out = await handleWalkStep({}, 'u1', screen, {
      loadUserAiSettings: async () => ({ assistant_provider: 'deepseek', assistant_model: 'deepseek-chat' }),
      listProviderProfiles: async () => [],
      resolveAssistantBinding: async () => ({ credential: { apiKey: 'k' } }),
      registry: { availableModelId: () => 'deepseek-chat', resolveModel: () => ({ maxTokens: 4096 }) },
      validators: { assertRoute: () => ({ route: { baseUrl: 'https://x', protocol: 'openai', headers: {} } }) },
      chatCompletions: async (request) => { sent = request; return { content: '{"steps":[{"do":"type","n":0,"text":"4711"},{"do":"click","n":1}]}' }; },
    });
    assert.deepEqual(out.steps, [{ do: 'type', n: 0, text: '4711' }, { do: 'click', n: 1 }]);
    assert.equal(sent.temperature, 0);
    assert.match(sent.messages[0].content, /automatic check of a web survey page/);
  });

  it('without any model it says so', async () => {
    await assert.rejects(handleWalkStep({}, 'u1', screen, {
      loadUserAiSettings: async () => ({}),
      listProviderProfiles: async () => [],
      resolveAssistantBinding: async () => null,
    }), /No Assistant model is available/);
  });
});
