import { useMemo } from 'react';

import type { SelectionLockState } from '../../core/selectionLock';
import { DEFAULT_GROUP_NAME } from '../../document/sceneGraph';
import { selectGroupChildren } from '../../state/commands';
import { useEditorStore } from '../../state/store';
import { useSelection } from '../editorHooks';
import { ArrangeRow } from './ArrangeRow';
import { FieldRenderer } from './FieldRenderer';
import { LockIcon } from './icons';
import { resolveSections } from './fields/resolveSections';
import {
  buildFontOptions,
  getInspectorHeadingSubtitle,
  getItemGlyph,
  getLayerPrimaryLabel,
} from './inspectorModel';
import { NumberInput } from './controls/NumberControls';
import { SectionBlock } from './controls/SectionBlock';

const LOCK_BUTTON_TITLES: Record<SelectionLockState, string> = {
  locked: 'Unlock',
  unlocked: 'Lock',
  mixed: 'Partly locked: click to lock everything',
};

/**
 * Locks or unlocks the whole selection. A partly locked selection reads as
 * mixed and locks on click, like the aspect-ratio lock.
 */
function SelectionLockButton({
  state,
  onLockedChange,
}: {
  state: SelectionLockState;
  onLockedChange: (locked: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={`selection-lock-button${state === 'unlocked' ? '' : ` ${state}`}`}
      aria-label={state === 'locked' ? 'Unlock selection' : 'Lock selection'}
      aria-pressed={state === 'mixed' ? 'mixed' : state === 'locked'}
      data-lock-state={state}
      title={LOCK_BUTTON_TITLES[state]}
      onClick={() => onLockedChange(state !== 'locked')}
    >
      {/* The shackle stays open only while nothing is locked. */}
      <LockIcon shut={state !== 'unlocked'} mixed={state === 'mixed'} />
    </button>
  );
}

function SelectionHeading({
  kind,
  lockState,
  onLockedChange,
  subtitle,
  title,
}: {
  kind: string;
  lockState?: SelectionLockState | null;
  onLockedChange: (locked: boolean) => void;
  subtitle?: string | null;
  title: string;
}) {
  return (
    <div className="panel-heading-row compact-heading-row compact-item-header slim-item-header">
      <span className="slim-item-header-glyph" aria-hidden="true">
        {kind}
      </span>
      <div className="panel-heading-stack compact slim-item-heading-stack">
        <h2>{title}</h2>
        {subtitle ? <span className="slim-item-subtitle">{subtitle}</span> : null}
      </div>
      {lockState ? (
        <SelectionLockButton state={lockState} onLockedChange={onLockedChange} />
      ) : null}
    </div>
  );
}

/** The Properties tab: what is selected, and its fields. It reads the editor store. */
export function SelectionInspector() {
  const availableFonts = useEditorStore((state) => state.editor.session.availableFonts);
  const canvasSize = useEditorStore((state) => state.editor.document.canvas);
  const fonts = useEditorStore((state) => state.editor.document.fonts);
  const onGroupOpacityChange = useEditorStore((state) => state.updateSelectedGroup);
  const onItemChange = useEditorStore((state) => state.updateSelectionItems);
  const onSelectionLockedChange = useEditorStore((state) => state.setSelectionLocked);
  const {
    group: selectedGroup,
    item: selectedItem,
    items: selectedItems,
    lockState: selectionLockState,
    selectedNodeIds,
  } = useSelection();
  const selectedNodeCount = selectedNodeIds.length;
  const isMultiNodeSelection = selectedNodeCount > 1;
  // A couple of hundred fonts, read on every frame of a drag: built only when they change.
  const fontOptions = useMemo(() => buildFontOptions(availableFonts, fonts), [availableFonts, fonts]);

  if (selectedGroup && !isMultiNodeSelection) {
    return (
      <div className="selection-inspector">
        <div className="selection-inspector-header">
          <SelectionHeading
            kind="⊞"
            lockState={selectionLockState}
            onLockedChange={onSelectionLockedChange}
            subtitle={selectedGroup.name !== DEFAULT_GROUP_NAME ? 'Group' : null}
            title={selectedGroup.name}
          />
        </div>
        <ArrangeRow />
        <SectionBlock title="Group">
          <NumberInput
            label="Group Opacity"
            tooltip="Transparency of the whole group, from 0 (invisible) to 1 (solid). The group fades as one picture: where its items overlap, the ones behind do not show through."
            min={0}
            max={1}
            step={0.01}
            digits={2}
            slider
            value={selectedGroup.opacity}
            onChange={onGroupOpacityChange}
          />
          <button
            type="button"
            className="inspector-action-button"
            title="Select the items inside this group instead of the group itself."
            onClick={selectGroupChildren}
          >
            Select children
          </button>
        </SectionBlock>
      </div>
    );
  }

  if (!selectedItem && selectedItems.length === 0) {
    // The bundled fonts are in the list too; only the user's own count here.
    const uploadedFontCount = availableFonts.filter((font) => font.kind === 'uploaded').length;
    return (
      <div className="selection-inspector">
        <section className="empty-panel-inner">
          <span className="eyebrow">Nothing selected</span>
          <p>Select an item to edit it, or choose a tool and drag a new item onto the canvas.</p>
          {uploadedFontCount > 0 ? <p>{uploadedFontCount} uploaded font(s) ready in this session.</p> : null}
        </section>
      </div>
    );
  }

  const isMultiSelection = isMultiNodeSelection || selectedItems.length > 1;
  const primaryItem = selectedItem ?? selectedItems[0];
  const sections = resolveSections(selectedItems, { canvasSize, fontOptions });

  return (
    <div className="selection-inspector">
      {isMultiSelection ? (
        <div className="selection-inspector-header">
          <SelectionHeading
            kind="◎"
            lockState={selectionLockState}
            onLockedChange={onSelectionLockedChange}
            subtitle="Multi-selection"
            title={`${selectedItems.length} items selected`}
          />
        </div>
      ) : primaryItem ? (
        <div className="selection-inspector-header">
          <SelectionHeading
            kind={getItemGlyph(primaryItem)}
            lockState={selectionLockState}
            onLockedChange={onSelectionLockedChange}
            subtitle={getInspectorHeadingSubtitle(primaryItem)}
            title={getLayerPrimaryLabel(primaryItem)}
          />
        </div>
      ) : null}
      <ArrangeRow />

      {sections.length === 0 && isMultiSelection ? (
        <section className="empty-panel-inner">
          <p>No shared editable properties.</p>
        </section>
      ) : null}

      <div className="selection-inspector-sections">
        {sections.map((section) => (
          <SectionBlock
            key={section.key}
            defaultExpanded={section.startsOpen}
            title={section.label}
          >
            <div className="inspector-section-fields" data-section={section.key}>
              {section.fields.map((resolved) => (
                <div
                  key={resolved.field.key}
                  className={resolved.disabled ? 'inspector-field-shell disabled' : 'inspector-field-shell'}
                >
                  <FieldRenderer resolved={resolved} onItemChange={onItemChange} />
                </div>
              ))}
            </div>
          </SectionBlock>
        ))}
      </div>
    </div>
  );
}
