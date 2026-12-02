import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Exercise the real print traversal with a recording PDF surface; no browser is needed.
const recording = `export class jsPDF {
  calls=[]; pages=1; page=1; size=10; font=''; face='';
  addFileToVFS(){} addFont(){} setProperties(){} setFont(font,face){this.font=font;this.face=face} setFontSize(n){this.size=n} setTextColor(){} setDrawColor(){} setFillColor(){}
  advancedAPI(fn){fn(this)} Matrix(a,b,c,d,e,f){return {a,b,c,d,e,f}}
  getTextWidth(s){return String(s).length*this.size*0.15}
  splitTextToSize(s,w){const n=Math.max(1,Math.floor(w/(this.size*0.15)));return String(s).split('\\n').flatMap(line=>{const out=[];for(let i=0;i<Math.max(1,line.length);i+=n)out.push(line.slice(i,i+n));return out})}
  text(value,x,y,options){this.calls.push({kind:'text',value,x,y,page:this.page,size:this.size,font:this.font,face:this.face,options})}
  line(x,y,x2,y2){this.calls.push({kind:'line',x,y,x2,y2,page:this.page})}
  rect(x,y,w,h,style){this.calls.push({kind:'rect',x,y,w,h,style,page:this.page})}
  addImage(image,format,x,y,w,h,alias){this.calls.push({kind:'image',x,y,w,h,alias,page:this.page})}
  async svg(element,options){this.calls.push({kind:'svg',...options,page:this.page})}
  link(x,y,w,h,target){this.calls.push({kind:'link',x,y,w,h,target,page:this.page})}
  addPage(){this.pages++;this.page=this.pages} setPage(n){this.page=n} getNumberOfPages(){return this.pages}
  output(){return new Blob([JSON.stringify({calls:this.calls,pages:this.pages})])}
}`;
const { outputFiles } = await build({
  stdin: { contents: "export {studyPDF} from './lib/studies/pdf';export {sampleProject,sampleStudy} from './lib/studies/sample';", resolveDir: fileURLToPath(new URL('../', import.meta.url)) },
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'record-print', setup(build) {
    build.onResolve({ filter: /^(jspdf|svg2pdf\.js)$/ }, args => ({ path: args.path, namespace: 'pdf-test' }));
    build.onResolve({ filter: /\.(?:svg|ttf)\?/ }, args => ({ path: args.path, namespace: 'pdf-asset' }));
    build.onLoad({ filter: /.*/, namespace: 'pdf-test' }, args => ({ contents: args.path === 'jspdf' ? recording : 'export {}', loader: 'js' }));
    build.onLoad({ filter: /.*/, namespace: 'pdf-asset' }, () => ({ contents: 'export default "data:application/octet-stream;base64,AA=="', loader: 'js' }));
  } }],
});
const lib = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text + '\n//# sourceURL=study-rich-pdf.bundle.mjs').toString('base64'));
const text = value => ({ type: 'text', text: value });
const p = (value, attrs) => ({ type: 'paragraph', attrs, content: [text(value)] });
const c = (value, attrs, header = false) => ({ type: header ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1, ...attrs }, content: [p(value)] });

test('PDF prints merged table cells at saved column widths and honors image size, alignment and page breaks', async () => {
  const originalImage = globalThis.Image, originalDocument = globalThis.document;
  globalThis.Image = class { naturalWidth = 200; naturalHeight = 100; async decode() {} };
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }) }) };
  try {
    const table = { type: 'table', content: [
      { type: 'tableRow', content: [c('Équipements', { colspan: 2, colwidth: [120, 80] }, true), c('Notes', { rowspan: 2, colwidth: [100] }, true)] },
      { type: 'tableRow', content: [c('Baie', { colwidth: [120] }), c('2', { colwidth: [80] })] },
    ] };
    const source = lib.sampleStudy(lib.sampleProject());
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZVQAAAAASUVORK5CYII=';
    const content = { type: 'doc', content: [table, { type: 'reportBlock', attrs: { kind: 'cfa-pagebreak', body: '' } }, { type: 'image', attrs: { src: 'images/local.png', alt: 'Vue du local', widthPercent: 50, align: 'right' } }, p('Texte aligné à droite', { textAlign: 'right' })] };
    const report = { ...source, images: { 'images/local.png': png }, document: { version: 1, origin: 'linked', content, baseline: content } };
    const output = JSON.parse(await (await lib.studyPDF(report)).text());
    const borders = output.calls.filter(call => call.kind === 'rect' && !call.style);
    assert.equal(borders.length, 4);
    assert.equal(borders[0].x, 18);
    assert.equal(borders[0].w, 116);
    assert.equal(borders[1].x, 134);
    assert.equal(borders[1].w, 58);
    assert.ok(Math.abs(borders[1].h - borders[0].h - borders[2].h) < 0.001, 'the spanning header covers the larger header row and its body row');
    assert.equal(output.calls.filter(call => call.kind === 'text' && call.value === 'Notes').length, 1);
    const figure = output.calls.find(call => call.kind === 'image' && !call.alias);
    assert.equal(figure.w, 87);
    assert.equal(figure.x, 105);
    assert.equal(figure.page, 2);
    assert.equal(output.pages, 2);
    const prose = output.calls.find(call => call.kind === 'text' && call.value === 'Texte');
    assert.ok(prose.x > 18);
  } finally {
    if (originalImage === undefined) delete globalThis.Image; else globalThis.Image = originalImage;
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
});

