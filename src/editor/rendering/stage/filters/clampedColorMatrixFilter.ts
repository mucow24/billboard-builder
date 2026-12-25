import { ColorMatrixFilter, defaultFilterVert, GlProgram } from 'pixi.js';

/**
 * Pixi's colour-matrix shader with each channel clamped to 0..1 before the
 * pixel is premultiplied again (B106).
 *
 * Pixi's own shader un-premultiplies, applies the matrix and multiplies by
 * alpha again, with no clamp in between: a channel the matrix pushed above 1
 * on a partly transparent pixel was stored as more than its alpha (1.5 at 50%
 * alpha as 0.75), and drew brighter than the SVG export, whose feColorMatrix
 * clamps each result. Where nothing leaves 0..1, or the pixel is opaque, this
 * draws exactly what Pixi's shader drew.
 *
 * Only the WebGL program is replaced: the stage asks for no renderer, and
 * Pixi picks WebGL first. Pixi's WebGPU program, unclamped, is kept for a
 * browser that has WebGPU and no WebGL; nothing here runs that path.
 */
const fragment = `
in vec2 vTextureCoord;
in vec4 vColor;

out vec4 finalColor;

uniform float uColorMatrix[20];
uniform float uAlpha;

uniform sampler2D uTexture;

void main()
{
    vec4 color = texture(uTexture, vTextureCoord);

    if (uAlpha == 0.0) {
        finalColor = color;
        return;
    }

    if (color.a > 0.0) {
        color.rgb /= color.a;
    }

    vec4 result;
    result.r = uColorMatrix[0] * color.r + uColorMatrix[1] * color.g + uColorMatrix[2] * color.b + uColorMatrix[3] * color.a + uColorMatrix[4];
    result.g = uColorMatrix[5] * color.r + uColorMatrix[6] * color.g + uColorMatrix[7] * color.b + uColorMatrix[8] * color.a + uColorMatrix[9];
    result.b = uColorMatrix[10] * color.r + uColorMatrix[11] * color.g + uColorMatrix[12] * color.b + uColorMatrix[13] * color.a + uColorMatrix[14];
    result.a = uColorMatrix[15] * color.r + uColorMatrix[16] * color.g + uColorMatrix[17] * color.b + uColorMatrix[18] * color.a + uColorMatrix[19];

    vec3 rgb = clamp(mix(color.rgb, result.rgb, uAlpha), 0.0, 1.0);

    // Premultiply alpha again.
    rgb *= result.a;

    finalColor = vec4(rgb, result.a);
}
`;

export class ClampedColorMatrixFilter extends ColorMatrixFilter {
  constructor() {
    super();
    this.glProgram = GlProgram.from({ vertex: defaultFilterVert, fragment, name: 'clamped-color-matrix-filter' });
  }
}
