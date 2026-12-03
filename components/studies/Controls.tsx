import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Check, Layers3, CheckCheck } from 'lucide-react';
import { LOTS, type Scene } from '@/lib/scene';
import { lotKeys, lotTitle, type Scope } from '@/lib/studies/model';
import { fcfa } from '@/lib/estimate';
export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="st-dialog"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label={title}
    >
      <div className="st-dialog-top">
        <h2>{title}</h2>
        <button className="st-icon" aria-label="Fermer" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function ScopeForm({
  scope,
  scene,
  title,
  onApply,
  close,
  creating,
  review,
}: {
  scope: Scope;
  scene: Scene;
  title: string;
  onApply: (scope: Scope, title: string) => void;
  close: () => void;
  creating: boolean;
  review?: (scope: Scope) => ReactNode;
}) {
  const [value, set] = useState<Scope>(scope),
    [name, setName] = useState(title);
  function toggle<T>(list: T[], v: T) {
    return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  }
  return (
    <Dialog title={creating ? 'Nouvelle étude' : 'Périmètre de l’étude'} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.lots.length && value.floors.length && name.trim()) onApply(value, name.trim());
        }}
      >
        <div className="st-dialog-body">
          <label className="st-label">
            Titre du rapport
            <input value={name} maxLength={180} required onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="st-label">
            Phase
            <select value={value.phase} onChange={(e) => set({ ...value, phase: e.target.value })}>
              {[
                'Pré-étude',
                'Avant-projet sommaire',
                'Avant-projet détaillé',
                'Consultation des entreprises',
                'Exécution',
                'Réception',
              ].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>Lots CFA</legend>
            <div className="st-checkgrid">
              {lotKeys.map((l) => (
                <label key={l} className={value.lots.includes(l) ? 'checked' : ''}>
                  <input
                    type="checkbox"
                    checked={value.lots.includes(l)}
                    onChange={() => set({ ...value, lots: toggle(value.lots, l) })}
                  />
                  <i style={{ background: LOTS[l].color }} />
                  {lotTitle(l)}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Niveaux</legend>
            <div className="st-floors">
              {scene.levels.map((l) => (
                <label key={l.level_id}>
                  <input
                    type="checkbox"
                    checked={value.floors.includes(l.level_id)}
                    onChange={() => set({ ...value, floors: toggle(value.floors, l.level_id) })}
                  />
                  <Layers3 size={15} />
                  {l.level_id}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Annexes et postes communs</legend>
            <label>
              <input
                type="checkbox"
                checked={value.plans}
                onChange={(e) =>
                  set({ ...value, plans: e.target.checked, overlay: e.target.checked && value.overlay })
                }
              />
              Joindre les plans d’implantation
            </label>
            {value.plans && scene.levels.some((l) => l.base_image) && (
              <label>
                <input
                  type="checkbox"
                  checked={value.overlay}
                  onChange={(e) => set({ ...value, overlay: e.target.checked })}
                />
                Superposer le fond du plan source
              </label>
            )}
            <label>
              <input
                type="checkbox"
                checked={value.design}
                onChange={(e) => set({ ...value, design: e.target.checked })}
              />
              Inclure les honoraires d’étude du projet
            </label>
            {value.lots.includes('ECLAIRAGE') && (
              <label>
                <input
                  type="checkbox"
                  checked={value.lightingAllowance}
                  onChange={(e) => set({ ...value, lightingAllowance: e.target.checked })}
                />
                Inclure le complément de câble éclairage saisi
              </label>
            )}
            {(scene.estimate?.extras ?? []).map((extra) => (
              <label key={extra.id}>
                <input
                  type="checkbox"
                  checked={value.extras.includes(extra.id)}
                  onChange={() => set({ ...value, extras: toggle(value.extras, extra.id) })}
                />
                {extra.label} · {fcfa(extra.qty * extra.unit_xof)}
              </label>
            ))}
          </fieldset>
          {review?.(value)}
        </div>
        <div className="st-dialog-actions">
          <button type="button" className="st-btn" onClick={close}>
            Annuler
          </button>
          <button
            className="st-btn primary"
            disabled={!value.lots.length || !value.floors.length || !name.trim()}
          >
            {creating ? <CheckCheck size={16} /> : <Check size={16} />}{' '}
            {creating ? 'Générer le rapport' : 'Vérifier les changements'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