async function recordReport(nodes) {
  const originalImage = globalThis.Image, originalDocument = globalThis.document;
  globalThis.Image = class { naturalWidth = 200; naturalHeight = 100; async decode() {} };
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, drawImage() {} }) }) };
  try {
    const source = lib.sampleStudy(lib.sampleProject());
    const content = { type: 'doc', content: nodes };
    const report = { ...source, document: { version: 1, origin: 'linked', content, baseline: content } };
    return JSON.parse(await (await lib.studyPDF(report)).text());
  } finally {
    if (originalImage === undefined) delete globalThis.Image; else globalThis.Image = originalImage;
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
}

const labelsFor = (prefix, count) => Array.from({ length: count }, (_, i) => `${prefix}_${String(i + 1).padStart(3, '0')}`);
const row = (...cells) => ({ type: 'tableRow', content: cells });
const tableBorders = output => output.calls.filter(call => call.kind === 'rect' && !call.style);

function assertSafeTableContent(output, labels) {
  const expected = new Set(labels);
  // Match fixture text explicitly so page titles, chapter titles and footers cannot satisfy these checks.
  const printed = output.calls.filter(call => call.kind === 'text' && expected.has(call.value));
  for (const label of labels) {
    assert.equal(printed.filter(call => call.value === label).length, 1, `${label} must be printed exactly once`);
  }
  const borders = tableBorders(output), epsilon = 0.001;
  assert.ok(borders.length > 0, 'the table must have visible cell borders');
  for (const border of borders) {
    assert.ok(border.w > 0 && border.h > 0, 'cell fragments must have positive dimensions');
    assert.ok(border.x >= 18 - epsilon && border.x + border.w <= 192 + epsilon, 'cell borders must stay inside the page width');
    assert.ok(border.y >= 31 - epsilon && border.y + border.h <= 273 + epsilon, `cell border on page ${border.page} must stay inside the printable body`);
  }
  for (const call of printed) {
    const border = borders.find(candidate => candidate.page === call.page
      && call.x > candidate.x && call.x < candidate.x + candidate.w
      && call.y >= candidate.y - epsilon && call.y <= candidate.y + candidate.h + epsilon);
    assert.ok(border, `${call.value} must be inside a cell border on page ${call.page}`);
    assert.ok(call.y - border.y >= 5 - epsilon, `${call.value} baseline must be at least 5 mm below the top border on page ${call.page}`);
    assert.ok(border.y + border.h - call.y >= 1.8 - epsilon, `${call.value} baseline must leave about 2 mm above the bottom border on page ${call.page}`);
  }
  return printed;
}

test('PDF moves a complete table row to the next page when it fits there', async () => {
  const labels = labelsFor('KEEP', 6);
  // At the default 12 pt, thirty-two prose lines leave less space than this six-line row needs.
  const output = await recordReport([
    p(labelsFor('PRELUDE', 32).join('\n')),
    { type: 'table', content: [row(c(labels.join('\n')), c('NEIGHBOUR'))] },
  ]);
  const printed = assertSafeTableContent(output, [...labels, 'NEIGHBOUR']);
  assert.ok(printed.every(call => call.page === 2), 'the whole row, including its neighbour cell, must move to page 2');
  const borders = tableBorders(output);
  assert.equal(borders.length, 2, 'neither cell should be split when the row fits on a fresh page');
  assert.ok(borders.every(border => border.page === 2), 'no part of the row should remain at the foot of page 1');
  assert.equal(borders[0].y, borders[1].y, 'neighbouring cells must share the same top border');
  assert.equal(borders[0].h, borders[1].h, 'neighbouring cells must share the same bottom border');
});

