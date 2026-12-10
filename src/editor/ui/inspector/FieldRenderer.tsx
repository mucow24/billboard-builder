import type { ReactNode } from 'react';

import { TEXT_STYLE_TOGGLES, type TextStyleToggle } from '../../core/textStyleToggle';
import { ColorPickerControl } from '../ColorPickerControl';
import { modKey } from '../toolbarUtils';
import { FieldShell } from './controls/FieldShell';
import { FontPickerInput } from './controls/FontPickerInput';
import { NumberInput } from './controls/NumberControls';
import { SegmentedSelectInput } from './controls/SelectControls';
import { TextInput } from './controls/TextControls';
import {
  ActionButtonInput,
  CheckboxInput,
  ToggleButtonInput,
  ToggleGroupInput,
  ToggleRowInput,
} from './controls/ToggleControls';
import { DimensionsWidget } from './DimensionsWidget';
import type { FieldCommit } from './fields/fieldTypes';
import type { FieldState, ResolvedField } from './fields/resolveSections';
import { GradientFillWidget } from './GradientFillWidget';
import type { SelectionItemChange } from './types';

const TEXT_FORMATTING_BUTTONS: Record<TextStyleToggle, { ariaLabel: string; icon: ReactNode; tooltip: string }> = {
  bold: { ariaLabel: 'Bold', icon: <strong>B</strong>, tooltip: `Bold (${modKey}+B)` },
  italic: { ariaLabel: 'Italic', icon: <em>I</em>, tooltip: `Italic (${modKey}+I)` },
  underline: { ariaLabel: 'Underline', icon: <u>U</u>, tooltip: 'Underline' },
  strikethrough: { ariaLabel: 'Strikethrough', icon: <s>S</s>, tooltip: 'Strikethrough' },
};

const MIRROR_GLYPH = (
  <span className="inspector-toggle-button-glyph" aria-hidden="true">
    ↔
  </span>
);

/** A part's value where it is not mixed, else the first item's. */
const shown = (state: FieldState | undefined) => state?.value ?? state?.firstValue ?? null;

const numberOf = (state: FieldState | undefined) => {
  const value = shown(state);
  return typeof value === 'number' ? value : 0;
};

/** On, off, or null where only part of the selection has it on. */
const activeOf = (state: FieldState | undefined) => (state?.isMixed ? null : state?.value === true);

