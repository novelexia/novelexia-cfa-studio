import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';

test.use({ baseURL: 'http://127.0.0.1:4195' });

const documentEditor = (page: Page) => page.getByRole('textbox', { name: 'Rédaction du document', exact: true });
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Mise en forme du document' });

async function createStudy(page: Page) {
  await page.goto('/etudes?project=demo-tertiaire&lots=VDI');
  await page.getByRole('dialog', { name: 'Nouvelle étude' }).getByRole('button', { name: 'Générer le rapport' }).click();
  await expect(page.getByRole('article', { name: 'Document d’étude', exact: true })).toBeVisible();
  await expect(documentEditor(page)).toHaveCount(1);
}

async function replaceCell(cell: Locator, text: string) {
  await cell.locator('p').first().fill(text);
}

async function expectWrappedInsideCell(cell: Locator) {
  const layout = await cell.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const left = bounds.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    const right = bounds.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const rectangles: DOMRect[] = [];
    while (walker.nextNode()) {
      // Exclude hanging whitespace, which pre-wrap may place outside the content box without painting.
      for (const word of (walker.currentNode.textContent ?? '').matchAll(/\S+/gu)) {
        const range = document.createRange();
        range.setStart(walker.currentNode, word.index!);
        range.setEnd(walker.currentNode, word.index! + word[0].length);
        rectangles.push(...Array.from(range.getClientRects()).filter(rect => rect.width && rect.height));
      }
    }
    return {
      lines: new Set(rectangles.map(rect => Math.round(rect.top))).size,
      // Inspect painted text ranges, not just scrollWidth: clipped or overlapping text also fails.
      outside: rectangles.filter(rect => rect.left < left - 1 || rect.right > right + 1 || rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)
        .map(rect => ({ left: rect.left - left, right: rect.right - right, top: rect.top - bounds.top, bottom: rect.bottom - bounds.bottom })),
    };
  });
  expect(layout.lines, 'A long cell value must wrap onto several visible lines').toBeGreaterThan(1);
  expect(layout.outside, 'Every rendered text line must stay within its own cell').toEqual([]);
}

async function expectNoHorizontalPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => ({
    viewport: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth,
    workspace: Array.from(document.querySelectorAll('.st-scroll')).map(element => element.scrollWidth - element.clientWidth),
  }));
  expect(overflow.viewport, 'The page must not scroll horizontally').toBeLessThanOrEqual(1);
  expect(overflow.workspace.length).toBeGreaterThan(0);
  for (const width of overflow.workspace) expect(width, 'Only the table wrapper may scroll horizontally').toBeLessThanOrEqual(1);
}

async function pngFixture(page: Page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 24;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#f07623'; context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(png, 'base64');
}

async function exportArchive(page: Page) {
  await page.getByRole('button', { name: 'Fichier', exact: true }).click();
  const files = page.getByRole('dialog', { name: 'Fichier', exact: true });
  const download = page.waitForEvent('download');
  await files.getByRole('button', { name: /^Exporter le dossier complet/ }).click();
  const bytes = await readFile((await (await download).path())!);
  await files.getByRole('button', { name: 'Fermer', exact: true }).last().click();
  return bytes;
}

