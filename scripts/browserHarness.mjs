import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

export async function browserHarness(port = 5179) {
  const base = process.env.BASE_URL || `http://127.0.0.1:${port}`;
  const server = process.env.BASE_URL ? null : spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
  let browser;
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      try { if ((await fetch(base)).ok) break; } catch { /* Wait for Vite. */ }
      if (attempt === 49) throw new Error('Development server did not start.');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const executablePath = process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
    browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader'] });
    return {
      browser, base,
      async context() {
        const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
        await context.route('https://fonts.**/*', route => route.abort());
        return context;
      },
      async page(context, errors) {
        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`${base}/?transport=local`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__hexhaven?.assetsReady, null, { timeout: 120000, polling: 1000 });
        await page.evaluate(() => { window.__hexhaven.animate = () => {}; });
        return page;
      },
      async close() { await browser.close(); server?.kill(); },
    };
  } catch (error) { await browser?.close(); server?.kill(); throw error; }
}
