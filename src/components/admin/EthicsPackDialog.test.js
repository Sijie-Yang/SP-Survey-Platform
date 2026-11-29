import React, { useState } from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EthicsPackDialog from './EthicsPackDialog';
import { RegionProvider } from '../../contexts/RegionContext';
import { downloadEthicsPackDocx, openEthicsPackPreview } from '../../lib/ethicsPackDownload';

jest.mock('../../lib/ethicsPackDownload', () => ({
  downloadEthicsPackDocx: jest.fn(() => Promise.resolve()),
  openEthicsPackPreview: jest.fn(() => true),
}));

afterEach(() => { localStorage.clear(); jest.clearAllMocks(); });

const base = { title: 'Parks', pages: [{ name: 'p', elements: [{ name: 'consent', type: 'boolean', title: 'I agree' }] }] };

function Harness({ onSaved = () => {}, onClose = () => {} }) {
  const [config, setConfig] = useState(base);
  return (
    <RegionProvider>
      <EthicsPackDialog open onClose={onClose} project={{ id: 'p1', name: 'Parks' }} config={config}
        onSaveApproval={(value) => { const next = { ...config, ethics: value }; setConfig(next); onSaved(next); return { success: true }; }} />
    </RegionProvider>
  );
}

test('downloads Word with the typed investigator and the survey link; preview opens the same pack', async () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText(/Principal investigator/), { target: { value: 'Dr Lee' } });
  fireEvent.click(screen.getByTestId('ethics-pack-docx'));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await waitFor(() => expect(downloadEthicsPackDocx).toHaveBeenCalledTimes(1));
  const pack = downloadEthicsPackDocx.mock.calls[0][0];
  expect(pack.cover.find(([k]) => k === 'Principal investigator')[1]).toBe('Dr Lee');
  expect(JSON.stringify(pack)).toContain('/survey?project=p1');
  expect(JSON.parse(localStorage.getItem('sp_ethics_pack_contact')).name).toBe('Dr Lee');
  fireEvent.click(screen.getByTestId('ethics-pack-preview'));
  expect(openEthicsPackPreview).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/not an approval or a certificate/)).toBeInTheDocument();
});

test('a blocked preview tab says what to do', () => {
  openEthicsPackPreview.mockReturnValueOnce(false);
  render(<Harness />);
  fireEvent.click(screen.getByTestId('ethics-pack-preview'));
  expect(screen.getByText(/Allow pop-ups/)).toBeInTheDocument();
});

test('the approval saves on leaving a field, and shows what participants will see', async () => {
  let saved = null;
  render(<Harness onSaved={(c) => { saved = c; }} />);
  fireEvent.change(screen.getByLabelText('Ethics committee'), { target: { value: 'NUS IRB' } });
  fireEvent.change(screen.getByLabelText('Approval reference'), { target: { value: 'IRB-7' } });
  expect(screen.getByTestId('ethics-approval-preview')).toHaveTextContent('This study has been approved by NUS IRB (reference IRB-7).');
  fireEvent.blur(screen.getByLabelText('Approval reference'));
  await waitFor(() => expect(saved.ethics).toEqual({ committee: 'NUS IRB', reference: 'IRB-7' }));
  expect(await screen.findByTestId('ethics-approval-saved')).toBeInTheDocument();
});

test('closing saves what was typed (no save button to forget)', async () => {
  let saved = null;
  const onClose = jest.fn();
  render(<Harness onSaved={(c) => { saved = c; }} onClose={onClose} />);
  fireEvent.change(screen.getByLabelText('Approval reference'), { target: { value: 'IRB-9' } });
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(saved.ethics).toEqual({ committee: '', reference: 'IRB-9' }));
  expect(onClose).toHaveBeenCalled();
});
