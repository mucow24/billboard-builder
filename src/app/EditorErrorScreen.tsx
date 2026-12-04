import { useState } from 'react';

import { downloadWorkingCopy, startBlank } from './editorRecovery';
import { getErrorMessage } from '../editor/actions/errorUtils';

/**
 * What `EditorErrorBoundary` shows in place of the editor that threw `error`.
 * Plain DOM and the recovery functions only: anything more could be what broke.
 */
export function EditorErrorScreen({ error, reload }: { error: unknown; reload: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const download = () => {
    setProblem(null);
    downloadWorkingCopy().catch((downloadError: unknown) => {
      setProblem(`The canvas could not be downloaded: ${getErrorMessage(downloadError, 'Unknown error.')}`);
    });
  };
  const blank = () => {
    setProblem(null);
    setBusy(true);
    startBlank(error, reload).catch((setAsideError: unknown) => {
      setBusy(false);
      setProblem(
        `The canvas could not be set aside, so it was left as it is: ${getErrorMessage(setAsideError, 'Unknown error.')}`,
      );
    });
  };

  return (
    <div className="app-shell editor-error">
      <section className="app-status app-status-error editor-error-panel" role="alert" aria-labelledby="editor-error-title">
        <h1 id="editor-error-title" className="editor-error-title">
          The editor stopped working
        </h1>
        <p className="editor-error-detail">{getErrorMessage(error, String(error))}</p>
        <p>
          Reload to try again, or download the canvas to keep a copy of it. Start blank sets the
          canvas stored in this browser aside, without deleting it, and opens an empty one; a
          banner then offers to download or discard it.
        </p>
        <div className="editor-error-actions">
          <button type="button" className="library-button" onClick={reload} disabled={busy}>
            Reload
          </button>
          <button type="button" className="library-button" onClick={download} disabled={busy}>
            Download working copy
          </button>
          <button type="button" className="library-button" onClick={blank} disabled={busy}>
            Start blank
          </button>
        </div>
        {problem ? <p className="editor-error-problem">{problem}</p> : null}
      </section>
    </div>
  );
}