test('generated tables can be edited directly, reshaped and reopened in the single document', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await createStudy(page);
  const table = documentEditor(page).locator('table[data-source-id]').first();
  const sourceId = await table.getAttribute('data-source-id');
  const initialRows = await table.getByRole('row').count();
  const initialColumns = await table.getByRole('columnheader').count();
  await replaceCell(table.getByRole('cell').first(), 'Valeur revue par l’ingénieur');
  await expect(table.getByRole('cell', { name: 'Valeur revue par l’ingénieur', exact: true })).toBeVisible();
  const tools = page.getByRole('toolbar', { name: 'Outils du tableau', exact: true });
  await tools.getByRole('button', { name: '+ Ligne', exact: true }).click();
  await expect(table.getByRole('row')).toHaveCount(initialRows + 1);
  await tools.getByRole('button', { name: '+ Colonne', exact: true }).click();
  await expect(table.getByRole('row').first().locator('th,td')).toHaveCount(initialColumns + 1);
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');
  await page.reload();
  const restored = documentEditor(page).locator(`table[data-source-id="${sourceId}"]`);
  await expect(restored).toContainText('Valeur revue par l’ingénieur');
  await expect(restored.getByRole('row')).toHaveCount(initialRows + 1);
  await expect(restored.getByRole('row').first().locator('th,td')).toHaveCount(initialColumns + 1);
  await expect(documentEditor(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Fiches techniques', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const width of [390, 1280]) {
  test(`generated table headers and long values stay readable at ${width}px with the assistant open`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await createStudy(page);
    await page.evaluate(() => document.fonts.ready);
    const editor = documentEditor(page);
    const tables = editor.locator('table[data-source-id]');
    await expect(tables.first()).toBeAttached();
    expect(await tables.locator('th').count()).toBeGreaterThan(0);
    expect(await tables.locator('td').count()).toBeGreaterThan(0);
    // Check every generated table, including annexes, before adding any intentional font marks.
    expect(await tables.locator('th').evaluateAll(cells => [...new Set(cells.map(cell => getComputedStyle(cell).fontSize))])).toEqual(['16px']);
    expect(await tables.locator('td').evaluateAll(cells => [...new Set(cells.map(cell => getComputedStyle(cell).fontSize))])).toEqual(['14px']);
    expect(await tables.locator('th p').evaluateAll(paragraphs => [...new Set(paragraphs.map(paragraph => getComputedStyle(paragraph).fontSize))])).toEqual(['16px']);
    expect(await tables.locator('td p').evaluateAll(paragraphs => [...new Set(paragraphs.map(paragraph => getComputedStyle(paragraph).fontSize))])).toEqual(['14px']);

    await toolbar(page).getByRole('button', { name: 'Assistant IA', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Assistant IA de rédaction', exact: true })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Assistant IA de rédaction', exact: true })).toHaveCSS('position', 'static');
    await expect(toolbar(page).getByRole('button', { name: 'Assistant IA', exact: true })).toHaveAttribute('aria-expanded', 'true');
    const table = tables.first();
    const header = 'Désignation complète et caractéristiques techniques des équipements nécessaires à la réalisation des installations de communication et de sécurité du bâtiment';
    const sentence = 'Le dimensionnement prévoit les réserves nécessaires aux évolutions du bâtiment, les contraintes de maintenance et les cheminements communs. Les équipements devront rester accessibles pendant toutes les phases de réception et de vérification de leur fonctionnement.';
    const reference = 'NOVELEXIA_REFERENCE_TECHNIQUE_SANS_ESPACE_' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.repeat(5);
    await replaceCell(table.locator('th').first(), header);
    await replaceCell(table.locator('td').nth(0), sentence);
    await replaceCell(table.locator('td').nth(1), reference);
    for (const text of [header, sentence, reference]) {
      await expectWrappedInsideCell(table.locator('th,td').filter({ hasText: text }));
    }
    await expectNoHorizontalPageOverflow(page);

    // Make the real table wider using the editor's own controls, preserving resize/min-width behavior.
    await table.getByRole('cell', { name: sentence, exact: true }).locator('p').first().click();
    const columns = table.getByRole('row').first().locator('th,td');
    const targetColumns = Math.max(16, await columns.count());
    const addColumn = page.getByRole('toolbar', { name: 'Outils du tableau', exact: true }).getByRole('button', { name: '+ Colonne', exact: true });
    for (let count = await columns.count(); count < targetColumns; count++) await addColumn.click();
    await expect(columns).toHaveCount(targetColumns);
    const wrapper = table.locator('..');
    await expect(wrapper).toHaveClass(/tableWrapper/);
    const scrolling = await wrapper.evaluate(element => {
      const paper = element.closest('.st-report-paper')!.getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      element.scrollLeft = element.scrollWidth;
      return {
        overflow: getComputedStyle(element).overflowX,
        extraWidth: element.scrollWidth - element.clientWidth,
        scrollLeft: element.scrollLeft,
        withinPaper: bounds.left >= paper.left - 1 && bounds.right <= paper.right + 1,
      };
    });
    expect(scrolling.overflow).toMatch(/^(auto|scroll)$/);
    expect(scrolling.extraWidth).toBeGreaterThan(0);
    expect(scrolling.scrollLeft, 'The wide table must remain reachable by horizontal scrolling').toBeGreaterThan(0);
    expect(scrolling.withinPaper).toBe(true);
    for (const text of [header, sentence, reference]) {
      await expectWrappedInsideCell(table.locator('th,td').filter({ hasText: text }));
    }
    await expectNoHorizontalPageOverflow(page);
  });
}

