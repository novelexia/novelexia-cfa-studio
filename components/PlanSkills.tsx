import {BookOpen} from 'lucide-react';
import {drawingSkills, planSkills, suggestedProfile} from '@/lib/plan-skills';
import type {FloorContext, Level} from '@/lib/scene';

type Props = {
  level: Level;
  disabled: boolean;
  note: string;
  onDraft: (note: string) => void;
  onChange: (patch: FloorContext) => void;
};

export function PlanSkills({level, disabled, note, onDraft, onChange}: Props) {
  const suggested = suggestedProfile(level.source?.name ?? level.reference_name ?? '');
  const groups = [['general', 'Méthodes générales'], ['drawing', 'Profils de dessin'], ['lot', 'Lots CFA']];
  return <details className="ai-library">
    <summary><BookOpen size={16} aria-hidden="true"/>Bibliothèque de compétences</summary>
    <div className="ai-library-fields">
      <label className="ai-field">
        <span>Profil du niveau {level.level_id}</span>
        <select value={level.ai_profile ?? 'auto'} disabled={disabled} onChange={e => onChange({ai_profile: e.target.value})}>
          <option value="auto">Automatique · {suggested?.title ?? 'Général'}</option>
          <option value="general">Général</option>
          {drawingSkills.map(skill => <option key={skill.id} value={skill.id}>{skill.title}</option>)}
        </select>
      </label>
      <label className="ai-field">
        <span>Note du niveau <small>facultatif</small></span>
        <textarea rows={3} maxLength={1000} disabled={disabled} value={note}
          placeholder="Ex. La cloison mobile de la salle de réunion est à confirmer."
          onChange={e => onDraft(e.target.value)}
          onBlur={() => {if (note !== (level.ai_note ?? '')) onChange({ai_note: note});}}/>
        <small>Cette note accompagne les demandes IA de ce niveau.</small>
      </label>
      <details className="ai-details">
        <summary>Consulter les {planSkills.length} compétences</summary>
        {groups.map(([kind, label]) => <section key={kind}>
          <h4>{label}</h4>
          <dl>{planSkills.filter(skill => skill.kind === kind).map(skill => <div key={skill.id}>
            <dt>{skill.title}</dt><dd>{skill.description}</dd>
          </div>)}</dl>
        </section>)}
      </details>
    </div>
  </details>;
}

export function AppliedSkills({ids}: {ids?: string[]}) {
  if (!ids?.length) return null;
  return <details className="ai-details">
    <summary>Compétences utilisées ({ids.length})</summary>
    <ul>{ids.map(id => <li key={id}>{planSkills.find(skill => skill.id === id)?.title ?? id}</li>)}</ul>
  </details>;
}
