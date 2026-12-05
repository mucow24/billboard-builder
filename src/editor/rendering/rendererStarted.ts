/*
 * Whether the canvas's renderer has started on this page: Pixi's
 * `<Application>` has finished its init, so the renderer's code (chunks Pixi
 * loads with import()) is in. Startup holds the background fonts back until
 * then (`runEditorStartup`), so that code does not share the network with them.
 */

let markStarted: () => void = () => {};
const started = new Promise<void>((resolve) => {
  markStarted = resolve;
});

/** Settles once the renderer has started on this page; never rejects. */
export function whenRendererStarted(): Promise<void> {
  return started;
}

/** The renderer has started. Later calls change nothing. */
export function markRendererStarted(): void {
  markStarted();
}
