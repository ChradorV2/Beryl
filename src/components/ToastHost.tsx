import { useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import type { ToastItem, ToastVariant } from "../lib/types";
import { useAppStore } from "../store/appStore";

function ToastCard({ toast }: { toast: ToastItem }) {
  const dismissToast = useAppStore((s) => s.dismissToast);
  const variant: ToastVariant = toast.variant ?? "info";
  const durationMs = toast.durationMs ?? (toast.action ? 8000 : 5000);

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

  const handleAction = async () => {
    if (!toast.action) return;
    try {
      await toast.action.onClick();
    } finally {
      dismissToast(toast.id);
    }
  };

  return (
    <div
      role="status"
      className="pointer-events-auto flex items-start gap-3 rounded-xl border border-[#EDEDED]/[0.1] bg-[#19191B] p-4 text-[#EDEDED] shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
    >
      <div className="mt-0.5">{variantIcon}</div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium leading-snug text-[#EDEDED]">{toast.title}</p>
        {toast.description && (
          <p className="mt-1 text-xs leading-relaxed text-[#A1A1A6]">
            {toast.description}
          </p>
        )}
        {toast.action && (
          <button
            type="button"
            onClick={() => void handleAction()}
            className="mt-2 inline-flex h-7 items-center rounded border border-[#EDEDED]/[0.1] bg-[#232325] px-3 text-xs font-medium text-[#5CC2D6] transition-colors duration-150 hover:bg-[#2B2B2E] active:scale-[0.98]"
          >
            {toast.action.label}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={() => dismissToast(toast.id)}
        aria-label="Dismiss notification"
        className="rounded p-1 text-[#85858B] transition-colors duration-150 hover:bg-[#232325] hover:text-[#EDEDED]"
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
