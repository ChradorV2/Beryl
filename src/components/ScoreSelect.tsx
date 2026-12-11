import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { ScoreIcon, getScoreColorClass } from "./ScoreIcon";

export interface MalScoreOption {
  value: number;
  label: string;
}

export const MAL_SCORE_OPTIONS: MalScoreOption[] = [
  { value: 0, label: "Unscored" },
  { value: 10, label: "(10) Masterpiece" },
  { value: 9, label: "(9) Great" },
  { value: 8, label: "(8) Very Good" },
  { value: 7, label: "(7) Good" },
  { value: 6, label: "(6) Fine" },
  { value: 5, label: "(5) Average" },
  { value: 4, label: "(4) Bad" },
  { value: 3, label: "(3) Very Bad" },
  { value: 2, label: "(2) Horrible" },
  { value: 1, label: "(1) Appalling" },
];

export function formatMalScoreLabel(score: number): string {
  const rounded = Number.isFinite(score) && score > 0 ? Math.min(10, Math.max(1, Math.round(score))) : 0;
  return MAL_SCORE_OPTIONS.find((opt) => opt.value === rounded)?.label ?? "Unscored";
}

export interface ScoreSelectProps {
  value: number;
  onChange: (nextScore: number) => void;
  ariaLabel?: string;
}

export function ScoreSelect({
  value,
  onChange,
  ariaLabel = "Score",
}: ScoreSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const normalizedValue =
    Number.isFinite(value) && value > 0 ? Math.min(10, Math.max(1, Math.round(value))) : 0;
  const selectedOption =
    MAL_SCORE_OPTIONS.find((opt) => opt.value === normalizedValue) ?? MAL_SCORE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
        className="mineral-input flex h-9 w-full items-center justify-between gap-2 px-3 text-left text-sm"
      >
        <span className="flex min-w-0 items-center gap-2">
          <ScoreIcon score={selectedOption.value} className="h-4 w-4" />
          <span
            className={`truncate font-mono text-sm tabular-nums ${
              selectedOption.value > 0 ? getScoreColorClass(selectedOption.value) : "text-[#9BB0BE]"
            }`}
          >
            {selectedOption.label}
          </span>
        </span>
        <ChevronDown
          strokeWidth={1.5}
          className={`h-4 w-4 shrink-0 text-[#758D9D] transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div className="mineral-panel absolute right-0 left-0 z-40 mt-1 shadow-[0_14px_34px_rgba(3,9,13,0.78)]">
          <ul
            role="listbox"
            aria-label={ariaLabel}
            className="max-h-64 overflow-y-auto py-1"
          >
            {MAL_SCORE_OPTIONS.map((opt) => {
              const isSelected = opt.value === selectedOption.value;
              return (
                <li
                  key={opt.value}
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm transition-colors duration-100 ${
                    isSelected
                      ? "bg-[#19424F] text-[#EDF4F7]"
                      : "text-[#EDF4F7] hover:bg-[#1B2933]"
                  }`}
                >
                  <ScoreIcon score={opt.value} className="h-4 w-4" />
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      opt.value > 0 ? getScoreColorClass(opt.value) : "text-[#9BB0BE]"
                    }`}
                  >
                    {opt.label}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
