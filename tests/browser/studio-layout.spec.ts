import {expect, test, type Locator, type Page} from '@playwright/test';

async function openStudio(page: Page, preview = false) {
  // Exercise the normal studio entry point with an isolated session and no external services.
  await page.route('**/api/account/me', route => route.fulfill({json: {
    user: {id: 'layout-user', display_name: 'Études', email: 'etudes@example.test', role: 'member', active: true},
    csrf_token: 'layout-session', preview,
  }}));
  await page.route('**/api/runtime', route => route.fulfill({json: {cad_backend_configured: !preview}}));
  await page.route('**/api/ai/settings', route => route.fulfill({json: {
    enabled: false, ready: false, providers: [], revision: 1,
  }}));
  await page.goto('/studio');
  await expect(page.locator('.plan-canvas svg').first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

async function wheelOver(page: Page, element: Locator, delta: number) {
  const bounds = await element.boundingBox();
  if (!bounds) throw new Error('Scroll target is hidden');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.wheel(0, delta);
}

const scrollTop = (element: Locator) => element.evaluate(el => el.scrollTop);

async function expectFooterAtViewportEdge(page: Page, footer: Locator) {
  const box = await footer.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  // A whole-pixel scroll offset can leave a fractional CSS pixel at the document edge.
  expect(Math.abs(box!.y + box!.height - page.viewportSize()!.height)).toBeLessThanOrEqual(1);
}

async function checkDesktopFooter(page: Page) {
  const bounds = await page.evaluate(() => {
    const doc = document.scrollingElement!;
    window.scrollTo(0, doc.scrollHeight);
    return {overflow: doc.scrollHeight - doc.clientHeight, pageTop: window.scrollY};
  });
  expect(bounds).toEqual({overflow: 0, pageTop: 0});
  await expectFooterAtViewportEdge(page, page.locator('.workspace-foot'));
}

for (const {name, width, height, preview} of [
  {name: 'desktop', width: 1440, height: 820, preview: false},
  {name: 'short preview', width: 1024, height: 520, preview: true},
]) {
  test(`the ${name} footer stays at the viewport edge while each sidebar scrolls`, async ({page}) => {
    await page.setViewportSize({width, height});
    await openStudio(page, preview);
    await checkDesktopFooter(page);
    const left = page.getByRole('complementary', {name: 'Outils du projet'});
    const right = page.getByRole('region', {name: 'Contenu du panneau'});
    await wheelOver(page, left, 320);
    await expect.poll(() => scrollTop(left)).toBeGreaterThan(0);
    expect(await scrollTop(right)).toBe(0);
    const leftOffset = await scrollTop(left);
    await wheelOver(page, right, 320);
    await expect.poll(() => scrollTop(right)).toBeGreaterThan(0);
    expect(await scrollTop(left)).toBe(leftOffset);
    await right.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await wheelOver(page, right, 450);
    await wheelOver(page, page.locator('.plan-canvas'), 450);
    await checkDesktopFooter(page);

    await page.getByRole('button', {name: 'Nomenclature', exact: true}).click();
    const schedule = page.locator('.schedule-view');
    await wheelOver(page, schedule, 420);
    await expect.poll(() => scrollTop(schedule)).toBeGreaterThan(0);
    await checkDesktopFooter(page);
  });
}

test('hiding the inspector returns its width to the plan and preserves its draft and keyboard focus', async ({page}) => {
  await openStudio(page);
  const panel = page.getByRole('complementary', {name: 'Propriétés et conception IA'});
  const plan = page.locator('.plan-canvas');
  const note = page.getByRole('textbox', {name: /Consignes de conception/});
  await note.fill('Vérifier la commande du séjour');
  await panel.getByRole('button', {name: 'Agrandir le panneau'}).click();
  const openWidth = (await plan.boundingBox())!.width;
  const panelWidth = (await panel.boundingBox())!.width;
  const hide = page.getByRole('button', {name: 'Masquer le panneau de droite'});
  const show = page.getByRole('button', {name: 'Afficher le panneau de droite'});
  await hide.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeHidden();
  await expect(show).toBeFocused();
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  expect(Math.abs((await plan.boundingBox())!.width - openWidth - panelWidth)).toBeLessThanOrEqual(1);
  await checkDesktopFooter(page);
  await page.keyboard.press('Space');
  await expect(panel).toBeVisible();
  await expect(hide).toBeFocused();
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await expect(note).toHaveValue('Vérifier la commande du séjour');
  expect((await plan.boundingBox())!.width).toBe(openWidth);
});

for (const width of [800, 390]) {
  test(`stacked panels at ${width}px have a single right-hand scrollbar and a reachable footer`, async ({page}) => {
    await page.setViewportSize({width, height: 740});
    await openStudio(page, true);
    const panel = page.getByRole('complementary', {name: 'Propriétés et conception IA'});
    const right = page.getByRole('region', {name: 'Contenu du panneau'});
    expect(await right.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
    await expectFooterAtViewportEdge(page, panel.locator('.inspector-footer'));
    await page.getByRole('button', {name: 'Masquer le panneau de droite'}).click();
    await expect(panel).toBeHidden();
    if (width > 600) {
      await checkDesktopFooter(page);
    } else {
      await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight));
      await expectFooterAtViewportEdge(page, page.locator('.sidebar-bottom'));
    }
    await page.getByRole('button', {name: 'Afficher le panneau de droite'}).click();
    await expect(panel).toBeVisible();
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth)).toBe(0);
  });
}
