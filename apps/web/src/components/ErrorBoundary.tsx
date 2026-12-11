import { Component, type ReactNode } from 'react';

/** Keeps one broken page from blanking the whole app. Also catches a page file that no longer exists after a redeploy. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="p-8 max-w-xl space-y-3" role="alert">
        <h1 className="text-lg font-semibold">This page stopped working</h1>
        <p className="text-sm text-ink2">Reloading usually fixes it. Investigations you saved are not affected.</p>
        <p className="mono text-xs text-ink3 break-words">{this.state.error.message}</p>
        <button className="btn" onClick={() => location.reload()}>
          Reload page
        </button>
      </div>
    );
  }
}
