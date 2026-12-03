import { Fragment, useMemo, type ReactNode } from 'react';
import type { Token, Tokens } from 'marked';
import { Pencil, Download } from 'lucide-react';
import type { Study } from '@/lib/studies/model';
import {
  codeOf,
  fragmentName,
  headingSlugs,
  outlineOf,
  resolveImage,
  safeLink,
  textOf,
} from '@/lib/studies/document';
import { readDiagram, svgURL, wireSheets } from '@/lib/studies/figures';
import { download } from '@/lib/export';

function Inline({ tokens, study }: { tokens: Token[]; study: Study }) {
  function render(t: Token): ReactNode {
    const nested = () => <Inline tokens={('tokens' in t && t.tokens) || []} study={study} />;
    switch (t.type) {
      case 'strong':
        return <strong>{nested()}</strong>;
      case 'em':
        return <em>{nested()}</em>;
      case 'del':
        return <del>{nested()}</del>;
      case 'codespan':
        return <code>{t.text}</code>;
      case 'br':
        return <br />;
      case 'link':
        return safeLink(t.href) ? (
          <a
            href={safeLink(t.href)}
            onClick={(e) => {
              if (!t.href.startsWith('#')) return;
              const name = fragmentName(t.href);
              const target = Array.from(
                e.currentTarget.closest('.st-markdown')?.querySelectorAll<HTMLElement>('[data-slug]') ?? [],
              ).find((el) => el.dataset.slug === name);
              if (target) {
                e.preventDefault();
                target.scrollIntoView({ block: 'start' });
              }
            }}
            target={t.href.startsWith('#') ? undefined : '_blank'}
            rel="noreferrer"
          >
            {nested()}
          </a>
        ) : (
          nested()
        );
      case 'image': {
        const img = resolveImage(study, t.href);
        return img ? (
          <span className={'st-md-image ' + (t.href.startsWith('equipements/') ? 'is-equipment' : '')}>
            <img src={img.url} alt={textOf(t)} />
            {t.text && <small>{textOf(t)}</small>}
          </span>
        ) : (
          <span className="st-md-missing">Image indisponible · {t.text || t.href}</span>
        );
      }
      default:
        return 'tokens' in t && t.tokens?.length ? nested() : textOf(t);
    }
  }
  return (
    <>
      {tokens.map((t, i) => (
        <Fragment key={i}>{render(t)}</Fragment>
      ))}
    </>
  );
}
export function DiagramView({ body, study, edit }: { body: string; study: Study; edit?: () => void }) {
  const result = useMemo(() => {
    try {
      const diagram = readDiagram(body);
      return { diagram, pages: wireSheets(study, diagram) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [body, study]);
  if (!result.diagram || !result.pages)
    return (
      <p className="st-alert" role="status">
        {result.error}
      </p>
    );
  return (
    <figure className="st-md-diagram">
      <figcaption>
        <b>{result.diagram.title}</b>
        {edit && (
          <button className="st-mini-btn" onClick={edit}>
            <Pencil />
            Modifier le schéma
          </button>
        )}
      </figcaption>
      {result.pages.map((svg, i) => (
        <div className="st-diagram-sheet" key={i}>
          <img src={svgURL(svg)} alt={result.diagram!.title + ' · feuille ' + (i + 1)} />
          <button
            title={'Télécharger le schéma SVG · feuille ' + (i + 1)}
            aria-label={'Télécharger le schéma SVG · feuille ' + (i + 1)}
            onClick={() => download(new Blob([svg], { type: 'image/svg+xml' }), 'Schema-' + (i + 1) + '.svg')}
          >
            <Download size={14} />
          </button>
        </div>
      ))}
    </figure>
  );
}
export default function MarkdownView({
  tokens,
  study,
  editDiagram,
  prefix = 'st-md',
}: {
  tokens: Token[];
  study: Study;
  editDiagram?: (index: number) => void;
  prefix?: string;
}) {
  const slugs = headingSlugs(tokens);
  const outline = outlineOf(tokens).filter((t) => t.depth === 2);
  function block(t: Token, i: number, root: boolean): ReactNode {
    const inline = (children: Token[]) => <Inline tokens={children} study={study} />;
    if (codeOf(t, 'cfa-schema'))
      return (
        <DiagramView
          body={(t as Tokens.Code).text}
          study={study}
          edit={root && editDiagram ? () => editDiagram(i) : undefined}
        />
      );
    if (codeOf(t, 'cfa-sommaire'))
      return (
        <nav className="st-md-toc">
          <h3>{(t as Tokens.Code).text || 'Sommaire'}</h3>
          {outline.map((h, j) => (
            <a key={h.index} href={'#' + prefix + '-' + h.index}>
              <span>{String(j + 1).padStart(2, '0')}</span>
              {h.title}
            </a>
          ))}
        </nav>
      );
    switch (t.type) {
      case 'space':
      case 'def':
        return null;
      case 'heading': {
        const Tag = ('h' + t.depth) as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
        return (
          <Tag data-slug={root ? slugs.get(i) : undefined} id={root ? prefix + '-' + i : undefined}>
            {inline(t.tokens ?? [])}
          </Tag>
        );
      }
      case 'table':
        return (
          <div className="st-md-table">
            <table>
              <thead>
                <tr>
                  {t.header.map((c: Tokens.TableCell, j: number) => (
                    <th key={j} style={{ textAlign: t.align[j] ?? undefined }}>
                      {inline(c.tokens)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r: Tokens.TableCell[], j: number) => (
                  <tr key={j}>
                    {r.map((c, k) => (
                      <td key={k} style={{ textAlign: t.align[k] ?? undefined }}>
                        {inline(c.tokens)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'blockquote':
        return <blockquote>{blocks(t.tokens ?? [], false)}</blockquote>;
      case 'list': {
        const Tag = t.ordered ? 'ol' : 'ul';
        return (
          <Tag start={t.ordered ? Number(t.start) : undefined}>
            {t.items.map((item: Tokens.ListItem, j: number) => (
              <li key={j}>
                {item.task && (
                  <input
                    type="checkbox"
                    readOnly
                    checked={item.checked}
                    aria-label={item.checked ? 'Terminé' : 'À faire'}
                  />
                )}{' '}
                {blocks(
                  item.tokens.filter((t) => t.type !== 'checkbox'),
                  false,
                )}
              </li>
            ))}
          </Tag>
        );
      }
      case 'code':
        return (
          <pre>
            <code>{t.text}</code>
          </pre>
        );
      case 'hr':
        return <hr />;
      case 'paragraph':
        return <p>{inline(t.tokens ?? [])}</p>;
      case 'text':
        return t.tokens ? inline(t.tokens ?? []) : textOf(t);
      default:
        return <span>{textOf(t)}</span>;
    }
  }
  const blocks = (list: Token[], root: boolean): ReactNode =>
    list.map((t, i) => <Fragment key={i}>{block(t, i, root)}</Fragment>);
  return <div className="st-markdown">{blocks(tokens, true)}</div>;
}
