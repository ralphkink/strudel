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

async function run(name, contextOptions, scenario, prepare = async () => {}) {
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await prepare(page);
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
    await shot(page, `${name}-failure`).catch(() => {});
  }
  if (problems.length) failures.push(...problems.map((p) => `[${name}] ${p}`));
  console.log(`[${name}] ${problems.length ? 'FAILED' : 'passed'}`);
  await context.close();
}

// Screenshots are written to smoke-artifacts/. With SMOKE_LOG_SCREENSHOTS=1 a JPEG copy is also printed
// to the log as base64, for reviewers who can read logs but not download artifacts.
async function shot(page, name) {
  await page.screenshot({ path: join(artifacts, `${name}.png`) });
  if (!process.env.SMOKE_LOG_SCREENSHOTS) return;
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 60 });
  const data = jpeg.toString('base64');
  console.log(`::group::screenshot ${name}`);
  console.log(`SCREENSHOT-BEGIN ${name}`);
  for (let i = 0; i < data.length; i += 4000) console.log(data.slice(i, i + 4000));
  console.log(`SCREENSHOT-END ${name}`);
  console.log('::endgroup::');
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
  await shot(page, 'desktop-start');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expectPlaying(page, 'default pattern');
  await shot(page, 'desktop-playing');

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
  await shot(page, 'desktop-error');
  await page.keyboard.press('Control+Z');

  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForFunction(() => window.strudelStudio.engine.store.get().started === false);

  // Save as a snippet on this device and find it in the library.
  await page.keyboard.press('Control+S');
  await page.getByLabel('Title').fill('Smoke test beat');
  await page.getByRole('button', { name: 'Save', exact: true }).last().click();
  await page.locator('.toast.success').waitFor();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('dialog', { name: 'Library' }).getByText('Smoke test beat').waitFor();
  await shot(page, 'desktop-library');
  await page.keyboard.press('Escape');

  // Commands panel in the dock (keyboard opens it with the search focused), then help.
  await page.keyboard.press('Control+K');
  await page.locator('.dock').getByRole('tab', { name: 'Commands', selected: true }).waitFor();
  await page.keyboard.type('help');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Help' }).waitFor();
  await shot(page, 'desktop-help');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Commands', pressed: true }).click();
  if (await page.locator('.dock').count()) throw new Error('the commands toggle did not close the dock');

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
  await shot(page, 'phone-start');

  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  await expectPlaying(page, 'phone default pattern');
  await shot(page, 'phone-playing');

  // Symbol buttons insert at the cursor.
  await page.locator('.cm-content').tap();
  const before = await page.evaluate(() => window.strudelStudio.engine.getCode().length);
  await page.getByRole('button', { name: 'Insert (' }).tap();
  const after = await page.evaluate(() => window.strudelStudio.engine.getCode().length);
  if (after !== before + 1) throw new Error('symbol button did not insert a character');

  await page.getByRole('button', { name: 'Stop', exact: true }).tap();
  await page.getByRole('button', { name: 'Commands', exact: true }).tap();
  await page.locator('.dock').getByRole('tab', { name: 'Commands', selected: true }).waitFor();
  await shot(page, 'phone-commands');
  await page.locator('.dock').getByRole('button', { name: /Settings/ }).first().tap();
  await page.getByRole('dialog', { name: 'Settings' }).waitFor();
  await shot(page, 'phone-settings');
});

// The AI assistant, signed in, with the API mocked in the browser (no OpenAI call in CI).
const ASSIST_CODE = '$: s("bd*2, hh*8").bank("RolandTR909")';
const SELECTION_CODE = '.decay(.2).sustain(0).swing(4)';
const INSERT_CODE = '\n$: s("oh*4").gain(.5)';
async function mockSignedIn(page) {
  await page.route('**/.auth/me', (route) =>
    route.fulfill({
      json: { clientPrincipal: { identityProvider: 'github', userId: 'smoke', userDetails: 'smoke', userRoles: ['anonymous', 'authenticated'] } },
    }),
  );
  await page.route('**/api/items', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/me', (route) => route.fulfill({ json: { allowed: true, admin: false, removed: false } }));
  let creditsLeft = 40;
  await page.route('**/api/ai/credits', (route) => route.fulfill({ json: { creditsLeft, creditsPerDay: 100, canReset: true } }));
  await page.route('**/api/ai/credits/reset', (route) => {
    creditsLeft = 100;
    return route.fulfill({ json: { creditsLeft, creditsPerDay: 100, canReset: true } });
  });
  await page.route('**/api/ai/assist', async (route) => {
    const body = route.request().postDataJSON();
    if (!body?.prompt || typeof body.code !== 'string' || !body.model || !body.effort) {
      return route.fulfill({ status: 400, json: { error: 'bad request' } });
    }
    // With a selection, the answer replaces only the selected text.
    const selected = typeof body.selection === 'string' && body.selection;
    if (selected && !body.code.includes(body.selection)) return route.fulfill({ status: 400, json: { error: 'selection not in code' } });
    // With a cursor position (insert mode), the answer is inserted there.
    const inserting = typeof body.cursor === 'number';
    if (inserting && (body.cursor < 0 || body.cursor > body.code.length)) return route.fulfill({ status: 400, json: { error: 'bad cursor' } });
    const code = selected ? SELECTION_CODE : inserting ? INSERT_CODE : ASSIST_CODE;
    const explanation = selected ? 'Made the selected line swing.' : inserting ? 'Added open hi-hats below.' : 'Added hi-hats on eighths with a 909 kit.';
    const answer = JSON.stringify({ explanation, code });
    const events = [
      { type: 'reasoning', delta: 'Keeping the kick, adding closed hi-hats on eighths.' },
      { type: 'output', delta: answer.slice(0, 30) },
      { type: 'output', delta: answer.slice(30) },
      { type: 'result', code, explanation, creditsLeft: 96 },
    ];
    return route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    });
  });
}

