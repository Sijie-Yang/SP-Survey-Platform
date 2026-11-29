import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import SurveyBuilder from './SurveyBuilder';
import { RegionProvider } from '../../contexts/RegionContext';

jest.mock('./AiAssistantPanel', () => () => null);
jest.mock('./SpSchemePanel', () => () => null);
jest.mock('./FullSurveyPreview', () => () => null);
jest.mock('./SurveyPreview', () => () => null);

const base = { title: 'S', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'a' }] }] };

function renderBuilder(config) {
  return render(
    <RegionProvider>
      <SurveyBuilder config={config} onChange={jest.fn()} hideAssistant currentProject={{ id: 'project-1' }} />
    </RegionProvider>,
  );
}

test('an uploaded page locks the pages and says how to unlock them', () => {
  const { container } = renderBuilder({ ...base, spSite: { html: '<html></html>' } });
  expect(screen.getByTestId('builder-site-locked')).toBeInTheDocument();
  // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
  expect(container.querySelector('[aria-disabled="true"]')).toBeTruthy();
});

test('a normal survey is not locked', () => {
  renderBuilder(base);
  expect(screen.queryByTestId('builder-site-locked')).not.toBeInTheDocument();
});

test('"Add Question" is on the page card and opens the new question for editing', async () => {
  localStorage.setItem('sp-survey-language', 'en');
  renderBuilder({ title: 'S', pages: [{ name: 'p1', title: 'Survey Questions', elements: [] }] });
  // The empty-page check speaks the interface language (English here).
  expect(screen.getByText('Things to check (you can keep working)')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('page-add-question-0'));
  // The question editor is open on the new question, on top of the page editor.
  expect(await screen.findByDisplayValue('New Question')).toBeInTheDocument();
});

test('"Add Question" on the card: saving the question saves the page in one step', async () => {
  localStorage.setItem('sp-survey-language', 'en');
  const onChange = jest.fn();
  render(
    <RegionProvider>
      <SurveyBuilder config={{ title: 'S', pages: [{ name: 'p1', title: 'Survey Questions', elements: [] }] }} onChange={onChange} hideAssistant currentProject={{ id: 'project-1' }} />
    </RegionProvider>,
  );
  fireEvent.click(screen.getByTestId('page-add-question-0'));
  fireEvent.change(await screen.findByDisplayValue('New Question'), { target: { value: 'Your age' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Question' }));
  // Both dialogs are closed and the page holds the question: no second "Save Page".
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const saved = onChange.mock.calls.at(-1)[0];
  expect(saved.pages[0].elements.map((q) => q.title)).toEqual(['Your age']);
});

test('"Add Question" on the card: cancelling leaves no empty question behind', async () => {
  localStorage.setItem('sp-survey-language', 'en');
  const onChange = jest.fn();
  render(
    <RegionProvider>
      <SurveyBuilder config={{ title: 'S', pages: [{ name: 'p1', title: 'Survey Questions', elements: [] }] }} onChange={onChange} hideAssistant currentProject={{ id: 'project-1' }} />
    </RegionProvider>,
  );
  fireEvent.click(screen.getByTestId('page-add-question-0'));
  await screen.findByDisplayValue('New Question');
  fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(onChange.mock.calls.every(([config]) => config.pages[0].elements.length === 0)).toBe(true);
});

test('the empty-page check is in Chinese in the Chinese interface', () => {
  localStorage.setItem('sp-survey-language', 'zh');
  renderBuilder({ title: 'S', pages: [{ name: 'p1', elements: [] }] });
  expect(screen.getByText('可以检查的地方（不影响继续编辑）')).toBeInTheDocument();
  expect(screen.getByText('• 有一页还没有题目。')).toBeInTheDocument();
  expect(screen.getByTestId('page-add-question-0')).toHaveTextContent('添加题目');
  localStorage.setItem('sp-survey-language', 'en');
});
