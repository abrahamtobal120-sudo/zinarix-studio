// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  translate: vi.fn(
    (_id: string, _language: string, strings: Record<string, string>, _model?: string) =>
      Promise.resolve(JSON.stringify(strings)),
  ),
  change: vi.fn(),
}));

vi.mock('../../src/renderer/store', () => ({
  api: () => ({ ai: { translateInterface: mocks.translate } }),
  chatTab: () => ({ model: 'provider/model' }),
  focusedChat: () => 'chat',
  newRequestId: () => 'request',
}));
vi.mock('../../src/renderer/changeLanguage', () => ({ changeLanguage: mocks.change }));

import { LanguageSettings } from '../../src/renderer/components/settings/LanguageSettings';
import { readLanguagePack, translationSource } from '../../src/renderer/i18n';

beforeEach(() => {
  const storage: Record<string, string> = {};
  Object.defineProperties(storage, {
    getItem: { value: (key: string) => storage[key] ?? null },
    setItem: {
      value: (key: string, value: string) => {
        storage[key] = value;
      },
    },
  });
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function requestItalian() {
  render(<LanguageSettings />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '__custom__' } });
  fireEvent.change(screen.getByRole('textbox', { name: /Language code/ }), {
    target: { value: 'it' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Generate with AI' }));
}

it('shows 20 bundled languages and offers to generate another', () => {
  render(<LanguageSettings />);
  expect(screen.getAllByRole('option')).toHaveLength(21);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ja' } });
  expect(mocks.change).toHaveBeenCalledWith('ja');
});

it('saves a custom pack only after every batch is translated and lets the user apply it', async () => {
  requestItalian();
  const apply = await screen.findByRole('button', { name: 'Apply translation' });
  expect(mocks.translate.mock.calls.length).toBeGreaterThan(1);
  for (const [, language, strings, model] of mocks.translate.mock.calls) {
    expect(language).toBe('it (italiano)');
    expect(model).toBe('provider/model');
    expect(JSON.stringify({ language, strings }).length).toBeLessThanOrEqual(18_000);
  }
  expect(readLanguagePack('it')).toEqual(translationSource);
  expect(screen.getByRole('option', { name: 'italiano' })).toBeTruthy();
  fireEvent.click(apply);
  expect(mocks.change).toHaveBeenCalledWith('it', true);
});

it('rejects an incomplete model response without saving a selectable pack', async () => {
  mocks.translate.mockResolvedValueOnce('{}');
  requestItalian();
  expect((await screen.findByRole('alert')).textContent).toContain('Invalid translation');
  expect(readLanguagePack('it')).toBeUndefined();
});
