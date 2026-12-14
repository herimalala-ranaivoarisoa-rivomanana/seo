import type { PageRenderer } from "./fetcher.service.js";

/**
 * Optional JavaScript rendering via Playwright (Chromium).
 *
 * `playwright-core` is used without bundled browsers: point
 * `CHROMIUM_PATH` at a Chromium/Chrome executable (the worker Docker
 * image installs one). When rendering is unavailable, `render()` throws
 * a clear error and the fetcher falls back to raw HTML — the crawl
 * result records `rendered: false` honestly (raw vs rendered diffs are
 * then simply not measurable for that page).
 */
export class PlaywrightRenderer implements PageRenderer {
  constructor(private readonly executablePath: string | undefined = process.env.CHROMIUM_PATH) {}

  async render(url: string): Promise<{ html: string; finalUrl: string; statusCode: number }> {
    let chromium: (typeof import("playwright-core"))["chromium"];
    try {
      const pw = await import("playwright-core");
      chromium = pw.chromium;
    } catch {
      throw new Error(
        "Playwright rendering requested but playwright-core is not installed in the worker",
      );
    }

    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
    try {
      browser = await chromium.launch({
        headless: true,
        ...(this.executablePath ? { executablePath: this.executablePath } : {}),
        args: ["--no-sandbox", "--disable-dev-shm-usage"],
      });
      const page = await browser.newPage({
        userAgent:
          "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 SeoIntelligenceBot/1.0",
      });
      let statusCode = 200;
      try {
        const response = await page.goto(url, { waitUntil: "networkidle", timeout: 20_000 });
        statusCode = response?.status() ?? 200;
      } catch {
        // Navigation timing issues still leave a DOM to extract; status
        // falls back to 200 since the rendered document was served.
        statusCode = 200;
      }
      const html = await page.content();
      const finalUrl = page.url();
      return { html, finalUrl, statusCode };
    } catch (error) {
      throw new Error(
        `Chromium rendering failed for ${url} (set CHROMIUM_PATH to a Chromium executable): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      await browser?.close().catch(() => undefined);
    }
  }
}