test('PDF fragments an oversized table row without clipping text at continuation borders', async () => {
  const labels = labelsFor('TALL', 100);
  const output = await recordReport([{ type: 'table', content: [row(c(labels.join('\n')))] }]);
  const printed = assertSafeTableContent(output, labels);
  assert.ok(new Set(printed.map(call => call.page)).size > 1, 'an oversized row must continue onto another page');
  assert.ok(new Set(tableBorders(output).map(border => border.page)).size > 1, 'each continuation needs a cell border');
});

test('PDF preserves every line of a merged cell spanning rows across pages with safe borders', async () => {
  const spanning = labelsFor('SPAN', 90), neighbours = labelsFor('SIDE', 40);
  const rows = neighbours.map((label, index) => row(...(index === 0
    ? [c(spanning.join('\n'), { rowspan: neighbours.length, colwidth: [100] }), c(label, { colwidth: [100] })]
    : [c(label, { colwidth: [100] })])));
  const output = await recordReport([{ type: 'table', content: rows }]);
  const printed = assertSafeTableContent(output, [...spanning, ...neighbours]);
  const spanningText = printed.filter(call => call.value.startsWith('SPAN_'));
  assert.ok(new Set(spanningText.map(call => call.page)).size > 1, 'the merged cell must cross a page boundary');
  assert.ok(new Set(printed.filter(call => call.value.startsWith('SIDE_')).map(call => call.page)).size > 1, 'neighbouring rows must also continue across pages');
});

const styled = (value, fontFamily, fontSize, marks = []) => ({ type: 'text', text: value, marks: [{ type: 'textStyle', attrs: { fontFamily, fontSize } }, ...marks.map(type => ({ type }))] });

test('PDF honors selected fonts and point sizes in headings, prose, lists and table cells', async () => {
  const output = await recordReport([
    { type: 'heading', attrs: { level: 2 }, content: [styled('HEADING', 'Times New Roman', 24)] },
    { type: 'paragraph', content: [styled('PROSE', 'Arial', 18, ['italic'])] },
    { type: 'paragraph', content: [styled('BRAND', 'Manrope', 14, ['bold', 'italic'])] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [styled('ITEM', 'Courier New', 16)] }] }] },
    { type: 'table', content: [row({ type: 'tableCell', content: [{ type: 'paragraph', content: [styled('CELL', 'Chakra Petch', 20, ['bold'])] }] }, c('DEFAULT'))] },
  ]);
  const printed = label => output.calls.find(call => call.kind === 'text' && call.value === label);
  assert.deepEqual([printed('HEADING').font, printed('HEADING').face, printed('HEADING').size], ['times', 'bold', 24]);
  assert.deepEqual([printed('PROSE').font, printed('PROSE').face, printed('PROSE').size], ['helvetica', 'italic', 18]);
  assert.deepEqual([printed('BRAND').font, printed('BRAND').face, printed('BRAND').size], ['Manrope', 'bold', 14]);
  assert.ok(printed('BRAND').options.angle.c !== 0, 'brand italic uses a shear instead of changing its font family');
  assert.deepEqual([printed('ITEM').font, printed('ITEM').size], ['courier', 16]);
  assert.deepEqual([printed('CELL').font, printed('CELL').face, printed('CELL').size], ['Chakra Petch', 'bold', 20]);
  assert.equal(printed('DEFAULT').size, 10.5, 'unformatted body cells keep the compact table default');
  assertSafeTableContent(output, ['CELL', 'DEFAULT']);
});

test('PDF distinguishes table headers from body text without overriding explicit font sizes', async () => {
  const explicitHeader = { type: 'tableHeader', content: [{ type: 'paragraph', content: [styled('CUSTOM_HEADER', 'Arial', 18)] }] };
  const output = await recordReport([{ type: 'table', content: [
    row(c('DEFAULT_HEADER', {}, true), explicitHeader),
    row(c('DEFAULT_BODY'), { type: 'tableCell', content: [{ type: 'paragraph', content: [styled('CUSTOM_BODY', 'Times New Roman', 14)] }] }),
  ] }]);
  const printed = label => output.calls.find(call => call.kind === 'text' && call.value === label);
  assert.equal(printed('DEFAULT_HEADER').size, 12);
  assert.equal(printed('DEFAULT_HEADER').face, 'bold');
  assert.equal(printed('DEFAULT_BODY').size, 10.5);
  assert.equal(printed('CUSTOM_HEADER').size, 18);
  assert.equal(printed('CUSTOM_HEADER').face, 'bold');
  assert.equal(printed('CUSTOM_BODY').size, 14);
});

