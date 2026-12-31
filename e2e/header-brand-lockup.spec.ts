import { expect, test } from "@playwright/test";

const VIEWPORT_WIDTHS = [320, 360, 390, 430, 640, 768, 1024, 1280, 1363, 1440, 1920];

test.describe("Header brand lockup", () => {
  for (const locale of ["en", "ar"] as const) {
    for (const width of VIEWPORT_WIDTHS) {
      test(`keeps the full ${locale} lockup visible at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.request.post("/api/auth/logout").catch(() => {});
        await page.goto(`/${locale}`);

        const lockup = page.locator("header span[aria-label]").first();
        await expect(lockup).toBeVisible();
        await expect(lockup).toContainText("Alpha Traders");
        await expect(lockup).toContainText(locale === "ar" ? "الأكاديمية والسوق" : "Academy & Exchange");

        const layout = await page.locator("header > .section-container").first().evaluate((row) => {
          const brandLink = row.querySelector(":scope > a");
          const controls = row.lastElementChild;
          if (!(brandLink instanceof HTMLElement) || !(controls instanceof HTMLElement)) return null;

          const brandRect = brandLink.getBoundingClientRect();
          const controlsRect = controls.getBoundingClientRect();
          const horizontalOverlap = Math.max(
            0,
            Math.min(brandRect.right, controlsRect.right) - Math.max(brandRect.left, controlsRect.left),
          );
          const verticalOverlap = Math.max(
            0,
            Math.min(brandRect.bottom, controlsRect.bottom) - Math.max(brandRect.top, controlsRect.top),
          );
          const textStyles = Array.from(brandLink.querySelectorAll("span[aria-label] > span")).map((element) => {
            const style = getComputedStyle(element);
            return { overflow: style.overflow, textOverflow: style.textOverflow, whiteSpace: style.whiteSpace };
          });

          return {
            overlapArea: horizontalOverlap * verticalOverlap,
            documentWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
            viewportWidth: document.documentElement.clientWidth,
            textStyles,
          };
        });

        expect(layout).not.toBeNull();
        expect(layout!.overlapArea).toBe(0);
        expect(layout!.documentWidth).toBeLessThanOrEqual(layout!.viewportWidth);
        expect(layout!.textStyles).toEqual([
          { overflow: "visible", textOverflow: "clip", whiteSpace: "nowrap" },
          { overflow: "visible", textOverflow: "clip", whiteSpace: "nowrap" },
        ]);
      });
    }
  }
});

test.describe("Mobile header ticker", () => {
  test.use({
    hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 },
    contextOptions: { reducedMotion: "no-preference" },
  });

  for (const locale of ["en", "ar"] as const) {
    test(`keeps the full ${locale} pause and resume target tappable`, async ({ page }) => {
      await page.goto(`/${locale}`);
      const ticker = page.locator("header [data-market-ticker]");
      const toggle = ticker.getByRole("button");
      const track = ticker.locator(".alpha-market-ticker__track");
      await expect(ticker).toHaveAttribute("style", /--market-ticker-duration/);
      await expect(track).toHaveCSS("animation-name", "alpha-market-ticker-scroll");

      for (const width of [390, 320, 768]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(toggle).toBeInViewport({ ratio: 1 });
        const target = await toggle.evaluate(button => {
          const { left, right, top, bottom, width, height } = button.getBoundingClientRect();
          const corners = [left + 1, right - 1].every(x =>
            [top + 1, bottom - 1].every(y => button.contains(document.elementFromPoint(x, y))));
          return { width, height, x: left + width / 2, top, bottom, corners };
        });
        expect(target.width).toBeGreaterThanOrEqual(44);
        expect(target.height).toBeGreaterThanOrEqual(44);
        expect(target.corners, `All four ticker button corners are reachable at ${width}px`).toBe(true);

        await page.touchscreen.tap(target.x, target.top + 1);
        await expect(toggle).toHaveAttribute("aria-pressed", "true");
        await expect(track).toHaveCSS("animation-play-state", "paused");
        await page.touchscreen.tap(target.x, target.bottom - 1);
        await expect(toggle).toHaveAttribute("aria-pressed", "false");
        await expect(track).toHaveCSS("animation-play-state", "running");
      }

      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(toggle).toBeHidden();
      await expect(track).toHaveCSS("animation-name", "none");
      await expect(ticker.locator(".alpha-market-ticker__viewport")).toHaveCSS("overflow-x", "auto");
    });
  }
});
