import React from 'react';
import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import EthicsApprovalNote from './EthicsApprovalNote';

test('shows the recorded approval in the survey language', () => {
  const { rerender } = render(<EthicsApprovalNote surveyJson={{ locale: 'en', ethics: { committee: 'NUS IRB', reference: 'X1' } }} />);
  expect(screen.getByTestId('ethics-approval-note')).toHaveTextContent('This study has been approved by NUS IRB (reference X1).');
  rerender(<EthicsApprovalNote surveyJson={{ ethics: { committee: 'NUS IRB', reference: 'X1' } }} language="zh-cn" />);
  expect(screen.getByTestId('ethics-approval-note')).toHaveTextContent('本研究已获NUS IRB批准（批准号：X1）。');
});

test('renders nothing without a recorded approval', () => {
  const { container } = render(<EthicsApprovalNote surveyJson={{ pages: [] }} />);
  expect(container).toBeEmptyDOMElement();
});
