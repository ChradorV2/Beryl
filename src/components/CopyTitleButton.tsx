import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

export interface CopyTitleButtonProps {
  title: string;
  className?: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function CopyTitleButton({ title, className = "" }: CopyTitleButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [title]);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(title);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 1500);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? `Copied ${title}` : `Copy title ${title}`}
      title={copied ? "Copied!" : "Copy title"}
      data-testid="copy-title-btn"
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#76C6D8]/20 bg-[#0D161D]/85 text-[#8BA3B2] transition-colors duration-150 hover:border-[#5CC2D6]/55 hover:bg-[#182630] hover:text-[#EDF4F7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#67D0E4]/70 ${className}`}
    >
      {copied ? (
        <Check strokeWidth={2} className="h-3.5 w-3.5 text-[#72E3AD]" />
      ) : (
        <Copy strokeWidth={1.6} className="h-3.5 w-3.5" />
      )}
    </button>
  );
}
