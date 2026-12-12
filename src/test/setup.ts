import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { clearTabState } from "../lib/tabStateCache";

afterEach(() => {
  clearTabState();
});
