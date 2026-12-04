import { useEffect, useId, useRef } from 'react';

import type { BrokenImagesRequest } from '../actions/brokenImages';
import { useModalDialog } from './useModalDialog';

interface BrokenImagesDialogProps {
  request: Pick<BrokenImagesRequest, 'images' | 'hiddenCount'>;
  onAnswer: (answer: 'remove' | 'cancel') => void;
}

/** The canvas's broken-image marker in small, beside the words that describe it. */
function MarkerDrawing() {
  return (
    <svg className="broken-images-marker" viewBox="0 0 30 20" width="30" height="20" aria-hidden="true">
      <rect x="1.5" y="1.5" width="27" height="17" fill="rgb(224 0 0 / 0.3)" stroke="#e00000" strokeWidth="3" />
      <path d="M3 3 27 17 M27 3 3 17" stroke="#e00000" strokeWidth="3" />
    </svg>
  );
}

/**
 * Asked in place of an export (PNG, the clipboard or SVG) when the canvas shows
 * an image that could not be loaded: it says which, what they look like on the
 * canvas, and that nothing is exported until they are removed (the app has no
 * way to replace an image's file: the user adds the file again).
 * Cancel has the focus, so Enter does not remove anything; Escape and a click
 * beside the dialog cancel too.
 */
export function BrokenImagesDialog({ request, onAnswer }: BrokenImagesDialogProps) {
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const handleKeyDown = useModalDialog(dialogRef, () => onAnswer('cancel'));

  useEffect(() => {
    cancelButtonRef.current?.focus();
  }, []);

  const count = request.images.length;
  const one = count === 1;
  const names = request.images.map((image) => `“${image.name}”`).join(', ');
  const hidden = request.hiddenCount;

  return (
    <div
      className="library-backdrop unsaved-changes-backdrop"
      data-testid="broken-images-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onAnswer('cancel');
        }
      }}
    >
      <div
        ref={dialogRef}
        className="library-dialog unsaved-changes-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <h2 id={titleId} className="library-title">
          {one ? 'A broken image blocks the export' : `${count} broken images block the export`}
        </h2>
        <div className="broken-images-body">
          <MarkerDrawing />
          <div id={messageId} className="unsaved-changes-message broken-images-message">
            <p>
              {one ? 'An image could not be loaded: ' : `${count} images could not be loaded: `}
              {names}. On the canvas {one ? 'it is' : 'each is'} shown as a red box with a cross.
            </p>
            <p>
              Nothing can be exported until {one ? 'it is' : 'they are'} removed. Removing {one ? 'it' : 'them'}{' '}
              can be undone. To show {one ? 'the picture, add its file' : 'the pictures, add their files'} again.
            </p>
            {hidden > 0 ? (
              <p>
                {hidden === 1 ? 'A hidden image' : `${hidden} hidden images`} could not be loaded either. Hidden
                layers are not exported, so {hidden === 1 ? 'it does' : 'they do'} not block the export and{' '}
                {hidden === 1 ? 'is' : 'are'} not removed.
              </p>
            ) : null}
          </div>
        </div>
        <div className="unsaved-changes-actions">
          <button
            type="button"
            className="library-button library-button-danger"
            onClick={() => onAnswer('remove')}
          >
            {one ? 'Remove 1 broken image and export' : `Remove ${count} broken images and export`}
          </button>
          <button ref={cancelButtonRef} type="button" className="library-button" onClick={() => onAnswer('cancel')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
