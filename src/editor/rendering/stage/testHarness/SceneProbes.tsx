/**
 * The proof kit's capture (`exportCapture`) and the renderer stats
 * (`rendererStats`), which need the scene's own Pixi application. The scene
 * loads this module lazily, and only where `__BB_TEST_HARNESS__` is on, as
 * CanvasStage loads the rest of the harness: so no other build holds either
 * (`scripts/check-bundle.mjs` proves it). Renders nothing.
 */
import type { ApplicationRef } from '@pixi/react';
import type { Container } from 'pixi.js';

import { useExportCapture } from './exportCapture';
import { useRendererStats } from './rendererStats';

export interface SceneProbesProps {
  appRef: React.RefObject<ApplicationRef | null>;
  exportContainerRef: React.RefObject<Container | null>;
  rendererReady: boolean;
}

export default function SceneProbes({ appRef, exportContainerRef, rendererReady }: SceneProbesProps) {
  useExportCapture({ appRef, exportContainerRef });
  useRendererStats({ appRef, rendererReady });
  return null;
}
