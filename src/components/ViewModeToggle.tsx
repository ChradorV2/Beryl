import { LayoutGrid, List } from "lucide-react";

export type ViewMode = "grid" | "list";

export interface ViewModeToggleProps {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}

export function ViewModeToggle({ value, onChange }: ViewModeToggleProps) {
  return (
    <div
      role="group"
      aria-label="View layout"
      className="inline-flex h-9 items-center rounded-lg border border-[#EDEDED]/[0.08] bg-[#19191B] p-1"
    >
      <button
        type="button"
        onClick={() => onChange("grid")}
        aria-label="Grid view"
        aria-pressed={value === "grid"}
        className={`inline-flex h-7 items-center gap-2 rounded px-3 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60 ${
          value === "grid"
            ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
            : "text-[#85858B] hover:text-[#EDEDED]"
        }`}
      >
        <LayoutGrid strokeWidth={1.5} className="h-4 w-4" />
        <span className="hidden sm:inline">Grid</span>
      </button>
      <button
        type="button"
        onClick={() => onChange("list")}
        aria-label="List view"
        aria-pressed={value === "list"}
        className={`inline-flex h-7 items-center gap-2 rounded px-3 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5CC2D6]/60 ${
          value === "list"
            ? "bg-[#232325] text-[#EDEDED] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
            : "text-[#85858B] hover:text-[#EDEDED]"
        }`}
      >
        <List strokeWidth={1.5} className="h-4 w-4" />
        <span className="hidden sm:inline">List</span>
      </button>
    </div>
  );
}
