import { describe, expect, it } from 'vitest';

import {
  createEllipseItem,
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import { normalizeCanvasItem } from '../../document/documentNormalizer';
import type { CanvasItem } from '../../document/documentTypes';
import { MAX_GENERATOR_COUNT } from '../../generators/generatorLimits';
import { rotateVector } from '../../rendering/interactionGeometry';

import {
  buildInspectorEnvironment,
  buildSelectionInspectorSections,
  type DimensionAction,
  type NumberFieldDescriptor,
} from './selectionInspectorModel';

describe('selectionInspectorModel', () => {
  it('intersects fields by exact section, property, and type across selections', () => {
    const rectangle = createRectangleItem({ fill: '#ff0000' });
    const text = createTextItem({ fill: '#00ff00' });
    const line = createLineItem();

    const environment = buildInspectorEnvironment([], []);
    const rectangleAndTextSections = buildSelectionInspectorSections(
      [rectangle, text],
      environment
    );
    const rectangleAndLineSections = buildSelectionInspectorSections(
      [rectangle, line],
      environment
    );

    expect(
      rectangleAndTextSections.flatMap((section) =>
        section.fields.map((field) => `${section.key}:${field.descriptor.propertyKey}`)
      )
    ).toEqual(
      expect.arrayContaining([
        'fill:gradientFill',
        'geometry:rotation',
        'geometry:x',
        'shadow:color',
      ])
    );
    expect(
      rectangleAndLineSections.flatMap((section) =>
        section.fields.map((field) => `${section.key}:${field.descriptor.propertyKey}`)
      )
    ).not.toContain('geometry:x');
    expect(
      rectangleAndLineSections.flatMap((section) =>
        section.fields.map((field) => `${section.key}:${field.descriptor.propertyKey}`)
      )
    ).toContain('stroke:stroke');
  });

  it('marks mixed state and keeps per-item nested patch builders explicit', () => {
    const first = createRectangleItem({
      fill: '#ff0000',
      secondaryFill: '#abcdef',
      shadow: {
        color: '#111111',
        blur: 4,
        offsetX: 2,
        offsetY: 3,
        opacity: 0.2,
      },
    });
    const second = createRectangleItem({
      fill: '#00ff00',
      secondaryFill: '#abcdef',
      shadow: {
        color: '#222222',
        blur: 7,
        offsetX: 8,
        offsetY: 9,
        opacity: 0.6,
      },
    });
    const environment = buildInspectorEnvironment([], []);
    const sections = buildSelectionInspectorSections([first, second], environment);
    const gradientFillField = sections
      .find((section) => section.key === 'fill')
      ?.fields.find((field) => field.descriptor.propertyKey === 'gradientFill');
    const shadowBlurField = sections
      .find((section) => section.key === 'shadow')
      ?.fields.find((field) => field.descriptor.propertyKey === 'blur');

    expect(gradientFillField?.state.isMixed).toBe(true);
    expect(gradientFillField?.state.value).toBeNull();
    expect(gradientFillField?.selectorStates.secondaryFill?.isMixed).toBe(false);
    expect(gradientFillField?.selectorStates.secondaryFill?.value).toBe(first.secondaryFill);
    expect(gradientFillField?.selectorStates.gradientEnabled?.isMixed).toBe(false);
    expect(gradientFillField?.selectorStates.gradientEnabled?.value).toBe(false);
    expect(shadowBlurField?.state.isMixed).toBe(true);
    expect(
      shadowBlurField?.descriptor.buildChange(
        { item: second },
        12 as never
      )
    ).toEqual({
      shadow: {
        ...second.shadow,
        blur: 12,
      },
    });
  });

  it('dimensions buildChange computes correct patches for all DimensionAction kinds', () => {
    const environment = buildInspectorEnvironment([], []);
    const rect400x200 = createRectangleItem({ x: 0, y: 0, width: 400, height: 200 });
    const sections = buildSelectionInspectorSections([rect400x200], environment);
    const dimensionsField = sections
      .find((s) => s.key === 'geometry')
      ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');

    if (!dimensionsField) throw new Error('dimensions field not found');
    // A typed size follows the item's own chain lock, `lockAspectRatio`.
    const bc = (action: DimensionAction, locked = false) =>
      dimensionsField.descriptor.buildChange(
        { item: { ...rect400x200, lockAspectRatio: locked } },
        action as never
      );

    // Unlocked absolute
    // A typed size goes into the box and puts that axis' scale back to 1.
    expect(bc({ kind: 'absWidth', value: 300 })).toEqual({ width: 300, scaleX: 1 });
    expect(bc({ kind: 'absHeight', value: 100 })).toEqual({ height: 100, scaleY: 1 });

    // Locked absolute (400×200 → ratio 2)
    const halved = { width: 200, height: 100, scaleX: 1, scaleY: 1 };
    expect(bc({ kind: 'absWidth', value: 200 }, true)).toEqual(halved);
    expect(bc({ kind: 'absHeight', value: 100 }, true)).toEqual(halved);

    // Unlocked percentage
    expect(bc({ kind: 'pctWidth', value: 50 })).toEqual({ scaleX: 0.5 });
    expect(bc({ kind: 'pctHeight', value: 50 })).toEqual({ scaleY: 0.5 });

    // Locked percentage
    expect(bc({ kind: 'pctWidth', value: 50 }, true)).toEqual({ scaleX: 0.5, scaleY: 0.5 });
    expect(bc({ kind: 'pctHeight', value: 50 }, true)).toEqual({ scaleX: 0.5, scaleY: 0.5 });

    // Lock toggle
    const unlockedRect = createRectangleItem({ lockAspectRatio: false });
    const sectionsUnlocked = buildSelectionInspectorSections([unlockedRect], environment);
    const dimUnlocked = sectionsUnlocked
      .find((s) => s.key === 'geometry')
      ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
    expect(
      dimUnlocked?.descriptor.buildChange({ item: unlockedRect }, { kind: 'setLock', value: true } as never)
    ).toEqual({ lockAspectRatio: true });

    const lockedRect = createRectangleItem({ lockAspectRatio: true });
    const sectionsLocked = buildSelectionInspectorSections([lockedRect], environment);
    const dimLocked = sectionsLocked
      .find((s) => s.key === 'geometry')
      ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
    expect(
      dimLocked?.descriptor.buildChange({ item: lockedRect }, { kind: 'setLock', value: false } as never)
    ).toEqual({ lockAspectRatio: false });

    // Reset original — image
    const image = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      width: 400,
      height: 300,
      originalWidth: 800,
      originalHeight: 600,
    });
    const imageSections = buildSelectionInspectorSections([image], environment);
    const dimImage = imageSections
      .find((s) => s.key === 'geometry')
      ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
    expect(
      dimImage?.descriptor.buildChange({ item: image }, { kind: 'resetOriginal' } as never)
    ).toEqual({
      width: 800,
      height: 600,
      scaleX: 1,
      scaleY: 1,
      sourceTransform: { x: 0, y: 0, width: 800, height: 600, rotation: 0 },
    });

    // Reset original — rectangle (no-op)
    expect(bc({ kind: 'resetOriginal' })).toEqual({});

    // Image dimension actions scale sourceTransform. An image's lock is its
    // "Preserve aspect ratio" setting (see the describes below).
    const bcImg = (action: DimensionAction, locked = false) =>
      dimImage?.descriptor.buildChange(
        { item: { ...image, preserveAspectRatio: locked } },
        action as never
      );

    // absWidth unlocked — scales sourceTransform.width proportionally, normalizes scaleX to 1
    expect(bcImg({ kind: 'absWidth', value: 200 })).toEqual({
      width: 200,
      scaleX: 1,
      sourceTransform: { x: 0, y: 0, width: 200, height: 300, rotation: 0 },
    });

    // absWidth locked — uniform scale on both axes
    expect(bcImg({ kind: 'absWidth', value: 200 }, true)).toEqual({
      width: 200,
      height: 150,
      scaleX: 1,
      scaleY: 1,
      sourceTransform: { x: 0, y: 0, width: 200, height: 150, rotation: 0 },
    });

    // absHeight unlocked
    expect(bcImg({ kind: 'absHeight', value: 150 })).toEqual({
      height: 150,
      scaleY: 1,
      sourceTransform: { x: 0, y: 0, width: 400, height: 150, rotation: 0 },
    });

    // absHeight locked — uniform scale
    expect(bcImg({ kind: 'absHeight', value: 150 }, true)).toEqual({
      width: 200,
      height: 150,
      scaleX: 1,
      scaleY: 1,
      sourceTransform: { x: 0, y: 0, width: 200, height: 150, rotation: 0 },
    });

    // pctWidth unlocked — scales sourceTransform proportionally
    expect(bcImg({ kind: 'pctWidth', value: 50 })).toEqual({
      scaleX: 0.5,
      sourceTransform: { x: 0, y: 0, width: 200, height: 300, rotation: 0 },
    });

    // pctWidth locked — both axes
    expect(bcImg({ kind: 'pctWidth', value: 50 }, true)).toEqual({
      scaleX: 0.5,
      scaleY: 0.5,
      sourceTransform: { x: 0, y: 0, width: 200, height: 150, rotation: 0 },
    });

    // pctHeight unlocked
    expect(bcImg({ kind: 'pctHeight', value: 50 })).toEqual({
      scaleY: 0.5,
      sourceTransform: { x: 0, y: 0, width: 400, height: 150, rotation: 0 },
    });

    // pctHeight locked
    expect(bcImg({ kind: 'pctHeight', value: 50 }, true)).toEqual({
      scaleX: 0.5,
      scaleY: 0.5,
      sourceTransform: { x: 0, y: 0, width: 200, height: 150, rotation: 0 },
    });
  });

  describe('typed size of an image whose "Preserve aspect ratio" box is ticked', () => {
    // `lockAspectRatio` is false in every case here (the default), so only
    // the checkbox can be what keeps the proportions.
    const environment = buildInspectorEnvironment([], []);
    const typedSize = (preserveAspectRatio: boolean, action: DimensionAction) => {
      const image = {
        ...createImageItem({
          src: 'data:image/png;base64,abc',
          mimeType: 'image/png',
          width: 400,
          height: 300,
          originalWidth: 800,
          originalHeight: 600,
        }),
        preserveAspectRatio,
      };
      const field = buildSelectionInspectorSections([image], environment)
        .find((s) => s.key === 'geometry')
        ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
      if (!field) throw new Error('dimensions field not found');
      const patch = field.descriptor.buildChange({ item: image }, action as never);
      const after = { ...image, ...patch };
      return { width: after.width * after.scaleX, height: after.height * after.scaleY };
    };

    it.each([
      ['W', { kind: 'absWidth', value: 200 }, { width: 200, height: 150 }],
      ['H', { kind: 'absHeight', value: 150 }, { width: 200, height: 150 }],
      ['Width %', { kind: 'pctWidth', value: 50 }, { width: 200, height: 150 }],
      ['Height %', { kind: 'pctHeight', value: 50 }, { width: 200, height: 150 }],
    ] as const)('typing %s keeps the proportions', (_box, action, expected) => {
      expect(typedSize(true, action)).toEqual(expected);
    });

    it('typing W changes only the width when the box is not ticked', () => {
      expect(typedSize(false, { kind: 'absWidth', value: 200 })).toEqual({
        width: 200,
        height: 300,
      });
    });
  });

  describe('typed size with several items selected', () => {
    // Each item follows its own lock. (The widget once sent the first item's
    // lock for all of them: see also SelectionInspector.test.tsx.)
    const environment = buildInspectorEnvironment([], []);
    const tickedImage = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      width: 400,
      height: 300,
      originalWidth: 800,
      originalHeight: 600,
    });
    const unlockedRect = createRectangleItem({ width: 200, height: 100, lockAspectRatio: false });
    const lockedRect = createRectangleItem({ width: 200, height: 100, lockAspectRatio: true });
    const typeWidth = (selection: CanvasItem[], item: CanvasItem) => {
      const field = buildSelectionInspectorSections(selection, environment)
        .find((s) => s.key === 'geometry')
        ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
      if (!field) throw new Error('dimensions field not found');
      return field.descriptor.buildChange({ item }, { kind: 'absWidth', value: 800 } as never);
    };

    it('a ticked image selected first does not lock an unlocked rectangle', () => {
      const selection = [tickedImage, unlockedRect];
      expect(typeWidth(selection, unlockedRect)).toEqual({ width: 800, scaleX: 1 });
      expect(typeWidth(selection, tickedImage)).toMatchObject({ width: 800, height: 600 });
    });

    it('an unlocked rectangle selected first does not unlock a ticked image or a locked rectangle', () => {
      const selection = [unlockedRect, tickedImage, lockedRect];
      expect(typeWidth(selection, unlockedRect)).toEqual({ width: 800, scaleX: 1 });
      expect(typeWidth(selection, tickedImage)).toMatchObject({ width: 800, height: 600 });
      expect(typeWidth(selection, lockedRect)).toEqual({
        width: 800,
        height: 400,
        scaleX: 1,
        scaleY: 1,
      });
    });
  });

  describe('the chain lock of an image is its "Preserve aspect ratio" setting', () => {
    const environment = buildInspectorEnvironment([], []);
    const dimensionsOf = (preserveAspectRatio: boolean, lockAspectRatio: boolean) => {
      const image = {
        ...createImageItem({
          src: 'data:image/png;base64,abc',
          mimeType: 'image/png',
          originalWidth: 800,
          originalHeight: 600,
        }),
        preserveAspectRatio,
        lockAspectRatio,
      };
      const field = buildSelectionInspectorSections([image], environment)
        .find((s) => s.key === 'geometry')
        ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
      if (!field || field.descriptor.controlKind !== 'custom') throw new Error('dimensions field not found');
      return { field, image };
    };

    it('shows locked for a ticked image and unlocked for an unticked one, whatever lockAspectRatio holds', () => {
      expect(dimensionsOf(true, false).field.selectorStates.lockAspectRatio.value).toBe(true);
      expect(dimensionsOf(false, true).field.selectorStates.lockAspectRatio.value).toBe(false);
    });

    it('toggles preserveAspectRatio, not lockAspectRatio', () => {
      const { field, image } = dimensionsOf(true, false);
      expect(
        field.descriptor.buildChange({ item: image }, { kind: 'setLock', value: false } as never)
      ).toEqual({ preserveAspectRatio: false });
      expect(
        field.descriptor.buildChange({ item: image }, { kind: 'setLock', value: true } as never)
      ).toEqual({ preserveAspectRatio: true });
    });

    it('shows mixed for a ticked image selected with an unlocked rectangle', () => {
      const { image } = dimensionsOf(true, false);
      const rect = createRectangleItem({ lockAspectRatio: false });
      const field = buildSelectionInspectorSections([image, rect], environment)
        .find((s) => s.key === 'geometry')
        ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
      if (!field || field.descriptor.controlKind !== 'custom') throw new Error('dimensions field not found');
      expect(field.selectorStates.lockAspectRatio.isMixed).toBe(true);
    });
  });

  it('shows W and H as the drawn size and sizes a scaled item by it', () => {
    const environment = buildInspectorEnvironment([], []);
    const scaled = createRectangleItem({ x: 0, y: 0, width: 400, height: 200, scaleX: 0.5, scaleY: 2 });
    const field = buildSelectionInspectorSections([scaled], environment)
      .find((s) => s.key === 'geometry')
      ?.fields.find((f) => f.descriptor.propertyKey === 'dimensions');
    if (!field || field.descriptor.controlKind !== 'custom') throw new Error('dimensions field not found');

    // Drawn 200 by 400.
    expect(field.state.value).toBe(200);
    expect(field.selectorStates.height.value).toBe(400);

    const bc = (action: DimensionAction, locked = false) =>
      field.descriptor.buildChange({ item: { ...scaled, lockAspectRatio: locked } }, action as never);
    expect(bc({ kind: 'absWidth', value: 300 })).toEqual({ width: 300, scaleX: 1 });
    // Locked: the other side follows in drawn units, 300 / 200 * 400.
    expect(bc({ kind: 'absWidth', value: 300 }, true)).toEqual({
      width: 300,
      height: 600,
      scaleX: 1,
      scaleY: 1,
    });
    expect(bc({ kind: 'absHeight', value: 100 }, true)).toEqual({
      width: 50,
      height: 100,
      scaleX: 1,
      scaleY: 1,
    });
  });

  it('filters unsupported mismatched descriptors and resolves select options', () => {
    const text = createTextItem({ fontFamily: 'Verdana' });
    const environment = buildInspectorEnvironment(
      [
        {
          family: 'Alpha Sans',
          sourceName: 'AlphaSans.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
      []
    );
    const sections = buildSelectionInspectorSections([text], environment);
    const fontField = sections
      .find((section) => section.key === 'text')
      ?.fields.find((field) => field.descriptor.propertyKey === 'fontFamily');

    expect(fontField?.options.map((option) => option.label)).toEqual(
      expect.arrayContaining(['Alpha Sans', 'Arial', 'Verdana'])
    );
  });

  it('includes Sides field for ngon items and omits it for mixed ngon+rectangle selection', () => {
    const ngon = createNgonItem({ sides: 8 });
    const rectangle = createRectangleItem();
    const environment = buildInspectorEnvironment([], []);

    const ngonSections = buildSelectionInspectorSections([ngon], environment);
    const ngonFieldKeys = ngonSections.flatMap((section) =>
      section.fields.map((field) => `${section.key}:${field.descriptor.propertyKey}`)
    );
    expect(ngonFieldKeys).toContain('ngon:sides');
    expect(ngonFieldKeys).not.toContain('geometry:sides');
    expect(ngonFieldKeys).toContain('fill:gradientFill');
    expect(ngonFieldKeys).toContain('stroke:stroke');
    expect(ngonFieldKeys).not.toContain('geometry:cornerRadius');

    const mixedSections = buildSelectionInspectorSections([ngon, rectangle], environment);
    const mixedFieldKeys = mixedSections.flatMap((section) =>
      section.fields.map((field) => `${section.key}:${field.descriptor.propertyKey}`)
    );
    expect(mixedFieldKeys).not.toContain('ngon:sides');
    expect(mixedFieldKeys).not.toContain('geometry:cornerRadius');
    expect(mixedFieldKeys).toContain('stroke:stroke');
  });

  it('keeps a typed side count past the slider, and the document makes it whole and at least 3', () => {
    const ngon = createNgonItem({ sides: 8 });
    const sidesField = buildSelectionInspectorSections([ngon], buildInspectorEnvironment([], []))
      .flatMap((section) => section.fields)
      .find((field) => field.descriptor.propertyKey === 'sides');
    const sidesAfter = (typed: number) =>
      normalizeCanvasItem({ ...ngon, ...sidesField?.descriptor.buildChange({ item: ngon }, typed as never) } as CanvasItem);

    expect(sidesField?.descriptor).toMatchObject({ max: 12, min: 3, textMax: Infinity });
    expect(sidesAfter(40)).toMatchObject({ sides: 40 });
    expect(sidesAfter(4.7)).toMatchObject({ sides: 4 });
    expect(sidesAfter(1)).toMatchObject({ sides: 3 });
  });

  it('gives Sides a section of its own, placed right after Stroke', () => {
    const sections = buildSelectionInspectorSections(
      [createNgonItem({ sides: 8 })],
      buildInspectorEnvironment([], []),
    );
    const sectionKeys = sections.map((section) => section.key);
    const ngonSection = sections.find((section) => section.key === 'ngon');

    expect(sectionKeys.indexOf('ngon')).toBe(sectionKeys.indexOf('stroke') + 1);
    expect(ngonSection?.label).toBe('N-gon');
    expect(ngonSection?.fields.map((field) => field.descriptor.label)).toEqual(['Sides']);
  });

  it('orders the Image and Shadow fields as the panel shows them', () => {
    const sections = buildSelectionInspectorSections(
      [createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 160,
        originalHeight: 90,
      })],
      buildInspectorEnvironment([], []),
    );
    const labelsOf = (key: string) =>
      sections.find((section) => section.key === key)?.fields.map((field) => field.descriptor.label);

    expect(labelsOf('image')).toEqual([
      'Mirror',
      'Preserve aspect ratio',
      'Brightness',
      'Contrast',
      'Opacity',
      'Tint color',
      'Tint strength',
      'Reset crop',
    ]);
    expect(labelsOf('shadow')).toEqual(['Opacity', 'Color', 'Blur Radius', 'Offset X', 'Offset Y']);
  });

  describe('Reset crop', () => {
    const createImage = () => ({
      ...createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 160,
        originalHeight: 90,
      }),
      width: 160,
      height: 90,
      sourceTransform: { x: 0, y: 0, width: 160, height: 90, rotation: 0 },
    });
    const resetCropField = (items: ReturnType<typeof createImage>[]) =>
      buildSelectionInspectorSections(items, buildInspectorEnvironment([], []))
        .flatMap((section) => section.fields)
        .find((field) => field.descriptor.propertyKey === 'resetCrop');

    it('is disabled while the image fills its box exactly', () => {
      expect(resetCropField([createImage()])?.disabled).toBe(true);
      // Resizing leaves rounding dust behind, which is not a crop.
      const resized = createImage();
      resized.sourceTransform = { x: 0.004, y: -0.004, width: 160.004, height: 90, rotation: 0 };
      expect(resetCropField([resized])?.disabled).toBe(true);
    });

    it('squeezes the whole image into the box it was cropped to, leaving the box where it is', () => {
      // Cropped from the right to half the width: only the left half shows.
      const cropped = {
        ...createImage(),
        x: 40,
        y: 30,
        width: 80,
        rotation: 15,
        crop: { x: 0, y: 0, width: 80, height: 90 },
      };
      const field = resetCropField([cropped]);

      expect(field?.disabled).toBe(false);
      expect(field?.descriptor.buildChange({ item: cropped }, true as never)).toEqual({
        crop: { x: 0, y: 0, width: 160, height: 90 },
        sourceTransform: { x: 0, y: 0, width: 80, height: 90, rotation: 0 },
      });
      const reset = {
        ...cropped,
        sourceTransform: { x: 0, y: 0, width: 80, height: 90, rotation: 0 },
      };
      expect(resetCropField([reset])?.disabled).toBe(true);
    });

    it('counts a picture moved, zoomed or shrunk inside its box as cropped', () => {
      const panned = createImage();
      panned.sourceTransform = { ...panned.sourceTransform, x: -20 };
      const zoomed = createImage();
      zoomed.sourceTransform = { x: -80, y: -45, width: 320, height: 180, rotation: 0 };
      // Smaller than the box: nothing is cut off, but the box has empty space.
      const shrunk = createImage();
      shrunk.sourceTransform = { x: 40, y: 0, width: 80, height: 90, rotation: 0 };

      for (const item of [panned, zoomed, shrunk]) {
        const field = resetCropField([item]);
        expect(field?.disabled).toBe(false);
        expect(field?.descriptor.buildChange({ item }, true as never)).toEqual({
          crop: { x: 0, y: 0, width: 160, height: 90 },
          sourceTransform: { x: 0, y: 0, width: 160, height: 90, rotation: 0 },
        });
      }
    });

    it('fills the box as drawn when the image is scaled by percentage', () => {
      const scaled = { ...createImage(), scaleX: 0.5, scaleY: 2 };
      scaled.sourceTransform = { x: -10, y: 0, width: 100, height: 180, rotation: 0 };

      expect(resetCropField([scaled])?.descriptor.buildChange({ item: scaled }, true as never)).toEqual({
        crop: { x: 0, y: 0, width: 160, height: 90 },
        sourceTransform: { x: 0, y: 0, width: 80, height: 180, rotation: 0 },
      });
    });

    it('with several images selected, is enabled if any is cropped and leaves the others alone', () => {
      const uncropped = createImage();
      const cropped = { ...createImage(), width: 80 };
      const field = resetCropField([uncropped, cropped]);

      expect(field?.disabled).toBe(false);
      expect(field?.descriptor.buildChange({ item: uncropped }, true as never)).toEqual({});
    });
  });

  it('gives every property a tooltip, for every kind of item', () => {
    const environment = buildInspectorEnvironment([], []);
    const generators = [
      'bands', 'burst', 'zigzags', 'flatGrid', 'perspectiveGrid', 'scanlines', 'noise', 'vignette', 'shapes',
    ].map((type) => createGeneratorItem(type, 1024, 1024));
    const items = [
      createTextItem(),
      createRectangleItem(),
      createEllipseItem(),
      createNgonItem(),
      createLineItem(),
      createPolygonItem(),
      createImageItem({
        src: 'data:image/png;base64,AAA',
        mimeType: 'image/png',
        originalWidth: 160,
        originalHeight: 90,
      }),
      ...generators,
    ];

    for (const item of items) {
      const fields = buildSelectionInspectorSections([item], environment).flatMap(
        (section) => section.fields,
      );
      // Fill and Dimensions are widgets with no label of their own; their
      // controls carry the tooltips instead.
      const missing = fields
        .filter((field) => !['gradientFill', 'dimensions'].includes(field.descriptor.propertyKey))
        .filter((field) => !field.descriptor.tooltip)
        .map((field) => `${item.kind}: ${field.descriptor.label}`);
      expect(missing).toEqual([]);
    }
  });

  it('sizes the Burst Rays offset sliders to three quarters of the canvas either way', () => {
    const burst = createGeneratorItem('burst', 2048, 1024);
    const sections = buildSelectionInspectorSections(
      [burst],
      buildInspectorEnvironment([], [], { width: 2048, height: 1024 }),
    );
    const find = (propertyKey: string) =>
      sections
        .find((section) => section.key === 'generator')
        ?.fields.find((field) => field.descriptor.propertyKey === propertyKey)?.descriptor;

    expect(find('gen_offsetX')).toMatchObject({ min: -1536, max: 1536 });
    expect(find('gen_offsetY')).toMatchObject({ min: -768, max: 768 });
  });

  it('follows the canvas size, not the size of the layer box, for the Burst Rays offsets', () => {
    const burst = { ...createGeneratorItem('burst', 400, 300), width: 400, height: 300 };
    const sections = buildSelectionInspectorSections(
      [burst],
      buildInspectorEnvironment([], [], { width: 1000, height: 500 }),
    );
    const offsetX = sections
      .find((section) => section.key === 'generator')
      ?.fields.find((field) => field.descriptor.propertyKey === 'gen_offsetX')?.descriptor;

    expect(offsetX).toMatchObject({ min: -750, max: 750 });
  });

  it('limits the Flat Grid offset sliders to one grid spacing', () => {
    const grid = createGeneratorItem('flatGrid', 1024, 1024);
    grid.generatorParams = { ...grid.generatorParams, gridSpacingX: 10, gridSpacingY: 25 } as typeof grid.generatorParams;
    const sections = buildSelectionInspectorSections([grid], buildInspectorEnvironment([], []));
    const find = (propertyKey: string) =>
      sections
        .find((section) => section.key === 'generator')
        ?.fields.find((field) => field.descriptor.propertyKey === propertyKey)?.descriptor;

    expect(find('gen_offsetX')).toMatchObject({ min: 0, max: 10, textMin: -Infinity, textMax: Infinity });
    expect(find('gen_offsetY')).toMatchObject({ min: 0, max: 25 });
  });

  it('produces generator section descriptors with correct textMin/textMax bounds', () => {
    const generator = createGeneratorItem('bands', 1024, 1024);

    const environment = buildInspectorEnvironment([], []);
    const sections = buildSelectionInspectorSections([generator], environment);
    const generatorSection = sections.find((s) => s.key === 'generator');
    expect(generatorSection).toBeDefined();

    function findField(propertyKey: string) {
      return generatorSection?.fields.find(
        (f) => f.descriptor.propertyKey === propertyKey,
      )?.descriptor as NumberFieldDescriptor | undefined;
    }

    // stripeCount: slider 2-64, text allows 1 to MAX_GENERATOR_COUNT
    const countField = findField('gen_stripeCount');
    expect(countField?.min).toBe(2);
    expect(countField?.max).toBe(64);
    expect(countField?.textMin).toBe(1);
    expect(countField?.textMax).toBe(MAX_GENERATOR_COUNT);

    // stripeGlow: slider 0-1, text allows 0-1
    const glowField = findField('gen_stripeGlow');
    expect(glowField?.min).toBe(0);
    expect(glowField?.max).toBe(1);
    expect(glowField?.textMin).toBe(0);
    expect(glowField?.textMax).toBe(1);

    // stripeAngle: slider -90 to 90, text allows -Inf to +Inf
    const angleField = findField('gen_stripeAngle');
    expect(angleField?.min).toBe(-90);
    expect(angleField?.max).toBe(90);
    expect(angleField?.textMin).toBe(-Infinity);
    expect(angleField?.textMax).toBe(Infinity);
  });

  it('surfaces the requested generator slider bounds and text input step metadata', () => {
    const environment = buildInspectorEnvironment([], []);

    function findNumberField(
      generatorType: Parameters<typeof createGeneratorItem>[0],
      propertyKey: string,
    ): NumberFieldDescriptor | undefined {
      const generator = createGeneratorItem(generatorType, 1024, 1024);
      const sections = buildSelectionInspectorSections([generator], environment);
      return sections
        .find((section) => section.key === 'generator')
        ?.fields.find((field) => field.descriptor.propertyKey === propertyKey)
        ?.descriptor as NumberFieldDescriptor | undefined;
    }

    const textSections = buildSelectionInspectorSections([createTextItem()], environment);
    const textSizeField = textSections
      .find((section) => section.key === 'text')
      ?.fields.find((field) => field.descriptor.propertyKey === 'fontSize')
      ?.descriptor as NumberFieldDescriptor | undefined;

    expect(findNumberField('bands', 'gen_stripeSpacingJitter')).toMatchObject({
      min: 0,
      max: 5,
      textMin: 0,
      textMax: Infinity,
    });
    expect(findNumberField('bands', 'gen_stripeSkew')).toMatchObject({
      min: 0,
      max: 3,
      textMin: 0,
      textMax: Infinity,
    });
    expect(findNumberField('burst', 'gen_burstRays')).toMatchObject({
      min: 1,
      max: 48,
      textMin: 1,
      textMax: MAX_GENERATOR_COUNT,
    });
    expect(findNumberField('burst', 'gen_offsetX')).toMatchObject({
      min: -768,
      max: 768,
      textMin: -Infinity,
      textMax: Infinity,
    });
    expect(findNumberField('burst', 'gen_offsetY')).toMatchObject({
      min: -768,
      max: 768,
      textMin: -Infinity,
      textMax: Infinity,
    });
    expect(findNumberField('zigzags', 'gen_count')).toMatchObject({
      min: 1,
      max: 48,
      textMin: 1,
      textMax: MAX_GENERATOR_COUNT,
    });
    expect(findNumberField('zigzags', 'gen_thickness')).toMatchObject({
      min: 1,
      max: 64,
      textMin: 1,
      textMax: Infinity,
    });
    expect(findNumberField('flatGrid', 'gen_thickness')).toMatchObject({
      min: 1,
      max: 64,
      textMin: 1,
      textMax: Infinity,
    });
    expect(findNumberField('noise', 'gen_intensity')).toMatchObject({
      min: 0,
      max: 1,
      textMin: 0,
      textMax: 1,
    });
    expect(findNumberField('shapes', 'gen_count')).toMatchObject({
      min: 1,
      max: 256,
      textMin: 1,
      textMax: MAX_GENERATOR_COUNT,
    });
    expect(findNumberField('shapes', 'gen_shapeMinSize')).toMatchObject({
      min: 1,
      max: 384,
      textMin: 1,
      textMax: Infinity,
    });
    expect(findNumberField('shapes', 'gen_shapeMaxSize')).toMatchObject({
      min: 1,
      max: 384,
      textMin: 1,
      textMax: Infinity,
    });
    expect(findNumberField('shapes', 'gen_rotation')).toMatchObject({
      min: 0,
      max: 1,
      textMin: 0,
      textMax: 1,
    });
    expect(textSizeField?.step).toBe(1);
  });

  it('generator buildChange produces correct generatorParams patch', () => {
    const generator = createGeneratorItem('bands', 1024, 1024);
    const environment = buildInspectorEnvironment([], []);
    const sections = buildSelectionInspectorSections([generator], environment);
    const generatorSection = sections.find((s) => s.key === 'generator');
    const countField = generatorSection?.fields.find(
      (f) => f.descriptor.propertyKey === 'gen_stripeCount',
    );

    expect(countField).toBeDefined();
    const patch = countField!.descriptor.buildChange({ item: generator }, 100 as never);
    expect(patch).toEqual({
      generatorParams: { ...generator.generatorParams, stripeCount: 100 },
    });
  });

  it('rotation buildChange preserves the visual center', () => {
    const item = createRectangleItem({ x: 200, y: 120, width: 240, height: 120 });
    const originalCenter = { x: 200 + 120, y: 120 + 60 };
    const environment = buildInspectorEnvironment([], []);
    const sections = buildSelectionInspectorSections([item], environment);
    const rotationField = sections
      .find((s) => s.key === 'geometry')
      ?.fields.find((f) => f.descriptor.propertyKey === 'rotation');

    expect(rotationField).toBeDefined();

    const change = rotationField!.descriptor.buildChange({ item }, 90 as never);
    const newX = (change as { x: number }).x;
    const newY = (change as { y: number }).y;
    const half = rotateVector({ x: 120, y: 60 }, 90);

    expect(newX + half.x).toBeCloseTo(originalCenter.x, 0);
    expect(newY + half.y).toBeCloseTo(originalCenter.y, 0);
    expect((change as { rotation: number }).rotation).toBe(90);
  });

  it('produces scanlines descriptors with color, opacity, height, and gap-size spacing bounds', () => {
    const generator = createGeneratorItem('scanlines', 1024, 1024);
    const environment = buildInspectorEnvironment([], []);
    const sections = buildSelectionInspectorSections([generator], environment);
    const generatorSection = sections.find((section) => section.key === 'generator');

    expect(generatorSection?.fields.map((field) => field.descriptor.propertyKey)).toEqual(
      expect.arrayContaining([
        'gen_scanlineColor',
        'gen_scanlineHeight',
        'gen_scanlineSpacing',
      ]),
    );
    expect(generatorSection?.fields.map((field) => field.descriptor.label).slice(0, 2)).toEqual([
      'Scanline Color',
      'Opacity',
    ]);

    const heightField = generatorSection?.fields.find(
      (field) => field.descriptor.propertyKey === 'gen_scanlineHeight',
    )?.descriptor as NumberFieldDescriptor | undefined;
    expect(heightField?.label).toBe('Height');
    expect(heightField?.min).toBe(1);
    expect(heightField?.max).toBe(20);
    expect(heightField?.textMin).toBe(1);
    expect(heightField?.textMax).toBe(Infinity);

    const spacingField = generatorSection?.fields.find(
      (field) => field.descriptor.propertyKey === 'gen_scanlineSpacing',
    )?.descriptor as NumberFieldDescriptor | undefined;
    expect(spacingField?.label).toBe('Spacing');
    expect(spacingField?.min).toBe(1);
    expect(spacingField?.max).toBe(20);
    expect(spacingField?.textMin).toBe(0);
    expect(spacingField?.textMax).toBe(Infinity);
  });
});

