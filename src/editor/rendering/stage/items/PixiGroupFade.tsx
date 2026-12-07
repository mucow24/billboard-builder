import { useLayoutEffect, useState, type ReactNode } from 'react';
import { AlphaFilter } from 'pixi.js';

import { requestFrame } from '../drawOnChange';

/**
 * A group that fades as one picture (`groupFadesAsOne`): its children drawn
 * as at 1, then the picture made see-through by one filter, as SVG's
 * `<g opacity>` does. Pixi's own alpha on a container multiplies into each
 * thing drawn in it, so overlapping children would show through each other.
 * The filter draws into a texture bounded by the view, like every filter.
 *
 * The container takes no part in hit testing: it has no hit area and no
 * transform, and a filter has no point test, so a press finds the children as
 * it does without it.
 */
export function PixiGroupFade({ groupId, opacity, children }: { groupId: string; opacity: number; children: ReactNode }) {
  const [fade] = useState(() => new AlphaFilter({ alpha: opacity, antialias: 'inherit' }));
  const [filters] = useState(() => [fade]);
  useLayoutEffect(() => {
    if (fade.alpha === opacity) return;
    fade.alpha = opacity;
    // Pixi does not record a filter's settings.
    requestFrame();
  }, [fade, opacity]);
  return (
    <pixiContainer label={`group-fade:${groupId}`} filters={filters}>
      {children}
    </pixiContainer>
  );
}
