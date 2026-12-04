import { Component, type ReactNode } from 'react';

import { EditorErrorScreen } from './EditorErrorScreen';

interface EditorErrorBoundaryProps {
  children: ReactNode;
  /** Reloads the page: Reload, and Start blank once the canvas is set aside. */
  reload?: () => void;
}

interface EditorErrorBoundaryState {
  /** What the editor threw while rendering, once it has; it is then not rendered again. */
  error: { value: unknown } | null;
}

function reloadPage() {
  window.location.reload();
}

/**
 * Catches what the editor throws while rendering and shows a way out in its
 * place: Reload, Download working copy, and Start blank, which sets the stored
 * canvas aside instead of deleting it. Errors thrown outside rendering (event
 * handlers, the canvas's drawing loop, promises) are `listenForUncaughtErrors`'s.
 */
export class EditorErrorBoundary extends Component<EditorErrorBoundaryProps, EditorErrorBoundaryState> {
  state: EditorErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): EditorErrorBoundaryState {
    return { error: { value: error } };
  }

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }
    return <EditorErrorScreen error={error.value} reload={this.props.reload ?? reloadPage} />;
  }
}
