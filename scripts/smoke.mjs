// Smoke test of the production build in Chromium (run in GitHub Actions after `vite build`).
// Serves dist/ with the security headers from staticwebapp.config.json, then plays a pattern,
// edits and saves it, and opens panels on a desktop and a phone viewport. Screenshots go to
// smoke-artifacts/ for review.

import { createServer } from 'node:http';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium, devices } from 'playwright';

const root = new URL('../dist/', import.meta.url).pathname;
const artifacts = new URL('../smoke-artifacts/', import.meta.url).pathname;
await mkdir(artifacts, { recursive: true });

const config = JSON.parse(await readFile(join(root, 'staticwebapp.config.json'), 'utf8'));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json',
  '.txt': 'text/plain',
  '.wasm': 'application/wasm',
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  for (const [name, value] of Object.entries(config.globalHeaders ?? {})) res.setHeader(name, value);
  if (url.pathname === '/.auth/me') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ clientPrincipal: null }));
    return;
  }
  if (url.pathname.startsWith('/api/')) {
    res.statusCode = 401;
    res.end();
    return;
  }
  let file = normalize(join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) {
    res.statusCode = 400;
    res.end();
    return;
  }
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
  } catch {
    file = extname(file) ? file : join(root, 'index.html');
  }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const failures = [];

async function run(name, contextOptions, scenario) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (err) => problems.push(`page error: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    if (msg.type() === 'error') {
      console.log(`[${name}] console error: ${text}`);
      if (/Content Security Policy|Refused to/i.test(text)) problems.push(`CSP: ${text}`);
    }
  });
  try {
    await page.goto(origin, { waitUntil: 'load' });
    await page.locator('.cm-editor').waitFor({ timeout: 20_000 });
    await scenario(page);
  } catch (err) {
    problems.push(`scenario failed: ${err instanceof Error ? err.message : err}`);
    await page.screenshot({ path: join(artifacts, `${name}-failure.png`) }).catch(() => {});
  }
  if (problems.length) failures.push(...problems.map((p) => `[${name}] ${p}`));
  console.log(`[${name}] ${problems.length ? 'FAILED' : 'passed'}`);
  await context.close();
}

const engineState = (page) => page.evaluate(() => window.strudelStudio.engine.store.get());

async function expectPlaying(page, label) {
  await page.waitForFunction(() => window.strudelStudio.engine.store.get().started === true, null, { timeout: 30_000 });
  // Let a few cycles run so scheduling and sample loading errors surface.
  await page.waitForTimeout(3000);
  const state = await engineState(page);
  if (state.error) throw new Error(`${label}: engine error: ${state.error}`);
}

await run('desktop', { viewport: { width: 1280, height: 800 } }, async (page) => {
  await page.screenshot({ path: join(artifacts, 'desktop-start.png') });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expectPlaying(page, 'default pattern');
  await page.screenshot({ path: join(artifacts, 'desktop-playing.png') });

  // Edit the code and update with the keyboard shortcut.
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('$: s("bd*2, hh*4").bank("RolandTR808")\n$: note("c3 e3 g3").s("sawtooth").lpf(800)');
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => window.strudelStudio.engine.getCode().includes('RolandTR808'));
  await page.waitForTimeout(2000);
  const state = await engineState(page);
  if (state.error) throw new Error(`edited pattern: engine error: ${state.error}`);
  if (!state.started) throw new Error('edited pattern: not playing');

  // An invalid pattern reports an error without stopping the music.
  await page.keyboard.press('Control+A');
  await page.keyboard.type('s("bd").nonexistentFunction()');
  await page.keyboard.press('Control+Enter');
  await page.locator('.error-bar').waitFor({ timeout: 10_000 });
  await page.screenshot({ path: join(artifacts, 'desktop-error.png') });
  await page.keyboard.press('Control+Z');

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => window.strudelStudio.engine.store.get().started === false);

  // Save as a snippet on this device and find it in the library.
  await page.keyboard.press('Control+S');
  await page.getByLabel('Title').fill('Smoke test beat');
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await page.getByText('Saved on this device').waitFor();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('dialog', { name: 'Library' }).getByText('Smoke test beat').waitFor();
  await page.screenshot({ path: join(artifacts, 'desktop-library.png') });
  await page.keyboard.press('Escape');

  // Command palette and help.
  await page.keyboard.press('Control+K');
  await page.getByRole('dialog', { name: 'Commands' }).waitFor();
  await page.keyboard.type('help');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Help' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'desktop-help.png') });

  // The legal pages are reachable.
  for (const path of ['/impressum.html', '/datenschutz.html']) {
    const response = await page.request.get(`${origin}${path}`);
    if (response.status() !== 200) throw new Error(`${path} returned ${response.status()}`);
  }
});

await run('phone', { ...devices['Pixel 7'] }, async (page) => {
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  console.log(`[phone] pointer: coarse = ${coarse}`);
  if (coarse && !(await page.locator('.edit-bar').isVisible())) throw new Error('edit bar is not shown on a touch screen');
  await page.screenshot({ path: join(artifacts, 'phone-start.png') });

  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  await expectPlaying(page, 'phone default pattern');
  await page.screenshot({ path: join(artifacts, 'phone-playing.png') });

  // Symbol buttons insert at the cursor.
  await page.locator('.cm-content').tap();
  const before = await page.evaluate(() => window.strudelStudio.engine.getCode().length);
  await page.getByRole('button', { name: 'Insert (' }).tap();
  const after = await page.evaluate(() => window.strudelStudio.engine.getCode().length);
  if (after !== before + 1) throw new Error('symbol button did not insert a character');

  await page.getByRole('button', { name: 'Stop', exact: true }).tap();
  await page.getByRole('button', { name: 'Menu and commands' }).tap();
  await page.getByRole('dialog', { name: 'Commands' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'phone-commands.png') });
  await page.getByRole('button', { name: /Settings/ }).first().tap();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor();
  await page.screenshot({ path: join(artifacts, 'phone-settings.png') });
});

await browser.close();
server.close();

if (failures.length) {
  console.error(`\n${failures.length} problem(s):\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('\nSmoke test passed.');
