import { uid } from '../scene';
import { authored, documentSource } from './document';
import { chaptersOf, type Study } from './model';

/** Free authoring is always a new dossier; the linked source keeps its identity. */
export function freeDocumentCopy(study: Study): Study {
  const copy = authored(structuredClone(study), documentSource(study));
  return {
    ...copy,
    ...(study.document ? { document: { ...structuredClone(study.document), origin: 'imported' as const, baseline: { type: 'doc', content: [] }, conflicts: [] } } : {}),
    id: uid('etude'),
    title: (study.title + ' · document libre').slice(0, 180),
    created: new Date().toISOString(),
  };
}

/** An archived plan image belongs to the free document, never to refreshed facts. */
export function linkedRefreshCopy(study: Study): Study {
  const copy = structuredClone(study);
  return {
    ...copy,
    id: uid('etude'),
    title: (study.title + ' · actualisation').slice(0, 180),
    created: new Date().toISOString(),
    markdown: undefined,
    document: undefined,
    images: Object.fromEntries(Object.entries(copy.images ?? {}).filter(([path]) => !/^figures\/plan-[1-9]\d*(?:-[A-Z_]+)?\.svg$/.test(path))),
  };
}

export function chapterText(study: Study, chapterId: string): string {
  const chapter = chaptersOf(study).find((item) => item.id === chapterId);
  if (!chapter) throw Error('Le chapitre n’est plus présent dans ce périmètre.');
  return chapter.text;
}

export function setChapterText(study: Study, chapterId: string, text: string): Study {
  if (study.markdown != null) throw Error('Ce document libre utilise son éditeur de document.');
  chapterText(study, chapterId);
  if (text.length > 24000) throw Error('La rédaction d’un chapitre est limitée à 24 000 caractères. Ajoutez un chapitre complémentaire.');
  return { ...study, edits: { ...study.edits, [chapterId]: text } };
}

export function appendChapterBlock(study: Study, chapterId: string, block: string): Study {
  const before = chapterText(study, chapterId).trimEnd();
  return setChapterText(study, chapterId, before + (before ? '\n\n' : '') + block + '\n');
}