test('table header and body defaults allow explicit font sizes to be edited and restored', async ({ page }) => {
  await createStudy(page);
  const table = documentEditor(page).locator('table[data-source-id]').first();
  const sourceId = await table.getAttribute('data-source-id');
  const sizes = toolbar(page).getByRole('combobox', { name: 'Taille de police en points', exact: true });
  for (const { tag, label, inherited, points, pixels } of [
    { tag: 'th', label: 'Titre', inherited: '12', points: '18', pixels: '24px' },
    { tag: 'td', label: 'Corps', inherited: '10.5', points: '15', pixels: '20px' },
  ]) {
    const paragraph = table.locator(tag).first().locator('p').first();
    await paragraph.fill(label);
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+End');
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe(label);
    await expect(sizes).toHaveValue(inherited);
    await sizes.fill(points);
    await sizes.press('Enter');
    await expect(paragraph.locator('span')).toHaveText(label);
    await expect(paragraph.locator('span')).toHaveCSS('font-size', pixels);
  }
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');
  await page.reload();
  const restored = documentEditor(page).locator(`table[data-source-id="${sourceId}"]`);
  await expect(restored.locator('th').first().locator('span')).toHaveCSS('font-size', '24px');
  await expect(restored.locator('td').first().locator('span')).toHaveCSS('font-size', '20px');
});

test('image presentation and prose survive a complete rich-document ZIP round trip', async ({ page }) => {
  test.setTimeout(90_000);
  await createStudy(page);
  const originalId = new URL(page.url()).searchParams.get('study');
  const editor = documentEditor(page);
  await editor.press('Control+End');
  await page.keyboard.insertText('AVANT LA FIGURE');
  await editor.press('Enter');
  await toolbar(page).getByRole('button', { name: 'Insérer une image', exact: true }).click();
  const imageDialog = page.getByRole('dialog', { name: 'Image du document', exact: true });
  await imageDialog.getByLabel('Fichier image', { exact: true }).setInputFiles({ name: 'recette.png', mimeType: 'image/png', buffer: await pngFixture(page) });
  await imageDialog.getByLabel('Légende de l’image').fill('Photo de recette');
  await imageDialog.getByLabel('Largeur dans le document').selectOption('50');
  await imageDialog.getByLabel('Alignement', { exact: true }).selectOption('right');
  await imageDialog.getByLabel('Recadrage centré').selectOption('1');
  await imageDialog.getByRole('button', { name: 'Insérer l’image', exact: true }).click();
  const photo = editor.getByRole('img', { name: 'Photo de recette', exact: true });
  await expect(photo).toBeVisible();
  await expect.poll(() => photo.evaluate(element => (element as HTMLImageElement).naturalWidth === (element as HTMLImageElement).naturalHeight && (element as HTMLImageElement).naturalWidth > 0)).toBe(true);
  await photo.click();
  await page.getByRole('toolbar', { name: 'Présentation de la figure' }).getByRole('button', { name: 'Écrire après', exact: true }).click();
  await page.keyboard.insertText('APRES LA FIGURE');
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');

  const bytes = await exportArchive(page), entries = unzipSync(bytes);
  const source = strFromU8(entries['source.md']);
  expect(source.indexOf('AVANT LA FIGURE')).toBeLessThan(source.indexOf('![Photo de recette]'));
  expect(source.indexOf('![Photo de recette]')).toBeLessThan(source.indexOf('APRES LA FIGURE'));
  const report = JSON.parse(strFromU8(entries['document.json']));
  const figure = report.content.content.find((node: { type: string; attrs?: { alt?: string } }) => node.type === 'image' && node.attrs?.alt === 'Photo de recette');
  expect(figure.attrs.widthPercent).toBe(50);
  expect(figure.attrs.align).toBe('right');
  expect(entries[figure.attrs.src]).toBeTruthy();

  await page.getByRole('button', { name: 'Fichier', exact: true }).click();
  await page.getByLabel('Importer un rapport', { exact: true }).setInputFiles({ name: 'rapport.zip', mimeType: 'application/zip', buffer: bytes });
  await expect(documentEditor(page)).toHaveCount(1);
  await expect.poll(() => new URL(page.url()).searchParams.get('study')).not.toBe(originalId);
  const restored = documentEditor(page).getByRole('img', { name: 'Photo de recette', exact: true });
  await expect(restored).toBeAttached();
  await expect(restored.locator('..')).toHaveAttribute('style', /width: 50%/);
  await expect(documentEditor(page)).toContainText('AVANT LA FIGURE');
  await expect(documentEditor(page)).toContainText('APRES LA FIGURE');
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');
  await page.reload();
  await expect(documentEditor(page).getByRole('img', { name: 'Photo de recette', exact: true })).toBeAttached();
});

