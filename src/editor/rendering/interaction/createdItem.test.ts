import { describe, expect, it } from 'vitest';

import { buildCreatedItem, getCreatePreview, isCreateTool } from './createdItem';

describe('created items', () => {
  it('creates normalized rectangle bounds regardless of drag direction', () => {
    const item = buildCreatedItem('rectangle', 'created', { x: 320, y: 240 }, { x: 120, y: 140 }, 1);

    expect(item).toMatchObject({
      kind: 'rectangle',
      x: 120,
      y: 140,
      width: 200,
      height: 100,
    });
  });

  it('creates a centered default item for click-without-drag', () => {
    const item = buildCreatedItem('text', 'created', { x: 400, y: 240 }, { x: 401, y: 241 }, 1);

    expect(item.kind).toBe('text');
    expect(item.x + item.width / 2).toBeCloseTo(400, 0);
    expect(item.y + item.height / 2).toBeCloseTo(240, 0);
  });

  it('keeps the create preview anchored to the drag origin before click fallback applies', () => {
    const item = getCreatePreview('rectangle', 'created', { x: 400, y: 240 }, { x: 402, y: 242 });

    expect(item).toMatchObject({
      kind: 'rectangle',
      x: 400,
      y: 240,
      width: 2,
      height: 2,
    });
  });


  it('identifies the supported creation tools explicitly', () => {
    expect(isCreateTool('text')).toBe(true);
    expect(isCreateTool('rectangle')).toBe(true);
    expect(isCreateTool('ellipse')).toBe(true);
    expect(isCreateTool('ngon')).toBe(true);
    expect(isCreateTool('line')).toBe(true);
    expect(isCreateTool('select')).toBe(false);
    expect(isCreateTool('pan')).toBe(false);
    expect(isCreateTool('zoom')).toBe(false);
  });

  it('creates an ngon with default sides when dragged out', () => {
    const item = buildCreatedItem('ngon', 'created', { x: 100, y: 100 }, { x: 300, y: 250 }, 1);

    expect(item).toMatchObject({
      kind: 'ngon',
      x: 100,
      y: 100,
      width: 200,
      height: 150,
      sides: 6,
    });
  });

  it('creates a centered default ngon for click-without-drag', () => {
    const item = buildCreatedItem('ngon', 'created', { x: 400, y: 240 }, { x: 401, y: 241 }, 1);

    expect(item.kind).toBe('ngon');
    expect(item.x + item.width / 2).toBeCloseTo(400, 0);
    expect(item.y + item.height / 2).toBeCloseTo(240, 0);
  });

  it('generates an ngon preview anchored to the drag origin', () => {
    const item = getCreatePreview('ngon', 'created', { x: 200, y: 200 }, { x: 350, y: 300 });

    expect(item).toMatchObject({
      kind: 'ngon',
      x: 200,
      y: 200,
      width: 150,
      height: 100,
    });
  });
  it('creates a polygon spanning the drag rect as a 4-vertex ring', () => {
    const item = buildCreatedItem('polygon', 'created', { x: 300, y: 350 }, { x: 100, y: 150 }, 1);

    expect(item).toMatchObject({ kind: 'polygon', x: 100, y: 150, width: 200, height: 200 });
    if (item.kind !== 'polygon') throw new Error('expected polygon');
    expect(item.vertices).toEqual([
      { x: 100, y: 150 },
      { x: 300, y: 150 },
      { x: 300, y: 350 },
      { x: 100, y: 350 },
    ]);
    expect(item.closed).toBe(true);
    expect(item.curveRadius).toBe(0);
  });

  it('creates a centered default polygon for click-without-drag', () => {
    const item = buildCreatedItem('polygon', 'created', { x: 500, y: 420 }, { x: 501, y: 421 }, 1);

    expect(item.kind).toBe('polygon');
    expect(item.x + item.width / 2).toBeCloseTo(500, 0);
    expect(item.y + item.height / 2).toBeCloseTo(420, 0);
    if (item.kind !== 'polygon') throw new Error('expected polygon');
    expect(item.vertices[0]).toEqual({ x: item.x, y: item.y });
  });

  it('treats the polygon tool as a create tool', () => {
    expect(isCreateTool('polygon')).toBe(true);
  });

  it('drags a line out from its first vertex to its second', () => {
    const created = buildCreatedItem('line', 'created', { x: 320, y: 240 }, { x: 120, y: 140 }, 1);
    expect(created).toMatchObject({
      kind: 'polygon',
      name: 'Line',
      closed: false,
      vertices: [
        { x: 320, y: 240 },
        { x: 120, y: 140 },
      ],
      x: 120,
      y: 140,
      width: 200,
      height: 100,
    });
    expect(getCreatePreview('line', 'created', { x: 320, y: 240 }, { x: 120, y: 140 })).toMatchObject({
      closed: false,
      vertices: [
        { x: 320, y: 240 },
        { x: 120, y: 140 },
      ],
    });
  });

  it('drops a centered default line for click-without-drag', () => {
    const created = buildCreatedItem('line', 'created', { x: 300, y: 200 }, { x: 301, y: 200 }, 1);
    expect(created).toMatchObject({ kind: 'polygon', closed: false, width: 240, height: 24 });
    if (created.kind !== 'polygon') throw new Error('Expected a line.');
    expect(created.vertices).toEqual([
      { x: 180, y: 188 },
      { x: 420, y: 212 },
    ]);
  });
});
