import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AssistantMessage } from "@/components/planner/assistant-message";

describe("AssistantMessage list rendering", () => {
  it("renders Persian-numbered lists as a real ordered list", () => {
    const { container } = render(
      <AssistantMessage content={"برای شروع:\n\n۱. **تعریف اهداف:** مشخص کنید چه می‌خواهید.\n۲. **برنامه‌ریزی:** آن را خرد کنید.\n۳. **زمان‌بندی:** در تقویم بگذارید.\n\nهدف مشخصی دارید؟"} />,
    );
    const items = container.querySelectorAll("ol.assistant-markdown-list > li");
    expect(items.length).toBe(3);
    expect(items[0]?.textContent).toContain("تعریف اهداف");
    expect(container.querySelector(".assistant-markdown")?.getAttribute("dir")).toBe("auto");
    expect(screen.getByText(/هدف مشخصی دارید/)).toBeTruthy();
  });

  it("folds continuation lines into the current list item", () => {
    const { container } = render(
      <AssistantMessage content={"1. First step with a long explanation\nthat continues here.\n2. Second step"} />,
    );
    const items = container.querySelectorAll("ol.assistant-markdown-list > li");
    expect(items.length).toBe(2);
    expect(items[0]?.textContent).toContain("continues here");
  });

  it("still renders Arabic-Indic and Western numbered lists", () => {
    const { container } = render(<AssistantMessage content={"١. مورد اول\n٢. مورد دوم"} />);
    expect(container.querySelectorAll("ol.assistant-markdown-list > li").length).toBe(2);
  });
});
