import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import AssistantCopyLink from './AssistantCopyLink';

const prolific = 'https://sp-survey.org/survey?project=p1&PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}';

describe('AssistantCopyLink', () => {
  let writeText;
  beforeEach(() => {
    writeText = jest.fn().mockResolvedValue();
    Object.assign(navigator, { clipboard: { writeText } });
  });

  it('copies the platform link character for character', async () => {
    render(<AssistantCopyLink link={{ url: prolific, kind: 'platform', platform: 'prolific' }} language="zh" />);
    const button = screen.getByTestId('ai-copy-link');
    expect(button.textContent).toContain('复制贴到 Prolific 的链接');
    await act(async () => { fireEvent.click(button); });
    expect(writeText).toHaveBeenCalledWith(prolific);
    expect(button.textContent).toContain('已复制');
  });

  it('names what it copies, in both languages', () => {
    const { rerender } = render(<AssistantCopyLink link={{ url: 'https://sp-survey.org/s/streets', kind: 'short', platform: '' }} language="en" />);
    expect(screen.getByTestId('ai-copy-link').textContent).toContain('Copy the short link');
    rerender(<AssistantCopyLink link={{ url: 'https://sp-survey.org/s/streets', kind: 'platform', platform: 'other' }} language="zh" />);
    expect(screen.getByTestId('ai-copy-link').textContent).toContain('复制给招募平台的链接');
    rerender(<AssistantCopyLink link={{ url: 'https://sp-survey.org/s/streets', kind: 'platform', platform: 'connect' }} language="en" />);
    expect(screen.getByTestId('ai-copy-link').textContent).toContain('Copy the link for CloudResearch Connect');
  });

  it('shows nothing when there is no link', () => {
    const { container } = render(<AssistantCopyLink link={null} />);
    expect(container.innerHTML).toBe('');
  });
});
