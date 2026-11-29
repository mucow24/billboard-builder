import { useId } from 'react';

import { useHistoryInteraction } from '../../../state/useHistoryInteraction';
import { FieldShell } from './FieldShell';

interface TextInputProps {
  disabled?: boolean;
  label: string;
  mixed?: boolean;
  multiline?: boolean;
  onChange: (value: string) => void;
  tooltip?: string;
  value: string | null;
}

export function TextInput({
  disabled = false,
  label,
  mixed = false,
  multiline = false,
  onChange,
  tooltip,
  value,
}: TextInputProps) {
  const inputId = useId();
  const displayedValue = value ?? '';
  // One typing session is one undo step: the first keystroke opens a history
  // interaction, and leaving the field (or Enter in a one-line box) closes it.
  const { start: startTyping, end: endTyping } = useHistoryInteraction();

  function handleChange(nextValue: string) {
    startTyping();
    onChange(nextValue);
  }

  // Undo and redo are ignored while an interaction is open, so an undo or redo
  // key closes the typing session first. This runs before the document-level
  // shortcut listener, whose undo then takes back the whole session.
  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      endTyping();
    }
  }

  return (
    <FieldShell
      hint={mixed ? 'Mixed' : undefined}
      label={label}
      layout={multiline ? 'stacked' : 'inline'}
      tooltip={tooltip}
    >
      {multiline ? (
        <textarea
          aria-label={label}
          className="inspector-field-control"
          disabled={disabled}
          id={inputId}
          value={displayedValue}
          wrap="off"
          onBlur={endTyping}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={handleKeyDown}
        />
      ) : (
        <input
          aria-label={label}
          className="inspector-field-control"
          disabled={disabled}
          id={inputId}
          type="text"
          value={displayedValue}
          onBlur={endTyping}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') endTyping();
            handleKeyDown(event);
          }}
        />
      )}
    </FieldShell>
  );
}
