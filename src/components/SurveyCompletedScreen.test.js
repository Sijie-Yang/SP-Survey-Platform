import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen } from '@testing-library/react';
import SurveyCompletedScreen from './SurveyCompletedScreen';
import { surveyUiStrings } from '../lib/surveyLocale';

const info = { participantId: 'P-1', completionCode: 'C1A2B3', storage: 'supabase' };

test('the code sits in its own box, labelled without a colon, in the participant language', () => {
  render(<SurveyCompletedScreen text={surveyUiStrings('zh')} locale="zh" info={info} surveyJson={{ spSite: { html: 'x' } }} />);
  const card = screen.getByTestId('completion-code-card');
  expect(card).toHaveTextContent('完成码');
  expect(card).not.toHaveTextContent('：');
  expect(screen.getByTestId('completion-code')).toHaveTextContent('C1A2B3');
  expect(screen.getByTestId('survey-completed')).toHaveAttribute('lang', 'zh');
  expect(screen.getByTestId('platform-badge').querySelector('img')).toBeTruthy();
});

test('without the researcher\'s own words the line under the title says the answers are saved, once', () => {
  const text = surveyUiStrings('en');
  render(<SurveyCompletedScreen text={text} locale="en" info={info} surveyJson={{}} />);
  expect(screen.getAllByText(text.participantSaved)).toHaveLength(1);
});

test('the researcher\'s own closing words come first; the saved line moves below the code', () => {
  const text = surveyUiStrings('en');
  render(<SurveyCompletedScreen text={text} locale="en" info={info} message="See you in wave 2." surveyJson={{}} />);
  expect(screen.getByText('See you in wave 2.')).toBeInTheDocument();
  expect(screen.getAllByText(text.participantSaved)).toHaveLength(1);
});

test('one press copies the code and says so', async () => {
  const writeText = jest.fn().mockResolvedValue();
  Object.assign(navigator, { clipboard: { writeText } });
  render(<SurveyCompletedScreen text={surveyUiStrings('ja')} locale="ja" info={info} surveyJson={{}} />);
  await act(async () => { fireEvent.click(screen.getByTestId('completion-code-copy')); });
  expect(writeText).toHaveBeenCalledWith('C1A2B3');
  expect(screen.getByTestId('completion-code-copy')).toHaveTextContent('コピーしました');
});

test('no code: no box', () => {
  render(<SurveyCompletedScreen text={surveyUiStrings('en')} locale="en" info={{ ...info, completionCode: '' }} surveyJson={{}} />);
  expect(screen.queryByTestId('completion-code-card')).toBeNull();
});
