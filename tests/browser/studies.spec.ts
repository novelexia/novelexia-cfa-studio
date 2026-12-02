import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

test.use({ baseURL: 'http://127.0.0.1:4195' });

const chapter = (page: Page, id: string) => page.locator(`[data-study-chapter="${id}"]`);
const documentEditor = (page: Page) => page.getByRole('textbox', { name: 'Rédaction du document', exact: true });
const prose = (page: Page, id = 'brief') => documentEditor(page).locator(`[data-source-id="chapter/${id}/prose"]`).first();

function svgSource(url: string) {
  const comma = url.indexOf(',');
  return url.slice(0, comma).includes(';base64')
    ? Buffer.from(url.slice(comma + 1), 'base64').toString('utf8')
    : decodeURIComponent(url.slice(comma + 1));
}

async function clickPlan(page: Page, x: number, y: number) {
  const plan = page.getByRole('img', { name: /Plan CFA interactif/ });
  const position = await plan.evaluate((element, point) => {
    const p = new DOMPoint(point[0], point[1]).matrixTransform((element as SVGSVGElement).getScreenCTM()!);
    return { x: p.x, y: p.y };
  }, [x, y]);
  await page.mouse.click(position.x, position.y);
}

async function studioVDIIds(page: Page) {
  await page.getByRole('button', { name: 'Nomenclature', exact: true }).click();
  return page.locator('.schedule-view tbody tr').evaluateAll((rows) => rows.flatMap((row) => {
    const cells = row.querySelectorAll('td');
    return cells[2]?.textContent?.trim() === 'VDI' ? [cells[0].textContent!.trim()] : [];
  }));
}

async function applyRefresh(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Actualiser le document', exact: true });
  await expect(dialog).toBeVisible();
  const keep = dialog.getByRole('button', { name: 'Conserver toutes mes modifications', exact: true });
  if (await keep.count()) await keep.click();
  await dialog.getByRole('button', { name: 'Appliquer l’actualisation', exact: true }).click();
}

