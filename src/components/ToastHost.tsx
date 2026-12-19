import { useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { ToastItem, ToastVariant } from "../lib/types";
import { useAppStore } from "../store/appStore";

function ToastCard({ toast }: { toast: ToastItem }) {
  const dismissToast = useAppStore((s) => s.dismissToast);
  const variant: ToastVariant = toast.variant ?? "info";
  const durationMs =
    toast.durationMs ?? (toast.action || toast.secondaryAction ? 8000 : 5000);

  useEffect(() => {
    if (durationMs <= 0) return;
    const timer = window.setTimeout(() => {
      dismissToast(toast.id);
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [dismissToast, durationMs, toast.id]);

  const variantIcon = {
    success: <CheckCircle2 strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#4CC38A]" />,
    info: <Info strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#5CC2D6]" />,
    warning: <AlertTriangle strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#D9A14A]" />,
    error: <XCircle strokeWidth={1.5} className="h-4 w-4 shrink-0 text-[#E5484D]" />,
  }[variant];

  const handleAction = async (action?: ToastItem["action"]) => {
    if (!action) return;
    try {
      await action.onClick();
    } finally {
      dismissToast(toast.id);
    }
  };

  return (
    <div
      role="status"
      className="mineral-panel pointer-events-auto flex items-start gap-3 p-4 text-[#EDF4F7] shadow-[0_12px_30px_rgba(3,9,13,0.62)]"
    >
      <div className="mt-0.5">{variantIcon}</div>
      <div className="min-w-0 flex-1">
        <p className="font-display text-sm font-semibold leading-snug text-[#EDF4F7]">{toast.title}</p>
        {toast.description && (
          <p className="mt-1 text-xs leading-relaxed text-[#9BB0BE]">
            {toast.description}
          </p>
        )}
        {(toast.action || toast.secondaryAction) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {toast.action && (
              <button
                type="button"
                onClick={() => void handleAction(toast.action)}
                className="gem-btn gem-btn-beryl gem-btn-sm h-7 px-3 text-xs"
              >
                {toast.action.label}
              </button>
            )}
            {toast.secondaryAction && (
              <button
                type="button"
                onClick={() => void handleAction(toast.secondaryAction)}
                className="gem-btn gem-btn-sm h-7 px-3 text-xs"
              >
                {toast.secondaryAction.label}
              </button>
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={() => dismissToast(toast.id)}
        aria-label="Dismiss notification"
        className="rounded p-1 text-[#758D9D] transition-colors duration-150 hover:bg-[#1B2933] hover:text-[#EDF4F7]"
      >
        <X strokeWidth={1.5} className="h-4 w-4" />
      </button>
    </div>
  );
}

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-6 bottom-6 z-50 flex w-full max-w-sm flex-col gap-3"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
