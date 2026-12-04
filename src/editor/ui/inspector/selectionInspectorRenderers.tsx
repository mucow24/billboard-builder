import type { ReactNode } from 'react';

import { TEXT_STYLE_TOGGLES, type TextStyleToggle } from '../../core/textStyleToggle';
import type { FontOption } from '../FontFamilyPicker';
import { modKey } from '../toolbarUtils';

import { GradientFillWidget } from './GradientFillWidget';
import { FontPickerInput } from './controls/FontPickerInput';
import { SegmentedSelectInput } from './controls/SelectControls';
import { ActionButtonInput, ToggleButtonInput, ToggleRowInput } from './controls/ToggleControls';
import { DimensionsWidget } from './DimensionsWidget';
import type { CustomFieldRenderProps, ResolvedInspectorFieldState, SelectOption } from './selectionInspectorModel';
import type { DimensionAction } from './selectionInspectorModel';

function toFontOptions(options: readonly SelectOption[]): FontOption[] {
  return options.map((option) => ({
    family: option.value,
    kind: option.kind ?? 'system',
    sourceName: option.sourceName ?? option.label,
  }));
}

export function renderFontFamilyField({ field, onCommit }: CustomFieldRenderProps) {
  return (
    <FontPickerInput
      disabled={field.disabled}
      fonts={toFontOptions(field.options)}
      label={field.descriptor.label}
      tooltip={field.descriptor.tooltip}
      mixed={field.state.isMixed}
      value={String(field.state.firstValue ?? '')}
      onChange={(nextValue) => onCommit(nextValue)}
    />
  );
}

/** What a click on one of the Formatting buttons asks for. */
export interface TextFormattingAction {
  style: TextStyleToggle;
  value: boolean;
}

const TEXT_FORMATTING_BUTTONS: Record<TextStyleToggle, { ariaLabel: string; icon: ReactNode; tooltip: string }> = {
  bold: { ariaLabel: 'Bold', icon: <strong>B</strong>, tooltip: `Bold (${modKey}+B)` },
  italic: { ariaLabel: 'Italic', icon: <em>I</em>, tooltip: `Italic (${modKey}+I)` },
  underline: { ariaLabel: 'Underline', icon: <u>U</u>, tooltip: 'Underline' },
  strikethrough: { ariaLabel: 'Strikethrough', icon: <s>S</s>, tooltip: 'Strikethrough' },
};

/**
 * Bold, italic, underline and strikethrough side by side: each button is on
 * or off by itself, and shows as mixed where only part of the selection has
 * its style. The state of each comes from the selector of its name.
 */
export function renderTextFormattingField({ field, onCommit }: CustomFieldRenderProps) {
  return (
    <ToggleRowInput
      disabled={field.disabled}
      label={field.descriptor.label}
      tooltip={field.descriptor.tooltip}
      options={TEXT_STYLE_TOGGLES.map((style) => {
        const state = field.selectorStates[style];
        return {
          ...TEXT_FORMATTING_BUTTONS[style],
          key: style,
          active: state?.isMixed ? null : state?.value === true,
          icon: (
            <span className="inspector-toggle-button-glyph" aria-hidden="true">
              {TEXT_FORMATTING_BUTTONS[style].icon}
            </span>
          ),
        };
      })}
      onToggle={(key, value) => onCommit({ style: key as TextStyleToggle, value } satisfies TextFormattingAction)}
    />
  );
}

function renderMirrorGlyph() {
  return (
    <span className="inspector-toggle-button-glyph" aria-hidden="true">
      ↔
    </span>
  );
}

/** The image's Mirror: an on/off toggle, since the flip is applied when drawing. */
export function renderMirrorField({ field, onCommit }: CustomFieldRenderProps) {
  return (
    <ToggleButtonInput
      active={typeof field.state.value === 'boolean' ? field.state.value : null}
      disabled={field.disabled}
      label={field.descriptor.label}
      tooltip={field.descriptor.tooltip}
      mixed={field.state.isMixed}
      onChange={(nextValue) => onCommit(nextValue)}
    >
      {renderMirrorGlyph()}
    </ToggleButtonInput>
  );
}

/**
 * The polygon's Mirror: a plain button that flips the shape on every click.
 * The flip is written into the vertices, so there is no state to show.
 */
export function renderMirrorActionField({ field, onCommit }: CustomFieldRenderProps) {
  return (
    <ActionButtonInput
      disabled={field.disabled}
      label={field.descriptor.label}
      tooltip={field.descriptor.tooltip}
      onClick={() => onCommit(true)}
    >
      {renderMirrorGlyph()}
    </ActionButtonInput>
  );
}