describe('polygon descriptors', () => {
  const environment = buildInspectorEnvironment([], []);

  function fieldKeys(item: ReturnType<typeof createPolygonItem>) {
    return buildSelectionInspectorSections([item], environment).flatMap((section) =>
      section.fields.map((field) => field.descriptor.propertyKey)
    );
  }

  it('shows a Curve radius field, and no Closed checkbox, for a polygon', () => {
    const keys = fieldKeys(createPolygonItem());
    expect(keys).not.toContain('closed');
    expect(keys).toContain('curveRadius');
    expect(keys).toContain('stroke');
    expect(keys).toContain('strokeWidth');
  });

  it('offers the gradient fill to a polygon but not to a line', () => {
    expect(fieldKeys(createPolygonItem())).toContain('gradientFill');
    expect(fieldKeys(createPolygonItem({ closed: false }))).not.toContain('gradientFill');
  });

  it('maps the Curve radius slider onto the model field', () => {
    const polygon = createPolygonItem({ curveRadius: 12 });
    const sections = buildSelectionInspectorSections([polygon], environment);
    const fields = sections.flatMap((section) => section.fields);

    const radiusField = fields.find((field) => field.descriptor.propertyKey === 'curveRadius');
    expect(radiusField?.state.value).toBe(12);
    // The commit passes the number on; the document keeps the radius at 0 or more.
    const change = radiusField?.descriptor.buildChange({ item: polygon }, -5 as never);
    expect(change).toEqual({ curveRadius: -5 });
    expect(normalizeCanvasItem({ ...polygon, ...change } as CanvasItem)).toMatchObject({ curveRadius: 0 });
  });

  it('gives Curve radius and Mirror a Polygon section of their own, placed right after Stroke', () => {
    const sections = buildSelectionInspectorSections([createPolygonItem()], environment);
    const sectionKeys = sections.map((section) => section.key);
    const polygonSection = sections.find((section) => section.key === 'polygon');
    const geometrySection = sections.find((section) => section.key === 'geometry');

    expect(sectionKeys.indexOf('polygon')).toBe(sectionKeys.indexOf('stroke') + 1);
    expect(polygonSection?.label).toBe('Polygon');
    expect(polygonSection?.fields.map((field) => field.descriptor.label)).toEqual([
      'Curve radius',
      'Mirror',
    ]);
    // With the Closed checkbox gone, a polygon has no Geometry rows at all.
    expect(geometrySection).toBeUndefined();
    expect(sectionKeys).toEqual(['fill', 'stroke', 'polygon', 'blur', 'shadow']);
  });

  it('gives a line Stroke, Line and Geometry sections, with no Fill and no Polygon section', () => {
    // Any open polygon is a line, whichever tool made it.
    for (const line of [createLineItem(), createPolygonItem({ closed: false })]) {
      const sections = buildSelectionInspectorSections([line], environment);
      const sectionKeys = sections.map((section) => section.key);
      const labelsOf = (key: string) =>
        sections.find((section) => section.key === key)?.fields.map((field) => field.descriptor.label);

      expect(sectionKeys).toEqual(['stroke', 'line', 'geometry', 'blur', 'shadow']);
      expect(sections.find((section) => section.key === 'line')?.label).toBe('Line');
      expect(labelsOf('stroke')).toEqual(['Color', 'Width']);
      expect(labelsOf('line')).toEqual(['Curve radius']);
      expect(labelsOf('geometry')).toEqual(['Start X', 'Start Y', 'End X', 'End Y']);
      expect(fieldKeys(line)).not.toContain('closed');
      expect(fieldKeys(line)).not.toContain('mirror');
    }
  });

  it("gives a line's Curve radius the same range and mapping as a polygon's", () => {
    const line = createLineItem({ curveRadius: 12 });
    const radiusField = buildSelectionInspectorSections([line], environment)
      .flatMap((section) => section.fields)
      .find((field) => field.descriptor.propertyKey === 'curveRadius');

    expect(radiusField?.state.value).toBe(12);
    expect(radiusField?.descriptor).toMatchObject({
      controlKind: 'number',
      label: 'Curve radius',
      sectionKey: 'line',
      min: 0,
      max: 500,
      slider: true,
      textMax: Infinity,
    });
    expect(radiusField?.descriptor).not.toHaveProperty('textMin');
    expect(radiusField?.descriptor.buildChange({ item: line }, 320 as never)).toEqual({ curveRadius: 320 });
    expect(radiusField?.descriptor.buildChange({ item: line }, 100000 as never)).toEqual({ curveRadius: 100000 });
    const negative = radiusField?.descriptor.buildChange({ item: line }, -5 as never);
    expect(normalizeCanvasItem({ ...line, ...negative } as CanvasItem)).toMatchObject({ curveRadius: 0 });
  });

  it("keeps a line's stroke at least 1 pixel wide on the slider", () => {
    const widthOf = (item: ReturnType<typeof createPolygonItem>) =>
      buildSelectionInspectorSections([item], environment)
        .flatMap((section) => section.fields)
        .find((field) => field.descriptor.propertyKey === 'strokeWidth')?.descriptor;

    expect(widthOf(createLineItem())).toMatchObject({ min: 1, max: 50 });
    expect(widthOf(createPolygonItem())).toMatchObject({ min: 0, max: 50 });
  });

  it("maps Start and End onto a line's first and last vertex, however many lie between", () => {
    const line = createLineItem({
      vertices: [
        { x: 10, y: 20 },
        { x: 60, y: 90 },
        { x: 110, y: 40 },
      ],
    });
    const fields = buildSelectionInspectorSections([line], environment).flatMap((section) => section.fields);
    const field = (key: string) => fields.find((entry) => entry.descriptor.propertyKey === key);

    expect(field('startX')?.state.value).toBe(10);
    expect(field('startY')?.state.value).toBe(20);
    expect(field('endX')?.state.value).toBe(110);
    expect(field('endY')?.state.value).toBe(40);

    expect(field('startX')?.descriptor.buildChange({ item: line }, 5 as never)).toEqual({
      vertices: [{ x: 5, y: 20 }, { x: 60, y: 90 }, { x: 110, y: 40 }],
    });
    expect(field('startY')?.descriptor.buildChange({ item: line }, 25 as never)).toEqual({
      vertices: [{ x: 10, y: 25 }, { x: 60, y: 90 }, { x: 110, y: 40 }],
    });
    expect(field('endX')?.descriptor.buildChange({ item: line }, 200 as never)).toEqual({
      vertices: [{ x: 10, y: 20 }, { x: 60, y: 90 }, { x: 200, y: 40 }],
    });
    expect(field('endY')?.descriptor.buildChange({ item: line }, 0 as never)).toEqual({
      vertices: [{ x: 10, y: 20 }, { x: 60, y: 90 }, { x: 110, y: 0 }],
    });
  });

  it('runs the Curve radius slider from 0 to 500 and takes any typed radius of 0 or more', () => {
    const polygon = createPolygonItem();
    const radiusField = buildSelectionInspectorSections([polygon], environment)
      .flatMap((section) => section.fields)
      .find((field) => field.descriptor.propertyKey === 'curveRadius');
    const descriptor = radiusField?.descriptor;

    expect(descriptor).toMatchObject({
      controlKind: 'number',
      min: 0,
      max: 500,
      slider: true,
      textMax: Infinity,
    });
    // A radius cannot be negative: the box stops a typed value at min (0), and
    // the document keeps whatever is committed at 0 or more.
    expect(descriptor).not.toHaveProperty('textMin');
    expect(descriptor?.buildChange({ item: polygon }, 100000 as never)).toEqual({ curveRadius: 100000 });
    expect(descriptor?.buildChange({ item: polygon }, 320 as never)).toEqual({ curveRadius: 320 });
    const negative = descriptor?.buildChange({ item: polygon }, -5 as never);
    expect(normalizeCanvasItem({ ...polygon, ...negative } as CanvasItem)).toMatchObject({ curveRadius: 0 });
  });

  it('mirrors the polygon and its gradient on every click, and a second click flips them back', () => {
    const vertices = [
      { x: 20, y: 10 },
      { x: 120, y: 110 },
      { x: 20, y: 110 },
    ];
    const flipped = [
      { x: 120, y: 10 },
      { x: 20, y: 110 },
      { x: 120, y: 110 },
    ];
    const polygon = createPolygonItem({ vertices, gradientAngle: 90 });
    const mirrorField = buildSelectionInspectorSections([polygon], environment)
      .flatMap((section) => section.fields)
      .find((field) => field.descriptor.propertyKey === 'mirror');
    const mirror = (item: typeof polygon) =>
      mirrorField?.descriptor.buildChange({ item }, true as never);

    expect(mirrorField?.descriptor.controlKind).toBe('custom');
    const once = mirror(polygon);
    // 90 runs left to right, so the mirror image runs right to left.
    expect(once).toEqual({ vertices: flipped, gradientAngle: -90 });
    expect(mirror({ ...polygon, ...once } as typeof polygon)).toEqual({ vertices, gradientAngle: 90 });
  });

  it('keeps no mirrored state, so Mirror never shows as mixed', () => {
    const first = createPolygonItem();
    const second = createPolygonItem({
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 0, y: 80 },
      ],
    });
    const mirrorField = buildSelectionInspectorSections([first, second], environment)
      .flatMap((section) => section.fields)
      .find((field) => field.descriptor.propertyKey === 'mirror');

    expect(mirrorField?.state.isMixed).toBe(false);
    // Each selected polygon flips across the middle of its own box.
    expect(mirrorField?.descriptor.buildChange({ item: second }, true as never)).toMatchObject({
      vertices: [
        { x: 50, y: 0 },
        { x: 0, y: 0 },
        { x: 50, y: 80 },
      ],
    });
  });
});
