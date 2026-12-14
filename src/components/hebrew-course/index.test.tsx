import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HebrewCourse, hebrewCourseMeta } from "./index";

function renderCourse() {
  const view = document.createElement("div");
  view.innerHTML = renderToStaticMarkup(<HebrewCourse />);
  return view;
}

describe("Hebrew introduction to the free course", () => {
  it("explains the candle and its range with text and a native disclosure before hydration", () => {
    const view = renderCourse();
    expect(view.querySelector("h1")?.textContent).toBe(hebrewCourseMeta.title);
    const [high, close, open, low] = Array.from(view.querySelectorAll("figure dd"), node => Number(node.textContent));
    const solution = view.querySelector("details");
    expect(solution?.querySelector("summary")).toBeTruthy();
    expect(solution?.textContent).toContain(`${high} − ${low} = ${high - low}`);
    expect(solution?.textContent).toContain(`${close} − ${open} = ${close - open}`);
    expect(solution?.textContent).toContain(`${(close - open) * 100 / open}%`);
  });

  it("describes the access requirement and hands off to the two supported Academy locales", () => {
    const view = renderCourse();
    const entry = view.querySelector("#academy");
    expect(entry?.textContent).toContain("כתובת דוא״ל מאומתת");
    expect(entry?.textContent).toContain("18 ומעלה");
    expect(Array.from(view.querySelectorAll("#academy a"), node => node.getAttribute("href"))).toEqual([
      "/en/academy", "/ar/academy",
    ]);
    expect(view.querySelector('a[href*="/lessons/"]')).toBeNull();
    expect(view.querySelector('a[href="/he/trading-journal"]')).toBeTruthy();
  });
});
