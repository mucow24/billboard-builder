import { useEffect, useRef, type ReactNode } from 'react';

import type { ToggleOption } from '../../../generators';
import { FieldShell } from './FieldShell';

interface CheckboxInputProps {
  checked: boolean | null;
  disabled?: boolean;
  label: string;
  mixed?: boolean;
  onChange: (checked: boolean) => void;
  tooltip?: string;
}

export function CheckboxInput({
  checked,
  disabled = false,
  label,
  mixed = false,
  onChange,
  tooltip,
}: CheckboxInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!inputRef.current) {
      return;
    }
    inputRef.current.indeterminate = mixed;
  }, [mixed]);

  return (
    <FieldShell hint={mixed ? 'Mixed' : undefined} label={label} tooltip={tooltip}>
      <div className="inspector-checkbox-control">
        <input
          className="inspector-checkbox-input"
          ref={inputRef}
          aria-label={label}
          checked={mixed ? false : Boolean(checked)}
          disabled={disabled}
          type="checkbox"
          onChange={(event) => onChange(event.target.checked)}
        />
      </div>
    </FieldShell>
  );
}

interface ActionButtonInputProps {
  children: ReactNode;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  tooltip?: string;
}

/**
 * A one-click action laid out like a property, looking like an unpressed
 * ToggleButtonInput but with no on/off state of its own.
 */
export function ActionButtonInput({
  children,
  disabled = false,
  label,
  onClick,
  tooltip,
}: ActionButtonInputProps) {
  return (
    <FieldShell label={label} tooltip={tooltip}>
      <button
        type="button"
        aria-label={label}
        className="inspector-toggle-button"
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    </FieldShell>
  );
}

interface ToggleButtonInputProps {
  active: boolean | null;
  children: ReactNode;
  disabled?: boolean;
  label: string;
  mixed?: boolean;
  onChange: (value: boolean) => void;
  tooltip?: string;
}

export function ToggleButtonInput({
  active,
  children,
  disabled = false,
  label,
  mixed = false,
  onChange,
  tooltip,
}: ToggleButtonInputProps) {
  return (
    <FieldShell hint={mixed ? 'Mixed' : undefined} label={label} tooltip={tooltip}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={!mixed && Boolean(active)}
        className={[
          'inspector-toggle-button',
          !mixed && active ? 'active' : '',
          mixed ? 'mixed' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={disabled}
        onClick={() => onChange(!(active ?? false))}
      >
        {children}
      </button>
    </FieldShell>
  );
}

export interface ToggleGroupOption extends ToggleOption {
  /** Whether the option is on; null where the selection is mixed: only part of it has the option on. */
  active: boolean | null;
}

interface ToggleGroupInputProps {
  disabled?: boolean;
  label: string;
  /** `value` is what the option `key` turns to: on, where it was off or mixed. */
  onToggle: (key: string, value: boolean) => void;
  options: readonly ToggleGroupOption[];
  tooltip?: string;
}

/**
 * Independent on/off options in a grid under one label, each with an icon.
 * Each option commits only its own key, so items of a multi-selection keep
 * the rest of their own sets.
 */
export function ToggleGroupInput({
  disabled = false,
  label,
  onToggle,
  options,
  tooltip,
}: ToggleGroupInputProps) {
  const anyMixed = options.some((option) => option.active === null);
  return (
    <FieldShell hint={anyMixed ? 'Mixed' : undefined} label={label} layout="stacked" tooltip={tooltip}>
      <div className="toggle-group-grid" role="group" aria-label={label}>
        {options.map((option) => {
          const mixed = option.active === null;
          const on = option.active === true;
          return (
            <button
              key={option.key}
              type="button"
              className={['toggle-group-btn', on ? 'active' : '', mixed ? 'mixed' : '']
                .filter(Boolean)
                .join(' ')}
              aria-label={option.label}
              aria-pressed={on}
              disabled={disabled}
              onClick={() => onToggle(option.key, !on)}
            >
              {option.icon ? (
                <span className="toggle-group-icon" aria-hidden="true">{option.icon}</span>
              ) : null}
              <span className="toggle-group-label">{option.label}</span>
            </button>
          );
        })}
      </div>
    </FieldShell>
  );
}

export interface ToggleRowOption {
  /** Whether the toggle is on; null where the selection is mixed: only part of it has the toggle on. */
  active: boolean | null;
  ariaLabel: string;
  icon: ReactNode;
  key: string;
  tooltip?: string;
}

interface ToggleRowInputProps {
  disabled?: boolean;
  label: string;
  /** `value` is what the toggle `key` turns to: on, where it was off or mixed. */
  onToggle: (key: string, value: boolean) => void;
  options: readonly ToggleRowOption[];
  tooltip?: string;
}

/**
 * Independent on/off toggles side by side under one label, looking like a
 * SegmentedSelectInput: any number of them can be on at once.
 */
export function ToggleRowInput({
  disabled = false,
  label,
  onToggle,
  options,
  tooltip,
}: ToggleRowInputProps) {
  const anyMixed = options.some((option) => option.active === null);
  return (
    <FieldShell hint={anyMixed ? 'Mixed' : undefined} label={label} tooltip={tooltip}>
      <div
        className="segmented-control inspector-segmented-control inspector-toggle-row"
        role="group"
        aria-label={label}
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((option) => {
          const mixed = option.active === null;
          const on = option.active === true;
          return (
            <button
              key={option.key}
              type="button"
              className={['segmented-control-button', on ? 'active' : '', mixed ? 'mixed' : '']
                .filter(Boolean)
                .join(' ')}
              aria-label={option.ariaLabel}
              aria-pressed={on}
              disabled={disabled}
              title={option.tooltip}
              onClick={() => onToggle(option.key, !on)}
            >
              {option.icon}
            </button>
          );
        })}
      </div>
    </FieldShell>
  );
}
