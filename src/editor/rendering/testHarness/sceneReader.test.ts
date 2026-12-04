import { describe, expect, it } from 'vitest';

import type { SceneNode } from '../renderer/canvasRendererTypes';
import { findNode, nearestLabel, readScene } from './sceneReader';

interface Spec {
  label?: string;
  visible?: boolean;
  /** What the node draws, in global coordinates; nothing when left out. */
  bounds?: { x: number; y: number; width: number; height: number };
  origin?: { x: number; y: number };
  children?: Spec[];
}

/** A plain-object scene, shaped as the reader sees a Pixi Container. */
function node(spec: Spec, parent: SceneNode | null = null): SceneNode {
  const children: SceneNode[] = [];
  const built: SceneNode = {
    label: spec.label ?? null,
    visible: spec.visible ?? true,
    parent,
    children,
    getBounds: () => spec.bounds ?? { x: 0, y: 0, width: 0, height: 0 },
    toGlobal: (point) => ({ x: (spec.origin?.x ?? 0) + point.x, y: (spec.origin?.y ?? 0) + point.y }),
  };
  children.push(...(spec.children ?? []).map((child) => node(child, built)));
  return built;
}

const scene = node({
  label: 'editor-overlays',
  children: [
    {
      label: 'selection-overlay',
      bounds: { x: 0, y: 0, width: 100, height: 50 },
      children: [
        { label: 'handle:top-left', bounds: { x: -4, y: -4, width: 8, height: 8 } },
        { bounds: { x: 0, y: 0, width: 100, height: 50 } },
      ],
    },
    { label: 'hidden-overlay', visible: false, children: [{ label: 'handle:inside-hidden' }] },
    // A hit area alone draws nothing: its origin is its point.
    { label: 'crop-handle:top-left', origin: { x: 30, y: 40 } },
  ],
});

describe('readScene', () => {
  it('lists the visible labelled nodes depth first, with the middle of what each draws', () => {
    expect(readScene(scene)).toEqual([
      { label: 'editor-overlays', center: { x: 0, y: 0 } },
      { label: 'selection-overlay', center: { x: 50, y: 25 } },
      { label: 'handle:top-left', center: { x: 0, y: 0 } },
      { label: 'crop-handle:top-left', center: { x: 30, y: 40 } },
    ]);
  });

  it('leaves out a hidden node and everything below it', () => {
    const labels = readScene(scene).map((entry) => entry.label);
    expect(labels).not.toContain('hidden-overlay');
    expect(labels).not.toContain('handle:inside-hidden');
  });
});

describe('findNode', () => {
  it('finds a node by its label, visible or not', () => {
    expect(findNode(scene, 'handle:inside-hidden')?.label).toBe('handle:inside-hidden');
    expect(findNode(scene, 'no-such-label')).toBeNull();
  });
});

describe('nearestLabel', () => {
  it('names a node by its own label or its nearest labelled ancestor', () => {
    const handle = findNode(scene, 'handle:top-left');
    expect(nearestLabel(handle)).toBe('handle:top-left');
    const unlabelled = findNode(scene, 'selection-overlay')?.children[1] ?? null;
    expect(nearestLabel(unlabelled)).toBe('selection-overlay');
    expect(nearestLabel(null)).toBeNull();
  });
});
