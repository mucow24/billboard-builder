import { memo, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { usesBold } from '../../document/boldWeight';
import type { TextCanvasItem } from '../../document/documentTypes';
import { getTextFontRegistrationCount } from '../../fonts/emojiFallback';
import { subscribeToFonts } from '../../fonts/fontRegistry';
import { fontOutlinesVersion, subscribeToFontOutlines } from '../../text/fontOutlines';
import { textRasterGeometry } from '../../text/textRasterGeometry';
import type { TextRasterContent } from '../../text/textRasterTypes';
import { textRasterKey } from './textRasterKey';
import { drawTextRaster, freeTextRaster, textRasterContent, textRasterSettings } from './textRasterTexture';
import type { TextRaster } from './textRasterTexture';
import { requestFontOutlines, wantsVectorOutline } from '../../text/vectorTextOutline';

/**
 * The raster of `content` at `requestedResolution`, drawn in a layout effect
 * and freed by its cleanup, never in render: React's strict mode calls render
 * functions and memos twice in development and keeps one result, and a raster
 * made there would leak. It runs effects twice too, and each run frees what it
 * drew. The new raster is set before the browser paints or Pixi draws a frame.
 */
function useTextRaster(content: TextRasterContent, requestedResolution: number, geometryKey: string): TextRaster | null {
  const [raster, setRaster] = useState<TextRaster | null>(null);
  useLayoutEffect(() => {
    const drawn = drawTextRaster(content, textRasterSettings(requestedResolution));
    setRaster(drawn);
    return () => {
      if (drawn) freeTextRaster(drawn);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- geometryKey: a resolution that gives the same canvas draws nothing anew.
  }, [content, geometryKey]);
  return raster;
}

/**
 * A text item, drawn: one sprite showing one texture, the whole canvas the
 * text rasteriser draws it on (`drawTextRaster`), shadow and outline included.
 *
 * The content is laid out once per content key (`textRasterKey`): a move, a
 * turn, a fade or a blur of the item lays out nothing. The canvas is drawn
 * again only when the content or its geometry changes, so a zoom that leaves
 * the resolution where it is (any zoom up to 100%, or any past the cap of an
 * item already capped) draws nothing.
 *
 * Memoised: it renders only for a change to the item, to the zoom it is
 * rasterised for or to the device pixel ratio, not whenever the item view
 * does.
 *
 * It replaced `PixiTextContent` in step A7, which drew a text as Pixi texts
 * (up to three, or two per fragment of tagged text) and sprites for the
 * shadow of tagged text and the outline of faked bold.
 */
export const PixiTextSprite = memo(function PixiTextSprite({
  item,
  zoom,
  devicePixelRatio,
}: {
  item: TextCanvasItem;
  /** The zoom the text is rasterised for (see `useSettledZoom`). */
  zoom: number;
  /** The window's current device pixel ratio (see `useDevicePixelRatio`). */
  devicePixelRatio: number;
}) {
  // The text is drawn with whatever the browser has for its typeface at that
  // moment: a fallback font, if its file has not been registered yet. Nothing
  // about the item changes when the file arrives, so the content key counts
  // the typeface's registrations, and a registration renders this anew. Items
  // in other typefaces are left alone.
  const hasBold = usesBold(item);
  useSyncExternalStore(subscribeToFonts, () => getTextFontRegistrationCount(item.fontFamily, hasBold));
  // The outline of faked bold is drawn from the glyphs' contours once they
  // have been read (`wantsVectorOutline`), and by the browser until then.
  const wantsContours = wantsVectorOutline(item);
  useSyncExternalStore(subscribeToFontOutlines, () => (wantsContours ? fontOutlinesVersion() : 0));
  useEffect(() => {
    if (wantsContours) requestFontOutlines(item);
  });

  const contentKey = textRasterKey(item);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- contentKey stands for everything of item the content is made from, the fonts included.
  const content = useMemo(() => textRasterContent(item), [contentKey]);

  // Text is rasterised the same at every zoom up to 100%.
  const requestedResolution = Math.max(1, zoom) * devicePixelRatio;
  const geometryKey = JSON.stringify(textRasterGeometry(content, textRasterSettings(requestedResolution)));
  const raster = useTextRaster(content, requestedResolution, geometryKey);

  if (!raster) return null;
  const { geometry } = raster;
  return (
    <pixiSprite
      texture={raster.texture}
      x={geometry.origin.x}
      y={geometry.origin.y}
      scale={1 / geometry.resolution}
      eventMode="none"
    />
  );
});
