export interface AlertBannerAction {
  label: string;
  onClick: () => void;
}

interface AlertBannerProps {
  /** The banner's accessible name. */
  label: string;
  message: string;
  actions: readonly AlertBannerAction[];
  testId?: string;
}

/**
 * A red banner that stays until what it reports is over, with the buttons
 * that deal with it: shown at the bottom of the canvas, above the set-aside banner.
 */
export function AlertBanner({ label, message, actions, testId }: AlertBannerProps) {
  return (
    <section className="app-status app-status-error alert-banner" role="alert" aria-label={label} data-testid={testId}>
      <p className="alert-banner-message">{message}</p>
      <div className="alert-banner-actions">
        {actions.map((action) => (
          <button key={action.label} type="button" className="library-button" onClick={action.onClick}>
            {action.label}
          </button>
        ))}
      </div>
    </section>
  );
}
