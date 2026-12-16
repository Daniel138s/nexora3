import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => cleanup());

// jsdom has no layout engine; these are harmless stubs used by the UI.
Element.prototype.scrollIntoView = () => {};
