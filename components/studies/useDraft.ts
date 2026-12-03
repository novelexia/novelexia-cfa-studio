import { useCallback, useEffect, useRef, useState } from 'react';
import type { Study, Stored } from '@/lib/studies/model';
import type { Repository } from '@/lib/studies/repository';
import { accountMessage } from '@/lib/account-client';

export function useDraft(initial: Stored, repo: Repository) {
  const [study, setStudy] = useState(initial.study),
    [status, setStatus] = useState(initial.revision ? 'Enregistré' : 'Enregistrement…'),
    [error, setError] = useState('');
  const current = useRef(initial.study),
    saved = useRef<Study | null>(initial.revision ? initial.study : null),
    version = useRef(initial.revision);
  const queue = useRef<Promise<number> | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    alive = useRef(true);
  const undoStack = useRef<Study[]>([]),
    redoStack = useRef<Study[]>([]);
  const flush = useCallback(async (): Promise<number> => {
    clearTimeout(timer.current);
    if (queue.current) return queue.current;
    const job = (async () => {
      try {
        while (saved.current !== current.current) {
          const target = current.current;
          if (alive.current) setStatus('Enregistrement…');
          const meta = await repo.save(target, version.current);
          version.current = meta.revision;
          saved.current = target;
        }
        if (alive.current) {
          setStatus('Enregistré');
          setError('');
        }
        return version.current;
      } catch (e) {
        if (alive.current) {
          setStatus('À enregistrer');
          setError(accountMessage(e));
        }
        throw e;
      }
    })();
    queue.current = job;
    try {
      return await job;
    } finally {
      queue.current = null;
    }
  }, [repo]);
  const update = useCallback(
    (next: Study, remember = true) => {
      if (remember) {
        redoStack.current = [];
        undoStack.current.push(current.current);
        if (undoStack.current.length > 40) undoStack.current.shift();
      }
      current.current = next;
      setStudy(next);
      setStatus('Modifié');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void flush().catch(() => {});
      }, 650);
    },
    [flush],
  );
  useEffect(() => {
    alive.current = true;
    if (!saved.current) void flush().catch(() => {});
    const warn = (e: BeforeUnloadEvent) => {
      if (saved.current !== current.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      window.removeEventListener('beforeunload', warn);
    };
  }, [flush]);
  return {
    study,
    status,
    error,
    flush,
    update,
    version,
    current,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    redo: () => {
      const next = redoStack.current.pop();
      if (next) {
        undoStack.current.push(current.current);
        update(next, false);
      }
    },
    undo: () => {
      const previous = undoStack.current.pop();
      if (previous) {
        redoStack.current.push(current.current);
        update(previous, false);
      }
    },
  };
}
