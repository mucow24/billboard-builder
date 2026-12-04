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

/**
 * What a set-aside record held, as the banner names it: in a sentence, and in
 * its buttons' names, and whether it is one thing or several.
 */
const SUBJECTS: Record<SetAsideSummary['source'], { sentence: string; name: string; one: boolean }> = {
  'working-copy': { sentence: 'The canvas stored in this browser', name: 'the canvas', one: true },
  favorites: { sentence: 'Your favorites', name: 'the favorites', one: false },
  'legacy-favorites': { sentence: 'Your favorites', name: 'the favorites', one: false },
  'favorite-fonts': { sentence: 'Your favorite fonts', name: 'the favorite fonts', one: false },
  'crashed-working-copy': {
    sentence: 'The canvas open when the editor stopped working',
    name: 'the canvas',
    one: true,
  },
  'favorite-record': { sentence: 'A favorite', name: 'the favorite', one: true },
  'favorite-font-record': { sentence: 'A favorite font', name: 'the favorite font', one: true },
  'favorite-order-record': {
    sentence: 'The order of your favorites',
    name: 'the order of the favorites',
    one: true,
  },
  'uploaded-font-record': { sentence: 'An imported font file', name: 'the imported font file', one: true },
};

/** What a record of these sources is called before its name, when it has one. */
const NAMED: Partial<Record<SetAsideSummary['source'], string>> = {
  'favorite-font-record': 'favorite font',
  'uploaded-font-record': 'imported font file',
};

// Curly quotes around a name, by code point.
const OPEN_QUOTE = String.fromCharCode(0x201c);
const CLOSE_QUOTE = String.fromCharCode(0x201d);

/** How the banner names `record`: by its name, when it has one, as a favorite font or an imported font file does. */
function subjectOf(record: SetAsideSummary): { sentence: string; name: string; one: boolean } {
  const subject = SUBJECTS[record.source];
  const kind = NAMED[record.source];
  if (kind && record.name) {
    const quoted = `${OPEN_QUOTE}${record.name}${CLOSE_QUOTE}`;
    return { sentence: `The ${kind} ${quoted}`, name: `the ${kind} ${quoted}`, one: true };
  }
  return subject;
}

function formatDate(at: string): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** The sentence that says what happened to `record`, and what follows from it. */
function describeSetAside(record: SetAsideSummary, holdsAutosave: boolean): string {
  const { sentence: subject, one } = subjectOf(record);
  if (record.source === 'crashed-working-copy') {
    return `${subject} was set aside on ${formatDate(record.at)}, when you chose Start blank.`;
  }
  const verb = one ? 'it was' : 'they were';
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
          const { name } = subjectOf(record);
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
