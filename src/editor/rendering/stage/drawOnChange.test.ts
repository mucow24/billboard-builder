import {
  Container,
  EventEmitter,
  Graphics,
  Rectangle,
  Sprite,
  Text,
  Texture,
  Ticker,
  UPDATE_PRIORITY,
  type Application,
  type Filter,
  type RenderGroup,
  type Renderer,
} from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { changedSinceDrawn, drawOnChange, requestFrame, stageFramesOf } from './drawOnChange';

/** As Pixi's render does: runs the group's `onRender`s, takes in every change recorded in it, then does the groups inside it. */
function takeIn(group: RenderGroup, renderer: Renderer): void {
  group.runOnRender(renderer);
  group.structureDidChange = false;
  group.childrenRenderablesToUpdate.index = 0;
  for (const depth of Object.values(group.childrenToUpdate)) depth.index = 0;
  for (const child of group.renderGroupChildren) takeIn(child, renderer);
}

function settle(node: Container): void {
  Object.assign(node, { didViewUpdate: false, didChange: false });
  node.children.forEach(settle);
}

/**
 * A Pixi application without a GPU: a real stage and a real ticker (stopped:
 * `tick()` runs one tick of it), and a renderer whose `render` counts itself
 * in `tick` and takes in the changes Pixi recorded in what it draws, as
 * Pixi's own does. `renders` lists what was drawn, in order: the stage to the
 * screen, or anything else.
 */
function fakeStageApp() {
  const stage = new Container();
  const ticker = new Ticker();
  ticker.autoStart = false;
  const canvas = document.createElement('canvas');
  const renders: Array<'screen' | 'elsewhere'> = [];
  const renderer = Object.assign(new EventEmitter(), {
    tick: 0,
    render({ container, target }: { container: Container; target?: unknown }) {
      renderer.tick += 1;
      renders.push(container === stage && !target ? 'screen' : 'elsewhere');
      container.enableRenderGroup();
      takeIn(container.renderGroup, renderer as unknown as Renderer);
      settle(container);
    },
  });
  const app = { stage, ticker, canvas, renderer, render: () => renderer.render({ container: stage }) };
  // As Pixi's TickerPlugin does.
  ticker.add(app.render, app, UPDATE_PRIORITY.LOW);
  let now = 0;
  const tick = () => {
    now += 16;
    ticker.update(now);
  };
  return { app: app as unknown as Application, stage, canvas, renderer, renders, tick };
}

/** A stage drawn on change, with a container on it that holds a sprite, a sprite with a filter, a shape and a text. */
function stageDrawnOnChange() {
  const fake = fakeStageApp();
  const frames = drawOnChange(fake.app);
  const layer = fake.stage.addChild(new Container());
  const sprite = layer.addChild(new Sprite(Texture.EMPTY));
  const filtered = layer.addChild(new Sprite(Texture.EMPTY));
  filtered.filters = [{} as Filter];
  const shape = layer.addChild(new Graphics().rect(0, 0, 4, 4).fill(0xffffff));
  const text = layer.addChild(new Text({ text: 'one' }));
  return { ...fake, frames, layer, sprite, filtered, shape, text };
}

type OnStage = ReturnType<typeof stageDrawnOnChange>;

