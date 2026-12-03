import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Extension, Node, type Editor, type JSONContent } from '@tiptap/core';
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from '@tiptap/react';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import CodeBlock from '@tiptap/extension-code-block';
import TiptapImage from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Markdown, MarkdownManager } from '@tiptap/markdown';
import type { Token } from 'marked';
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, Check, ClipboardList, FileText, GripVertical, ImagePlus, Italic, Link, List, ListOrdered, Network, PackageOpen, Pencil, Pilcrow, Plus, Redo2, RemoveFormatting, Scissors, Sparkles, Strikethrough, Table2, Trash2, Underline, Undo2, Unlink } from 'lucide-react';
import { uid } from '@/lib/scene';
import type { Study } from '@/lib/studies/model';
import { escapeMarkdown, fence, resolveImage, safeLink, textOf } from '@/lib/studies/document';
import { ensureRichDocument, richDocumentOutline } from '@/lib/studies/rich-document';
import { blankWire, diagramText, equipmentNames, readDiagram, type Diagram } from '@/lib/studies/figures';
import { imagePNG } from '@/lib/studies/media';
import { DEFAULT_FONT_SIZE, DEFAULT_TABLE_FONT_SIZE, DEFAULT_TABLE_HEADER_FONT_SIZE, FONT_FAMILIES, FONT_SIZES, HEADING_FONT_SIZES, MAX_FONT_SIZE, MIN_FONT_SIZE, normalizeFontFamily, normalizeFontSize } from '@/lib/studies/typography';
import { tableTypographyTransaction } from '@/lib/studies/typography-editor';
import type { WritingRequest, WritingResult, WritingStatus } from '@/lib/studies/writing';
import { ReportTypography } from './ReportTypography';
import WritingAssistant from './WritingAssistant';
import { DiagramView } from './MarkdownView';
import { EquipmentShelf, WireEditor } from './DiagramTools';
import { Dialog } from './Controls';

type SelectionTarget = { editor: Editor; from: number; to: number; node?: boolean; attrs?: Record<string, unknown> };
type ImageEdit = { target: SelectionTarget; src: string; alt: string; widthPercent: number; align: string; crop: string; png?: string; busy?: boolean };
type SchemaEdit = { target: SelectionTarget; diagram: Diagram };
type EditingContext = {
  study: Study;
  image: (target: SelectionTarget, src: string, alt: string) => void;
  schema: (target: SelectionTarget, body: string) => void;
  navigate: (id: string) => void;
};
const DocumentContext = createContext<EditingContext | null>(null);
const widthOf = (value: unknown) => Math.min(100, Math.max(25, Number(value) || 100));
const alignOf = (value: unknown) => value === 'left' || value === 'right' ? value : 'center';
const figureStyle = (attrs: Record<string, unknown>) => ({ width: widthOf(attrs.widthPercent) + '%', marginLeft: alignOf(attrs.align) === 'left' ? 0 : 'auto', marginRight: alignOf(attrs.align) === 'right' ? 0 : 'auto' });

