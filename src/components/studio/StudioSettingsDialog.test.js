import React from 'react';
import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudioSettingsDialog from './StudioSettingsDialog';

jest.mock('./studioUi', () => ({ useL: () => (en) => en }));

function open(config = {}) {
  const onSaveConfig = jest.fn(async () => ({ success: true }));
  render(
    <StudioSettingsDialog
      open
      project={{ id: 'p1', name: 'Streets', description: '' }}
      config={config}
      onClose={() => {}}
      onSaveProject={jest.fn(async () => ({ success: true }))}
      onSaveConfig={onSaveConfig}
      onDelete={jest.fn()}
    />,
  );
  return { onSaveConfig, field: screen.getByTestId('studio-completion-code') };
}

test('a fixed completion code is saved when the researcher leaves the field', async () => {
  const { onSaveConfig, field } = open();
  expect(field).toHaveValue('');
  fireEvent.change(field, { target: { value: ' HX-2026 ' } });
  fireEvent.blur(field);
  await waitFor(() => expect(onSaveConfig).toHaveBeenCalledWith({ completionCode: 'HX-2026' }));
  expect(field).toHaveValue('HX-2026');
});

test('clearing the field removes the code, so each participant gets their own again', async () => {
  const { onSaveConfig, field } = open({ completionCode: 'HX-2026' });
  expect(field).toHaveValue('HX-2026');
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.blur(field);
  await waitFor(() => expect(onSaveConfig).toHaveBeenCalledWith({ completionCode: undefined }));
});

test('a code with other characters is not saved and the field says what is allowed', () => {
  const { onSaveConfig, field } = open();
  fireEvent.change(field, { target: { value: '完成 码' } });
  fireEvent.blur(field);
  expect(onSaveConfig).not.toHaveBeenCalled();
  expect(screen.getByText('Letters, digits, - and _ only.')).toBeInTheDocument();
});

test('nothing is saved when the code did not change', () => {
  const { onSaveConfig, field } = open({ completionCode: 'HX-2026' });
  fireEvent.blur(field);
  expect(onSaveConfig).not.toHaveBeenCalled();
});