describe('drawOnChange', () => {
  it('draws the first frame, then none while nothing changes', () => {
    const { tick, renders } = stageDrawnOnChange();
    tick();
    expect(renders).toEqual(['screen']);
    tick();
    tick();
    tick();
    expect(renders).toEqual(['screen']);
  });

  // What Pixi records of a change, with Pixi's own objects: all the stage needs to draw these.
  it.each<[string, (on: OnStage) => void]>([
    ['moved', ({ sprite }) => { sprite.x = 5; }],
    ['turned', ({ sprite }) => { sprite.rotation = 1; }],
    ['faded', ({ sprite }) => { sprite.alpha = 0.5; }],
    ['tinted', ({ sprite }) => { sprite.tint = 0xff0000; }],
    ['hidden', ({ sprite }) => { sprite.visible = false; }],
    ['left out of what is drawn', ({ sprite }) => { sprite.renderable = false; }],
    ['given another texture', ({ sprite }) => { sprite.texture = Texture.WHITE; }],
    ['given its first filter', ({ sprite }) => { sprite.filters = [{} as Filter]; }],
    ['left without a filter', ({ filtered }) => { filtered.filters = null; }],
    ['given a mask', ({ sprite, shape }) => { sprite.mask = shape; }],
    ['a shape drawn again', ({ shape }) => { shape.clear().rect(0, 0, 8, 8).fill(0xff0000); }],
    ['a text given other words', ({ text }) => { text.text = 'another'; }],
    ['a text drawn at another resolution', ({ text }) => { text.resolution = 3; }],
    ['removed', ({ sprite }) => { sprite.removeFromParent(); }],
    ['joined by another', ({ layer }) => { layer.addChild(new Sprite(Texture.WHITE)); }],
    ['moved with its container', ({ layer }) => { layer.scale.set(2); }],
  ])('draws one frame when something on the stage is %s', (_change, change) => {
    const onStage = stageDrawnOnChange();
    const { tick, renders } = onStage;
    tick();
    tick();
    expect(renders).toHaveLength(1);

    change(onStage);
    tick();
    expect(renders).toEqual(['screen', 'screen']);
    tick();
    tick();
    expect(renders).toHaveLength(2);
  });

  it('draws a frame for a change to the stage itself, which no render group records', () => {
    const { tick, renders, stage } = stageDrawnOnChange();
    tick();
    tick();

    stage.x = 5;
    expect(changedSinceDrawn(stage)).toBe(false);
    tick();
    tick();
    expect(renders).toHaveLength(2);

    stage.alpha = 0.5;
    tick();
    tick();
    expect(renders).toHaveLength(3);
  });

  // What Pixi does not record. Each of these changes what the stage shows, and
  // the code that makes the change asks for its frame (`requestFrame`). If
  // Pixi comes to record one, this fails, and that request may go.
  it.each<[string, (on: OnStage) => void]>([
    ['the canvas behind a texture is drawn on again', ({ sprite }) => { sprite.texture.source.update(); }],
    ['one list of filters is put in place of another', ({ filtered }) => { filtered.filters = [{} as Filter]; }],
    ['the area a filter covers is another', ({ filtered }) => { filtered.filterArea = new Rectangle(0, 0, 8, 8); }],
    ['something is to be done before each frame', ({ sprite }) => { sprite.onRender = () => {}; }],
  ])('is told nothing by Pixi, and draws no frame of its own, when %s', (_change, change) => {
    const onStage = stageDrawnOnChange();
    const { tick, renders, frames } = onStage;
    tick();
    tick();

    change(onStage);
    expect(frames.due()).toBe(false);
    tick();
    expect(renders).toHaveLength(1);

    requestFrame();
    tick();
    expect(renders).toHaveLength(2);
  });

  it('draws a frame for a change inside a render group on the stage, hidden or not', () => {
    const { tick, renders, sprite, layer } = stageDrawnOnChange();
    layer.enableRenderGroup();
    tick();
    tick();
    expect(renders).toHaveLength(1);

    sprite.x = 5;
    tick();
    expect(renders).toHaveLength(2);

    // A text's layers while one picture of them is shown in their place.
    layer.renderable = false;
    tick();
    tick();
    expect(renders).toHaveLength(3);
    sprite.x = 9;
    tick();
    tick();
    expect(renders).toHaveLength(4);
  });

  it('draws one frame for a request, however often it was asked for', () => {
    const { tick, renders } = stageDrawnOnChange();
    tick();

    requestFrame();
    requestFrame();
    tick();
    expect(renders).toHaveLength(2);
    tick();
    expect(renders).toHaveLength(2);
  });

  it('draws the next frame too for a request made while a frame is drawn', () => {
    const { tick, renders, stage } = stageDrawnOnChange();
    let asked = false;
    stage.onRender = () => {
      if (!asked) requestFrame();
      asked = true;
    };
    tick();
    expect(renders).toHaveLength(1);
    tick();
    expect(renders).toHaveLength(2);
    tick();
    expect(renders).toHaveLength(2);
  });

  it('draws a frame after any other render: one off the screen takes changes in without showing them', () => {
    const { tick, renders, renderer, sprite, layer, stage } = stageDrawnOnChange();
    layer.enableRenderGroup();
    tick();

    sprite.x = 5;
    renderer.render({ container: layer, target: {} });
    expect(changedSinceDrawn(stage)).toBe(false);
    tick();
    expect(renders).toEqual(['screen', 'elsewhere', 'screen']);
    tick();
    expect(renders).toHaveLength(3);
  });

  it('draws a frame when the renderer is resized, and when its WebGL context comes back', () => {
    const { tick, renders, renderer, canvas } = stageDrawnOnChange();
    tick();

    renderer.emit('resize', 800, 600, 1);
    tick();
    tick();
    expect(renders).toHaveLength(2);

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    tick();
    tick();
    expect(renders).toHaveLength(3);
  });

  it('draws a requested frame on every stage', () => {
    const one = stageDrawnOnChange();
    const other = stageDrawnOnChange();
    one.tick();
    other.tick();

    requestFrame();
    one.tick();
    other.tick();
    expect([one.renders.length, other.renders.length]).toEqual([2, 2]);
  });

  it('counts the frames drawn, says whether one is due, and draws one when told to', () => {
    const { app, tick, frames, sprite } = stageDrawnOnChange();
    expect(stageFramesOf(app)).toBe(frames);
    expect([frames.drawn, frames.due()]).toEqual([0, true]);
    tick();
    expect([frames.drawn, frames.due()]).toEqual([1, false]);

    sprite.x = 5;
    expect(frames.due()).toBe(true);
    requestFrame();
    frames.draw();
    expect([frames.drawn, frames.due()]).toEqual([2, false]);

    // Drawn though none was due, and no reason for another.
    frames.draw();
    expect(frames.drawn).toBe(3);
    tick();
    expect(frames.drawn).toBe(3);
  });

  it('knows no frames of an application it does not draw', () => {
    expect(stageFramesOf(fakeStageApp().app)).toBeUndefined();
  });
});

describe('changedSinceDrawn', () => {
  it('holds for a container never drawn, and after a change until it is drawn again', () => {
    const { renderer, stage, sprite } = stageDrawnOnChange();
    expect(changedSinceDrawn(stage)).toBe(true);
    renderer.render({ container: stage });
    expect(changedSinceDrawn(stage)).toBe(false);

    sprite.y = 3;
    expect(changedSinceDrawn(stage)).toBe(true);
    renderer.render({ container: stage });
    expect(changedSinceDrawn(stage)).toBe(false);
  });
});
