export function LoadingRow({ label }: { label: string }): React.JSX.Element {
  return (
    <div className="loading-row">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  )
}

interface ErrorNoticeProps {
  message: string
  // Accessible name for the button; must start with "Retry" (the visible
  // text) and say what it reloads, so several Retry buttons are distinct.
  retryLabel: string
  onRetry: () => void
}

// Only ever rendered while its source isn't loading, so there's no separate
// "retrying" state to show here — once Retry is clicked, the source's
// loading flag flips true and this notice is replaced by the LoadingRow
// branch until the retry settles.
export function ErrorNotice({ message, retryLabel, onRetry }: ErrorNoticeProps): React.JSX.Element {
  return (
    <div className="alert alert-danger alert-inline alert-with-action" role="alert">
      <span>{message}</span>
      <button type="button" className="btn btn-secondary" aria-label={retryLabel} onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}
