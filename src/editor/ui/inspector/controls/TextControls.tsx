import { useRef } from 'react';

import { useHistoryInteraction } from '../../../state/useHistoryInteraction';
import { useTextEditFocus } from '../../useTextEditFocus';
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
  const displayedValue = value ?? '';
  // One typing session is one undo step: the first keystroke opens a history
  // interaction, and leaving the field (or Enter in a one-line box) closes it.
  // Ctrl+Z and Ctrl+Y in the field are the browser's own undo and redo of the
  // typing (the canvas shortcuts leave text fields alone), so they happen
  // inside the session too.
  const { start: startTyping, end: endTyping } = useHistoryInteraction();
  // The one multi-line box is the text's own: the canvas sends the focus here
  // for a text just made or double-clicked.
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  useTextEditFocus(boxRef);

  function handleChange(nextValue: string) {
    startTyping();
    onChange(nextValue);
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
          ref={boxRef}
          aria-label={label}
          className="inspector-field-control"
          disabled={disabled}
          rows={6}
          value={displayedValue}
          onBlur={endTyping}
          onChange={(event) => handleChange(event.target.value)}
        />
      ) : (
        <input
          aria-label={label}
          className="inspector-field-control"
          disabled={disabled}
          type="text"
          value={displayedValue}
          onBlur={endTyping}
          onChange={(event) => handleChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') endTyping();
          }}
        />
      )}
    </FieldShell>
  );
}
