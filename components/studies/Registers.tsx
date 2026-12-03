import { Plus, Trash2 } from 'lucide-react';
import { LOTS } from '@/lib/scene';
import type { Study } from '@/lib/studies/model';
import { registers, relevant, numberValue } from '@/lib/studies/registers';

export function RegisterEditor({
  id,
  study,
  change,
}: {
  id: string;
  study: Study;
  change: (s: Study) => void;
}) {
  return (
    <div className="st-registers">
      {registers
        .filter((r) => r.section === id)
        .map((r) => {
          const rows = study.records?.[r.key] ?? [];
          const put = (next: string[][]) =>
            change({ ...study, records: { ...study.records, [r.key]: next } });
          return (
            <div key={r.key}>
              <h4>{r.title}</h4>
              {rows.map((row, i) => (
                <fieldset key={i} className="st-record">
                  <legend>Ligne {i + 1}</legend>
                  {r.columns.map((c, j) => {
                    const set = (v: string) =>
                      put(
                        rows.map((rr, n) =>
                          n === i ? r.columns.map((_, k) => (j === k ? v : (rr[k] ?? ''))) : rr,
                        ),
                      );
                    const choices =
                      c.type === 'lot'
                        ? Array.from(
                            new Set([
                              'Commun',
                              ...study.scope.lots,
                              ...(Object.hasOwn(LOTS, row[j]) ? [row[j]] : []),
                            ]),
                          )
                        : c.type === 'floor'
                          ? Array.from(
                              new Set([
                                'Tous les niveaux',
                                ...study.scope.floors,
                                ...(row[j] ? [row[j]] : []),
                              ]),
                            )
                          : c.choices;
                    return (
                      <label className="st-label" key={j}>
                        {c.name}
                        {choices ? (
                          <select value={row[j] ?? choices[0]} onChange={(e) => set(e.target.value)}>
                            {choices.map((v) => (
                              <option key={v}>{v}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={c.type === 'number' ? 'number' : 'text'}
                            min={c.type === 'number' ? 0 : undefined}
                            max={c.type === 'number' ? 1000000000 : undefined}
                            maxLength={300}
                            value={row[j] ?? ''}
                            onChange={(e) => {
                              if (
                                c.type !== 'number' ||
                                e.target.value === '' ||
                                (numberValue(e.target.value) !== null && Number(e.target.value) <= 1000000000)
                              )
                                set(e.target.value);
                            }}
                          />
                        )}
                      </label>
                    );
                  })}
                  <button
                    type="button"
                    className="st-mini-btn"
                    onClick={() => put(rows.filter((_, n) => n !== i))}
                  >
                    <Trash2 />
                    Retirer la ligne
                  </button>
                </fieldset>
              ))}
              <button
                className="st-mini-btn"
                disabled={rows.length >= 200}
                onClick={() =>
                  put([
                    ...rows,
                    r.columns.map((c) =>
                      c.type === 'lot'
                        ? study.scope.lots[0]
                        : c.type === 'floor'
                          ? 'Tous les niveaux'
                          : (c.choices?.[0] ?? ''),
                    ),
                  ])
                }
              >
                <Plus />
                Ajouter {r.singular}
              </button>
            </div>
          );
        })}
    </div>
  );
}
export function Programme({ study }: { study: Study }) {
  const r = registers.find((v) => v.key === 'tasks')!,
    tasks = relevant(study, r)
      .map((row) => ({ label: row[0], start: Number(row[2]), duration: Number(row[3]) }))
      .filter((v) => v.label && v.start >= 1 && v.duration > 0);
  if (!tasks.length) return null;
  const horizon = Math.max(...tasks.map((t) => t.start + t.duration - 1));
  return (
    <figure className="st-programme">
      <figcaption>Phasage des travaux · {horizon} semaines</figcaption>
      {tasks.map((t, i) => (
        <div key={i}>
          <span>{t.label}</span>
          <div aria-label={'Semaine ' + t.start + ', ' + t.duration + ' semaines'}>
            <i
              style={{
                marginLeft: ((t.start - 1) / horizon) * 100 + '%',
                width: (t.duration / horizon) * 100 + '%',
              }}
            />
          </div>
        </div>
      ))}
    </figure>
  );
}