/** Draws one resolved field by its widget, and commits through each item's own field. */
export function FieldRenderer({
  resolved,
  onItemChange,
}: {
  resolved: ResolvedField;
  onItemChange: (changes: SelectionItemChange) => void;
}) {
  const { disabled, field, parts, state } = resolved;
  const commit = (change: FieldCommit) => onItemChange((item) => resolved.commit(item, change));
  const common = { disabled, label: field.label, tooltip: field.tooltip };

  switch (field.widget) {
    case 'number':
      return (
        <NumberInput
          {...common}
          digits={field.digits}
          integer={field.integer}
          max={field.max}
          mixed={state.isMixed}
          min={field.min}
          textMin={field.textMin}
          textMax={field.textMax}
          slider={field.slider}
          sliderDetentThreshold={field.sliderDetentThreshold}
          sliderDetentValue={field.sliderDetentValue}
          step={field.step}
          value={typeof state.value === 'number' ? state.value : null}
          onChange={(value) => commit({ widget: 'number', value })}
        />
      );
    case 'text':
      return (
        <TextInput
          {...common}
          mixed={state.isMixed}
          multiline={field.multiline}
          value={typeof state.value === 'string' ? state.value : null}
          onChange={(value) => commit({ widget: 'text', value })}
        />
      );
    case 'checkbox':
      return (
        <CheckboxInput
          {...common}
          checked={typeof state.value === 'boolean' ? state.value : null}
          mixed={state.isMixed}
          onChange={(value) => commit({ widget: 'checkbox', value })}
        />
      );
    case 'color':
      return (
        <FieldShell hint={state.isMixed ? 'Mixed' : undefined} label={field.label} tooltip={field.tooltip}>
          <ColorPickerControl
            disabled={disabled}
            label={field.label}
            mixed={state.isMixed}
            value={String(state.firstValue ?? '#000000')}
            variant="compact"
            onChange={(value) => commit({ widget: 'color', value })}
          />
        </FieldShell>
      );
    case 'toggle':
      // The image's Mirror: an on/off toggle, since the flip is applied when drawing.
      return (
        <ToggleButtonInput
          {...common}
          active={typeof state.value === 'boolean' ? state.value : null}
          mixed={state.isMixed}
          onChange={(value) => commit({ widget: 'toggle', value })}
        >
          {MIRROR_GLYPH}
        </ToggleButtonInput>
      );
    case 'segmented':
      return (
        <SegmentedSelectInput
          {...common}
          mixed={state.isMixed}
          options={field.options.map(({ value }) => ({
            ariaLabel: field.buttons[value].ariaLabel,
            icon: <span aria-hidden="true">{field.buttons[value].glyph}</span>,
            value,
          }))}
          value={typeof state.value === 'string' ? state.value : null}
          onChange={(value) => commit({ widget: 'segmented', value })}
        />
      );
    case 'fontFamily':
      return (
        <FontPickerInput
          {...common}
          fonts={resolved.fonts}
          mixed={state.isMixed}
          value={String(state.firstValue ?? '')}
          onChange={(value) => commit({ widget: 'fontFamily', value })}
        />
      );
    case 'action':
      // A polygon's Mirror flips the vertices on every click, so it has no
      // state to show. A text action names itself and takes the whole row.
      return field.look === 'mirror' ? (
        <ActionButtonInput {...common} onClick={() => commit({ widget: 'action' })}>
          {MIRROR_GLYPH}
        </ActionButtonInput>
      ) : (
        <button
          type="button"
          className="inspector-action-button"
          disabled={disabled}
          title={field.tooltip}
          onClick={() => commit({ widget: 'action' })}
        >
          {field.label}
        </button>
      );
    case 'formatting':
      return (
        <ToggleRowInput
          {...common}
          options={TEXT_STYLE_TOGGLES.map((style) => ({
            ...TEXT_FORMATTING_BUTTONS[style],
            key: style,
            active: activeOf(parts[style]),
            icon: (
              <span className="inspector-toggle-button-glyph" aria-hidden="true">
                {TEXT_FORMATTING_BUTTONS[style].icon}
              </span>
            ),
          }))}
          onToggle={(key, value) => commit({ widget: 'formatting', action: { style: key as TextStyleToggle, value } })}
        />
      );
    case 'toggles':
      return (
        <ToggleGroupInput
          {...common}
          options={field.options.map((option) => ({ ...option, active: activeOf(parts[option.key]) }))}
          onToggle={(key, value) => commit({ widget: 'toggles', action: { key, value } })}
        />
      );
    case 'gradientFill': {
      const widget = (
        <GradientFillWidget
          disabled={disabled}
          primaryLabel={field.row ? field.label : undefined}
          secondaryLabel={field.row?.secondaryLabel}
          gradientEnabled={Boolean(parts.gradientEnabled?.firstValue)}
          gradientMixed={parts.gradientEnabled?.isMixed ?? false}
          primaryColor={String(state.firstValue ?? '#000000')}
          primaryMixed={state.isMixed}
          secondaryColor={String(parts.secondaryFill?.firstValue ?? '#000000')}
          secondaryMixed={parts.secondaryFill?.isMixed ?? false}
          onCommit={(action) => commit({ widget: 'gradientFill', action })}
        />
      );
      // A generator's gradient color is a row of its own, labelled as its others are.
      return field.row ? (
        <FieldShell label={field.label} tooltip={field.tooltip}>
          {widget}
        </FieldShell>
      ) : (
        widget
      );
    }
    case 'dimensions': {
      // Every image of the selection returns to its original size, and the
      // other items are left as they are (`resetOriginal`): offered where any is one (B60).
      const anyImage = parts.isImage?.value === true || parts.isImage?.isMixed === true;
      return (
        <DimensionsWidget
          disabled={disabled}
          width={numberOf(state)}
          widthMixed={state.isMixed}
          height={numberOf(parts.height)}
          heightMixed={parts.height?.isMixed ?? false}
          scaleX={numberOf(parts.scaleX) || 1}
          scaleXMixed={parts.scaleX?.isMixed ?? false}
          scaleY={numberOf(parts.scaleY) || 1}
          scaleYMixed={parts.scaleY?.isMixed ?? false}
          locked={Boolean(shown(parts.lockAspectRatio))}
          lockedMixed={parts.lockAspectRatio?.isMixed ?? false}
          imagesOnly={parts.isImage?.value === true}
          canResetOriginal={anyImage}
          onCommit={(action) => commit({ widget: 'dimensions', action })}
        />
      );
    }
  }
}