test('PDF normalizes decomposed French accents before measuring and drawing selected fonts', async () => {
  const output = await recordReport([{ type: 'table', content: [row({ type: 'tableCell', content: [{
    type: 'paragraph', content: [styled('E\u0301lectricite\u0301', 'Arial', 12)],
  }] })] }]);
  const printed = output.calls.find(call => call.kind === 'text' && call.value === 'Électricité');
  assert.ok(printed, 'canonical accents must be sent to the PDF renderer, avoiding its UTF-16 fallback for decomposed accents');
  assert.equal(printed.font, 'helvetica');
  assert.equal(printed.size, 12);
});

test('PDF keeps long tokens inside narrow saved columns at the chosen size', async () => {
  const token = 'WWWWWWWWWWWWWWWW', widths = [48, 300, 300, 300, 300, 300];
  const output = await recordReport([{ type: 'table', content: [row(...widths.map((width, index) => ({
    type: 'tableCell', attrs: { colwidth: [width] }, content: [{ type: 'paragraph', content: [styled(index ? `SIDE_${index}` : token, 'Manrope', 12)] }],
  })))] }]);
  const borders = tableBorders(output);
  assert.equal(borders.length, 6);
  assert.ok(borders[0].w >= 4 + 12 * 0.15 - 0.001, 'the narrow column reserves a complete glyph and both paddings');
  assert.ok(Math.abs(borders.reduce((total, border) => total + border.w, 0) - 174) < 0.001);
  const printed = output.calls.filter(call => call.kind === 'text' && /^W+$/.test(call.value));
  assert.equal(printed.map(call => call.value).join(''), token, 'wrapping must preserve every character');
  for (const call of printed) {
    assert.equal(call.size, 12, 'the selected size must not be reduced to make a column fit');
    const border = borders.find(border => border.page === call.page && call.x > border.x && call.x < border.x + border.w && call.y > border.y && call.y < border.y + border.h);
    assert.ok(call.x >= border.x + 2 - 0.001);
    assert.ok(call.x + call.value.length * call.size * 0.15 <= border.x + border.w - 2 + 0.001, 'wrapped text must leave its right padding');
  }
});

test('PDF reserves italic ink overhang in dense six-column tables', async () => {
  const token = 'ÉquipementsÉquipementsÉquipements';
  const output = await recordReport([{ type: 'table', content: [row(...Array.from({ length: 6 }, () => ({
    type: 'tableCell', content: [{ type: 'paragraph', attrs: { textAlign: 'right' }, content: [styled(token, 'Chakra Petch', 36, ['italic'])] }],
  })))] }]);
  const borders = tableBorders(output);
  const printed = output.calls.filter(call => call.kind === 'text' && call.font === 'Chakra Petch' && call.size === 36);
  assert.ok(printed.length > 6, 'long words must wrap at the explicit large size');
  for (const call of printed) {
    const border = borders.find(border => border.page === call.page && call.x > border.x && call.x < border.x + border.w && call.y > border.y && call.y < border.y + border.h);
    assert.ok(border);
    const em = call.size * 25.4 / 72;
    assert.ok(call.x - em * 0.08 >= border.x + 2 - 0.001, 'italic descenders must retain left padding');
    assert.ok(call.x + call.value.length * call.size * 0.15 + em * 0.24 <= border.x + border.w - 2 + 0.001, 'sheared ascenders must retain right padding');
  }
});

test('PDF paginates mixed font sizes in a merged cell without losing lines or crossing borders', async () => {
  const labels = labelsFor('SIZE', 80), neighbours = labelsFor('ROW', 40);
  const mixed = labels.flatMap((label, index) => [...(index ? [{ type: 'hardBreak' }] : []), styled(label, index % 2 ? 'Arial' : 'Manrope', index % 2 ? 24 : 8)]);
  const spanning = { type: 'tableCell', attrs: { rowspan: neighbours.length }, content: [{ type: 'paragraph', content: mixed }] };
  const output = await recordReport([{ type: 'table', content: neighbours.map((label, index) => row(...(index ? [c(label)] : [spanning, c(label)]))) }]);
  const printed = assertSafeTableContent(output, [...labels, ...neighbours]);
  assert.ok(new Set(printed.map(call => call.page)).size > 1);
  const tableText = printed.filter(call => call.value.startsWith('SIZE_'));
  assert.equal(tableText.filter(call => call.size === 24).length, 40);
  assert.equal(tableText.filter(call => call.size === 8).length, 40);
  for (const call of tableText) {
    const border = tableBorders(output).find(border => border.page === call.page && call.x > border.x && call.x < border.x + border.w && call.y > border.y && call.y < border.y + border.h);
    const em = call.size * 25.4 / 72;
    assert.ok(call.y - 1.07 * em >= border.y + 1.8, 'ascenders keep padding above them');
    assert.ok(call.y + .31 * em <= border.y + border.h - 1.8, 'descenders keep padding below them');
  }
});
