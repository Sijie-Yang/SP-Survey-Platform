import React from 'react';
import { render, screen } from '@testing-library/react';
import SharedAssistantSubsidy from './SharedAssistantSubsidy';

jest.mock('../../lib/adminSubsidyApi', () => ({
  getAssistantSubsidy: async () => ({
    availableRoutes: [{ value: 'qwen-dashscope::deepseek-v4.1-flash', provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash', label: 'DashScope / DeepSeek V4.1 Flash' }],
    settings: { enabled: true, active: true, expires_at: '2027-07-01T00:00:00Z', allowed_routes: [{ provider: 'qwen-dashscope', model: 'deepseek-v4.1-flash' }] },
  }),
  saveAssistantSubsidy: async () => ({}),
}));

it('shows the checked price of each chosen free model', async () => {
  render(<SharedAssistantSubsidy />);
  expect(await screen.findByText(/DashScope \/ DeepSeek V4.1 Flash/, { selector: 'p' })).toBeTruthy();
  expect(screen.getByText(/¥2 \/ .*¥8/)).toBeTruthy();
});
