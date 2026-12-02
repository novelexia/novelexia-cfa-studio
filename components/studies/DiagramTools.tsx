import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Check, ChevronRight, ImagePlus, Network, Plus, Search, Trash2, Upload, RotateCcw, Move, Link2 } from 'lucide-react';
import { CATALOG, LOTS } from '@/lib/scene';
import {
  blankWire,
  baseEquipment,
  equipmentNames,
  equipmentSVG,
  readDiagram,
  diagramText,
  diagramGraph,
  diagramNodeKey,
  diagramLabelLines,
  diagramCableColor,
  renameDiagramNode,
  removeDiagramNode,
  withDiagramWires,
  materializeDiagramNodes,
  svgURL,
  validCode,
  type Diagram,
  type DiagramPosition,
  type Wire,
} from '@/lib/studies/figures';
import { imagePNG } from '@/lib/studies/media';
import type { Study } from '@/lib/studies/model';
import { Dialog } from './Controls';
import './diagram-editor.css';

export function EquipmentShelf({
  study,
  close,
  insert,
  update,
}: {
  study: Study;
  close: () => void;
  insert: (code: string) => void;
  update: (s: Study) => void;
}) {
  const [query, search] = useState(''),
    [selected, select] = useState('RACK'),
    [adding, add] = useState(false),
    [name, setName] = useState(''),
    [code, setCode] = useState(''),
    [error, fail] = useState(''),
    [loading, load] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    names = equipmentNames(study);
  async function attach(file: File) {
    load(true);
    fail('');
    try {
      const key = adding ? code.trim().toUpperCase() : selected;
      if (!validCode(key) || (adding && (!name.trim() || Object.hasOwn(names, key))))
        throw Error(
          'Indiquez un nom et un code unique composé de lettres, chiffres, tirets ou traits de soulignement.',
        );
      if (!study.illustrations?.[key] && Object.keys(study.illustrations ?? {}).length >= 100)
        throw Error('Le dossier contient déjà 100 illustrations personnalisées.');
      const png = await imagePNG(file, 480);
      update({
        ...study,
        illustrations: { ...study.illustrations, [key]: { label: adding ? name.trim() : names[key], png } },
      });
      select(key);
      add(false);
      search('');
      setCode('');
      setName('');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      load(false);
    }
  }
  return (
    <Dialog title="Bibliothèque d’équipements" close={close}>
      <div className="st-dialog-body st-shelf">
        <label className="st-search">
          <Search size={16} />
          <input
            aria-label="Rechercher un équipement"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Rechercher un équipement ou un code"
          />
        </label>
        <div className="st-equip-list">
          {Object.entries(names)
            .filter(([k, v]) =>
              (k + ' ' + v).toLocaleLowerCase('fr').includes(query.trim().toLocaleLowerCase('fr')),
            )
            .map(([k, v]) => (
              <button
                key={k}
                className={selected === k && !adding ? 'chosen' : ''}
                onClick={() => {
                  select(k);
                  add(false);
                  fail('');
                }}
              >
                <img src={svgURL(equipmentSVG(study, k))} alt="" />
                <span>
                  <b>{v}</b>
                  <small>{k}</small>
                </span>
              </button>
            ))}
        </div>
        {adding ? (
          <fieldset className="st-equip-detail">
            <legend>Nouvelle référence</legend>
            <label className="st-label">
              Nom de l’équipement
              <input
                maxLength={150}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Passerelle Wiser"
              />
            </label>
            <label className="st-label">
              Code du schéma
              <input
                maxLength={48}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="WISER_HUB"
              />
            </label>
          </fieldset>
        ) : (
          <div className="st-equip-detail">
            <img src={svgURL(equipmentSVG(study, selected))} alt={names[selected]} />
            <div>
              <b>{names[selected]}</b>
              <small>
                {CATALOG[selected] ? LOTS[CATALOG[selected].lot].name : 'Équipement de schéma'} ·{' '}
                {study.illustrations?.[selected] ? 'Image du dossier' : 'Illustration Novelexia'}
              </small>
            </div>
          </div>
        )}
        <p>L’image associée à un code est utilisée pour toutes ses apparitions dans cette étude.</p>
        <input
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Image de l’équipement"
          ref={input}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void attach(f);
          }}
        />
        <div className="st-file-actions">
          <button
            className="st-mini-btn"
            disabled={loading || (adding && (!name || !code))}
            onClick={() => input.current?.click()}
          >
            <Upload />
            {loading ? 'Lecture…' : adding ? 'Ajouter avec une image' : 'Remplacer l’image'}
          </button>
          {!adding && (
            <button
              className="st-mini-btn"
              onClick={() => {
                add(true);
                fail('');
              }}
            >
              <Plus />
              Nouvel équipement
            </button>
          )}
          {!adding && study.illustrations?.[selected] && Object.hasOwn(baseEquipment, selected) && (
            <button
              className="st-mini-btn"
              onClick={() => {
                const illustrations = { ...study.illustrations };
                delete illustrations[selected];
                update({ ...study, illustrations });
              }}
            >
              Rétablir l’illustration
            </button>
          )}
        </div>
        {error && (
          <p className="st-alert" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="st-dialog-actions">
        <button className="st-btn" onClick={close}>
          Fermer
        </button>
        <button className="st-btn primary" disabled={adding || loading} onClick={() => insert(selected)}>
          <ImagePlus />
          Insérer dans le document
        </button>
      </div>
    </Dialog>
  );
}