function FigureNode({ node, editor, getPos, selected, deleteNode }: NodeViewProps) {
  const context = useContext(DocumentContext)!;
  const resolved = resolveImage(context.study, String(node.attrs.src ?? ''), node.attrs.sheetId);
  const target = (): SelectionTarget | undefined => {
    const from = getPos();
    return typeof from === 'number' ? { editor, from, to: from + node.nodeSize, node: true, attrs: node.attrs } : undefined;
  };
  return <NodeViewWrapper className={'st-rich-figure ' + (selected ? 'is-selected' : '')} contentEditable={false} data-source-id={node.attrs.sourceId ?? undefined}>
    <figure className="st-figure-frame" style={figureStyle(node.attrs)} onClick={() => { const t = target(); if (t) editor.commands.setNodeSelection(t.from); }}>
      {resolved ? <img src={resolved.url} alt={String(node.attrs.alt || 'Illustration du document')} draggable={false} /> : <p className="st-note">Image indisponible · {node.attrs.alt || node.attrs.src}</p>}
      {node.attrs.alt && <figcaption>{node.attrs.alt}</figcaption>}
    </figure>
    <div className="st-object-tools">
      <span className="st-object-handle" data-drag-handle title="Déplacer la figure"><GripVertical size={15} /></span>
      <button type="button" onClick={() => { const t = target(); if (t) context.image(t, node.attrs.src, node.attrs.alt ?? ''); }}><Pencil size={14} />Modifier l’image</button>
      <button type="button" onClick={deleteNode} aria-label="Retirer l’image"><Trash2 size={14} /></button>
    </div>
  </NodeViewWrapper>;
}
function RichCodeNode({ node, editor, getPos, selected, deleteNode }: NodeViewProps) {
  const context = useContext(DocumentContext)!;
  const target = (): SelectionTarget | undefined => {
    const from = getPos();
    return typeof from === 'number' ? { editor, from, to: from + node.nodeSize, node: true, attrs: node.attrs } : undefined;
  };
  if (node.attrs.kind === 'cfa-schema') return <NodeViewWrapper className={'st-rich-schema ' + (selected ? 'is-selected' : '')} contentEditable={false} data-source-id={node.attrs.sourceId ?? undefined}>
    <div style={figureStyle(node.attrs)} onClick={() => { const t = target(); if (t) editor.commands.setNodeSelection(t.from); }}>
      <DiagramView study={context.study} body={String(node.attrs.body ?? '')} edit={() => { const t = target(); if (t) context.schema(t, String(node.attrs.body ?? '')); }} />
    </div>
    <div className="st-object-tools"><span className="st-object-handle" data-drag-handle title="Déplacer le schéma"><GripVertical size={15} /></span><button type="button" onClick={deleteNode}><Trash2 size={14} />Retirer le schéma</button></div>
  </NodeViewWrapper>;
  if (node.attrs.kind === 'cfa-sommaire') return <NodeViewWrapper className="st-rich-toc" contentEditable={false}>
    <h3>{node.attrs.body || 'Sommaire'}</h3>
    {richDocumentOutline(context.study.document?.content ?? editor.getJSON()).filter(h => h.level === 2).map(h => <button key={h.id} type="button" onClick={() => context.navigate(h.id)}>{h.title}</button>)}
    <div className="st-object-tools"><button type="button" onClick={deleteNode}><Trash2 size={14} />Retirer le sommaire</button></div>
  </NodeViewWrapper>;
  if (node.attrs.kind === 'cfa-pagebreak') return <NodeViewWrapper className="st-rich-pagebreak" contentEditable={false}><span>Saut de page</span><button type="button" aria-label="Retirer le saut de page" onClick={deleteNode}><Trash2 size={13} /></button></NodeViewWrapper>;
  return <NodeViewWrapper contentEditable={false}>Bloc de document</NodeViewWrapper>;
}
const ReportImage = TiptapImage.extend({
  addAttributes() { return { ...this.parent?.(), widthPercent: { default: 100 }, align: { default: 'center' } }; },
  addNodeView: () => ReactNodeViewRenderer(FigureNode),
  parseMarkdown: (token, helpers) => helpers.createNode('image', { src: token.href, title: token.title, alt: textOf(token as unknown as Token) }),
  renderMarkdown: node => '![' + escapeMarkdown(String(node.attrs?.alt ?? '')) + '](' + String(node.attrs?.src ?? '') + ')',
});
const ReportBlock = Node.create({
  name: 'reportBlock', priority: 1000, group: 'block', atom: true, draggable: true, selectable: true,
  addAttributes: () => ({ kind: { default: 'cfa-schema' }, body: { default: '' }, widthPercent: { default: 100 }, align: { default: 'center' } }),
  parseHTML: () => [{ tag: 'pre[data-cfa-kind]', getAttrs: element => ({ kind: element.getAttribute('data-cfa-kind'), body: element.textContent ?? '' }) }],
  renderHTML: ({ node }) => ['pre', { 'data-cfa-kind': node.attrs.kind }, ['code', {}, node.attrs.body]],
  markdownTokenName: 'code',
  parseMarkdown: (token, helpers) => ['cfa-schema', 'cfa-sommaire', 'cfa-pagebreak'].includes(String(token.lang)) ? helpers.createNode('reportBlock', { kind: token.lang, body: token.text ?? '' }) : [],
  renderMarkdown: node => fence(String(node.attrs?.kind ?? 'cfa-schema'), String(node.attrs?.body ?? '')),
  addNodeView: () => ReactNodeViewRenderer(RichCodeNode),
});
const ReportCode = CodeBlock.extend({ renderMarkdown: node => fence(String(node.attrs?.language ?? ''), (node.content ?? []).map(n => n.text ?? '').join('')) });
const ReportAttributes = Extension.create({
  name: 'reportAttributes',
  addGlobalAttributes() { return [
    { types: ['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'table', 'image', 'reportBlock', 'codeBlock', 'horizontalRule'], attributes: {
      sourceId: { default: null, parseHTML: () => null, renderHTML: a => a.sourceId ? { 'data-source-id': a.sourceId } : {} },
      sectionId: { default: null, parseHTML: () => null, renderHTML: a => a.sectionId ? { 'data-study-section': a.sectionId, ...(a.level === 2 ? { 'data-study-chapter': a.sectionId } : {}) } : {} },
      blockLabel: { default: null, rendered: false }, sheetId: { default: null, rendered: false },
    } },
    { types: ['paragraph', 'heading'], attributes: { textAlign: { default: null, parseHTML: e => ['left', 'center', 'right', 'justify'].includes(e.style.textAlign) ? e.style.textAlign : null, renderHTML: a => a.textAlign ? { style: 'text-align:' + a.textAlign } : {} } } },
  ]; },
  addProseMirrorPlugins() { return [new Plugin({ appendTransaction(transactions, _old, state) {
    if (!transactions.some(t => t.docChanged)) return null;
    const seen = new Set<string>(); const tr = state.tr; let sectionId: string | null = null;
    state.doc.forEach((node, pos) => {
      const id = node.attrs.sourceId; let attrs = node.attrs;
      if (node.type.name === 'heading' && node.attrs.sectionId && node.attrs.level <= 2) sectionId = node.attrs.sectionId;
      if (!attrs.sectionId && sectionId) attrs = { ...attrs, sectionId };
      if (id) { if (seen.has(id)) attrs = { ...attrs, sourceId: null, blockLabel: null }; else seen.add(id); }
      if (attrs !== node.attrs) tr.setNodeMarkup(pos, undefined, attrs);
    });
    return tr.docChanged ? tr : null;
  } })]; },
});
export function richEditorExtensions(history?: { undo: () => void; redo: () => void }) {
  return [
    StarterKit.configure({ codeBlock: false, undoRedo: false, heading: { levels: [1, 2, 3, 4, 5, 6] }, link: { openOnClick: false, autolink: false, isAllowedUri: url => !!safeLink(url) } }),
    ReportAttributes, ReportTypography, ReportBlock, ReportCode, ReportImage.configure({ allowBase64: false }),
    TableKit.configure({ table: { resizable: true, cellMinWidth: 80, lastColumnResizable: true } }), TaskList, TaskItem.configure({ nested: true }), Markdown,
    Extension.create({ name: 'reportHistory', addKeyboardShortcuts() { return { 'Mod-z': () => { history?.undo(); return true; }, 'Mod-Shift-z': () => { history?.redo(); return true; }, 'Mod-y': () => { history?.redo(); return true; } }; } }),
  ];
}
let markdownParser: MarkdownManager | undefined;
export function parseRichMarkdown(source: string): JSONContent {
  markdownParser ??= new MarkdownManager({ extensions: richEditorExtensions() });
  return markdownParser.parse(source);
}
export type UnifiedDocumentEditorProps = {
  study: Study; change: (study: Study, remember?: boolean) => void;
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean;
  jump?: { id: string; serial: number }; activeChapter?: (id: string) => void;
  addChapter?: () => void; review?: () => void;
  write?: (request: WritingRequest) => Promise<WritingResult>;
  writingStatus?: () => Promise<WritingStatus>;
};
function textContent(node: JSONContent): string { return node.text ?? (node.content ?? []).map(textContent).join(''); }
function selectedBlock(editor: Editor) {
  const { $from } = editor.state.selection; const index = $from.index(0);
  let from = 0; for (let i = 0; i < index; i++) from += editor.state.doc.child(i).nodeSize;
  const node = editor.state.doc.maybeChild(index);
  return node ? { index, node, from, to: from + node.nodeSize } : null;
}
async function cropPNG(source: string, crop: string) {
  if (!crop) return source;
  const ratio = Number(crop); if (!Number.isFinite(ratio) || ratio <= 0) return source;
  const img = new window.Image(); img.src = source; await img.decode();
  const width = Math.min(img.naturalWidth, img.naturalHeight * ratio), height = width / ratio;
  const canvas = document.createElement('canvas'); canvas.width = Math.round(width); canvas.height = Math.round(height);
  const context = canvas.getContext('2d'); if (!context) throw Error('Le recadrage est indisponible dans ce navigateur.');
  context.drawImage(img, (img.naturalWidth - width) / 2, (img.naturalHeight - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
export default function RichDocumentEditor({ study, change, undo, redo, canUndo, canRedo, jump, activeChapter, addChapter, review, write: requestWriting, writingStatus }: UnifiedDocumentEditorProps) {
  const latest = useRef(study); latest.current = study;
  const report = useMemo(() => ensureRichDocument(study, parseRichMarkdown), [study]);
  const reportRef = useRef(report); reportRef.current = report;
  const callbacks = useRef({ change, undo, redo, activeChapter }); callbacks.current = { change, undo, redo, activeChapter };
  const [error, setError] = useState('');
  const [writingOpen, setWritingOpen] = useState(false);
  const [, refreshToolbar] = useState(0);
  const [imageEdit, setImageEdit] = useState<ImageEdit | null>(null);
  const [schemaEdit, setSchemaEdit] = useState<SchemaEdit | null>(null);
  const [equipmentTarget, setEquipmentTarget] = useState<SelectionTarget | null>(null);
  const [linkEdit, setLinkEdit] = useState<{ target: SelectionTarget; href: string; text: string } | null>(null);
  const article = useRef<HTMLElement>(null);
  const typedAt = useRef(0);
  const last = useRef(JSON.stringify(report.content));
  const lastAccepted = useRef(report.content);
  const rejected = useRef(0);
  const notify = useCallback(() => refreshToolbar(n => n + 1), []);
  const commit = useCallback((next: Study, remember = true) => { latest.current = next; callbacks.current.change(next, remember); }, []);
  const editor = useEditor({
    extensions: richEditorExtensions({ undo: () => callbacks.current.undo(), redo: () => callbacks.current.redo() }),
    content: report.content,
    editorProps: { attributes: { class: 'st-rich-prose st-whole-document', role: 'textbox', 'aria-label': 'Rédaction du document', 'aria-multiline': 'true', spellcheck: 'true' } },
    onFocus: () => { typedAt.current = 0; }, onBlur: () => { typedAt.current = 0; },
    onSelectionUpdate: ({ editor }) => { const block = selectedBlock(editor); if (block?.node.attrs.sectionId) callbacks.current.activeChapter?.(block.node.attrs.sectionId); notify(); },
    onUpdate: ({ editor, transaction }) => {
      const content = editor.getJSON(); const json = JSON.stringify(content);
      const previous = latest.current; const document = { ...(previous.document ?? reportRef.current), content };
      if (JSON.stringify(document).length > 1500000) { rejected.current++; setError('Le document atteint sa taille maximale. Exportez une archive et poursuivez dans un nouveau dossier.'); editor.commands.setContent(lastAccepted.current, { emitUpdate: false }); return; }
      last.current = json; lastAccepted.current = content;
      const typing = transaction.steps.every(step => { const value = step.toJSON(); return value.stepType === 'replace' && (!value.slice || value.slice.content?.every((n: { type: string }) => n.type === 'text')); });
      const now = Date.now(), remember = !typing || now - typedAt.current > 650; typedAt.current = typing ? now : 0;
      const heading = content.content?.find(n => n.type === 'heading' && n.attrs?.level === 1);
      const title = heading ? textContent(heading).trim().slice(0, 180) || previous.title : previous.title;
      const next = { ...previous, title, document }; latest.current = next; callbacks.current.change(next, remember); notify();
    },
  }, []);
  useEffect(() => {
    if (!editor) return;
    const json = JSON.stringify(report.content);
    if (json === last.current) return;
    const selection = editor.state.selection; const focus = editor.isFocused;
    editor.commands.setContent(report.content, { emitUpdate: false });
    last.current = json; lastAccepted.current = report.content; typedAt.current = 0;
    if (focus) { const pos = Math.min(selection.from, editor.state.doc.content.size); editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(pos)))); }
    notify();
  }, [editor, report.content, notify]);
  const navigate = useCallback((id: string) => {
    if (!editor) return;
    const outline = richDocumentOutline(editor.getJSON()); const entry = outline.find(h => h.id === id || h.sourceId === id);
    let target: HTMLElement | undefined;
    if (entry?.sourceId) target = Array.from(article.current?.querySelectorAll<HTMLElement>('[data-source-id]') ?? []).find(el => el.dataset.sourceId === entry.sourceId);
    if (!target && entry) { const index = outline.indexOf(entry); target = Array.from(article.current?.querySelectorAll<HTMLElement>('.st-whole-document > h1,.st-whole-document > h2,.st-whole-document > h3,.st-whole-document > h4,.st-whole-document > h5,.st-whole-document > h6') ?? [])[index]; }
    if (!target) target = Array.from(article.current?.querySelectorAll<HTMLElement>('[data-study-chapter]') ?? []).find(el => el.dataset.studyChapter === id);
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [editor]);
  useEffect(() => { if (jump) navigate(jump.id); }, [jump, navigate]);
  const selectTarget = (): SelectionTarget | undefined => { if (!editor || editor.isDestroyed) return; return { editor, from: editor.state.selection.from, to: editor.state.selection.to }; };
  const insert = (target: SelectionTarget, content: JSONContent | JSONContent[]) => {
    if (target.editor.isDestroyed) { setError('Le document a changé. Recommencez l’insertion.'); return false; }
    const before = rejected.current;
    return target.editor.chain().focus().insertContentAt({ from: target.from, to: target.to }, content).run() && rejected.current === before;
  };
  const format = (fn: (editor: Editor) => unknown) => { if (editor) { fn(editor); notify(); } };
  const openImage = (target: SelectionTarget, src = '', alt = '') => { setError(''); setImageEdit({ target, src, alt, widthPercent: widthOf(target.attrs?.widthPercent), align: alignOf(target.attrs?.align), crop: '' }); };
  const openSchema = (target: SelectionTarget, body?: string) => {
    try { setError(''); setSchemaEdit({ target, diagram: body ? readDiagram(body) : { title: 'Schéma complémentaire', wires: [{ ...blankWire(), level: latest.current.scope.floors[0] ?? '', from: 'Équipement source', fromCode: 'INTERFACE', to: 'Équipement destination', toCode: 'INTERFACE', cable: 'À préciser' }] } }); }
    catch (e) { setError((e as Error).message); }
  };
  async function loadImage(file: File) {
    const target = imageEdit?.target; if (!target) return;
    setImageEdit(v => v && { ...v, busy: true });
    try { const png = await imagePNG(file); setImageEdit(v => v?.target === target ? { ...v, png, crop: '', alt: v.alt || file.name.replace(/\.[^.]+$/, ''), busy: false } : v); }
    catch (e) { setError((e as Error).message); setImageEdit(v => v?.target === target ? { ...v, busy: false } : v); }
  }
  async function saveImage() {
    if (!imageEdit || imageEdit.busy) return;
    const edit = imageEdit; setImageEdit(v => v && { ...v, busy: true });
    const before = latest.current;
    try {
      let src = edit.src, png = edit.png;
      if (edit.crop && (png || src.startsWith('images/'))) png = await cropPNG(png || before.images?.[src] || '', edit.crop);
      if (png && Object.keys(before.images ?? {}).length >= 80) throw Error('Le dossier contient déjà 80 images.');
      if (png) src = 'images/' + uid('figure') + '.png';
      if (!src) return;
      const prepared = png ? { ...before, images: { ...before.images, [src]: png } } : before;
      latest.current = prepared;
      const attrs = { ...edit.target.attrs, src, alt: edit.alt.trim(), widthPercent: edit.widthPercent, align: edit.align, title: null };
      if (!insert(edit.target, { type: 'image', attrs })) { latest.current = before; throw Error('L’image ne peut pas être insérée à cet emplacement.'); }
      if (latest.current === prepared && prepared !== before) commit(prepared);
      setImageEdit(null);
    } catch (e) { latest.current = before; setError((e as Error).message); setImageEdit(v => v && { ...v, busy: false }); }
  }
  function moveBlock(direction: -1 | 1) {
    if (!editor) return;
    const block = selectedBlock(editor); if (!block) return;
    const neighbor = editor.state.doc.maybeChild(block.index + direction); if (!neighbor) return;
    const destination = direction < 0 ? block.from - neighbor.nodeSize : block.from + neighbor.nodeSize;
    const tr = editor.state.tr.delete(block.from, block.to).insert(destination, block.node);
    tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(destination + 1, tr.doc.content.size))));
    editor.view.dispatch(tr); editor.commands.focus();
  }
  const context = { study, image: openImage, schema: openSchema, navigate };
  const button = (label: string, icon: ReactNode, run: () => void, selected = false, disabled = false) => <button type="button" title={label} aria-label={label} aria-pressed={selected} className={selected ? 'is-active' : ''} disabled={disabled} onMouseDown={e => e.preventDefault()} onClick={run}>{icon}</button>;
  const headingLevel = editor?.isActive('heading') ? String(editor.getAttributes('heading').level) : '0';
  const fontFamily = normalizeFontFamily(editor?.getAttributes('textStyle').fontFamily) ?? (headingLevel === '0' ? 'Manrope' : 'Chakra Petch');
  const inheritedFontSize = HEADING_FONT_SIZES[Number(headingLevel)] || (editor?.isActive('tableHeader') ? DEFAULT_TABLE_HEADER_FONT_SIZE : editor?.isActive('tableCell') ? DEFAULT_TABLE_FONT_SIZE : DEFAULT_FONT_SIZE);
  const fontSize = normalizeFontSize(editor?.getAttributes('textStyle').fontSize) ?? inheritedFontSize;
  const applyFontSize = (input: HTMLInputElement, focus = false) => {
    if (!input.dataset.modified) { if (focus) editor?.commands.focus(); return; }
    const size = normalizeFontSize(input.value.replace(',', '.'));
    delete input.dataset.modified;
    if (!size) { input.value = String(fontSize); setError(`La taille de police doit être comprise entre ${MIN_FONT_SIZE} et ${MAX_FONT_SIZE} points.`); return; }
    setError('');
    format(ed => { const chain = ed.chain().setMark('textStyle', { fontSize: size }); return (focus ? chain.focus() : chain).run(); });
  };
  const block = editor ? selectedBlock(editor) : null;
  const figure = block && (block.node.type.name === 'image' || (block.node.type.name === 'reportBlock' && block.node.attrs.kind === 'cfa-schema')) ? block : null;
  const paragraphAlign = editor?.getAttributes('paragraph').textAlign || editor?.getAttributes('heading').textAlign || 'left';
  const wordCount = editor?.state.doc.textContent.trim().split(/\s+/).filter(Boolean).length ?? 0;
  const imageURL = imageEdit && (imageEdit.png || resolveImage(study, imageEdit.src, imageEdit.target.attrs?.sheetId as string)?.url);
  return <DocumentContext.Provider value={context}>
    <div className="st-unified-editor">
      <div className="st-editor-toolbar">
        <div className="st-formatbar" role="toolbar" aria-label="Mise en forme du document">
          <div className="st-format-group">{button('Annuler', <Undo2 />, undo, false, !canUndo)}{button('Rétablir', <Redo2 />, redo, false, !canRedo)}</div>
          <div className="st-format-group">
            <select aria-label="Style du paragraphe" value={headingLevel} onChange={e => { const level = Number(e.target.value); format(editor => level ? editor.chain().focus().setHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 }).run() : editor.chain().focus().setParagraph().run()); }}>
              <option value="0">Texte normal</option><option value="1">Titre du document</option><option value="2">Titre 1</option><option value="3">Titre 2</option><option value="4">Titre 3</option><option value="5">Titre 4</option><option value="6">Titre 5</option>
            </select>
          </div>
          <div className="st-format-group st-font-controls">
            <select aria-label="Police du texte" title="Police du texte sélectionné ou du texte à saisir" value={fontFamily} onChange={e => format(ed => ed.chain().focus().setMark('textStyle', { fontFamily: e.target.value }).run())}>
              {FONT_FAMILIES.map(family => <option key={family} value={family}>{family}</option>)}
            </select>
            <label className="st-font-size"><input key={fontSize} type="text" inputMode="decimal" aria-label="Taille de police en points" title="Taille du texte sélectionné ou du texte à saisir" list="st-font-size-options" defaultValue={fontSize} onChange={e => { e.currentTarget.dataset.modified = 'true'; }} onBlur={e => applyFontSize(e.currentTarget)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyFontSize(e.currentTarget, true); } }} /><span>pt</span></label>
            <datalist id="st-font-size-options">{FONT_SIZES.map(size => <option key={size} value={size} />)}</datalist>
            {button('Rétablir la police et la taille du style', <RemoveFormatting />, () => format(e => e.chain().focus().unsetMark('textStyle').run()))}
          </div>
          <div className="st-format-group">
            {button('Gras', <Bold />, () => format(e => e.chain().focus().toggleBold().run()), !!editor?.isActive('bold'))}
            {button('Italique', <Italic />, () => format(e => e.chain().focus().toggleItalic().run()), !!editor?.isActive('italic'))}
            {button('Souligné', <Underline />, () => format(e => e.chain().focus().toggleUnderline().run()), !!editor?.isActive('underline'))}
            {button('Barré', <Strikethrough />, () => format(e => e.chain().focus().toggleStrike().run()), !!editor?.isActive('strike'))}
          </div>
          <div className="st-format-group">
            {button('Aligner à gauche', <AlignLeft />, () => format(e => e.chain().focus().updateAttributes('paragraph', { textAlign: 'left' }).updateAttributes('heading', { textAlign: 'left' }).run()), paragraphAlign === 'left')}
            {button('Centrer', <AlignCenter />, () => format(e => e.chain().focus().updateAttributes('paragraph', { textAlign: 'center' }).updateAttributes('heading', { textAlign: 'center' }).run()), paragraphAlign === 'center')}
            {button('Aligner à droite', <AlignRight />, () => format(e => e.chain().focus().updateAttributes('paragraph', { textAlign: 'right' }).updateAttributes('heading', { textAlign: 'right' }).run()), paragraphAlign === 'right')}
            {button('Liste à puces', <List />, () => format(e => e.chain().focus().toggleBulletList().run()), !!editor?.isActive('bulletList'))}
            {button('Liste numérotée', <ListOrdered />, () => format(e => e.chain().focus().toggleOrderedList().run()), !!editor?.isActive('orderedList'))}
            {button('Liste de vérification', <ClipboardList />, () => format(e => e.chain().focus().toggleTaskList().run()), !!editor?.isActive('taskList'))}
            {button('Insérer un lien', <Link />, () => { const target = selectTarget(); if (target) { setError(''); setLinkEdit({ target, href: String(target.editor.getAttributes('link').href ?? ''), text: target.editor.state.doc.textBetween(target.from, target.to) }); } }, !!editor?.isActive('link'))}
          </div>
          <div className="st-format-group st-insert-group">
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())} aria-label="Insérer un tableau"><Table2 /><span>Tableau</span></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { const target = selectTarget(); if (target) openImage(target); }} aria-label="Insérer une image"><ImagePlus /><span>Image</span></button>
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { const target = selectTarget(); if (target) openSchema(target); }} aria-label="Insérer un schéma"><Network /><span>Schéma</span></button>
            {button('Bibliothèque d’équipements', <PackageOpen />, () => { const target = selectTarget(); if (target) setEquipmentTarget(target); })}
            {button('Insérer un saut de page', <Scissors />, () => { const target = selectTarget(); if (target) insert(target, [{ type: 'reportBlock', attrs: { kind: 'cfa-pagebreak', body: '' } }, { type: 'paragraph' }]); })}
          </div>
          <div className="st-format-group st-move-group">
            {button('Monter le bloc', <ArrowUp />, () => moveBlock(-1), false, !block || block.index === 0)}
            {button('Descendre le bloc', <ArrowDown />, () => moveBlock(1), false, !block || !editor || block.index >= editor.state.doc.childCount - 1)}
            {button('Insérer un paragraphe après', <Pilcrow />, () => { if (editor && block) editor.chain().insertContentAt(block.to, { type: 'paragraph', attrs: { sectionId: block.node.attrs.sectionId } }).focus().setTextSelection(block.to + 1).run(); })}
          </div>
          {requestWriting && writingStatus && <div className="st-format-group st-writing-toggle"><button type="button" className={writingOpen ? 'is-active' : ''} onMouseDown={e => e.preventDefault()} onClick={() => setWritingOpen(value => !value)} aria-expanded={writingOpen} aria-controls="st-writing-assistant"><Sparkles /><span>Assistant IA</span></button></div>}
        </div>
        {editor?.isActive('table') && <div className="st-table-tools" role="toolbar" aria-label="Outils du tableau">
          <span><Table2 size={14} />Tableau</span>
          <button onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().addRowAfter().run())}>+ Ligne</button>
          <button onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().addColumnAfter().run())}>+ Colonne</button>
          <button disabled={!editor.can().mergeCells()} onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().mergeCells().run())}>Fusionner</button>
          <button disabled={!editor.can().splitCell()} onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().splitCell().run())}>Scinder</button>
          <button onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().toggleHeaderRow().run())}>En-tête</button>
          <button title="Appliquer la police et la taille choisies à tout le tableau" onMouseDown={e => e.preventDefault()} onClick={() => format(ed => { const transaction = tableTypographyTransaction(ed.state, { fontFamily, fontSize }); if (transaction) ed.view.dispatch(transaction); ed.commands.focus(); })}>Police à tout le tableau</button>
          <details className="st-table-more"><summary>Supprimer</summary><div>
            <button onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().deleteRow().run())}>Supprimer la ligne</button>
            <button onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().deleteColumn().run())}>Supprimer la colonne</button>
            <button onMouseDown={e => e.preventDefault()} onClick={() => format(e => e.chain().focus().deleteTable().run())}>Supprimer le tableau</button>
          </div></details>
        </div>}
        {figure && <div className="st-table-tools st-figure-tools" role="toolbar" aria-label="Présentation de la figure">
          <span><ImagePlus size={14} />Figure</span>
          <label>Largeur <select aria-label="Largeur de la figure" value={widthOf(figure.node.attrs.widthPercent)} onChange={e => format(ed => ed.commands.updateAttributes(figure.node.type.name, { widthPercent: Number(e.target.value) }))}>{[25, 50, 75, 100].map(n => <option value={n} key={n}>{n} %</option>)}</select></label>
          <label>Position <select aria-label="Alignement de la figure" value={alignOf(figure.node.attrs.align)} onChange={e => format(ed => ed.commands.updateAttributes(figure.node.type.name, { align: e.target.value }))}><option value="left">Gauche</option><option value="center">Centre</option><option value="right">Droite</option></select></label>
          <button onMouseDown={e => e.preventDefault()} onClick={() => format(ed => ed.chain().insertContentAt(figure.to, { type: 'paragraph' }).focus().setTextSelection(figure.to + 1).run())}><Pilcrow size={14} />Écrire après</button>
        </div>}
      </div>
      <div className="st-editor-location"><span><FileText size={14} />Document entièrement éditable</span><span>{wordCount.toLocaleString('fr-FR')} mots · Enregistrement automatique</span></div>
      {error && <p className="st-alert" role="alert">{error}<button type="button" onClick={() => setError('')}>Fermer</button></p>}
      <div className={'st-writing-layout' + (writingOpen && requestWriting && writingStatus ? ' is-open' : '')}>
      <article className="st-report-paper st-free-paper" aria-label="Document d’étude" ref={article}>
        <header className="st-report-brand"><b>NOVELEXIA</b><span>CFA STUDIO · ÉTUDES TECHNIQUES</span></header>
        <EditorContent editor={editor} className="st-rich-field" />
        <footer className="st-report-footer"><span>NOVELEXIA · {study.facts.project}</span><span>Dossier de conception CFA</span></footer>
      </article>
      {writingOpen && editor && requestWriting && writingStatus && <WritingAssistant editor={editor} study={study} request={requestWriting} getStatus={writingStatus} close={() => { setWritingOpen(false); editor.commands.focus(); }} />}
      </div>
      <div className="st-document-bottom">
        <div className="st-document-end">{addChapter && <button type="button" className="st-btn" onClick={addChapter}><Plus />Ajouter un chapitre</button>}{review && <button type="button" className="st-btn" onClick={review}><Pencil />Relecture globale</button>}</div>
      </div>
    </div>
    {imageEdit && <Dialog title="Image du document" close={() => { setImageEdit(null); setError(''); }}>
      <div className="st-dialog-body st-rich-image-dialog">
        {imageURL && <div className={'st-crop-preview ' + (imageEdit.crop ? 'is-cropped' : '')} style={imageEdit.crop ? { aspectRatio: imageEdit.crop } : undefined}><img src={imageURL} alt="Aperçu de l’image" /></div>}
        <label className="st-label">{imageEdit.src ? 'Remplacer l’image' : 'Image à insérer'}<input type="file" accept="image/png,image/jpeg,image/webp" aria-label="Fichier image" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void loadImage(file); }} /></label>
        <label className="st-label">Légende de l’image<input value={imageEdit.alt} maxLength={300} onChange={e => setImageEdit({ ...imageEdit, alt: e.target.value })} /></label>
        <div className="st-image-settings"><label className="st-label">Largeur dans le document<select aria-label="Largeur dans le document" value={imageEdit.widthPercent} onChange={e => setImageEdit({ ...imageEdit, widthPercent: Number(e.target.value) })}>{[25, 50, 75, 100].map(n => <option value={n} key={n}>{n} %</option>)}</select></label><label className="st-label">Alignement<select aria-label="Alignement" value={imageEdit.align} onChange={e => setImageEdit({ ...imageEdit, align: e.target.value })}><option value="left">Gauche</option><option value="center">Centre</option><option value="right">Droite</option></select></label></div>
        {(imageEdit.png || imageEdit.src.startsWith('images/')) && <label className="st-label">Recadrage centré<select aria-label="Recadrage centré" value={imageEdit.crop} onChange={e => setImageEdit({ ...imageEdit, crop: e.target.value })}><option value="">Image entière</option><option value="1">Carré · 1:1</option><option value={4 / 3}>Paysage · 4:3</option><option value={16 / 9}>Panoramique · 16:9</option><option value={3 / 4}>Portrait · 3:4</option></select></label>}
        {imageEdit.src.startsWith('figures/plan-') && <p className="st-note">L’implantation et sa nomenclature proviennent de CFA Studio. Vous pouvez ajuster cette figure ou la remplacer dans le dossier. Pour modifier l’implantation, ouvrez le projet dans Studio.</p>}
        {error && <p role="alert" className="st-alert">{error}</p>}
      </div>
      <div className="st-dialog-actions"><button className="st-btn" disabled={imageEdit.busy} onClick={() => setImageEdit(null)}>Annuler</button><button className="st-btn primary" disabled={imageEdit.busy || (!imageEdit.src && !imageEdit.png)} onClick={() => void saveImage()}><Check />{imageEdit.busy ? 'Traitement…' : imageEdit.target.node ? 'Appliquer' : 'Insérer l’image'}</button></div>
    </Dialog>}
    {schemaEdit && <WireEditor study={study} initial={schemaEdit.diagram} close={() => setSchemaEdit(null)} save={diagram => { if (!insert(schemaEdit.target, { type: 'reportBlock', attrs: { ...schemaEdit.target.attrs, kind: 'cfa-schema', body: diagramText(diagram) } })) throw Error('Le schéma ne peut pas être inséré ici.'); setSchemaEdit(null); }} remove={schemaEdit.target.node ? () => { schemaEdit.target.editor.chain().focus().deleteRange({ from: schemaEdit.target.from, to: schemaEdit.target.to }).run(); setSchemaEdit(null); } : undefined} />}
    {equipmentTarget && <EquipmentShelf study={study} close={() => setEquipmentTarget(null)} update={next => commit({ ...latest.current, illustrations: next.illustrations })} insert={code => { insert(equipmentTarget, { type: 'image', attrs: { src: 'equipements/' + code + '.svg', alt: equipmentNames(latest.current)[code] || code } }); setEquipmentTarget(null); }} />}
    {linkEdit && <Dialog title="Lien du document" close={() => setLinkEdit(null)}><form onSubmit={e => { e.preventDefault(); const href = safeLink(linkEdit.href.trim()); if (!href) { setError('Utilisez une adresse https://, http://, mailto: ou une ancre #.'); return; } if (linkEdit.target.from === linkEdit.target.to) insert(linkEdit.target, { type: 'text', text: linkEdit.text || href, marks: [{ type: 'link', attrs: { href, target: '_blank', rel: 'noopener noreferrer' } }] }); else linkEdit.target.editor.chain().focus().setTextSelection({ from: linkEdit.target.from, to: linkEdit.target.to }).setLink({ href }).run(); setError(''); setLinkEdit(null); }}><div className="st-dialog-body"><label className="st-label">Adresse du lien<input autoFocus required value={linkEdit.href} onChange={e => setLinkEdit({ ...linkEdit, href: e.target.value })} placeholder="https://" /></label>{linkEdit.target.from === linkEdit.target.to && <label className="st-label">Texte du lien<input value={linkEdit.text} onChange={e => setLinkEdit({ ...linkEdit, text: e.target.value })} /></label>}{error && <p className="st-alert" role="alert">{error}</p>}</div><div className="st-dialog-actions">{editor?.isActive('link') && <button type="button" className="st-btn" onClick={() => { linkEdit.target.editor.chain().focus().unsetLink().run(); setLinkEdit(null); }}><Unlink />Retirer le lien</button>}<button className="st-btn primary"><Check />Appliquer le lien</button></div></form></Dialog>}
  </DocumentContext.Provider>;
}
