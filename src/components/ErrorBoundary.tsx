import React from 'react';
import {AlertTriangle, RefreshCw} from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  {children: React.ReactNode},
  ErrorBoundaryState
> {
  constructor(props: {children: React.ReactNode}) {
    super(props);
    this.state = {hasError: false, message: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let readable = error.message || 'Something went wrong.';
    try {
      const parsed = JSON.parse(error.message) as {error?: string; path?: string};
      if (parsed?.error) {
        readable = parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
      }
    } catch {
      // keep original message
    }
    return {hasError: true, message: readable};
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FAF6EE] flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-[20px] border border-[#0F3D2E]/15 shadow-[0_14px_34px_rgba(15,61,46,0.08)] p-6 sm:p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-[12px] border border-[#C9A24B]/45 bg-[#F4EEDF] text-[#0F3D2E] flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 text-[#D9694A]" />
            </div>
            <h2 className="font-display text-2xl font-bold text-[#0F3D2E]">
              Sync or App Error
            </h2>
            <p className="text-xs text-[#6B726F] font-medium break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] rounded-[10px] bg-[#0F3D2E] hover:bg-[#164E3B] text-white font-mono-num text-xs font-semibold uppercase tracking-[0.06em] inline-flex items-center justify-center gap-2 shadow-[0_6px_16px_rgba(15,61,46,0.18)] transition"
            >
              <RefreshCw className="w-4 h-4 text-[#C9A24B]" />
              <span>Reload App</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
