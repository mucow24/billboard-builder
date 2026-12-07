import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import { createGroupNode } from '../../document/sceneGraph';
import type { CanvasItem } from '../../document/documentTypes';

import { renderSelectionInspector, setInspectorSelection } from '../../../test/renderInspector';

function expectLatestChange(
  onItemChange: ReturnType<typeof vi.fn>,
  item: CanvasItem
) {
  const latestChange = onItemChange.mock.calls.at(-1)?.[0];
  expect(typeof latestChange).toBe('function');
  return latestChange(item);
}

describe('SelectionInspector', () => {
  it('shows the empty state and counts only the uploaded fonts, not the bundled ones (B80)', () => {
    renderSelectionInspector({
      availableFonts: [
        { family: 'Barlow', sourceName: 'Barlow-Regular.ttf', weight: '400', style: 'normal', kind: 'bundled' },
        {
          family: 'Session Sans',
          sourceName: 'SessionSans.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
      selectedItems: [],
    });

    expect(screen.getByText('Nothing selected')).toBeInTheDocument();
    expect(screen.getByText('1 uploaded font(s) ready in this session.')).toBeInTheDocument();
  });

  it('renders text fields from descriptors and offers bold and italic whatever files the family has', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const textItem = createTextItem({
      fontFamily: 'Custom Family',
      fontStyle: 'italic',
      fontWeight: 'normal',
    });

    renderSelectionInspector({
      availableFonts: [
        {
          family: 'Custom Family',
          sourceName: 'CustomFamily-Regular.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
        {
          family: 'Custom Family',
          sourceName: 'CustomFamily-Italic.ttf',
          weight: '400',
          style: 'italic',
          kind: 'uploaded',
        },
        {
          family: 'Custom Family',
          sourceName: 'CustomFamily-Bold.ttf',
          weight: '700',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
      fonts: [
        {
          family: 'Custom Family',
          sourceName: 'CustomFamily-Regular.ttf',
          kind: 'uploaded',
        },
      ],
      onItemChange,
      selectedItem: textItem,
      selectedItems: [textItem],
    });

    expect(screen.getByRole('heading', { name: 'Text' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Font' })).toHaveTextContent('Custom Family');
    expect(screen.getByRole('button', { name: 'Previous font' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next font' })).toBeInTheDocument();
    // The family has no bold italic file: the browser fakes the bold.
    expect(screen.getByLabelText('Bold')).toBeEnabled();
    expect(screen.getByLabelText('Italic')).toBeEnabled();
    expect(screen.getByLabelText('Size').closest('.inspector-field-inline')).not.toBeNull();
    expect(screen.getByLabelText('Text content').closest('.inspector-field-stacked')).not.toBeNull();

    fireEvent.change(screen.getByLabelText('Text content'), {
      target: { value: 'Headline' },
    });
    await user.click(screen.getByRole('button', { name: 'Font' }));
    expect(screen.getByRole('option', { name: 'Arial' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Arial' }));
    fireEvent.change(screen.getByLabelText('Size'), {
      target: { value: '1' },
    });
    fireEvent.blur(screen.getByLabelText('Size'));
    await user.click(screen.getByLabelText('Align center'));
    await user.click(screen.getByLabelText('Align middle'));

    expect(expectLatestChange(onItemChange, textItem)).toEqual({
      verticalAlign: 'middle',
    });
    expect(onItemChange).toHaveBeenCalledTimes(5);
    expect(onItemChange.mock.calls.map(([change]) => change(textItem))).toEqual(
      expect.arrayContaining([
        { text: 'Headline' },
        { fontFamily: 'Arial' },
        { fontSize: 1 },
        { align: 'center' },
        { verticalAlign: 'middle' },
      ])
    );
  });

  it('cycles fonts from the descriptor-driven text inspector with wraparound controls', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const textItem = createTextItem({
      fontFamily: 'Verdana',
    });

    renderSelectionInspector({
      availableFonts: [
        {
          family: 'Zulu Display',
          sourceName: 'ZuluDisplay.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
        {
          family: 'Alpha Sans',
          sourceName: 'AlphaSans.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
      onItemChange,
      selectedItem: textItem,
      selectedItems: [textItem],
    });

    await user.click(screen.getByRole('button', { name: 'Next font' }));
    await user.click(screen.getByRole('button', { name: 'Previous font' }));

    expect(onItemChange).toHaveBeenNthCalledWith(1, expect.any(Function));
    expect(onItemChange.mock.calls[0]?.[0](textItem)).toEqual({
      fontFamily: 'Zulu Display',
    });
    expect(onItemChange.mock.calls[1]?.[0](textItem)).toEqual({
      fontFamily: 'Trebuchet MS',
    });
  });

  it('collapses and re-expands section bodies without removing them from the DOM', async () => {
    const user = userEvent.setup();
    const rectangleItem = createRectangleItem({
      x: 120,
      y: 160,
      width: 180,
      height: 110,
    });

    renderSelectionInspector({
      selectedItem: rectangleItem,
      selectedItems: [rectangleItem],
    });

    const geometryToggle = screen.getByRole('button', { name: 'Geometry' });
    const xField = screen.getByRole('spinbutton', { hidden: true, name: 'X' });

    expect(geometryToggle).toHaveAttribute('aria-expanded', 'false');
    expect(xField).not.toBeVisible();

    await user.click(geometryToggle);
    expect(geometryToggle).toHaveAttribute('aria-expanded', 'true');
    expect(xField).toBeVisible();

    await user.click(geometryToggle);
    expect(geometryToggle).toHaveAttribute('aria-expanded', 'false');
    expect(xField).not.toBeVisible();
  });

  it('renders line and image descriptor fields and keeps nested patches per item', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const lineItem = createLineItem({
      strokeWidth: 6,
      opacity: 0.6,
      shadow: {
        color: '#000000',
        blur: 0,
        offsetX: 9,
        offsetY: 4,
        opacity: 0.3,
      },
    });
    const imageItem = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 20,
      originalHeight: 10,
    });
    imageItem.opacity = 0.4;

    renderSelectionInspector({
      onItemChange,
      selectedItem: lineItem,
      selectedItems: [lineItem],
    });

    fireEvent.change(screen.getByLabelText('Width'), {
      target: { value: '0' },
    });
    fireEvent.blur(screen.getByLabelText('Width'));
    await user.click(screen.getByRole('button', { name: 'Shadow' }));
    fireEvent.change(screen.getByLabelText('Blur Radius'), {
      target: { value: '12' },
    });
    fireEvent.blur(screen.getByLabelText('Blur Radius'));

    expect(onItemChange.mock.calls[0]?.[0](lineItem)).toEqual({ strokeWidth: 1 });
    expect(onItemChange.mock.calls[1]?.[0](lineItem)).toEqual({
      shadow: {
        ...lineItem.shadow,
        blur: 12,
      },
    });

    act(() => {
      setInspectorSelection({
        onItemChange,
        selectedItem: imageItem,
        selectedItems: [imageItem],});
    });

    await user.click(screen.getByRole('button', { name: 'Tint color' }));
    fireEvent.change(screen.getByLabelText('Tint color hex'), {
      target: { value: '#ff0000ff' },
    });
    fireEvent.keyDown(screen.getByLabelText('Tint color hex'), {
      key: 'Enter',
    });
    fireEvent.change(screen.getByLabelText('Brightness'), {
      target: { value: '98' },
    });
    fireEvent.blur(screen.getByLabelText('Brightness'));
    fireEvent.click(screen.getByLabelText('Preserve aspect ratio'));
    await user.click(screen.getByRole('button', { name: 'Mirror' }));

    expect(onItemChange.mock.calls.at(-4)?.[0](imageItem)).toEqual({
      adjustments: {
        ...imageItem.adjustments,
        tintColor: '#ff0000ff',
      },
    });
    expect(onItemChange.mock.calls.at(-3)?.[0](imageItem)).toEqual({
      adjustments: {
        ...imageItem.adjustments,
        brightness: 100,
      },
    });
    expect(onItemChange.mock.calls.at(-2)?.[0](imageItem)).toEqual({
      preserveAspectRatio: false,
    });
    // Mirror also places the picture so the frame's content flips in place;
    // for an uncropped image that is where it already is.
    expect(onItemChange.mock.calls.at(-1)?.[0](imageItem)).toEqual({
      mirrorHorizontal: true,
      sourceTransform: imageItem.sourceTransform,
    });
  });

  it('shows gradient fill widget with both color pickers, swap, and toggle buttons', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const rectangleItem = createRectangleItem({
      fill: '#123456ff',
      secondaryFill: '#abcdef12',
      gradientEnabled: true,
    });

    renderSelectionInspector({
      onItemChange,
      selectedItem: rectangleItem,
      selectedItems: [rectangleItem],
    });

    expect(screen.getByLabelText('Fill')).toBeEnabled();
    expect(screen.getByLabelText('Secondary fill')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Swap fill colors' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Toggle gradient' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Secondary fill' }));
    fireEvent.change(screen.getByLabelText('Secondary fill hex'), {
      target: { value: '#fedcba98' },
    });
    fireEvent.keyDown(screen.getByLabelText('Secondary fill hex'), {
      key: 'Enter',
    });

    expect(expectLatestChange(onItemChange, rectangleItem)).toEqual({
      secondaryFill: '#fedcba98',
    });
  });

  it('toggles gradient on via toggle button', () => {
    const onItemChange = vi.fn();
    const rectangleItem = createRectangleItem({
      fill: '#ff0000ff',
      secondaryFill: '#0000ffff',
      gradientEnabled: false,
    });

    renderSelectionInspector({
      onItemChange,
      selectedItem: rectangleItem,
      selectedItems: [rectangleItem],
    });

    const toggleBtn = screen.getByRole('button', { name: 'Toggle gradient' });
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggleBtn);

    expect(expectLatestChange(onItemChange, rectangleItem)).toEqual({
      gradientEnabled: true,
    });
  });

  it('shows only shared fields for multi-selection and marks mixed states across control types', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const first = createTextItem({
      fill: '#ff0000',
      fontFamily: 'Arial',
      text: 'First headline',
      fontWeight: 'bold',
      align: 'left',
      shadow: {
        color: '#111111',
        blur: 1,
        offsetX: 2,
        offsetY: 3,
        opacity: 0.4,
      },
    });
    const second = createTextItem({
      fill: '#00ff00',
      fontFamily: 'Verdana',
      text: 'Second headline',
      fontWeight: 'normal',
      align: 'right',
      shadow: {
        color: '#222222',
        blur: 6,
        offsetX: 7,
        offsetY: 8,
        opacity: 0.7,
      },
    });

    renderSelectionInspector({
      onItemChange,
      selectedItems: [first, second],
    });

    expect(screen.getByRole('heading', { name: '2 items selected' })).toBeInTheDocument();
    expect(screen.getByLabelText('Text content')).toHaveValue('');
    expect(screen.getByLabelText('Bold')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Font' })).toHaveTextContent('Mixed fonts');
    expect(screen.getAllByText('Mixed').length).toBeGreaterThan(0);
    // Text has an outline, so two texts share the Stroke section.
    expect(screen.getByRole('button', { name: 'Stroke' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Text content'), {
      target: { value: 'Shared headline' },
    });
    await user.click(screen.getByLabelText('Bold'));
    await user.click(screen.getByLabelText('Align center'));
    await user.click(screen.getByLabelText('Fill'));
    fireEvent.change(screen.getByLabelText('Fill hex'), {
      target: { value: '#abcdef12' },
    });
    fireEvent.keyDown(screen.getByLabelText('Fill hex'), {
      key: 'Enter',
    });

    expect(onItemChange.mock.calls[0]?.[0](first)).toEqual({
      text: 'Shared headline',
    });
    expect(onItemChange.mock.calls[1]?.[0](second)).toEqual({
      fontWeight: 'bold',
    });
    expect(onItemChange.mock.calls[2]?.[0](first)).toEqual({
      align: 'center',
    });
    expect(onItemChange.mock.calls[3]?.[0](second)).toEqual({
      fill: '#abcdef12',
    });
  });

  it('shows bold, italic, underline and strikethrough side by side as one Formatting field', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const textItem = createTextItem({ fontWeight: 'bold', strikethrough: true });

    renderSelectionInspector({
      onItemChange,
      selectedItems: [textItem],
    });

    const group = screen.getByRole('group', { name: 'Formatting' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Bold',
      'Italic',
      'Underline',
      'Strikethrough',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'true']);
    // One field, not a row each.
    expect(screen.queryByText('Bold:')).toBeNull();
    expect(screen.getByText('Formatting:')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Underline'));
    expect(expectLatestChange(onItemChange, textItem)).toEqual({ underline: true });
    await user.click(screen.getByLabelText('Strikethrough'));
    expect(expectLatestChange(onItemChange, textItem)).toEqual({ strikethrough: false });
    await user.click(screen.getByLabelText('Bold'));
    expect(expectLatestChange(onItemChange, textItem)).toEqual({ fontWeight: 'normal' });
    await user.click(screen.getByLabelText('Italic'));
    expect(expectLatestChange(onItemChange, textItem)).toEqual({ fontStyle: 'italic' });
  });

  it('marks only the Formatting buttons whose style part of the selection has as mixed, and turns those on', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const first = createTextItem({ underline: true, fontStyle: 'italic' });
    const second = createTextItem({ underline: false, fontStyle: 'italic' });

    renderSelectionInspector({
      onItemChange,
      selectedItems: [first, second],
    });

    const underline = screen.getByLabelText('Underline');
    expect(underline).toHaveClass('mixed');
    expect(underline).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByLabelText('Italic')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Italic')).not.toHaveClass('mixed');
    expect(screen.getByLabelText('Strikethrough')).not.toHaveClass('mixed');

    await user.click(underline);
    expect(expectLatestChange(onItemChange, second)).toEqual({ underline: true });
  });

  it('shows dynamic shared fields across different item kinds', () => {
    const rectangle = createRectangleItem({ fill: '#ff0000', secondaryFill: '#112233', gradientEnabled: true });
    const text = createTextItem({ fill: '#00ff00', secondaryFill: '#112233', gradientEnabled: true });

    renderSelectionInspector({
      selectedItems: [rectangle, text],
    });

    expect(screen.getByText('Fill', { selector: '.property-block-toggle span' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Geometry' })).toBeInTheDocument();
    expect(screen.getByLabelText('Fill')).toBeInTheDocument();
    expect(screen.getByLabelText('Secondary fill')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Toggle gradient' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Geometry' }));
    expect(screen.getByLabelText('X')).toBeInTheDocument();
    // A rectangle's border and a text's outline are the same two fields.
    expect(screen.getByRole('button', { name: 'Stroke' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Font')).not.toBeInTheDocument();
  });

  it('sizes each item of a mixed selection by its own ratio lock when a width is typed', () => {
    // The image comes first and is ticked (the default); the rectangle's
    // chain is off. The image's lock must not reach the rectangle.
    const image = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      width: 400,
      height: 300,
      originalWidth: 800,
      originalHeight: 600,
    });
    const rectangle = createRectangleItem({ width: 200, height: 100, lockAspectRatio: false });
    const lockedRectangle = createRectangleItem({ width: 200, height: 100, lockAspectRatio: true });
    const onItemChange = vi.fn();

    renderSelectionInspector({
      onItemChange,
      selectedItems: [image, rectangle, lockedRectangle],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Geometry' }));
    expect(screen.getByRole('button', { name: 'Lock aspect ratio' })).toHaveAttribute(
      'aria-pressed',
      'mixed'
    );
    // Not every item is an image, so the chain keeps its general tooltip.
    expect(screen.getByRole('button', { name: 'Lock aspect ratio' }).title).not.toContain(
      'Preserve aspect ratio'
    );
    fireEvent.change(screen.getByLabelText('Width'), { target: { value: '800' } });
    fireEvent.blur(screen.getByLabelText('Width'));

    expect(expectLatestChange(onItemChange, rectangle)).toEqual({ width: 800, scaleX: 1 });
    expect(expectLatestChange(onItemChange, lockedRectangle)).toEqual({
      width: 800,
      height: 400,
      scaleX: 1,
      scaleY: 1,
    });
    expect(expectLatestChange(onItemChange, image)).toMatchObject({ width: 800, height: 600 });
  });

  // B60: the reset applies to each image of the selection and leaves the rest
  // alone (`resetOriginal`), so the button shows whenever an image is selected.
  it.each([
    ['the image first', true],
    ['the shape first', false],
  ])('offers "Reset to original size" for an image and a shape selected with %s, and resets the image', (_order, imageFirst) => {
    const image = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      width: 400,
      height: 300,
      originalWidth: 800,
      originalHeight: 600,
    });
    const rectangle = createRectangleItem({ width: 200, height: 100 });
    const onItemChange = vi.fn();

    renderSelectionInspector({
      onItemChange,
      selectedItems: imageFirst ? [image, rectangle] : [rectangle, image],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Geometry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset to original size' }));
    expect(expectLatestChange(onItemChange, image)).toMatchObject({ width: 800, height: 600 });
    expect(expectLatestChange(onItemChange, rectangle)).toEqual({});
  });

  it('offers no "Reset to original size" where no image is selected', () => {
    renderSelectionInspector({
      selectedItems: [createRectangleItem({ width: 200, height: 100 }), createRectangleItem()],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Geometry' }));
    expect(screen.queryByRole('button', { name: 'Reset to original size' })).toBeNull();
  });

  it('says on the chain that it is "Preserve aspect ratio" when only images are selected', () => {
    const image = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 800,
      originalHeight: 600,
    });

    renderSelectionInspector({
      selectedItem: image,
      selectedItems: [image],
    });

    fireEvent.click(screen.getByRole('button', { name: 'Geometry' }));
    expect(screen.getByRole('button', { name: 'Lock aspect ratio' }).title).toContain(
      'Preserve aspect ratio'
    );
  });

  it('shows group controls for a single selected group even when it contains multiple items', () => {
    const first = createRectangleItem();
    const second = createRectangleItem();
    const group = createGroupNode([first, second], 'Hero Group');

    renderSelectionInspector({
      selectedGroup: group,
      selectedItems: [first, second],
    });

    expect(screen.getByRole('heading', { name: 'Hero Group' })).toBeInTheDocument();
    expect(screen.getByLabelText('Group Opacity')).toBeInTheDocument();
    expect(screen.queryByText('2 items selected')).not.toBeInTheDocument();
  });

  it('renders group heading without subtitle for default-named groups', () => {
    const child = createRectangleItem();
    const group = createGroupNode([child]);

    const { container } = renderSelectionInspector({
      selectedGroup: group,
      selectedItems: [child],
    });

    expect(screen.getByRole('heading', { name: 'Group' })).toBeInTheDocument();
    expect(container.querySelector('.slim-item-subtitle')).toBeNull();
  });

  it('renders single rectangle heading without subtitle', () => {
    const rect = createRectangleItem();

    const { container } = renderSelectionInspector({
      selectedItem: rect,
      selectedItems: [rect],
    });

    expect(screen.getByRole('heading', { name: 'Rectangle' })).toBeInTheDocument();
    expect(container.querySelector('.slim-item-subtitle')).toBeNull();
  });

  it('renders single text heading without subtitle', () => {
    const text = createTextItem();

    const { container } = renderSelectionInspector({
      selectedItem: text,
      selectedItems: [text],
    });

    expect(screen.getByRole('heading', { name: 'Text' })).toBeInTheDocument();
    expect(container.querySelector('.slim-item-subtitle')).toBeNull();
  });

  it('renders the gradient fill widget with all controls in a single field', () => {
    const rectangleItem = createRectangleItem({
      fill: '#ff0000ff',
      secondaryFill: '#0000ffff',
      gradientEnabled: true,
    });

    renderSelectionInspector({
      selectedItem: rectangleItem,
      selectedItems: [rectangleItem],
    });

    const fillToggle = screen.getByRole('button', { name: 'Fill', expanded: true });
    const fillSection = fillToggle.closest('section')!;
    const widget = fillSection.querySelector('.gradient-fill-widget');
    expect(widget).toBeInTheDocument();

    // All controls live inside the single widget
    expect(screen.getByLabelText('Fill')).toBeInTheDocument();
    expect(screen.getByLabelText('Secondary fill')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Swap fill colors' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Toggle gradient' })).toBeInTheDocument();
  });

  it('swaps fill and secondary fill colors when the swap button is clicked', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const rectangleItem = createRectangleItem({
      fill: '#ff0000ff',
      secondaryFill: '#0000ffff',
      gradientEnabled: true,
    });

    renderSelectionInspector({
      onItemChange,
      selectedItem: rectangleItem,
      selectedItems: [rectangleItem],
    });

    await user.click(screen.getByRole('button', { name: 'Swap fill colors' }));

    expect(expectLatestChange(onItemChange, rectangleItem)).toEqual({
      fill: '#0000ffff',
      secondaryFill: '#ff0000ff',
    });
  });

  it('disables the swap and secondary fill controls while the fill is solid', () => {
    const rectangleItem = createRectangleItem({
      fill: '#ff0000ff',
      secondaryFill: '#0000ffff',
      gradientEnabled: false,
    });

    renderSelectionInspector({
      selectedItem: rectangleItem,
      selectedItems: [rectangleItem],
    });

    expect(screen.getByRole('button', { name: 'Swap fill colors' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Secondary fill' })).toBeDisabled();
    // The section heading and the main color swatch are both named Fill.
    for (const fillButton of screen.getAllByRole('button', { name: 'Fill' })) {
      expect(fillButton).toBeEnabled();
    }
    expect(screen.getByRole('button', { name: 'Toggle gradient' })).toBeEnabled();
  });

  it('keeps the swap and secondary fill controls usable for a gradient and for a mixed selection', () => {
    const gradientItem = createRectangleItem({ gradientEnabled: true });
    const solidItem = createRectangleItem({ gradientEnabled: false });

    renderSelectionInspector({
      selectedItem: gradientItem,
      selectedItems: [gradientItem],
    });

    expect(screen.getByRole('button', { name: 'Swap fill colors' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Secondary fill' })).toBeEnabled();

    act(() => {
      setInspectorSelection({
        selectedItems: [gradientItem, solidItem],});
    });

    expect(screen.getByRole('button', { name: 'Swap fill colors' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Secondary fill' })).toBeEnabled();
  });

  it('explains a property when the pointer rests on its label', () => {
    const textItem = createTextItem();

    renderSelectionInspector({
      selectedItem: textItem,
      selectedItems: [textItem],
    });

    expect(screen.getByText('Size:')).toHaveAttribute('title', 'Font size in pixels.');
    // computeGradientEndpoints: 0 runs top to bottom, 90 left to right.
    expect(screen.getByText('Gradient angle:')).toHaveAttribute(
      'title',
      expect.stringContaining('0 runs top to bottom and 90 left to right'),
    );
    expect(screen.getByText('W:')).toHaveAttribute('title', 'Width in pixels.');
  });

  it('offers Reset crop below Tint strength, disabled until the image is cropped', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const imageItem = {
      ...createImageItem({
        src: 'data:image/png;base64,abc',
        mimeType: 'image/png',
        originalWidth: 200,
        originalHeight: 100,
      }),
      width: 200,
      height: 100,
      sourceTransform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
    };
    const selectionOf = (item: typeof imageItem) => ({
      onItemChange,
      selectedItem: item,
    });

    renderSelectionInspector(selectionOf(imageItem));

    const resetButton = screen.getByRole('button', { name: 'Reset crop' });
    expect(resetButton).toBeDisabled();
    expect(
      screen.getByRole('slider', { name: 'Tint strength' }).compareDocumentPosition(resetButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Cropped to its left half.
    const croppedItem = { ...imageItem, width: 100 };
    act(() => setInspectorSelection(selectionOf(croppedItem)));
    expect(resetButton).toBeEnabled();

    await user.click(resetButton);
    expect(expectLatestChange(onItemChange, croppedItem)).toEqual({
      crop: { x: 0, y: 0, width: 200, height: 100 },
      sourceTransform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
  });

  it('opens the Polygon section from the start, with a Mirror button that flips the polygon on each click', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const polygonItem = createPolygonItem({
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 0, y: 80 },
      ],
    });

    renderSelectionInspector({
      onItemChange,
      selectedItem: polygonItem,
      selectedItems: [polygonItem],
    });

    expect(screen.getByRole('button', { name: 'Polygon' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('slider', { name: 'Curve radius' })).toBeVisible();
    expect(screen.getByText('Curve radius:')).toHaveAttribute(
      'title',
      expect.stringContaining('pixels'),
    );
    expect(screen.getByText('Mirror:')).toHaveAttribute(
      'title',
      expect.stringContaining('left to right'),
    );

    // An action, not a toggle: there is no pressed state to report.
    const mirrorButton = screen.getByRole('button', { name: 'Mirror' });
    expect(mirrorButton).not.toHaveAttribute('aria-pressed');

    await user.click(mirrorButton);
    expect(expectLatestChange(onItemChange, polygonItem)).toMatchObject({
      vertices: [
        { x: 50, y: 0 },
        { x: 0, y: 0 },
        { x: 50, y: 80 },
      ],
    });
  });

  it('swaps fill colors for text items', async () => {
    const user = userEvent.setup();
    const onItemChange = vi.fn();
    const textItem = createTextItem({
      fill: '#aabbccff',
      secondaryFill: '#ddeeffff',
      gradientEnabled: true,
    });

    renderSelectionInspector({
      onItemChange,
      selectedItem: textItem,
      selectedItems: [textItem],
    });

    await user.click(screen.getByRole('button', { name: 'Swap fill colors' }));

    expect(expectLatestChange(onItemChange, textItem)).toEqual({
      fill: '#ddeeffff',
      secondaryFill: '#aabbccff',
    });
  });

  it('keeps multi-selection controls when multiple nodes are selected, even if the primary node is a group', () => {
    const first = createRectangleItem({ opacity: 0.5 });
    const second = createRectangleItem({ opacity: 0.7 });
    const group = createGroupNode([first], 'Hero Group');

    renderSelectionInspector({
      selectedGroup: group,
      selectedItems: [first, second],
    });

    expect(screen.getByText('2 items selected')).toBeInTheDocument();
    expect(screen.queryByLabelText('Group Opacity')).not.toBeInTheDocument();
  });

  describe('selection lock button', () => {
    it('locks an unlocked item from the item header', async () => {
      const user = userEvent.setup();
      const onSelectionLockedChange = vi.fn();
      const item = createRectangleItem();

      renderSelectionInspector({
        onSelectionLockedChange,
        selectedItem: item,
        selectedItems: [item],
      });

      const button = screen.getByRole('button', { name: 'Lock selection' });
      expect(button).toHaveAttribute('aria-pressed', 'false');
      expect(button.closest('.slim-item-header')).not.toBeNull();

      await user.click(button);

      expect(onSelectionLockedChange).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('unlocks a locked group from the group header', async () => {
      const user = userEvent.setup();
      const onSelectionLockedChange = vi.fn();
      const child = createRectangleItem();
      const group = { ...createGroupNode([child], 'Hero Group'), locked: true };

      renderSelectionInspector({
        onSelectionLockedChange,
        selectedGroup: group,
        selectedItems: [child],
      });

      const button = screen.getByRole('button', { name: 'Unlock selection' });
      expect(button).toHaveAttribute('aria-pressed', 'true');

      await user.click(button);

      expect(onSelectionLockedChange).toHaveBeenCalledExactlyOnceWith(false);
    });

    it('shows a partly locked multi-selection as mixed and locks it on click', async () => {
      const user = userEvent.setup();
      const onSelectionLockedChange = vi.fn();
      const first = createRectangleItem({ locked: true });
      const second = createRectangleItem();

      renderSelectionInspector({
        onSelectionLockedChange,
        selectedItem: first,
        selectedItems: [first, second],
      });

      const button = screen.getByRole('button', { name: 'Lock selection' });
      expect(button).toHaveAttribute('aria-pressed', 'mixed');
      expect(button).toHaveAttribute('title', 'Partly locked: click to lock everything');

      await user.click(button);

      expect(onSelectionLockedChange).toHaveBeenCalledExactlyOnceWith(true);
    });

    it('is absent with nothing selected', () => {
      renderSelectionInspector({
        onSelectionLockedChange: vi.fn(),
        selectedItems: [],
      });

      expect(screen.queryByRole('button', { name: /lock selection/i })).not.toBeInTheDocument();
    });
  });
});
