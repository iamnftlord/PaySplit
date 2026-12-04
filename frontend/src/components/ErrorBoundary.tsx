import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Unhandled UI error:", error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <main className="container">
          <section className="card" role="alert">
            <h1>Something went wrong</h1>
            <p className="subtitle">
              An unexpected error occurred while rendering PaySplit.
            </p>
            <button type="button" onClick={this.handleReset}>
              Try again
            </button>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}
