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
  return {
    onSaveConfig,
    toggle: screen.getByTestId('studio-completion-code-switch'),
    field: () => screen.queryByTestId('studio-completion-code'),
  };
}

test('codes are off by default: the switch is off and there is no code field', () => {
  const { toggle, field } = open();
  expect(toggle).not.toBeChecked();
  expect(field()).toBeNull();
  expect(screen.getByText(/the thank-you page shows no code/)).toBeInTheDocument();
});

test('turning the switch on saves it and shows the optional fixed-code field', async () => {
  const { onSaveConfig, toggle, field } = open();
  fireEvent.click(toggle);
  await waitFor(() => expect(onSaveConfig).toHaveBeenCalledWith({ completionCodeOn: true }));
  expect(field()).toHaveValue('');
});

test('a fixed completion code is saved when the researcher leaves the field', async () => {
  const { onSaveConfig, field } = open({ completionCodeOn: true });
  fireEvent.change(field(), { target: { value: ' HX-2026 ' } });
  fireEvent.blur(field());
  await waitFor(() => expect(onSaveConfig).toHaveBeenCalledWith({ completionCodeOn: true, completionCode: 'HX-2026' }));
  expect(field()).toHaveValue('HX-2026');
});

test('an old study with a fixed code and no switch shows the switch on', () => {
  const { toggle, field } = open({ completionCode: 'HX-2026' });
  expect(toggle).toBeChecked();
  expect(field()).toHaveValue('HX-2026');
});

test('clearing the field removes the fixed code and keeps random codes on', async () => {
  const { onSaveConfig, field } = open({ completionCodeOn: true, completionCode: 'HX-2026' });
  fireEvent.change(field(), { target: { value: '' } });
  fireEvent.blur(field());
  await waitFor(() => expect(onSaveConfig).toHaveBeenCalledWith({ completionCodeOn: true, completionCode: undefined }));
});

test('turning the switch off removes codes and the fixed code', async () => {
  const { onSaveConfig, toggle, field } = open({ completionCodeOn: true, completionCode: 'HX-2026' });
  fireEvent.click(toggle);
  await waitFor(() => expect(onSaveConfig).toHaveBeenCalledWith({ completionCodeOn: undefined, completionCode: undefined }));
  expect(field()).toBeNull();
});

test('a code with other characters is not saved and the field says what is allowed', () => {
  const { onSaveConfig, field } = open({ completionCodeOn: true });
  fireEvent.change(field(), { target: { value: '完成 码' } });
  fireEvent.blur(field());
  expect(onSaveConfig).not.toHaveBeenCalled();
  expect(screen.getByText('Letters, digits, - and _ only.')).toBeInTheDocument();
});

test('nothing is saved when the code did not change', () => {
  const { onSaveConfig, field } = open({ completionCode: 'HX-2026' });
  fireEvent.blur(field());
  expect(onSaveConfig).not.toHaveBeenCalled();
});
