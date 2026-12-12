import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useAppStore } from "../../store/appStore";
import { Sidebar } from "../Sidebar";

describe("Sidebar brand gem icon", () => {
  beforeEach(() => {
    useAppStore.setState({
      activeTab: "currentlyWatching",
      sidebarCollapsed: false,
      animeList: [],
      mangaList: [],
      playbackState: null,
      qbitDownloads: [],
      updateInfo: null,
      updateBannerVisible: false,
    });
  });

  it("renders enlarged shell-less Beryl gem icon in top-left header", () => {
    render(<Sidebar />);

    const icon = screen.getByTestId("sidebar-brand-icon");
    expect(icon.tagName.toLowerCase()).toBe("svg");
    expect(icon.getAttribute("class")).toContain("h-8");
    expect(icon.getAttribute("class")).toContain("w-8");
    expect(icon.querySelector("rect")).toBeNull();
  });
});