test('generated diagrams expose an interactive canvas and preserve isolated equipment after removing a connection', async ({ page }) => {
  await createStudy(page);
  const editor = documentEditor(page);
  const generated = editor.locator('.st-rich-schema[data-source-id^="diagram/"]').first();
  await generated.getByRole('button', { name: 'Modifier le schéma', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Éditer le schéma', exact: true });
  await expect(dialog.getByRole('group', { name: 'Schéma interactif', exact: true })).toBeVisible();
  await dialog.getByLabel('Titre du schéma').fill('Synoptique révisé');
  await dialog.getByRole('button', { name: 'Ajouter un équipement', exact: true }).click();
  await dialog.getByLabel('Libellé de l’équipement').fill('Baie en réserve');
  await dialog.getByLabel('Illustration de l’équipement').selectOption('RACK');
  await dialog.getByRole('button', { name: 'Appliquer au schéma', exact: true }).click();
  await dialog.getByLabel('Position X', { exact: true }).fill('620');
  await dialog.getByLabel('Position Y', { exact: true }).fill('260');
  const node = dialog.getByRole('button', { name: 'Modifier l’équipement Baie en réserve', exact: true });
  await node.focus();
  await node.press('ArrowRight');
  await expect(dialog.getByLabel('Position X', { exact: true })).toHaveValue('630');
  await dialog.getByRole('button', { name: 'Ajouter une liaison', exact: true }).click();
  await dialog.getByLabel('Câble ou fonction').fill('Fibre de réserve');
  await dialog.getByRole('button', { name: 'Retirer la liaison', exact: true }).click();
  await expect(node).toBeAttached();
  await dialog.getByRole('button', { name: 'Appliquer le schéma', exact: true }).click();
  const image = editor.getByRole('img', { name: 'Synoptique révisé · feuille 1', exact: true });
  await expect(image).toBeAttached();
  const svg = decodeURIComponent((await image.getAttribute('src'))!.split(',').slice(1).join(','));
  expect(svg).toContain('Baie en réserve');
  expect(svg).toContain('<rect x="630" y="260"');
  expect(svg).not.toContain('Fibre de réserve');
  await expect(page.locator('.st-saved')).toHaveText('Enregistré');
  await page.reload();
  await expect(documentEditor(page).getByRole('img', { name: 'Synoptique révisé · feuille 1', exact: true })).toBeAttached();
});

test('mobile navigation covers the whole editor and scrolls the same document to the selected heading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 790 });
  await createStudy(page);
  const chapterCount = await documentEditor(page).locator('[data-study-chapter]').count();
  await page.getByRole('button', { name: 'Ouvrir la navigation', exact: true }).click();
  const layers = await page.evaluate(() => {
    const toolbar = document.querySelector('.st-editor-toolbar')!.getBoundingClientRect();
    const y = Math.max(0, toolbar.top) + Math.min(toolbar.height, 12);
    return {
      navigation: Boolean(document.elementFromPoint(120, y)?.closest('.st-rail')),
      backdrop: Boolean(document.elementFromPoint(innerWidth - 12, y)?.closest('.st-scrim')),
    };
  });
  expect(layers).toEqual({ navigation: true, backdrop: true });
  await page.locator('.st-outline').getByRole('button', { name: /Plans en annexe/ }).click();
  await expect(documentEditor(page).locator('[data-study-chapter="plans"]')).toBeInViewport();
  await expect(documentEditor(page).locator('[data-study-chapter]')).toHaveCount(chapterCount);
  await expect(documentEditor(page)).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
