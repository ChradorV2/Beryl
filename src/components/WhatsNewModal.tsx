import { Fragment, useEffect } from "react";
import { ExternalLink, Sparkles, X } from "lucide-react";
import { tauriApi } from "../lib/tauri";
import type { WhatsNewInfo } from "../lib/types";

export interface WhatsNewModalProps {
  info: WhatsNewInfo | null;
  onDismiss: () => void;
}

function renderInlineFormatting(text: string) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded border border-[#76C6D8]/20 bg-[#0A1116] px-1 py-0.5 font-mono text-[11px] text-[#8CE6F7]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#EDF4F7]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function formatPublishedDate(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}

export function WhatsNewModal({ info, onDismiss }: WhatsNewModalProps) {
  useEffect(() => {
    if (!info) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onDismiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [info, onDismiss]);

  if (!info) return null;

  const publishedLabel = formatPublishedDate(info.publishedAt);
  const lines = info.releaseNotes.replace(/\r\n/g, "\n").split("\n");

  const handleOpenRelease = () => {
    if (!info.releaseUrl) return;
    void tauriApi.openExternalUrl(info.releaseUrl).catch(() => {
      window.open(info.releaseUrl, "_blank", "noopener,noreferrer");
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`What's New in Beryl v${info.version}`}
      data-testid="whats-new-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04090D]/80 p-4 backdrop-blur-[2px]"
    >
      <div className="mineral-panel relative flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden shadow-[0_22px_58px_rgba(2,7,11,0.82)]">
        <div className="flex items-start justify-between gap-4 border-b border-[#76C6D8]/[0.14] bg-[#0B1319]/90 px-6 py-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.06em] text-[#67D0E4]">
                <Sparkles strokeWidth={1.75} className="h-3.5 w-3.5" />
                <span>What&apos;s New</span>
              </span>
              <span className="mineral-clasp border border-[#38A3B8]/45 bg-[#143641] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#8CE6F7]">
                v{info.version}
              </span>
              {info.previousVersion && (
                <span className="font-mono text-[11px] text-[#758D9D]">
                  from v{info.previousVersion}
                </span>
              )}
              {publishedLabel && (
                <span className="text-[11px] text-[#758D9D]">· {publishedLabel}</span>
              )}
            </div>
            <h2 className="font-display text-lg font-semibold text-[#EDF4F7]">
              {info.releaseName || `Beryl v${info.version}`}
            </h2>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close What's New"
            className="gem-btn gem-btn-sm h-8 w-8 shrink-0 text-[#9BB0BE] hover:text-[#EDF4F7]"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto px-6 py-5 text-xs leading-relaxed text-[#B6C8D4]">
          {lines.map((rawLine, idx) => {
            const line = rawLine.trim();
            if (!line) {
              return <div key={idx} className="h-1.5" />;
            }
            const headingMatch = /^#{1,3}\s+(.+)$/.exec(line);
            if (headingMatch) {
              return (
                <h3
                  key={idx}
                  className="pt-2 font-display text-sm font-semibold text-[#EDF4F7] first:pt-0"
                >
                  {renderInlineFormatting(headingMatch[1])}
                </h3>
              );
            }
            const bulletMatch = /^[-*•]\s+(.+)$/.exec(line);
            if (bulletMatch) {
              return (
                <div key={idx} className="flex items-start gap-2 pl-1">
                  <span
                    aria-hidden="true"
                    className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#5CC2D6]"
                  />
                  <p className="min-w-0 flex-1">{renderInlineFormatting(bulletMatch[1])}</p>
                </div>
              );
            }
            return <p key={idx}>{renderInlineFormatting(line)}</p>;
          })}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[#76C6D8]/[0.14] bg-[#0B1319]/90 px-6 py-3.5">
          {info.releaseUrl ? (
            <button
              type="button"
              onClick={handleOpenRelease}
              className="gem-btn gem-btn-sm h-8 gap-1.5 px-3 text-xs"
            >
              <ExternalLink strokeWidth={1.5} className="h-3.5 w-3.5 text-[#67D0E4]" />
              <span>View on GitHub</span>
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onDismiss}
            className="gem-btn gem-btn-beryl h-8 px-4 text-xs"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
