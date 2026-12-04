import { useEffect, useId, useRef, useState } from 'react';

import { useHistoryInteraction } from '../../../state/useHistoryInteraction';
import { useWheelStep, wheelDisplayDigits } from '../../useWheelStep';
import { formatDisplayedNumber } from '../inspectorModel';
import { FieldShell } from './FieldShell';

function clampNumberInputValue(value: number, min?: number, max?: number): number {
  let nextValue = Number.isFinite(value) ? value : min ?? 0;
  if (min !== undefined) {
    nextValue = Math.max(min, nextValue);
  }
  if (max !== undefined) {
    nextValue = Math.min(max, nextValue);
  }
  return nextValue;
}

function applyDetent(value: number, detentValue?: number, detentThreshold = 0): number {
  if (detentValue === undefined || detentThreshold <= 0) {
    return value;
  }
  return Math.abs(value - detentValue) <= detentThreshold ? detentValue : value;
}

export interface BareNumberInputProps {
  disabled?: boolean;
  digits?: number;
  /** A whole-number field: Ctrl+wheel moves it by 1 and it shows no extra decimal. */
  integer?: boolean;
  label: string;
  max?: number;
  mixed?: boolean;
  min?: number;
  onChange: (value: number) => void;
  step?: number;
  value: number | null;
}

interface NumberInputProps extends BareNumberInputProps {
  textMin?: number;
  textMax?: number;
  slider?: boolean;
  sliderDetentThreshold?: number;
  sliderDetentValue?: number;
  tooltip?: string;
}

function useDraftNumber(
  value: number | null,
  digits: number,
  min: number | undefined,
  max: number | undefined,
  onChange: (value: number) => void,
  step: number,
  integer: boolean,
) {
  const inputRef = useRef<HTMLInputElement>(null);
  const formatted = value === null ? '' : formatDisplayedNumber(value, digits);
  const [draft, setDraft] = useState(formatted);
  const isFocusedRef = useRef(false);
  // Set by Escape just before it blurs the box, so that the blur, which runs
  // with this render's (typed) draft, leaves the value alone.
  const discardOnBlurRef = useRef(false);

  useEffect(() => {
    if (!isFocusedRef.current) {
      setDraft(formatted);
    }
  }, [formatted]);

  function commitDraft() {
    // A box left showing what it showed is not an edit. Committing it anyway
    // would write the rounded number on display over the exact value, and for
    // a box whose commit sets more than its own value (W and H of a scaled
    // item put the scale back to 100%), change things the user never touched.
    // The price, accepted for every number box: retyping exactly the rounded
    // number on display does not round the value to it.
    if (draft === formatted) {
      return;
    }
    const num = Number(draft);
    if (draft === '' || Number.isNaN(num)) {
      setDraft(formatted);
      return;
    }
    const clamped = clampNumberInputValue(num, min, max);
    setDraft(formatDisplayedNumber(clamped, digits));
    // A box typed back to the value it holds changes nothing either, so it
    // records no undo step.
    if (clamped === value) return;
    onChange(clamped);
  }

  function handleFocus() {
    isFocusedRef.current = true;
  }

  // Enter only blurs the box: the blur commits, once.
  function handleBlur() {
    isFocusedRef.current = false;
    if (discardOnBlurRef.current) {
      discardOnBlurRef.current = false;
      return;
    }
    commitDraft();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.currentTarget.blur();
    }
    if (event.key === 'Escape') {
      discardOnBlurRef.current = true;
      setDraft(formatted);
      event.currentTarget.blur();
    }
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const newValue = event.target.value;
    setDraft(newValue);

    // Step-arrow clicks fire onChange without an inputType on the native event.
    // Commit immediately so the canvas updates without waiting for blur.
    if (!(event.nativeEvent as InputEvent).inputType) {
      const num = Number(newValue);
      if (newValue !== '' && !Number.isNaN(num)) {
        const clamped = clampNumberInputValue(num, min, max);
        setDraft(formatDisplayedNumber(clamped, digits));
        onChange(clamped);
      }
    }
  }

  useWheelStep(inputRef, {
    digits,
    integer,
    max,
    min,
    step,
    onStep: (next) => {
      setDraft(formatDisplayedNumber(next, digits));
      onChange(next);
    },
  });

  return { draft, inputRef, handleBlur, handleChange, handleFocus, handleKeyDown };
}