test('one continuous linked document preserves rich prose, scoped chapters and its issued PDF', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/etudes?project=demo-tertiaire&lots=VDI,SONO');
  const picker = page.getByRole('dialog', { name: 'Nouvelle étude' });
  await expect(picker.getByLabel('Informatique & réseaux')).toBeChecked();
  await expect(picker.getByLabel('Sécurité incendie')).not.toBeChecked();
  await picker.getByRole('button', { name: 'Générer le rapport' }).click();

  await expect(page.getByRole('button', { name: 'Document d’étude', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fiches techniques', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Document Markdown', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Aperçu du rapport', exact: true })).toHaveCount(0);
  for (const id of ['brief', 'VDI', 'SONO', 'synoptic', 'plans']) await expect(chapter(page, id)).toBeAttached();
  const initialChapters = await page.locator('[data-study-chapter]').count();
  const outline = page.locator('.st-outline');
  await outline.getByRole('button', { name: /Plans en annexe/ }).click();
  await expect(chapter(page, 'plans')).toBeInViewport();
  await expect(chapter(page, 'brief')).toBeVisible();
  await expect(page.locator('[data-study-chapter]')).toHaveCount(initialChapters);
  await outline.getByRole('button', { name: /Présentation du projet/ }).click();
  await expect(chapter(page, 'brief')).toBeInViewport();

  const introduction = prose(page);
  await introduction.fill('Texte validé.');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('Texte validé.');
  await page.getByRole('toolbar', { name: 'Mise en forme du document' }).getByRole('button', { name: 'Gras', exact: true }).click();
  await expect(introduction.locator('strong')).toHaveText('Texte validé.');
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');
  await page.reload();
  await expect(prose(page).locator('strong')).toHaveText('Texte validé.');

  await page.getByRole('button', { name: 'Périmètre', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Sonorisation').uncheck();
  await page.getByRole('button', { name: 'Vérifier les changements' }).click();
  await applyRefresh(page);
  await expect(chapter(page, 'SONO')).toHaveCount(0);
  await expect(chapter(page, 'VDI')).toBeAttached();
  await expect(prose(page).locator('strong')).toHaveText('Texte validé.');

  await prose(page).click();
  await page.getByRole('button', { name: 'Relecture globale', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Relecture de démonstration', exact: true });
  const reviewScope = review.getByLabel('Périmètre de relecture');
  await expect(reviewScope).toHaveValue('all');
  await reviewScope.selectOption('one');
  await expect(reviewScope).toHaveValue('one');
  await expect(review.locator('blockquote')).toHaveText('Texte validé.');
  await review.getByLabel('Voir une suggestion locale').check();
  await review.getByRole('button', { name: 'Obtenir une suggestion', exact: true }).click();
  await review.getByLabel('Proposition modifiable').fill('Proposition revue et acceptée par le bureau.');
  await review.getByRole('button', { name: 'Appliquer au chapitre', exact: true }).click();
  await expect(prose(page)).toHaveText('Proposition revue et acceptée par le bureau.');

  await page.getByRole('button', { name: /^Révisions/ }).click();
  await page.getByRole('button', { name: 'Émettre une révision' }).click();
  await page.getByRole('button', { name: 'Émettre la révision' }).click();
  await expect(page.getByText('Révision 01', { exact: true })).toBeVisible();
  const pdf = page.waitForEvent('download');
  await page.getByTitle('Télécharger la révision 1').click();
  const original = await pdf;
  expect(original.suggestedFilename()).toMatch(/R1\.pdf$/);
  const originalBytes = await readFile((await original.path())!);

  await page.getByRole('button', { name: 'Document d’étude', exact: true }).click();
  await prose(page).fill('Le brouillon évolue après émission.');
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');
  await page.getByRole('button', { name: /^Révisions/ }).click();
  const secondPDF = page.waitForEvent('download');
  await page.getByTitle('Télécharger la révision 1').click();
  expect(await readFile((await (await secondPDF).path())!)).toEqual(originalBytes);
  const zip = page.waitForEvent('download');
  await page.getByRole('button', { name: 'ZIP du dossier' }).click();
  expect((await zip).suggestedFilename()).toMatch(/R1\.zip$/);
  expect(errors).toEqual([]);
});

test('the original Studio hands off the same project, refreshes the same document and preserves plan repères in the report and ZIP', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/studio');
  await expect(page.getByRole('button', { name: 'Générer l’implantation', exact: true })).toBeVisible();
  const studyAction = page.getByRole('button', { name: 'Enregistrer et ouvrir les études', exact: true });
  await expect(studyAction).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await studyAction.evaluate(button => {
      const bounds = button.getBoundingClientRect();
      const sidebar = button.closest('.project-sidebar')!.getBoundingClientRect();
      const label = button.querySelector('span')!;
      const range = document.createRange();
      range.selectNodeContents(label);
      return {
        insideSidebar: bounds.left >= sidebar.left && bounds.right <= sidebar.right,
        overflowing: button.scrollWidth > button.clientWidth + 1,
        textInsideButton: [...range.getClientRects()].every(rect => rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom),
        iconWidth: button.querySelector('svg')!.getBoundingClientRect().width,
      };
    });
    expect(layout, `Study entry must fit its sidebar at ${width}px`).toEqual({ insideSidebar: true, overflowing: false, textInsideButton: true, iconWidth: 16 });
  }
  await page.setViewportSize({ width: 1440, height: 820 });
  await expect(page.getByLabel('Générer VDI & réseaux', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Générer Sécurité incendie', { exact: true })).toBeChecked();
  const originalIds = await studioVDIIds(page);
  expect(originalIds.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Enregistrer et ouvrir les études', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Nouvelle étude' });
  await expect(picker.getByLabel('Informatique & réseaux')).toBeChecked();
  await expect(picker.getByLabel('Sécurité incendie')).toBeChecked();
  const projectId = new URL(page.url()).searchParams.get('project');
  expect(projectId).toBeTruthy();
  expect(projectId).not.toBe('demo-tertiaire');
  await picker.getByRole('button', { name: 'Générer le rapport' }).click();
  await expect(page.getByRole('button', { name: 'Document d’étude', exact: true })).toBeVisible();
  const studyId = new URL(page.url()).searchParams.get('study');
  expect(studyId).toBeTruthy();
  await prose(page).fill('Choix de conception conservé au retour depuis le plan.');
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');

  const initialPlan = documentEditor(page).getByRole('img', { name: /^Plan d’implantation CFA Studio · .+ · VDI$/ }).first();
  const initialSVG = svgSource((await initialPlan.getAttribute('src'))!);
  expect(initialSVG).toContain('data-plan-renderer="cfa-studio"');
  for (const id of originalIds) expect(initialSVG).toContain('data-id="' + id + '"');
  await page.getByRole('link', { name: 'Studio', exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/studio');
  expect(new URL(page.url()).searchParams.get('project')).toBe(projectId);

  await page.getByRole('button', { name: 'Études techniques', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Document d’étude', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Nouvelle étude' })).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get('study')).toBe(studyId);
  await expect(prose(page)).toHaveText('Choix de conception conservé au retour depuis le plan.');

  await page.getByRole('link', { name: 'Studio', exact: true }).click();
  await page.getByRole('combobox', { name: 'Symbole', exact: true }).selectOption('AP');
  await page.getByRole('button', { name: 'Placer sur le plan', exact: true }).click();
  await clickPlan(page, 5, 5);
  const revisedIds = await studioVDIIds(page);
  const addedIds = revisedIds.filter((id) => !originalIds.includes(id));
  expect(addedIds).toHaveLength(1);
  const addedId = addedIds[0];
  await page.getByRole('button', { name: 'Enregistrer et ouvrir les études', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Document d’étude', exact: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('study')).toBe(studyId);
  await page.getByRole('button', { name: 'Actualiser', exact: true }).click();
  await applyRefresh(page);
  await expect(prose(page)).toHaveText('Choix de conception conservé au retour depuis le plan.');

  const plans = documentEditor(page);
  await expect(plans.getByRole('cell', { name: addedId, exact: true }).first()).toBeAttached();
  const revisedPlan = plans.getByRole('img', { name: /^Plan d’implantation CFA Studio · .+ · VDI$/ }).first();
  const revisedSVG = svgSource((await revisedPlan.getAttribute('src'))!);
  for (const id of revisedIds) expect(revisedSVG).toContain('data-id="' + id + '"');
  expect(revisedSVG).toContain('data-code="AP"');
  expect(revisedSVG).toContain('data-kind="repere"');
  expect(revisedSVG).toContain('Nomenclature des équipements');
  await expect(plans.getByRole('heading', { name: /^Nomenclature · / }).first()).toBeAttached();
  await expect(plans.getByRole('heading', { name: /^Repérage et liaisons · / }).first()).toBeAttached();

  await page.getByRole('button', { name: 'Fichier', exact: true }).click();
  const zip = page.waitForEvent('download');
  await page.getByRole('dialog', { name: 'Fichier', exact: true }).getByRole('button', { name: /^Exporter le dossier complet/ }).click();
  const entries = unzipSync(await readFile((await (await zip).path())!));
  const exportedPlan = strFromU8(entries['figures/plan-1-VDI.svg']);
  expect(exportedPlan).toBe(revisedSVG);
  expect(strFromU8(entries['source.md'])).toContain(addedId);
  expect(strFromU8(entries['source.md'])).toContain('Choix de conception conservé au retour depuis le plan.');
  expect(errors).toEqual([]);
});
