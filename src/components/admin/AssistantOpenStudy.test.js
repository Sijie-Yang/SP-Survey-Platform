import React from 'react';
import { render, screen } from '@testing-library/react';
import AssistantOpenStudy from './AssistantOpenStudy';

describe('the button that opens a copy the AI made', () => {
  afterEach(() => { window.history.pushState({}, '', '/'); });

  it('in Studio it leads to the copy in Studio', () => {
    window.history.pushState({}, '', '/studio/proj_src');
    render(<AssistantOpenStudy study={{ id: 'proj_1797640000000_ab12cd34ef', name: '夜间散步（副本）' }} language="zh" />);
    const button = screen.getByTestId('ai-open-study-copy');
    expect(button.textContent).toBe('打开副本');
    expect(button.getAttribute('href')).toBe('/studio/proj_1797640000000_ab12cd34ef');
  });

  it('in the classic editor it leads to the copy in the classic editor', () => {
    window.history.pushState({}, '', '/admin?project=proj_src');
    render(<AssistantOpenStudy study={{ id: 'proj_1797640000000_ab12cd34ef', name: 'Night walk (copy)' }} language="en" />);
    const button = screen.getByTestId('ai-open-study-copy');
    expect(button.textContent).toBe('Open the copy');
    expect(button.getAttribute('href')).toBe('/admin?project=proj_1797640000000_ab12cd34ef');
  });

  it('shows nothing when no copy was made', () => {
    const { container } = render(<AssistantOpenStudy study={null} />);
    expect(container.innerHTML).toBe('');
  });
});