for (const [name, options] of [
  ['assistant-desktop', { viewport: { width: 1280, height: 800 } }],
  ['assistant-phone', { ...devices['Pixel 7'] }],
]) {
  await run(
    name,
    options,
    async (page) => {
      const tap = name.endsWith('phone') ? 'tap' : 'click';
      const before = await page.evaluate(() => window.strudelStudio.engine.getCode());
      await page.getByRole('button', { name: 'AI assistant' })[tap]();
      const panel = page.locator('.dock');
      await panel.getByRole('tab', { name: 'AI assistant', selected: true }).waitFor();
      await panel.getByText('40 left today').waitFor();
      await panel.getByRole('button', { name: 'Reset credits' })[tap]();
      await panel.getByText('100 left today').waitFor();
      if (!name.endsWith('phone')) {
        // Drag the left edge to widen the docked panel.
        const before = (await panel.boundingBox()).width;
        const handle = (await panel.getByRole('separator', { name: 'Resize panel' }).boundingBox());
        await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
        await page.mouse.down();
        await page.mouse.move(handle.x - 120, handle.y + 200, { steps: 5 });
        await page.mouse.up();
        const after = (await panel.boundingBox()).width;
        if (Math.abs(after - before - 120) > 4) throw new Error(`resize: width ${before} -> ${after}, expected +120`);
        const stored = await page.evaluate(() => window.strudelStudio.settings.get().dockWidth);
        if (Math.abs(stored - after) > 2) throw new Error(`resize: stored width ${stored}, shown ${after}`);
      } else {
        const tabs = await panel.getByRole('tablist').boundingBox();
        const body = await panel.getByRole('tabpanel').boundingBox();
        if (tabs.y < body.y) throw new Error('tabs are not below the panel on a narrow screen');
      }
      await panel.getByLabel('Model').selectOption('gpt-6-luna');
      await panel.getByRole('button', { name: 'Medium' })[tap]();
      // Without a selection the panel is in insert mode; choose the whole document instead.
      await panel.getByRole('button', { name: /^Insert \(line \d+\)$/, pressed: true }).waitFor();
      await panel.getByRole('button', { name: 'Document' })[tap]();
      await panel.getByLabel('Request').fill('add hi-hats on eighths');
      await panel.getByRole('button', { name: 'Generate' })[tap]();
      await panel.getByText('Added hi-hats').waitFor();
      await panel.getByText('96 left today').waitFor();
      await panel.getByRole('button', { name: 'Medium' }).scrollIntoViewIfNeeded();
      await shot(page, `${name}-result`);
      await panel.getByRole('button', { name: 'Replace editor code' })[tap]();
      await page.waitForFunction((code) => window.strudelStudio.engine.getCode() === code, ASSIST_CODE);
      await page.evaluate(() => window.strudelStudio.engine.undo());
      const restored = await page.evaluate(() => window.strudelStudio.engine.getCode());
      if (restored !== before) throw new Error('undo did not restore the code before the assistant');

      // A selection becomes the default context; Enter sends; the answer replaces only the selection.
      const target = '.decay(.15).sustain(0)';
      await page.evaluate((text) => {
        const view = window.strudelStudio.engine.view;
        const from = view.state.doc.toString().indexOf(text);
        view.dispatch({ selection: { anchor: from, head: from + text.length } });
      }, target);
      await panel.getByRole('button', { name: 'Selection (1 line)', pressed: true }).waitFor();
      const request = panel.getByLabel('Request');
      await request.fill('make it swing');
      await request.press('Shift+Enter');
      if ((await request.inputValue()) !== 'make it swing\n') throw new Error('Shift+Enter did not add a line');
      await request.press('Enter');
      await panel.getByText('Made the selected line swing.').waitFor();
      await panel.getByRole('button', { name: 'Replace selection' })[tap]();
      const expected = before.replace(target, SELECTION_CODE);
      await page.waitForFunction((code) => window.strudelStudio.engine.getCode() === code, expected);
      await shot(page, `${name}-selection`);

      // Without a selection, the answer is inserted at the cursor, and the selector shows the line.
      const lines = await page.evaluate(() => {
        const view = window.strudelStudio.engine.view;
        view.dispatch({ selection: { anchor: view.state.doc.length } });
        return view.state.doc.lines;
      });
      await panel.getByRole('button', { name: `Insert (line ${lines})`, pressed: true }).waitFor();
      await request.fill('add open hi-hats');
      await request.press('Enter');
      await panel.getByText('Added open hi-hats below.').waitFor();
      await shot(page, `${name}-insert`);
      await panel.getByRole('button', { name: 'Insert at cursor' })[tap]();
      await page.waitForFunction((code) => window.strudelStudio.engine.getCode() === code, expected + INSERT_CODE);

      // The open tab, the panel width, the model and the effort survive a reload.
      const width = (await panel.boundingBox()).width;
      page.once('dialog', (dialog) => dialog.accept());
      await page.reload();
      await page.locator('.dock').getByRole('tab', { name: 'AI assistant', selected: true }).waitFor();
      const reloaded = page.locator('.dock');
      if ((await reloaded.getByLabel('Model').inputValue()) !== 'gpt-6-luna') throw new Error('reload: model not restored');
      await reloaded.getByRole('button', { name: 'Medium', pressed: true }).waitFor();
      if (!name.endsWith('phone')) {
        const restoredWidth = (await reloaded.boundingBox()).width;
        if (Math.abs(restoredWidth - width) > 2) throw new Error(`reload: width ${width} -> ${restoredWidth}`);
      }
    },
    mockSignedIn,
  );
}

