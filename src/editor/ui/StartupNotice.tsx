/** Why the editor cannot start yet. */
export type StartupNoticeReason = 'other-tab' | 'upgrade-blocked';

const NOTICES: Record<StartupNoticeReason, { title: string; text: string }> = {
  'other-tab': {
    title: 'Billboard Builder is open in another tab',
    text: 'Only one tab can work on your canvas at a time. This tab opens the editor by itself when the other tab is closed.',
  },
  'upgrade-blocked': {
    title: "Close Billboard Builder's other tabs",
    text: 'A tab running an older version of the app keeps this one from updating how your work is stored. This tab goes on by itself once that tab is closed.',
  },
};

/**
 * Shown in place of the editor while it waits for something only the user
 * can end: what it waits for, and that it goes on by itself. Nothing to click.
 */
export function StartupNotice({ reason }: { reason: StartupNoticeReason }) {
  const { title, text } = NOTICES[reason];
  return (
    <main className="startup-notice" data-testid="startup-notice">
      <div className="startup-notice-card" role="status">
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </main>
  );
}
