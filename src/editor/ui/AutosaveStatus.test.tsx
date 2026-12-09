import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { AutosaveStatus } from './AutosaveStatus';

describe('AutosaveStatus', () => {
  it.each([
    ['stored', 'Stored in this browser'],
    ['pending', 'Storing in this browser…'],
  ] as const)('shows %s as an icon, its words as its name and tooltip', (state, words) => {
    render(<AutosaveStatus state={state} />);
    const status = screen.getByTestId('autosave-status');
    expect(status).toHaveTextContent('');
    expect(screen.getByRole('img', { name: words })).toBe(status);
    expect(status.getAttribute('title')?.startsWith(words)).toBe(true);
    expect(status.querySelector('svg')).not.toBeNull();
  });

  it.each(['failed', 'off'] as const)('keeps its words on show when %s, in red', (state) => {
    render(<AutosaveStatus state={state} />);
    const status = screen.getByTestId('autosave-status');
    expect(status).toHaveTextContent('Not stored in this browser');
    expect(status).not.toHaveAttribute('role');
    expect(status).toHaveClass(`top-toolbar-autosave-${state}`);
  });
});
