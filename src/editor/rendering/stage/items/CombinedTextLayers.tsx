import { useLayoutEffect, useState, type ReactNode } from 'react';
import type { Container, Sprite } from 'pixi.js';

import { showCombined, TextPictureContent, type PictureContent } from './combinedTextPicture';

/**
 * The layers of a text item (`PixiTextContent`), and with `combined`, in their
 * place one picture of them all (B26). Fill, outline and shadow are textures
 * of their own; shown smaller than they are drawn, each is shrunk apart from
 * the others and they are laid over each other after, which draws the text
 * heavier than the text shrunk whole. Text is drawn at the larger of the zoom
 * and 100% (times `resolution`, the display's scale), so that happens exactly
 * below 100%: only then does the item view ask for the picture, and it is
 * freed when the zoom is back at 100% or above.
 */
export function CombinedTextLayers(props: { combined: boolean; resolution: number; children: ReactNode }) {
  const { combined, resolution, children } = props;
  const [layers, setLayers] = useState<Container | null>(null);
  const [picture, setPicture] = useState<Sprite | null>(null);
  const [content] = useState<PictureContent>(() => ({ changed: true }));
  useLayoutEffect(
    () => (combined && layers && picture ? showCombined(layers, picture, resolution, content) : undefined),
    [combined, layers, picture, resolution, content],
  );
  return (
    <>
      <pixiContainer ref={setLayers}>
        <TextPictureContent.Provider value={content}>{children}</TextPictureContent.Provider>
      </pixiContainer>
      {combined ? <pixiSprite ref={setPicture} eventMode="none" /> : null}
    </>
  );
}