export function BareNumberInput({
  disabled = false,
  digits: baseDigits = 1,
  integer = false,
  label,
  max,
  min,
  onChange,
  step = 1,
  value,
}: BareNumberInputProps) {
  const digits = wheelDisplayDigits(baseDigits, step, integer);
  const { draft, inputRef, handleBlur, handleChange, handleFocus, handleKeyDown } = useDraftNumber(
    value, digits, min, max, onChange, step, integer,
  );

  return (
    <input
      ref={inputRef}
      className="inspector-field-control"
      aria-label={label}
      disabled={disabled}
      max={max}
      min={min}
      step={step}
      type="number"
      value={draft}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
}

/**
 * A range input beside a number box. The box holds its draft through the one
 * useDraftNumber call here, limited by textMin and textMax: a typed value past
 * the slider's range is kept, and only the slider stays within min and max.
 */
function SliderNumberInput({
  disabled = false,
  digits: baseDigits = 1,
  integer = false,
  label,
  max,
  mixed = false,
  min,
  textMin,
  textMax,
  onChange,
  sliderDetentThreshold,
  sliderDetentValue,
  step = 1,
  tooltip,
  value,
}: NumberInputProps) {
  const digits = wheelDisplayDigits(baseDigits, step, integer);
  const displayedValue =
    value === null ? '' : formatDisplayedNumber(value, digits);
  const sliderValue =
    value === null ? min ?? sliderDetentValue ?? 0 : Number(displayedValue);
  const sliderId = useId();

  const textBox = useDraftNumber(value, digits, textMin ?? min, textMax ?? max, onChange, step, integer);

  const { start: startSliderInteraction } = useHistoryInteraction();

  function commitValue(nextValue: number) {
    onChange(clampNumberInputValue(nextValue, min, max));
  }

  return (
    <FieldShell hint={mixed ? 'Mixed' : undefined} label={label} tooltip={tooltip}>
      <div className="number-input-field number-input-field-with-slider">
        <div className="number-input-slider-row">
          <input
            id={sliderId}
            aria-label={label}
            disabled={disabled}
            max={max}
            min={min}
            step={step}
            type="range"
            value={sliderValue}
            onPointerDown={startSliderInteraction}
            onChange={(event) => {
              const sliderValue = clampNumberInputValue(
                Number(event.target.value),
                min,
                max,
              );
              commitValue(
                applyDetent(
                  sliderValue,
                  sliderDetentValue,
                  sliderDetentThreshold,
                ),
              );
            }}
          />
          <input
            ref={textBox.inputRef}
            aria-label={`${label} value`}
            disabled={disabled}
            max={Number.isFinite(textMax ?? max) ? (textMax ?? max) : undefined}
            min={Number.isFinite(textMin ?? min) ? (textMin ?? min) : undefined}
            step={step}
            type="number"
            value={textBox.draft}
            onChange={textBox.handleChange}
            onFocus={textBox.handleFocus}
            onBlur={textBox.handleBlur}
            onKeyDown={textBox.handleKeyDown}
          />
        </div>
      </div>
    </FieldShell>
  );
}

export function NumberInput(props: NumberInputProps) {
  if (props.slider) {
    return <SliderNumberInput {...props} />;
  }
  const { disabled, digits, integer, label, max, min, mixed = false, onChange, step, tooltip, value } = props;
  return (
    <FieldShell hint={mixed ? 'Mixed' : undefined} label={label} tooltip={tooltip}>
      <BareNumberInput
        disabled={disabled}
        digits={digits}
        integer={integer}
        label={label}
        max={max}
        min={min}
        onChange={onChange}
        step={step}
        value={value}
      />
    </FieldShell>
  );
}
