import { useLayoutEffect, useState, type ReactNode } from 'react';
import { AlphaFilter } from 'pixi.js';

import { requestFrame, useFrameFor } from '../drawOnChange';

/**
 * A group's container on the stage. Every group has one, so its children
 * stay where they are, and are not made again, whatever its opacity.
 *
 * While the group fades as one picture (`groupFadesAsOne`: `fade` is its
 * opacity), the container carries one filter: its children drawn as at 1,
 * then the picture made see-through, as SVG's `<g opacity>` does. Pixi's own
 * alpha on a container multiplies into each thing drawn in it, so overlapping
 * children would show through each other. The filter draws into a texture
 * bounded by the view, at the screen's resolution. Otherwise (`fade` null)
 * the container is plain and draws nothing of its own; any opacity the group
 * has is in its children's.
 *
 * The container takes no part in hit testing: it has no hit area and no
 * transform, and a filter has no point test, so a press finds the children as
 * it does without it.
 */
export function PixiGroupContainer({
  groupId,
  fade,
  children,
}: {
  groupId: string;
  fade: number | null;
  children: ReactNode;
}) {
  const [filter] = useState(() => new AlphaFilter({ alpha: 1, resolution: 'inherit', antialias: 'inherit' }));
  const [fadeFilters] = useState(() => [filter]);
  const filters = fade === null ? undefined : fadeFilters;
  useLayoutEffect(() => {
    if (fade === null || filter.alpha === fade) return;
    filter.alpha = fade;
    // Pixi does not record a filter's settings.
    requestFrame();
  }, [filter, fade]);
  // Pixi records a container's first filter and its last one gone, but not
  // reliably a list given back: ask for the frame.
  useFrameFor(filters);
  return (
    <pixiContainer label={`group:${groupId}`} filters={filters}>
      {children}
    </pixiContainer>
  );
}
