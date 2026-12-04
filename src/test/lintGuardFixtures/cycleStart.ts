// A fixture for lintGuards.test.ts, which lints code under this file's path
// that imports cycleEnd.ts. cycleEnd.ts imports this file, so that code closes
// an import cycle. The files on disk form no cycle, so the tree lints clean.
export const cycleStart = 'start';
