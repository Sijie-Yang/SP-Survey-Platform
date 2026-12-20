import { activeRunIn, commentWhere, isOthersMessage, othersRunStatus, queuedItemView, runSenderName } from './sharedChat';

const pair = (en, zh) => zh;

describe('shared AI conversation helpers', () => {
  const now = Date.parse('2026-12-20T01:00:00Z');

  it('finds the run going on, skipping finished, stale and lease-expired rows', () => {
    const fresh = '2026-12-20T00:59:00Z';
    expect(activeRunIn([{ id: 'a', status: 'completed', created_at: fresh }, { id: 'b', status: 'running', created_at: fresh }], now)?.id).toBe('b');
    expect(activeRunIn([{ id: 'c', status: 'awaiting_approval', created_at: fresh }], now)?.id).toBe('c');
    expect(activeRunIn([{ id: 'd', status: 'running', created_at: '2026-12-20T00:00:00Z' }], now)).toBeNull();
    expect(activeRunIn([{ id: 'e', status: 'running', created_at: fresh, lease_expires_at: '2026-12-20T00:59:30Z' }], now)).toBeNull();
    expect(activeRunIn(null, now)).toBeNull();
  });

  it('names the sender of a run from its message', () => {
    const messages = [
      { role: 'user', runId: 'r1', metadata: { author: { id: 'u2', name: 'Lin' } } },
      { role: 'assistant', runId: 'r1' },
      { role: 'user', metadata: { runId: 'r2' } },
    ];
    expect(runSenderName(messages, 'r1')).toBe('Lin');
    expect(runSenderName(messages, 'r2')).toBe('');
    expect(runSenderName(messages, null)).toBe('');
  });

  it('says whose message the AI is working on', () => {
    expect(othersRunStatus('Lin', pair)).toBe('AI 正在处理 Lin 的消息…');
    expect(othersRunStatus('', pair)).toBe('AI 正在处理协作者的消息…');
  });

  it('labels only other people\'s messages, and lets only the sender take back a queued one', () => {
    const msg = { role: 'user', metadata: { author: { id: 'u2', name: 'Lin' } } };
    expect(isOthersMessage(msg, 'u1')).toBe(true);
    expect(isOthersMessage(msg, 'u2')).toBe(false);
    expect(isOthersMessage({ role: 'user', metadata: {} }, 'u1')).toBe(false);
    expect(queuedItemView({ user_id: 'u2', author: { name: 'Lin' } }, 'u1')).toEqual({ mine: false, name: 'Lin' });
    expect(queuedItemView({ user_id: 'u1', author: { name: 'Me' } }, 'u1')).toEqual({ mine: true, name: '' });
    // Items from before sharing carry no sender: they are this person's own.
    expect(queuedItemView({ content: 'x' }, 'u1')).toEqual({ mine: true, name: '' });
  });

  it('says where a comment points, with the pointing labels', () => {
    const label = (target) => `「${target.text}」`;
    expect(commentWhere({ targets: [{ text: 'Start' }, { text: 'Next' }] }, label, 'zh')).toBe('「Start」 「Next」');
    expect(commentWhere({ targets: [{ text: 'Start' }, { text: 'Next' }] }, label, 'en')).toBe('「Start」, 「Next」');
    expect(commentWhere({ targets: [] }, label)).toBe('');
  });
});
