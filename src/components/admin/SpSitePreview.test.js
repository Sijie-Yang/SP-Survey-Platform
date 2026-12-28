import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SpSitePreview from './SpSitePreview';
import { RegionContext } from '../../contexts/RegionContext';

const frameProps = {};
jest.mock('../SpSiteFrame', () => ({ __esModule: true, default: (props) => { Object.assign(frameProps, props); return <div data-testid="sp-site-frame" />; } }));
jest.mock('../SpSiteSurvey', () => ({ applyPageState: (s) => s, captureRecord: () => null, pageSaysFinished: () => false }));

const config = { pages: [], spSite: { html: '<p>page</p>', id: 's1' } };

test('the classic editor keeps the notice about how the page was imported', () => {
  render(<SpSitePreview config={config} previewLibrary />);
  expect(screen.getByTestId('sp-site-match')).toBeInTheDocument();
  expect(screen.queryByTestId('sp-site-sample-images')).toBeNull();
});

test('Studio drops that notice and says in one line when sample images are shown', () => {
  const { rerender } = render(<SpSitePreview config={config} previewLibrary hideImportNotice />);
  expect(screen.queryByTestId('sp-site-match')).toBeNull();
  expect(screen.getByTestId('sp-site-sample-images')).toHaveTextContent("The preview uses the platform's sample images. Upload your own images.");
  rerender(<SpSitePreview config={config} hideImportNotice />);
  expect(screen.queryByTestId('sp-site-sample-images')).toBeNull();
  expect(screen.queryByTestId('sp-site-match')).toBeNull();
});

