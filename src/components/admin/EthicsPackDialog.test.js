import React, { useState } from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import EthicsPackDialog from './EthicsPackDialog';
import { RegionProvider } from '../../contexts/RegionContext';
import { downloadEthicsPackDocx, printEthicsPackPdf } from '../../lib/ethicsPackDownload';

jest.mock('../../lib/ethicsPackDownload', () => ({
  downloadEthicsPackDocx: jest.fn(() => Promise.resolve()),
  printEthicsPackPdf: jest.fn(() => Promise.resolve()),
}));

afterEach(() => { localStorage.clear(); jest.clearAllMocks(); });

const base = { title: 'Parks', pages: [{ name: 'p', elements: [{ name: 'consent', type: 'boolean', title: 'I agree' }] }] };

function Harness({ onSaved = () => {} }) {
  const [config, setConfig] = useState(base);
  return (
    <RegionProvider>
      <EthicsPackDialog open onClose={() => {}} project={{ id: 'p1', name: 'Parks' }} config={config}
        onSaveApproval={(value) => { const next = { ...config, ethics: value }; setConfig(next); onSaved(next); return { success: true }; }} />
    </RegionProvider>
  );
}

test('exports Word with the typed investigator, and PDF', async () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText(/Principal investigator/), { target: { value: 'Dr Lee' } });
  fireEvent.click(screen.getByTestId('ethics-pack-docx'));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await waitFor(() => expect(downloadEthicsPackDocx).toHaveBeenCalledTimes(1));
  const pack = downloadEthicsPackDocx.mock.calls[0][0];
  expect(pack.cover.find(([k]) => k === 'Principal investigator')[1]).toBe('Dr Lee');
  expect(JSON.parse(localStorage.getItem('sp_ethics_pack_contact')).name).toBe('Dr Lee');
  fireEvent.click(screen.getByTestId('ethics-pack-pdf'));
  await waitFor(() => expect(printEthicsPackPdf).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/not an approval or a certificate/)).toBeInTheDocument();
});

test('records the approval and shows what participants will see', async () => {
  let saved = null;
  render(<Harness onSaved={(c) => { saved = c; }} />);
  expect(screen.getByTestId('ethics-approval-save')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Ethics committee'), { target: { value: 'NUS IRB' } });
  fireEvent.change(screen.getByLabelText('Approval reference'), { target: { value: 'IRB-7' } });
  expect(screen.getByTestId('ethics-approval-preview')).toHaveTextContent('This study has been approved by NUS IRB (reference IRB-7).');
  fireEvent.click(screen.getByTestId('ethics-approval-save'));
  await waitFor(() => expect(saved.ethics).toEqual({ committee: 'NUS IRB', reference: 'IRB-7' }));
  expect(await screen.findByText(/^Saved\./)).toBeInTheDocument();
});