export function DiagramList({
  items,
  close,
  open,
}: {
  items: { index: number; body: string }[];
  close: () => void;
  open: (index?: number) => void;
}) {
  return (
    <Dialog title="Schémas du document" close={close}>
      <div className="st-dialog-body st-library">
        {items.length === 0 && <p>Ajoutez le premier schéma à l’emplacement du curseur.</p>}
        {items.map(({ index, body }) => (
          <button key={index} onClick={() => open(index)}>
            <Network size={20} />
            <span>
              <b>{body.split('\n')[0] || 'Schéma sans titre'}</b>
              <small>{(() => { try { const diagram = materializeDiagramNodes(readDiagram(body)); return diagram.nodes!.length + ' équipements · ' + diagram.wires.length + ' liaisons'; } catch { return 'Schéma à vérifier'; } })()}</small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>
      <div className="st-dialog-actions">
        <button className="st-btn primary" onClick={() => open()}>
          <Plus />
          Nouveau schéma
        </button>
      </div>
    </Dialog>
  );
}
type DiagramSelection = { kind: 'node'; key: string } | { kind: 'wire'; index: number } | null;
type DiagramDrag = { key: string; pointer: number; start: DiagramPosition; origin: DiagramPosition; positions: Record<string, DiagramPosition> };

export function WireEditor({
  study, initial, close, save, remove,
}: {
  study: Study;
  initial: Diagram;
  close: () => void;
  save: (d: Diagram) => void;
  remove?: () => void;
}) {
  const [diagram, set] = useState(() => materializeDiagramNodes(initial));
  const [selection, select] = useState<DiagramSelection>(null);
  const [nodeLabel, setNodeLabel] = useState('');
  const [nodeCode, setNodeCode] = useState('INTERFACE');
  const [error, fail] = useState('');
  const drag = useRef<DiagramDrag | null>(null);
  const names = equipmentNames(study);
  const geometry = useMemo(() => diagramGraph(diagram), [diagram]);
  const selectedNode = selection?.kind === 'node' ? geometry.nodes.find(node => node.key === selection.key) : undefined;
  const selectedWire = selection?.kind === 'wire' ? diagram.wires[selection.index] : undefined;
  useEffect(() => {
    setNodeLabel(selectedNode?.label ?? '');
    setNodeCode(selectedNode?.code ?? 'INTERFACE');
  }, [selectedNode?.key, selectedNode?.label, selectedNode?.code]);
  function choose(nextSelection: DiagramSelection): { diagram: Diagram; selection: DiagramSelection } | undefined {
    try {
      let nextDiagram = diagram;
      if (selectedNode && (nodeLabel !== selectedNode.label || nodeCode !== selectedNode.code)) {
        nextDiagram = renameDiagramNode(diagram, selectedNode.key, nodeLabel, nodeCode);
        if (nextSelection?.kind === 'node' && nextSelection.key === selectedNode.key)
          nextSelection = { kind: 'node', key: diagramNodeKey(nodeLabel, nodeCode) };
        set(nextDiagram);
      }
      if (nextSelection?.kind === 'node') {
        const key = nextSelection.key;
        const node = diagramGraph(nextDiagram).nodes.find(node => node.key === key);
        if (node) { setNodeLabel(node.label); setNodeCode(node.code); }
      }
      select(nextSelection); fail('');
      return { diagram: nextDiagram, selection: nextSelection };
    } catch (e) { fail((e as Error).message); }
  }
  const positions = () => Object.fromEntries(geometry.nodes.map(node => [node.key, { x: node.x, y: node.y }]));
  const bounded = (n: number) => Math.min(10000, Math.max(0, Math.round(n * 100) / 100));
  const changeWire = (index: number, patch: Partial<Wire>) => {
    fail('');
    set(d => withDiagramWires(d, d.wires.map((wire, i) => i === index ? { ...wire, ...patch } : wire)));
  };
  const setPosition = (key: string, point: DiagramPosition) => {
    const layout = positions();
    set(d => ({ ...d, layout: { ...layout, [key]: { x: bounded(point.x), y: bounded(point.y) } } }));
  };
  function pointOf(event: PointerEvent<SVGGElement>): DiagramPosition | undefined {
    const svg = event.currentTarget.ownerSVGElement, transform = svg?.getScreenCTM();
    if (!svg || !transform) return;
    const point = svg.createSVGPoint();
    point.x = event.clientX; point.y = event.clientY;
    const local = point.matrixTransform(transform.inverse());
    return { x: local.x, y: local.y - geometry.header };
  }
  function startDrag(event: PointerEvent<SVGGElement>, key: string) {
    if (event.button !== 0) return;
    const chosen = choose({ kind: 'node', key });
    if (!chosen || chosen.selection?.kind !== 'node') return;
    const keyAfterEdit = chosen.selection.key;
    const graph = diagramGraph(chosen.diagram), start = pointOf(event), node = graph.nodes.find(node => node.key === keyAfterEdit);
    if (!start || !node) return;
    drag.current = { key: node.key, pointer: event.pointerId, start, origin: { x: node.x, y: node.y }, positions: Object.fromEntries(graph.nodes.map(node => [node.key, { x: node.x, y: node.y }])) };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: PointerEvent<SVGGElement>) {
    const current = drag.current, point = pointOf(event);
    if (!current || current.pointer !== event.pointerId || !point) return;
    const dx = point.x - current.start.x, dy = point.y - current.start.y;
    if (Math.abs(dx) + Math.abs(dy) < 3) return;
    event.preventDefault();
    set(d => ({ ...d, layout: { ...current.positions, [current.key]: { x: bounded(current.origin.x + dx), y: bounded(current.origin.y + dy) } } }));
  }
  function stopDrag(event: PointerEvent<SVGGElement>) {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function rename() {
    if (selectedNode) choose(selection);
  }
  function keyboardNode(event: KeyboardEvent<SVGGElement>, key: string) {
    const delta: Record<string, DiagramPosition> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
    if (!delta[event.key] && !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    const chosen = choose({ kind: 'node', key });
    if (!chosen || chosen.selection?.kind !== 'node' || !delta[event.key]) return;
    const keyAfterEdit = chosen.selection.key, graph = diagramGraph(chosen.diagram), node = graph.nodes.find(node => node.key === keyAfterEdit);
    if (!node) return;
    const step = event.shiftKey ? 30 : 10;
    const layout = Object.fromEntries(graph.nodes.map(node => [node.key, { x: node.x, y: node.y }]));
    set({ ...chosen.diagram, layout: { ...layout, [node.key]: { x: bounded(node.x + delta[event.key].x * step), y: bounded(node.y + delta[event.key].y * step) } } });
  }
  function addEquipment() {
    const chosen = choose(selection);
    if (!chosen) return;
    const selectedKey = chosen.selection?.kind === 'node' ? chosen.selection.key : undefined;
    const graph = diagramGraph(chosen.diagram), origin = selectedKey ? graph.nodes.find(node => node.key === selectedKey) : graph.nodes[0];
    let number = graph.nodes.length + 1;
    while (graph.nodes.some(node => node.label === 'Équipement ' + number)) number++;
    const label = 'Équipement ' + number;
    const key = diagramNodeKey(label, 'INTERFACE'), layout = Object.fromEntries(graph.nodes.map(node => [node.key, { x: node.x, y: node.y }]));
    set({ ...chosen.diagram, nodes: [...(chosen.diagram.nodes ?? []), { label, code: 'INTERFACE' }], layout: { ...layout, [key]: { x: bounded(origin ? origin.x + 250 : 28), y: bounded(origin ? origin.y + 140 : 30) } } });
    select({ kind: 'node', key }); fail('');
  }
  function addWire() {
    const chosen = choose(selection);
    if (!chosen) return;
    const selectedKey = chosen.selection?.kind === 'node' ? chosen.selection.key : undefined;
    const graph = diagramGraph(chosen.diagram), origin = selectedKey ? graph.nodes.find(node => node.key === selectedKey) : graph.nodes[0];
    const target = graph.nodes.find(node => node.key !== origin?.key);
    if (!origin || !target) return;
    const wire = { ...blankWire(), from: origin.label, fromCode: origin.code, to: target.label, toCode: target.code, level: chosen.diagram.wires.at(-1)?.level ?? '' };
    const index = chosen.diagram.wires.length;
    set(withDiagramWires(chosen.diagram, [...chosen.diagram.wires, wire]));
    select({ kind: 'wire', index }); fail('');
  }
  function apply() {
    try {
      let next = diagram;
      if (selectedNode && (nodeLabel !== selectedNode.label || nodeCode !== selectedNode.code))
        next = renameDiagramNode(next, selectedNode.key, nodeLabel, nodeCode);
      // The visible arrangement becomes the exported arrangement, including after Auto layout.
      const graph = diagramGraph(next);
      next = { ...next, layout: Object.fromEntries(graph.nodes.map(node => [node.key, { x: bounded(node.x), y: bounded(node.y) }])) };
      save(readDiagram(diagramText(next)));
    } catch (e) { fail((e as Error).message); }
  }
  const selectEndpoint = (wire: Wire, index: number, end: 'from' | 'to') => (
    <label className="st-label">
      {end === 'from' ? 'Origine' : 'Destination'}
      <select aria-label={(end === 'from' ? 'Origine' : 'Destination') + ' de la liaison'} value={diagramNodeKey(wire[end], wire[end === 'from' ? 'fromCode' : 'toCode'])} onChange={event => {
        const node = geometry.nodes.find(node => node.key === event.target.value);
        if (node) changeWire(index, end === 'from' ? { from: node.label, fromCode: node.code } : { to: node.label, toCode: node.code });
      }}>
        {geometry.nodes.map(node => <option value={node.key} key={node.key}>{node.label}</option>)}
      </select>
    </label>
  );
  return (
    <Dialog title="Éditer le schéma" close={close}>
      <div className="st-dialog-body st-diagram-editor">
        <label className="st-label st-diagram-title">Titre du schéma<input autoFocus value={diagram.title} maxLength={180} onChange={event => set(d => ({ ...d, title: event.target.value }))} /></label>
        <div className="st-diagram-workspace">
          <div className="st-diagram-toolbar">
            <button type="button" className="st-mini-btn" disabled={geometry.nodes.length >= 800} onClick={addEquipment}><Plus size={16} />Ajouter un équipement</button>
            <button type="button" className="st-mini-btn" disabled={geometry.nodes.length < 2} title={geometry.nodes.length < 2 ? 'Ajoutez deux équipements pour créer une liaison' : undefined} onClick={addWire}><Link2 size={16} />Ajouter une liaison</button>
            <button type="button" className="st-mini-btn" onClick={() => { set(d => ({ ...d, layout: undefined })); fail(''); }}><RotateCcw size={16} />Disposition automatique</button>
          </div>
          <p className="st-diagram-hint"><Move size={15} />Sélectionnez un élément pour le modifier. Déplacez les équipements avec la souris, le doigt ou les touches de direction.</p>
          <div className="st-diagram-canvas" aria-label="Zone de dessin du schéma">
            <svg viewBox={'0 0 ' + geometry.width + ' ' + geometry.height} width={geometry.width} height={geometry.height} role="group" aria-label="Schéma interactif">
              <rect width="100%" height="100%" fill="#f7fafb" />
              <rect width="100%" height={geometry.header} fill="#142e46" />
              {diagramLabelLines(diagram.title || 'Schéma sans titre', 60).map((line, i) => <text key={i} x={20} y={34 + i * 22} fill="white" fontSize={18} fontWeight={700}>{line}</text>)}
              <g transform={'translate(0 ' + geometry.header + ')'}>
                {geometry.edges.map(edge => <polyline key={edge.index} points={edge.points.map(point => point.x + ',' + point.y).join(' ')} fill="none" stroke={selection?.kind === 'wire' && selection.index === edge.index ? '#ea6d12' : diagramCableColor(edge.wire.cable)} strokeWidth={selection?.kind === 'wire' && selection.index === edge.index ? 4 : 2.4} strokeDasharray={/estim|propos|définir|raccorder|confirmer/i.test(edge.wire.status) ? '6 4' : undefined} />)}
                {geometry.edges.map(edge => <g key={edge.index} className={'st-diagram-edge ' + (selection?.kind === 'wire' && selection.index === edge.index ? 'is-selected' : '')} role="button" tabIndex={0} aria-label={'Modifier la liaison ' + edge.wire.from + ' vers ' + edge.wire.to} onClick={() => choose({ kind: 'wire', index: edge.index })} onKeyDown={event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); choose({ kind: 'wire', index: edge.index }); } }}>
                  <rect x={edge.label.x} y={edge.label.y} width={edge.label.width} height={edge.label.height} rx={5} />
                  {edge.label.detail.map((line, i) => <text key={'d' + i} x={edge.label.x + 7} y={edge.label.y + 15 + i * 14} fill={diagramCableColor(edge.wire.cable)} fontSize={11} fontWeight={700}>{line}</text>)}
                  {edge.label.state.map((line, i) => <text key={'s' + i} x={edge.label.x + 7} y={edge.label.y + 15 + (i + edge.label.detail.length) * 14} fill="#50687a" fontSize={10.5}>{line}</text>)}
                </g>)}
                {geometry.nodes.map(node => <g key={node.key} className={'st-diagram-node ' + (selectedNode?.key === node.key ? 'is-selected' : '')} role="button" tabIndex={0} aria-label={'Modifier l’équipement ' + node.label} onClick={() => choose({ kind: 'node', key: node.key })} onPointerDown={event => startDrag(event, node.key)} onPointerMove={moveDrag} onPointerUp={stopDrag} onPointerCancel={stopDrag} onKeyDown={event => keyboardNode(event, node.key)}>
                  <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={8} />
                  <image href={svgURL(equipmentSVG(study, node.code))} x={node.x + node.width / 2 - 32} y={node.y + 5} width={64} height={48} aria-hidden="true" />
                  {diagramLabelLines(node.label).map((line, i) => <text key={i} x={node.x + node.width / 2} y={node.y + 61 + i * 15} textAnchor="middle" fill="#213c53" fontSize={12.5} fontWeight={700}>{line}</text>)}
                </g>)}
                {!geometry.nodes.length && <text x={30} y={70} fill="#536b7e" fontSize={16}>Ajoutez un équipement pour commencer le schéma.</text>}
              </g>
            </svg>
          </div>
          <div className="st-diagram-element-list">
            <details open={!selection}>
              <summary>Équipements et liaisons <span>{geometry.nodes.length} équipements · {diagram.wires.length} liaisons</span></summary>
              <div className="st-diagram-picks">
                {geometry.nodes.map(node => <button type="button" key={node.key} className={selectedNode?.key === node.key ? 'is-selected' : ''} onClick={() => choose({ kind: 'node', key: node.key })}><img src={svgURL(equipmentSVG(study, node.code))} alt="" /><span>{node.label}</span></button>)}
              </div>
              <div className="st-diagram-wire-list">
                {diagram.wires.map((wire, index) => <button type="button" key={index} className={selection?.kind === 'wire' && selection.index === index ? 'is-selected' : ''} onClick={() => choose({ kind: 'wire', index })}><Link2 size={15} /><span><b>{wire.from} / {wire.to}</b><small>{wire.cable || 'Liaison à préciser'}</small></span></button>)}
              </div>
            </details>
          </div>
        </div>
        <aside className="st-diagram-inspector" aria-label="Propriétés du schéma">
          {selectedNode ? <>
            <div className="st-diagram-inspector-heading"><img src={svgURL(equipmentSVG(study, selectedNode.code))} alt="" /><div><h3>Équipement</h3><span>{names[selectedNode.code] ?? selectedNode.code}</span></div></div>
            <label className="st-label">Libellé<input aria-label="Libellé de l’équipement" maxLength={180} value={nodeLabel} onChange={event => setNodeLabel(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); rename(); } }} /></label>
            <label className="st-label">Illustration<select aria-label="Illustration de l’équipement" value={nodeCode} onChange={event => setNodeCode(event.target.value)}>{!Object.hasOwn(names, nodeCode) && <option value={nodeCode}>{nodeCode}</option>}{Object.entries(names).map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
            <button type="button" className="st-mini-btn" onClick={rename}><Check size={15} />Appliquer au schéma</button>
            <div className="st-diagram-coordinates">
              <label className="st-label">Position X<input type="number" min={0} max={10000} step={10} value={Math.round(selectedNode.x)} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) setPosition(selectedNode.key, { x: value, y: selectedNode.y }); }} /></label>
              <label className="st-label">Position Y<input type="number" min={0} max={10000} step={10} value={Math.round(selectedNode.y)} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) setPosition(selectedNode.key, { x: selectedNode.x, y: value }); }} /></label>
            </div>
            <p className="st-diagram-detail-note">Le libellé et l’illustration sont appliqués à toutes les liaisons de cet équipement dans ce schéma.</p>
            <button type="button" className="st-mini-btn st-diagram-delete" onClick={() => { set(d => removeDiagramNode(d, selectedNode.key)); select(null); }}><Trash2 size={15} />Retirer cet équipement et ses liaisons</button>
          </> : selectedWire && selection?.kind === 'wire' ? <>
            <div className="st-diagram-inspector-heading"><Link2 size={24} /><div><h3>Liaison</h3><span>Connexion entre deux équipements</span></div></div>
            {selectEndpoint(selectedWire, selection.index, 'from')}
            {selectEndpoint(selectedWire, selection.index, 'to')}
            <label className="st-label">Câble ou fonction<input maxLength={180} value={selectedWire.cable} onChange={event => changeWire(selection.index, { cable: event.target.value })} /></label>
            <label className="st-label">Niveau ou zone<input maxLength={120} value={selectedWire.level} onChange={event => changeWire(selection.index, { level: event.target.value })} /></label>
            <label className="st-label">Statut<input list="st-visual-wire-status" maxLength={120} value={selectedWire.status} onChange={event => changeWire(selection.index, { status: event.target.value })} /></label>
            <button type="button" className="st-mini-btn st-diagram-delete" onClick={() => { set(d => withDiagramWires(d, d.wires.filter((_, index) => index !== selection.index))); select(null); }}><Trash2 size={15} />Retirer la liaison</button>
          </> : <div className="st-diagram-empty-inspector"><Network size={30} /><h3>Modifier le schéma</h3><p>Sélectionnez un équipement ou une liaison dans le dessin ou dans la liste pour accéder à ses propriétés.</p><p>La disposition et les modifications sont conservées dans le document et ses exports.</p></div>}
        </aside>
        <datalist id="st-visual-wire-status">{['Proposée', 'Documentée', 'Tracé estimé', 'Tracé manuel', 'À raccorder'].map(value => <option key={value}>{value}</option>)}</datalist>
        {error && <p className="st-alert st-diagram-error" role="alert">{error}</p>}
      </div>
      <div className="st-dialog-actions">
        {remove && <button type="button" className="st-mini-btn st-remove-figure" onClick={remove}><Trash2 />Retirer le schéma</button>}
        <button type="button" className="st-btn" onClick={close}>Annuler</button>
        <button type="button" className="st-btn primary" disabled={!geometry.nodes.length || !diagram.title.trim()} onClick={apply}><Check />Appliquer le schéma</button>
      </div>
    </Dialog>
  );
}
