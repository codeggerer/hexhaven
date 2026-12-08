import { chromium } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.BASE_URL || 'http://127.0.0.1:5178';
const server = process.env.BASE_URL ? null : spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5178', '--strictPort'], { stdio: 'ignore' });
let browser;
const report = { standard: 'WCAG 2.2 AA, SC 1.4.3', states: [], errors: [] };
try {
  for (let attempt = 0; attempt < 50; attempt++) {
    try { if ((await fetch(base)).ok) break; } catch { /* Wait for Vite. */ }
    if (attempt === 49) throw new Error('Development server did not start.');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const executablePath = process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--use-angle=swiftshader'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', error => report.errors.push(error.message));
  await page.route('https://fonts.**/*', route => route.abort());
  await page.goto(`${base}/?transport=local`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__hexhaven?.assetsReady, null, { timeout: 120000, polling: 1000 });
  await page.evaluate(() => { window.__hexhaven.animate = () => {}; });
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
  const scan = async label => {
    await page.evaluate(() => { const a = window.__hexhaven; for (let frame = 0; frame < 20; frame++) a.cardStage?.update(.033, innerWidth, innerHeight); });
    const scope = await page.evaluate(() => [...document.querySelectorAll('.modal-backdrop, .card-inspect-overlay')]
      .filter(el => !el.classList.contains('hidden') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
      .sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0)).at(-1)?.id);
    // Modal-obscured background states are audited separately when they are active.
    let builder = new AxeBuilder({ page }).withRules(['color-contrast']);
    if (scope) builder = builder.include(`#${scope}`);
    const result = await builder.analyze();
    const simplify = nodes => nodes.map(node => ({ target: node.target, html: node.html, summary: node.failureSummary, checks: [...node.any, ...node.all, ...node.none].map(check => ({ id: check.id, data: check.data, message: check.message })) }));
    const entry = { label, scope: scope || 'page', assessedNodes: [...result.passes, ...result.violations, ...result.incomplete].reduce((count, rule) => count + rule.nodes.length, 0), violations: result.violations.flatMap(rule => simplify(rule.nodes)), incomplete: result.incomplete.flatMap(rule => simplify(rule.nodes)) };
    entry.colorPairReview = await page.evaluate(nodes => {
      const rgba = color => { const values = color.match(/[\d.]+/g)?.map(Number); return values?.length >= 3 ? [values[0], values[1], values[2], values[3] ?? 1] : null; };
      const blend = (front, back) => front.slice(0, 3).map((value, i) => value * front[3] + back[i] * (1 - front[3]));
      const luminance = color => color.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
      return nodes.map(node => {
        const element = document.querySelector(node.target.join(' ')); if (!element) return { target: node.target, unresolved: 'Element changed during scan' };
        let background = [11, 25, 39], solidSurface = false, complex = false, opacity = 1;
        const ancestors = []; for (let parent = element; parent; parent = parent.parentElement) ancestors.unshift(parent);
        for (const ancestor of ancestors) {
          const style = getComputedStyle(ancestor), color = rgba(style.backgroundColor);
          opacity *= Number(style.opacity);
          if (color) { background = blend(color, background); if (color[3] === 1 && !['HTML','BODY'].includes(ancestor.tagName)) { solidSurface = true; complex = false; } }
          if (style.backgroundImage !== 'none') complex = true;
        }
        if (!solidSurface || complex) return { target: node.target, unresolved: 'Image or scene background requires visual review' };
        const style = getComputedStyle(element), ink = rgba(style.color); ink[3] *= opacity;
        const foreground = blend(ink, background), a = luminance(foreground), b = luminance(background);
        const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        const icon = node.checks.some(check => check.data?.messageKey === 'nonBmp');
        const large = parseFloat(style.fontSize) >= 24 || (Number(style.fontWeight) >= 700 && parseFloat(style.fontSize) >= 18.66);
        const expected = icon || large ? 3 : 4.5;
        return { target: node.target, ratio: Math.round(ratio * 100) / 100, expected, pass: ratio >= expected, method: 'Computed CSS colors composited over opaque surfaces; overlay layers checked in their own states' };
      });
    }, entry.incomplete);
    if (!entry.assessedNodes) report.errors.push(`${label}: no contrast nodes were assessed`);
    report.states.push(entry);
    console.log(`${label}: ${entry.violations.length} contrast violations, ${entry.incomplete.length} manual checks`);
    for (const node of entry.violations.slice(0, 3)) console.log(JSON.stringify({ target: node.target, checks: node.checks }));
  };
  await scan('Home');
  for (const tab of ['solo', 'online']) {
    await page.evaluate(tab => { const c = window.__hexhaven.gameController; c.setupPlayTab = tab; c._renderSetupModal(); }, tab);
    await scan(`${tab} setup`);
    if (tab === 'online') { await page.evaluate(() => window.__hexhaven.gameController._mpSetHubStatus('Connection failed. Try another room.', true)); await scan('Online error status'); }
  }
  await page.evaluate(() => window.__hexhaven.gameController._mpCreateRoom()); await scan('Host lobby');
  await page.evaluate(() => { const c = window.__hexhaven.gameController; c._mpLeaveRoom(); c.setupPlayTab = 'home'; c._renderSetupModal(); });
  for (const lang of ['en', 'de', 'es', 'fr', 'pt', 'it']) {
    await page.evaluate(async lang => { const i = await import('/src/i18n.js'); i.setLang(lang); i.applyDOMTranslations(); window.__hexhaven.gameController.openSettingsModal(); }, lang);
    await scan(`Settings ${lang}`);
    await page.evaluate(() => window.__hexhaven.gameController.closeSettingsModal());
  }
  await page.evaluate(async () => { const i = await import('/src/i18n.js'); i.setLang('en'); i.applyDOMTranslations(); const c = window.__hexhaven.gameController; c.openSettingsModal(); c._applyUiScale(200); });
  await scan('Settings at 200%');
  await page.evaluate(() => document.getElementById('btn-game-save').click()); await scan('Save/restore dialog');
  await page.evaluate(() => { document.getElementById('btn-close-save').click(); const c = window.__hexhaven.gameController; c.closeSettingsModal(); c._applyUiScale(100); });
  await page.evaluate(async () => { await window.__hexhaven.gameController.startSandboxMode(); }); await scan('Sandbox');
  const scenarios = ['trade_offer','dev_pick','knight','roadBuilding','monopoly','yearOfPlenty','self_discard','opp_discard','self_steal','self_dev_hand','self_buy','award_road_you','award_road_opp','award_army_you','award_army_opp','i_won','opp_won'];
  for (const kind of scenarios) {
    try { await page.evaluate(async kind => { const c = window.__hexhaven.gameController; await c.startSandboxMode(); c._triggerSandboxScenario(kind); }, kind); }
    catch (error) { report.errors.push(`${kind}: ${error.message}`); console.log(`Scenario error: ${kind}`); }
    if (kind.endsWith('_won')) await page.evaluate(() => { document.getElementById('victory-intro-overlay')?.click(); document.getElementById('modal-gameover')?.classList.remove('hidden'); });
    await scan(`Scenario ${kind}`);
    if (kind === 'dev_pick') { await page.evaluate(() => window.__hexhaven.gameController._triggerSandboxScenario('dev_pick')); await scan('Year of plenty resource picker'); }
    if (kind.endsWith('_won')) for (const tab of ['resources', 'dice', 'activity']) { await page.evaluate(tab => window.__hexhaven.gameController._setGameOverTab(tab), tab); await scan(`${kind} ${tab} statistics`); }
  }
  await page.evaluate(() => { const c = window.__hexhaven.gameController; c._startMatchInternal(); c._cancelBot(); c.isIntroAnimating = false; c.state.phase = 'main'; c.state.tokensRevealed = true; c.state.hideTokensInFounding = false; for (const p of Object.values(c.state.players)) { p.isBot = false; p.resources = { holz: 5, lehm: 5, schaf: 5, weizen: 5, erz: 5 }; } c.userPrefs.showBuildCosts = true; c._pushTurnFeed('rot', 'Example build action'); c.renderAll(); });
  await scan('Game HUD and full history');
  await page.evaluate(() => { const c = window.__hexhaven.gameController; c._clearLiveTrade(); c.openTradeModal(); c.playerTradeRequest.holz = 1; c._renderTradeModal(); }); await scan('Trade composer');
  await page.locator('.want-minus-btn').hover(); await scan('Trade decrement hover');
  await page.locator('.want-plus-btn').first().focus(); await scan('Trade increment focus');
  await page.evaluate(() => { const c = window.__hexhaven.gameController; c.playerTradeOffer.lehm = 1; c._startLivePlayerTrade(); }); await scan('Live trade');
  await page.evaluate(() => { const c = window.__hexhaven.gameController; c._closeTradeUI(); c.state.phase = 'robber_move'; c._syncToolForPhase(); c.renderAll(); }); await scan('Robber required action');
  await page.evaluate(() => window.__hexhaven.setOverviewMode(true)); await scan('Overview');
  await page.setViewportSize({ width: 780, height: 900 });
  await page.evaluate(() => { const c = window.__hexhaven.gameController; c.openSettingsModal(); c._applyUiScale(200); }); await scan('Narrow settings at 200%');
  report.violationCount = report.states.reduce((count, state) => count + state.violations.length, 0);
  report.colorPairFailures = report.states.flatMap(state => state.colorPairReview.filter(review => review.pass === false).map(review => ({ state: state.label, ...review })));
  report.unresolvedColorPairs = report.states.flatMap(state => state.colorPairReview.filter(review => review.unresolved).map(review => ({ state: state.label, ...review })));
  report.manualCheckCount = report.states.reduce((count, state) => count + state.incomplete.length, 0);
  const output = process.env.CONTRAST_REPORT || join(tmpdir(), 'hexhaven-contrast-audit.json');
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Report: ${output}. ${report.states.length} states, ${report.violationCount} violations, ${report.manualCheckCount} manual checks, ${report.errors.length} runtime errors.`);
  console.log('Supplemental color-pair failures:', JSON.stringify(report.colorPairFailures));
  console.log('Unresolved color pairs:', JSON.stringify(report.unresolvedColorPairs));
  if (report.violationCount || report.colorPairFailures.length || report.unresolvedColorPairs.length || report.errors.length) process.exitCode = 1;
} finally { await browser?.close(); server?.kill(); }
