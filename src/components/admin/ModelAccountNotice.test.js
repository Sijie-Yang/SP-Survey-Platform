import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import ModelAccountNotice from './ModelAccountNotice';

const account = { kind: 'credits', code: 'MODEL_CREDITS', provider: 'openrouter', model: 'qwen/qwen-plus', shared: false };
const options = [
  { value: 'openrouter::qwen/qwen-plus', provider: 'openrouter', model: 'qwen/qwen-plus', shared: false },
  { value: 'qwen-dashscope::deepseek-v4.1-flash', provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash', shared: true, reasoningEfforts: { high: 'high' }, defaultEffort: 'high' },
];

test('own account out of credit: plain words, top-up page, and a resend with the free model', () => {
  const onRouteChange = jest.fn();
  const onSendMessage = jest.fn();
  render(
    <ModelAccountNotice
      account={account}
      language="zh"
      latest
      modelOptions={options}
      lastRequest="做一个公园景观看图调查"
      onRouteChange={onRouteChange}
      onSendMessage={onSendMessage}
    />,
  );
  expect(screen.getByTestId('ai-model-account').textContent).toContain('你自己的 OpenRouter 账户（qwen/qwen-plus）余额或额度不够了');
  expect(screen.getByTestId('ai-model-account-page').getAttribute('href')).toBe('https://openrouter.ai/settings/credits');
  expect(screen.getByTestId('ai-model-account-page').textContent).toBe('去 OpenRouter 充值');
  fireEvent.click(screen.getByTestId('ai-model-account-free'));
  expect(onRouteChange).toHaveBeenCalledWith('qwen-dashscope::deepseek-v4.1-flash');
  expect(onSendMessage).toHaveBeenCalledWith({ message: '做一个公园景观看图调查', route: 'qwen-dashscope::deepseek-v4.1-flash', effort: 'high' });
});

test('no free model on offer, English, wrong key: the key page only', () => {
  render(<ModelAccountNotice account={{ ...account, kind: 'key', code: 'MODEL_KEY' }} language="en" latest modelOptions={[options[0]]} />);
  expect(screen.getByTestId('ai-model-account').textContent).toContain('OpenRouter did not accept your API key');
  expect(screen.queryByTestId('ai-model-account-free')).toBeNull();
  expect(screen.getByTestId('ai-model-account-page').textContent).toBe('Check the key at OpenRouter');
});

test('an older message keeps the words but not the buttons', () => {
  render(<ModelAccountNotice account={account} language="zh" latest={false} modelOptions={options} lastRequest="x" />);
  expect(screen.getByTestId('ai-model-account')).toBeTruthy();
  expect(screen.queryByTestId('ai-model-account-free')).toBeNull();
  expect(screen.queryByTestId('ai-model-account-page')).toBeNull();
});

test('the free model itself ran out: no top-up link, no switch', () => {
  render(<ModelAccountNotice account={{ ...account, provider: 'qwen-dashscope', shared: true }} language="zh" latest modelOptions={options} lastRequest="x" />);
  expect(screen.getByTestId('ai-model-account').textContent).toContain('平台免费模型的额度暂时用完了');
  expect(screen.queryByTestId('ai-model-account-free')).toBeNull();
  expect(screen.queryByTestId('ai-model-account-page')).toBeNull();
});