test('quiet (Studio): one bar with the extra buttons at its end, the sample-images note on its own line above it', () => {
  const withImages = { pages: [], spSite: { html: '<script>SPSite.getMedia("streets")</script>', id: 's2' } };
  const { rerender } = render(<SpSitePreview config={withImages} previewLibrary hideImportNotice quiet barEnd={<button type="button">Phone</button>} />);
  const bar = screen.getByTestId('sp-site-preview-skipbar');
  expect(bar).not.toContainElement(screen.getByTestId('sp-site-sample-images'));
  // Its own line above the bar, not squeezed in beside the buttons.
  expect(screen.getByTestId('sp-site-sample-images')).toHaveTextContent("Shown with the platform's sample images. Upload your own.");
  expect(screen.getByTestId('sp-site-preview-skipnote')).not.toHaveTextContent('sample images');
  // A page that shows no pictures (a field task taking photos) is not told about sample images.
  rerender(<SpSitePreview config={config} previewLibrary hideImportNotice quiet barEnd={<button type="button">Phone</button>} />);
  expect(screen.queryByTestId('sp-site-sample-images')).toBeNull();
  rerender(<SpSitePreview config={withImages} previewLibrary hideImportNotice quiet barEnd={<button type="button">Phone</button>} />);
  expect(bar).toContainElement(screen.getByRole('button', { name: 'Phone' }));
  expect(screen.getByTestId('sp-site-preview-skipnote')).not.toHaveTextContent('Preview only');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('the preview has a "next screen" button that asks the page to skip one screen', async () => {
  render(<SpSitePreview config={config} />);
  expect(frameProps.previewScript).toContain('__SP_PREVIEW_TOOLS__');
  // A preview never stops the researcher for an empty question (the survey link does).
  expect(frameProps.requireAnswers).toBe(false);
  const skip = jest.fn().mockResolvedValueOnce({ moved: true }).mockResolvedValueOnce({ moved: false });
  frameProps.controlRef.current = { skip };
  fireEvent.click(screen.getByTestId('sp-site-preview-skip'));
  await waitFor(() => expect(screen.getByTestId('sp-site-preview-skip')).toBeEnabled());
  expect(skip).toHaveBeenCalledTimes(1);
  expect(frameProps.requireAnswers).toBe(false);
  expect(screen.getByTestId('sp-site-preview-skipnote')).toHaveTextContent('The survey link runs as a real survey.');
  fireEvent.click(screen.getByTestId('sp-site-preview-skip'));
  expect(await screen.findByText(/could not be skipped automatically/)).toBeInTheDocument();
});

test('the contents show a screen\'s rounds folded under it: unfold, open one round, and the line above says which', async () => {
  render(<SpSitePreview config={config} />);
  const showScreen = jest.fn().mockResolvedValue({ ok: true });
  frameProps.controlRef.current = { showScreen };
  act(() => {
    frameProps.onScreens([{ id: 'intro', title: 'Intro', rounds: 1 }, { id: 'rate', title: 'Rate the streets', rounds: 3 }]);
    frameProps.onShowing('intro', 0);
  });
  expect(screen.getByTestId('sp-site-preview-where')).toHaveTextContent('Screen 1 of 2: Intro');
  fireEvent.click(screen.getByTestId('sp-site-preview-contents'));
  expect(screen.getAllByTestId('sp-site-preview-contents-item')[1]).toHaveTextContent('2. Rate the streets3 rounds');
  // Folded until asked: only one screen has rounds, so one fold button.
  expect(screen.queryAllByTestId('sp-site-preview-contents-round')).toHaveLength(0);
  fireEvent.click(screen.getByTestId('sp-site-preview-contents-fold'));
  expect(screen.getAllByTestId('sp-site-preview-contents-round').map((row) => row.textContent)).toEqual(['Round 1', 'Round 2', 'Round 3']);
  expect(showScreen).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByTestId('sp-site-preview-contents-round')[2]);
  await waitFor(() => expect(showScreen).toHaveBeenCalledWith('rate', 2, null));
  act(() => { frameProps.onShowing('rate', 2); });
  expect(screen.getByTestId('sp-site-preview-where')).toHaveTextContent('Screen 2 of 2: Rate the streets · round 3 of 3');
  // The screen on show comes unfolded, with its round ticked; it can be folded again.
  fireEvent.click(screen.getByTestId('sp-site-preview-contents'));
  expect(screen.getAllByTestId('sp-site-preview-contents-round')[2]).toHaveClass('Mui-selected');
  fireEvent.click(screen.getByTestId('sp-site-preview-contents-fold'));
  expect(screen.queryAllByTestId('sp-site-preview-contents-round')).toHaveLength(0);
});

test('the contents go three levels deep: a round that holds several pages lists them, and one can be opened', async () => {
  render(<SpSitePreview config={config} />);
  const showScreen = jest.fn().mockResolvedValue({ ok: true });
  frameProps.controlRef.current = { showScreen };
  act(() => {
    frameProps.onScreens([
      { id: 'intro', title: 'Intro', rounds: 1, steps: ['Read', 'Agree'] },
      { id: 'trial', title: 'Trial', rounds: 2, steps: ['Look', 'Rate', 'Say why'] },
    ]);
    frameProps.onShowing('trial', 1, 1);
  });
  expect(screen.getByTestId('sp-site-preview-where')).toHaveTextContent('Screen 2 of 2: Trial · round 2 of 2 · step 2 of 3: Rate');
  fireEvent.click(screen.getByTestId('sp-site-preview-contents'));
  const items = screen.getAllByTestId('sp-site-preview-contents-item');
  expect(items[0]).toHaveTextContent('1. Intro2 steps');
  expect(items[1]).toHaveTextContent('2. Trial2 rounds · 3 steps each');
  // The place on show comes unfolded down to its step, which is ticked.
  expect(screen.getAllByTestId('sp-site-preview-contents-round').map((row) => row.textContent)).toEqual(['Round 1', 'Round 2']);
  expect(screen.getAllByTestId('sp-site-preview-contents-step').map((row) => row.textContent)).toEqual(['1. Look', '2. Rate', '3. Say why']);
  expect(screen.getAllByTestId('sp-site-preview-contents-step')[1]).toHaveClass('Mui-selected');
  fireEvent.click(screen.getAllByTestId('sp-site-preview-contents-step')[2]);
  await waitFor(() => expect(showScreen).toHaveBeenCalledWith('trial', 1, 2));
  // A screen that does not repeat lists its steps right under it.
  fireEvent.click(screen.getByTestId('sp-site-preview-contents'));
  fireEvent.click(screen.getAllByTestId('sp-site-preview-contents-fold')[0]);
  fireEvent.click(screen.getAllByTestId('sp-site-preview-contents-step')[1]);
  await waitFor(() => expect(showScreen).toHaveBeenCalledWith('intro', 0, 1));
});

describe('when the page ends the survey in the preview', () => {
  const withQuestion = { pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { html: '<p>page</p>', id: 's1' } };

  test('a page with declared questions is covered by what participants see after submitting', () => {
    render(<SpSitePreview config={withQuestion} />);
    expect(screen.queryByTestId('sp-site-preview-end')).toBeNull();
    act(() => frameProps.onComplete());
    // The page's own last words ("Submitting…") are no longer what the researcher looks at.
    expect(screen.getByTestId('sp-site-preview-end')).toHaveTextContent('Thank you!');
    expect(screen.getByTestId('sp-site-preview-end')).toHaveTextContent('Nothing is submitted from the preview.');
    fireEvent.click(screen.getByTestId('sp-site-preview-end-restart'));
    expect(screen.queryByTestId('sp-site-preview-end')).toBeNull();
  });

  test('the end page shows the study\'s one fixed completion code when the researcher set one', () => {
    render(<SpSitePreview config={{ ...withQuestion, completionCode: 'HX-2026' }} />);
    act(() => frameProps.onComplete());
    expect(screen.getByTestId('sp-site-preview-end-code')).toHaveTextContent('HX-2026');
    expect(screen.getByTestId('sp-site-preview-end')).not.toHaveTextContent('one per participant');
  });

  test('codes on without a fixed code: the end page says each participant gets one', () => {
    render(<SpSitePreview config={{ ...withQuestion, completionCodeOn: true }} />);
    act(() => frameProps.onComplete());
    expect(screen.queryByTestId('sp-site-preview-end-code')).toBeNull();
    expect(screen.getByTestId('sp-site-preview-end')).toHaveTextContent('one per participant');
  });

  test('codes off (the default): the end page shows no code', () => {
    render(<SpSitePreview config={withQuestion} />);
    act(() => frameProps.onComplete());
    expect(screen.getByTestId('sp-site-preview-end')).not.toHaveTextContent(/completion code/i);
  });

  test('a page recorded as it is stays on screen, as on the survey link', () => {
    render(<SpSitePreview config={config} />);
    act(() => frameProps.onComplete());
    expect(screen.queryByTestId('sp-site-preview-end')).toBeNull();
    expect(screen.getByText(/the page stays on screen/)).toBeInTheDocument();
  });
});

test('a finished preview is saved once as a test fill and the bar says so; a restart saves the next run', async () => {
  const withQuestion = { pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { html: '<p>page</p>', id: 's1' } };
  const saveFill = jest.fn().mockResolvedValue({ success: true });
  render(<SpSitePreview config={withQuestion} saveFill={saveFill} quiet />);
  act(() => frameProps.onAnswer('age', '30'));
  act(() => frameProps.onComplete());
  await waitFor(() => expect(screen.getByTestId('sp-site-fill-state')).toHaveTextContent('Saved as a test fill'));
  act(() => frameProps.onComplete());
  expect(saveFill).toHaveBeenCalledTimes(1);
  expect(saveFill).toHaveBeenCalledWith({ responses: { age: '30' }, skipped: false, records: [] });
});

test('without answers or without saveFill nothing is saved', () => {
  const saveFill = jest.fn();
  render(<SpSitePreview config={config} saveFill={saveFill} quiet />);
  act(() => frameProps.onComplete());
  expect(saveFill).not.toHaveBeenCalled();
});

test('participant (the template try link): the page alone, required answers asked, and the end says nothing was recorded', () => {
  const withQuestion = { pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { html: '<p>page</p>', id: 's1' } };
  render(<SpSitePreview config={withQuestion} previewLibrary participant />);
  expect(screen.queryByTestId('sp-site-preview-skipbar')).toBeNull();
  expect(screen.queryByTestId('sp-site-match')).toBeNull();
  expect(screen.queryByTestId('sp-site-sample-images')).toBeNull();
  expect(screen.queryByTestId('sp-site-preview-answers')).toBeNull();
  expect(frameProps.requireAnswers).toBe(true);
  act(() => frameProps.onComplete());
  const end = screen.getByTestId('sp-site-preview-end');
  expect(end).toHaveTextContent('Try-out: your answers were not recorded');
  expect(end).not.toHaveTextContent('Nothing is submitted from the preview');
  expect(screen.getByTestId('sp-site-preview-end-restart')).toHaveTextContent('Do it again');
});

test('the end screen is in the language read on the page, not the site\'s (Chinese site, English survey)', () => {
  const withQuestion = { locale: 'en', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { html: '<p>page</p>', id: 's1' } };
  const inChinese = (ui) => <RegionContext.Provider value={{ language: 'zh' }}>{ui}</RegionContext.Provider>;
  const { unmount } = render(inChinese(<SpSitePreview config={withQuestion} previewLibrary participant />));
  act(() => frameProps.onPage({ lang: 'en', text: 'How good is this street for cycling? Rate each street view on seven aspects.' }));
  act(() => frameProps.onComplete());
  const end = screen.getByTestId('sp-site-preview-end');
  expect(screen.getByTestId('sp-site-preview-end-title')).toHaveTextContent('Thank you!');
  expect(end).toHaveTextContent('Try-out: your answers were not recorded');
  expect(end).not.toHaveTextContent('感谢');
  expect(screen.getByTestId('sp-site-preview-end-restart')).toHaveTextContent('Do it again');
  unmount();
  // A page the participant read in Japanese ends in Japanese; with no page text yet, the study's language.
  render(inChinese(<SpSitePreview config={withQuestion} previewLibrary participant />));
  act(() => frameProps.onPage({ lang: 'ja', text: 'この通りは自転車で走りやすいですか？それぞれの写真を評価してください。' }));
  act(() => frameProps.onComplete());
  expect(screen.getByTestId('sp-site-preview-end-title')).toHaveTextContent('ありがとうございました');
  expect(screen.getByTestId('sp-site-preview-end')).toHaveTextContent('お試し：回答は記録されていません');
});

test('Studio preview (Chinese site): the participant\'s thank-you is in the survey\'s language, the notes for the researcher stay Chinese', () => {
  const withQuestion = { locale: 'en', pages: [{ name: 'p1', elements: [{ type: 'text', name: 'age' }] }], spSite: { html: '<p>page</p>', id: 's1' } };
  render(<RegionContext.Provider value={{ language: 'zh' }}><SpSitePreview config={withQuestion} /></RegionContext.Provider>);
  act(() => frameProps.onComplete());
  expect(screen.getByTestId('sp-site-preview-end-title')).toHaveTextContent('Thank you!');
  expect(screen.getByTestId('sp-site-preview-end')).toHaveTextContent('预览：参与者提交后看到的页面');
  expect(screen.getByTestId('sp-site-preview-end-restart')).toHaveTextContent('重新预览');
});

test('in Studio the Contents button opens the contents column instead of its own list, and the pick buttons keep the row as it is', () => {
  const onContents = jest.fn();
  render(<SpSitePreview config={config} onContents={onContents} contentsOpen onPoint={() => {}} onComment={() => {}} commentCount={3} />);
  act(() => {
    frameProps.onScreens([{ id: 'intro', title: 'Intro', rounds: 1 }, { id: 'rate', title: 'Rate the streets', rounds: 3 }]);
    frameProps.onShowing('intro', 0);
  });
  const contents = screen.getByTestId('sp-site-preview-contents');
  expect(contents).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(contents);
  expect(onContents).toHaveBeenCalledTimes(1);
  expect(screen.queryAllByTestId('sp-site-preview-contents-item')).toHaveLength(0);
  // The number of open comments sits on the Comment button.
  expect(screen.getByTestId('sp-site-preview-comment-count')).toHaveTextContent('3');
  // Pointing: both buttons stay in the row (the other one off), so nothing under the row moves.
  fireEvent.click(screen.getByTestId('sp-site-preview-comment'));
  expect(screen.getByTestId('sp-site-preview-comment')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('sp-site-preview-comment')).toHaveTextContent('Cancel');
  expect(screen.getByTestId('sp-site-preview-point')).toBeDisabled();
  fireEvent.click(screen.getByTestId('sp-site-preview-comment'));
  expect(screen.getByTestId('sp-site-preview-point')).not.toBeDisabled();
});
