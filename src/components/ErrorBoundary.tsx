import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  details: string | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    message: '',
    details: null,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const rawMessage = typeof error?.message === 'string' ? error.message.trim() : '';
    let parsedMessage = 'An unexpected application error occurred.';
    let parsedDetails: string | null = null;

    try {
      const parsed = JSON.parse(rawMessage) as {
        error?: unknown;
        operationType?: unknown;
      };
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
        const op =
          typeof parsed.operationType === 'string' && /^[a-zA-Z_-]{1,24}$/.test(parsed.operationType)
            ? parsed.operationType
            : 'operation';
        parsedMessage = `Database ${op} error`;
        parsedDetails = parsed.error.trim().slice(0, 180);
      }
    } catch {
      if (rawMessage.length > 0) {
        parsedDetails = rawMessage.slice(0, 180);
      }
    }

    return {
      hasError: true,
      message: parsedMessage,
      details: parsedDetails,
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('Application ErrorBoundary caught error:', error, errorInfo);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '', details: null });
    window.location.reload();
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-4">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-lg font-semibold font-display">{this.state.message}</h1>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-4">
              {this.state.details ??
                'Something went wrong while synchronizing workspace state. Reloading restores your active session.'}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
