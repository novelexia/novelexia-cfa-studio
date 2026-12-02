import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { marked, type Tokens } from 'marked';
import { cell } from '../export';
import {
  authored,
  codeOf,
  documentSource,
  escapeMarkdown,
  maxSource,
  offsetsOf,
  outlineOf,
  resolveImage,
  tableOf,
  textOf,
  tokensOf,
} from './document';
import { readDiagram, validCode, wireSheets } from './figures';
import { downsample, imagePNG, pngBytes } from './media';
import type { Study } from './model';
import { readRichDocument, richDocumentTokens, richTableLayout, type RichToken } from './rich-serialize';

export async function dossierArchive(study: Study, pdf?: Blob, number?: number) {
  const source = documentSource(study),
    tokens = tokensOf(source);
  const files: Record<string, Uint8Array> = { 'source.md': strToU8(source) };
  if (study.document) files['document.json'] = strToU8(JSON.stringify(study.document));
  if (pdf) files['Etude-technique-R.pdf'] = new Uint8Array(await pdf.arrayBuffer());
  const csv = (rows: string[][]) => strToU8('\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n'));
  files['Perimetre.csv'] = csv([
    ['Projet', study.facts.project],
    ['Révision du projet', String(study.facts.projectRevision)],
    ['Révision du dossier', number === undefined ? 'Brouillon' : String(number)],
    ['Lots', study.scope.lots.join(' / ')],
    ['Niveaux', study.scope.floors.join(' / ')],
  ]);
  const catalogue: Record<string, string> = {};
  for (const [code, art] of Object.entries(study.illustrations ?? {})) {
    if (!validCode(code)) continue;
    catalogue[code] = art.label;
    files['illustrations/' + code + '.png'] = pngBytes(art.png);
  }
  files['catalogue.json'] = strToU8(JSON.stringify(catalogue));
  const references = new Set<string>();
  const imageSheets = new Map<string, string>();
  const collectSheets = (node: import('@tiptap/core').JSONContent) => {
    if (node.type === 'image' && typeof node.attrs?.sheetId === 'string') imageSheets.set(String(node.attrs.src), node.attrs.sheetId);
    node.content?.forEach(collectSheets);
  };
  if (study.document) collectSheets(study.document.content);
  marked.walkTokens(tokens, (t) => {
    if (t.type === 'image') references.add(t.href);
  });
  for (const path of references) {
    const image = resolveImage(study, path, imageSheets.get(path));
    if (image?.svg) {
      files[path] = strToU8(image.svg);
      if (path.startsWith('figures/plan-')) {
        let snapshot = study.images?.[path];
        if (!snapshot) {
          const el = new Image();
          el.src = image.url;
          await el.decode();
          snapshot = downsample(el, 1100);
        }
        files['instantanes/' + path.slice(8, -4) + '.png'] = pngBytes(snapshot);
      }
    } else if (image && path.startsWith('images/')) files[path] = pngBytes(image.url);
  }
  let portable = source,
    title = 'Tableau',
    table = 0,
    diagram = 0;
  const offsets = offsetsOf(source, tokens);
  const replacements: { start: number; end: number; text: string }[] = [];
  const outline = outlineOf(tokens).filter((h) => h.depth === 2);
  marked.walkTokens(study.document ? richDocumentTokens(study.document.content) : tokens, (t) => {
    if (t.type === 'heading') title = textOf(t);
    if (t.type === 'table') {
      const rich = (t as RichToken).reportNode;
      const rows = rich?.type === 'table' ? richTableLayout(rich).rows : undefined;
      const data = tableOf(t as Tokens.Table, title);
      files['Tableaux/' + String(++table).padStart(3, '0') + '.csv'] = csv([
        [title],
        ...(rows ?? [data.columns, ...data.rows]),
      ]);
    }
  });
  tokens.forEach((t, i) => {
    if (!codeOf(t, 'cfa-schema') && !codeOf(t, 'cfa-sommaire')) return;
    let value = '';
    if (codeOf(t, 'cfa-schema')) {
      const d = readDiagram((t as Tokens.Code).text);
      diagram++;
      value = wireSheets(study, d)
        .map((svg, j) => {
          const path = 'figures/schema-' + diagram + '-' + (j + 1) + '.svg';
          files[path] = strToU8(svg);
          return '![' + escapeMarkdown(d.title) + ' · ' + (j + 1) + '](' + path + ')';
        })
        .join('\n\n');
    } else
      value =
        '### ' +
        escapeMarkdown((t as Tokens.Code).text || 'Sommaire') +
        '\n\n' +
        outline.map((h) => '- ' + escapeMarkdown(h.title)).join('\n');
    if (offsets[i] >= 0)
      replacements.push({ start: offsets[i], end: offsets[i] + t.raw.trimEnd().length, text: value });
  });
  for (const r of replacements.reverse())
    portable = portable.slice(0, r.start) + r.text + portable.slice(r.end);
  files['rapport.md'] = strToU8(portable);
  return new Blob([new Uint8Array(zipSync(files))], { type: 'application/zip' });
}
export async function importDocument(study: Study, file: File): Promise<Study> {
  if (!file.name.toLowerCase().endsWith('.zip')) {
    if (file.size > maxSource * 4) throw Error('Fichier Markdown trop volumineux.');
    return authored(study, (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  }
  if (file.size > 32_000_000) throw Error('Archive trop volumineuse.');
  let size = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (entry) => {
      if (
        !/^(?:source\.md|document\.json|catalogue\.json|figures\/plan-[1-9]\d{0,2}(?:-[A-Z_]+)?\.svg|(?:illustrations|images|instantanes)\/[\w-]{1,80}\.png)$/.test(
          entry.name,
        )
      )
        return false;
      size += entry.originalSize;
      if (size > 18_000_000) throw Error('Contenu décompressé trop volumineux.');
      return true;
    },
  });
  if (!files['source.md']) throw Error('Cette archive ne contient pas le fichier source.md du studio.');
  const source = strFromU8(files['source.md']).replace(/\r\n?/g, '\n');
  const document = files['document.json'] ? readRichDocument(JSON.parse(strFromU8(files['document.json']))) : undefined;
  if (document) {
    const validate = (node: import('@tiptap/core').JSONContent) => {
      if (node.type === 'reportBlock' && node.attrs?.kind === 'cfa-schema') readDiagram(String(node.attrs.body ?? ''));
      node.content?.forEach(validate);
    };
    validate(document.content);
  }
  const labels = JSON.parse(strFromU8(files['catalogue.json'] ?? strToU8('{}')));
  const illustrations: NonNullable<Study['illustrations']> = {},
    images: NonNullable<Study['images']> = {};
  for (const [path, data] of Object.entries(files)) {
    if (!path.endsWith('.png')) continue;
    const name = path.split('/')[1].slice(0, -4);
    const isPlan = path.startsWith('instantanes/');
    const ref = 'figures/' + name + '.svg';
    if (isPlan) {
      if (!/^plan-[1-9]\d{0,2}(?:-[A-Z_]+)?$/.test(name)) continue;
      // The host project's matching drawing stays vector. A foreign plan uses its archived snapshot.
      const own = resolveImage({ ...study, images: {} }, ref)?.svg;
      if (own && files[ref] && own === strFromU8(files[ref])) continue;
    }
    const png = await imagePNG(new Blob([new Uint8Array(data)], { type: 'image/png' }), isPlan ? 1100 : 860);
    if (path.startsWith('illustrations/')) {
      if (!validCode(name) || typeof labels?.[name] !== 'string')
        throw Error('Catalogue d’illustrations invalide.');
      illustrations[name] = { label: labels[name].slice(0, 150), png };
    } else if (isPlan) {
      images[ref] = png;
    } else images[path] = png;
  }
  if (Object.keys(illustrations).length > 100 || Object.keys(images).length > 80)
    throw Error('Trop d’illustrations dans cette archive.');
  const restored = authored({ ...study, illustrations, images }, source);
  return document ? { ...restored, document } : restored;
}
