import type { SetAsideSummary } from '../persistence/setAsideStore';

interface SetAsideBannerProps {
  /** What is set aside, oldest first. The banner shows nothing when this is empty. */
  records: readonly SetAsideSummary[];
  /**
   * The record that keeps autosave off: the canvas startup set aside this
   * session (`selectAutosaveHeldBy`). Null when autosave is not held by one.
   */
  autosaveHeldBy?: string | null;
  onDownload: (id: string) => void;
  onDiscard: (id: string) => void;
}

/** What a set-aside record held, as the banner names it: in a sentence, and in its buttons' names. */
const SUBJECTS: Record<SetAsideSummary['source'], { sentence: string; name: string }> = {
  'working-copy': { sentence: 'The canvas stored in this browser', name: 'the canvas' },
  favorites: { sentence: 'Your favorites', name: 'the favorites' },
  'legacy-favorites': { sentence: 'Your favorites', name: 'the favorites' },
  'favorite-fonts': { sentence: 'Your favorite fonts', name: 'the favorite fonts' },
  'crashed-working-copy': { sentence: 'The canvas open when the editor stopped working', name: 'the canvas' },
};

function formatDate(at: string): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The sentence that says what happened to `record`, and what follows from it. */
function describeSetAside(record: SetAsideSummary, holdsAutosave: boolean): string {
  const subject = SUBJECTS[record.source].sentence;
  if (record.source === 'crashed-working-copy') {
    return `${subject} was set aside on ${formatDate(record.at)}, when you chose Start blank.`;
  }
  const verb = record.source === 'working-copy' ? 'it was' : 'they were';
  const consequence = holdsAutosave
    ? ' Changes are not stored in this browser this session, unless you discard it.'
    : '';
  return `${subject} could not be read, so ${verb} set aside on ${formatDate(record.at)}.${consequence}`;
}

/**
 * Shown at every start while anything stored could not be read and was set
 * aside (`setAsideStore`). It is kept until the user discards it: Download
 * saves it as it was stored, Discard deletes it for good.
 */
export function SetAsideBanner({ records, autosaveHeldBy = null, onDownload, onDiscard }: SetAsideBannerProps) {
  if (records.length === 0) {
    return null;
  }
  return (
    <section
      className="app-status app-status-warning set-aside-banner"
      aria-label="Data that could not be read"
      data-testid="set-aside-banner"
    >
      <ul className="set-aside-list">
        {records.map((record) => {
          const { name } = SUBJECTS[record.source];
          return (
            <li key={record.id} className="set-aside-item">
              <p className="set-aside-message">{describeSetAside(record, record.id === autosaveHeldBy)}</p>
              <div className="set-aside-actions">
                <button
                  type="button"
                  className="library-button"
                  aria-label={`Download ${name}`}
                  onClick={() => onDownload(record.id)}
                >
                  Download
                </button>
                <button
                  type="button"
                  className="library-button library-button-danger"
                  aria-label={`Discard ${name}`}
                  onClick={() => onDiscard(record.id)}
                >
                  Discard
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="set-aside-note">
        While anything is set aside, imported fonts are kept even if nothing uses them.
      </p>
    </section>
  );
}