/** A one-click action that names itself, so it takes the whole row with no separate label. */
export function renderTextActionField({ field, onCommit }: CustomFieldRenderProps) {
  return (
    <button
      type="button"
      className="inspector-action-button"
      disabled={field.disabled}
      title={field.descriptor.tooltip}
      onClick={() => onCommit(true)}
    >
      {field.descriptor.label}
    </button>
  );
}

export function renderAlignField({ field, onCommit }: CustomFieldRenderProps) {
  return (
    <SegmentedSelectInput
      disabled={field.disabled}
      label={field.descriptor.label}
      tooltip={field.descriptor.tooltip}
      mixed={field.state.isMixed}
      options={[
        {
          ariaLabel: 'Align left',
          icon: <span aria-hidden="true">≡</span>,
          value: 'left',
        },
        {
          ariaLabel: 'Align center',
          icon: <span aria-hidden="true">≣</span>,
          value: 'center',
        },
        {
          ariaLabel: 'Align right',
          icon: <span aria-hidden="true">≡</span>,
          value: 'right',
        },
      ]}
      value={typeof field.state.value === 'string' ? field.state.value : null}
      onChange={(nextValue) => onCommit(nextValue)}
    />
  );
}

export function renderGradientFillField({
  field,
  onCommit,
}: CustomFieldRenderProps) {
  return (
    <GradientFillWidget
      disabled={field.disabled}
      gradientEnabled={Boolean(field.selectorStates.gradientEnabled?.firstValue)}
      gradientMixed={field.selectorStates.gradientEnabled?.isMixed ?? false}
      primaryColor={String(field.state.firstValue ?? '#000000')}
      primaryMixed={field.state.isMixed}
      secondaryColor={String(field.selectorStates.secondaryFill?.firstValue ?? '#000000')}
      secondaryMixed={field.selectorStates.secondaryFill?.isMixed ?? false}
      onCommit={onCommit}
    />
  );
}

export function renderVerticalAlignField({
  field,
  onCommit,
}: CustomFieldRenderProps) {
  return (
    <SegmentedSelectInput
      disabled={field.disabled}
      label={field.descriptor.label}
      tooltip={field.descriptor.tooltip}
      mixed={field.state.isMixed}
      options={[
        {
          ariaLabel: 'Align top',
          icon: <span aria-hidden="true">⇡</span>,
          value: 'top',
        },
        {
          ariaLabel: 'Align middle',
          icon: <span aria-hidden="true">⇕</span>,
          value: 'middle',
        },
        {
          ariaLabel: 'Align bottom',
          icon: <span aria-hidden="true">⇣</span>,
          value: 'bottom',
        },
      ]}
      value={typeof field.state.value === 'string' ? field.state.value : null}
      onChange={(nextValue) => onCommit(nextValue)}
    />
  );
}

function asNum(v: unknown): number {
  return typeof v === 'number' ? v : 0;
}

function toOriginalSize(
  ss: Record<string, ResolvedInspectorFieldState<unknown>>
): { width: number; height: number } | null {
  const ow = ss.originalWidth?.value ?? ss.originalWidth?.firstValue;
  const oh = ss.originalHeight?.value ?? ss.originalHeight?.firstValue;
  if (typeof ow === 'number' && typeof oh === 'number') {
    return { width: ow, height: oh };
  }
  return null;
}

export function renderDimensionsField({ field, onCommit }: CustomFieldRenderProps) {
  const ss = field.selectorStates;
  return (
    <DimensionsWidget
      disabled={field.disabled}
      width={asNum(field.state.value ?? field.state.firstValue)}
      widthMixed={field.state.isMixed}
      height={asNum(ss.height?.value ?? ss.height?.firstValue)}
      heightMixed={ss.height?.isMixed ?? false}
      scaleX={asNum(ss.scaleX?.value ?? ss.scaleX?.firstValue) || 1}
      scaleXMixed={ss.scaleX?.isMixed ?? false}
      scaleY={asNum(ss.scaleY?.value ?? ss.scaleY?.firstValue) || 1}
      scaleYMixed={ss.scaleY?.isMixed ?? false}
      locked={Boolean(ss.lockAspectRatio?.value ?? ss.lockAspectRatio?.firstValue)}
      lockedMixed={ss.lockAspectRatio?.isMixed ?? false}
      imagesOnly={ss.isImage?.value === true}
      originalSize={toOriginalSize(ss)}
      onCommit={(action: DimensionAction) => onCommit(action)}
    />
  );
}
