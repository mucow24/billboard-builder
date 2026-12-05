import { describe, expect, it } from 'vitest';

import { isFullyTransparent, paintAttrs } from './svgColor';

describe('svgColor', () => {
  // B42: the export painted a 3- or 4-digit colour black, where the canvas
  // draws the colour it gives.
  it('paints a 3- or 4-digit colour as the colour it gives', () => {
    expect(paintAttrs('fill', '#fff')).toBe('fill="#ffffff"');
    expect(paintAttrs('stroke', '#f008')).toBe('stroke="#ff0000" stroke-opacity="0.533"');
    expect(isFullyTransparent('#f000')).toBe(true);
  });

  it('paints a colour it cannot read black, as before', () => {
    expect(paintAttrs('fill', 'red')).toBe('fill="#000000"');
  });
});