// Account window of the admin: allow-list and signed-up users (API mocked in the browser).
await run(
  'admin',
  { viewport: { width: 1280, height: 800 } },
  async (page) => {
    await page.getByRole('button', { name: /^Account:/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Account' });
    await sheet.getByText('bob-dev').first().waitFor();
    await sheet.getByLabel('Add').fill('carol@example.com');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();
    await sheet.getByText('carol@example.com').waitFor();
    await sheet.locator('.admin-user', { hasText: 'alice@example.com' }).getByRole('button', { name: 'Remove' }).click();
    await sheet.locator('.admin-user', { hasText: 'alice@example.com' }).getByRole('button', { name: 'Confirm' }).click();
    await sheet.locator('.admin-user', { hasText: 'alice@example.com' }).getByText('removed').waitFor();
    await shot(page, 'admin-account');
    await sheet.locator('.admin-user', { hasText: 'alice@example.com' }).getByRole('button', { name: 'Delete all data' }).click();
    const confirm = page.getByRole('dialog', { name: /Delete alice@example.com permanently/ });
    await shot(page, 'admin-purge-confirm');
    await confirm.getByRole('button', { name: 'Delete permanently' }).click();
    await sheet.locator('.admin-user', { hasText: 'alice@example.com' }).waitFor({ state: 'detached' });
  },
  async (page) => {
    let entries = ['alice@example.com', 'bob-dev'];
    const users = [
      { ownerId: 'aad:a1', provider: 'aad', name: 'rpkink@hotmail.com', firstSeen: '2026-12-01T10:00:00Z', lastSeen: '2026-12-12T21:00:00Z', status: 'admin' },
      { ownerId: 'aad:m1', provider: 'aad', name: 'alice@example.com', firstSeen: '2026-12-02T10:00:00Z', lastSeen: '2026-12-11T09:00:00Z', status: 'approved' },
      { ownerId: 'github:g1', provider: 'github', name: 'bob-dev', firstSeen: '2026-12-03T10:00:00Z', lastSeen: '2026-12-10T09:00:00Z', status: 'approved' },
      { ownerId: 'github:g2', provider: 'github', name: 'dave', firstSeen: '2026-12-04T10:00:00Z', lastSeen: '2026-12-09T09:00:00Z', status: 'not approved' },
    ];
    await page.route('**/.auth/me', (route) =>
      route.fulfill({ json: { clientPrincipal: { identityProvider: 'aad', userId: 'a1', userDetails: 'rpkink@hotmail.com', userRoles: ['anonymous', 'authenticated'] } } }),
    );
    await page.route('**/api/me', (route) => route.fulfill({ json: { allowed: true, admin: true, removed: false } }));
    await page.route('**/api/items', (route) => route.fulfill({ json: { items: [] } }));
    await page.route('**/api/manage/allowlist', (route) => {
      if (route.request().method() === 'PUT') entries = route.request().postDataJSON().entries;
      return route.fulfill({ json: { entries } });
    });
    await page.route('**/api/manage/users', (route) => route.fulfill({ json: { users } }));
    await page.route('**/api/manage/users/purge', (route) => {
      const index = users.findIndex((u) => u.ownerId === route.request().postDataJSON().ownerId && u.status === 'removed');
      if (index < 0) return route.fulfill({ status: 409, json: { error: 'Remove the account first.' } });
      users.splice(index, 1);
      return route.fulfill({ json: { users, entries, deleted: 2 } });
    });
    await page.route('**/api/manage/users/remove', (route) => {
      const user = users.find((u) => u.ownerId === route.request().postDataJSON().ownerId);
      user.status = 'removed';
      entries = entries.filter((e) => e !== user.name);
      return route.fulfill({ json: { users, entries } });
    });
  },
);

await browser.close();
server.close();

if (failures.length) {
  console.error(`\n${failures.length} problem(s):\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('\nSmoke test passed.');
