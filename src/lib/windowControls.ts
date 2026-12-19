import { getCurrentWindow } from "@tauri-apps/api/window";

function hasTauriWindow(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ !==
      "undefined"
  );
}

export const windowControls = {
  async minimize(): Promise<void> {
    if (!hasTauriWindow()) return;
    await getCurrentWindow().minimize();
  },

  async toggleMaximize(): Promise<boolean> {
    if (!hasTauriWindow()) return false;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return win.isMaximized();
  },

  async close(): Promise<void> {
    if (!hasTauriWindow()) return;
    await getCurrentWindow().close();
  },

  async isMaximized(): Promise<boolean> {
    if (!hasTauriWindow()) return false;
    return getCurrentWindow().isMaximized();
  },

  async onResized(handler: () => void): Promise<() => void> {
    if (!hasTauriWindow()) return () => {};
    return getCurrentWindow().onResized(handler);
  },
};
