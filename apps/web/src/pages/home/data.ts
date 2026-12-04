import { useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query';
import type { DocFilter, DocMeta, Folder, TemplateId, UpdateDocInput } from '@inkwell/shared';
import { api, ApiError, qs } from '@/lib/api';
import { toast } from '@/components/ui/toast';

export type SortKey = 'updated' | 'opened' | 'title' | 'created';

export interface DocsParams {
  filter: DocFilter;
  folderId?: string;
  q?: string;
  sort: SortKey;
}

export const docsKey = (p: DocsParams) => ['docs', p] as const;
export const foldersKey = ['folders'] as const;

export function useDocs(p: DocsParams) {
  return useQuery({
    queryKey: docsKey(p),
    queryFn: ({ signal }) =>
      fetch(`/api/docs${qs({ filter: p.filter, folderId: p.folderId, q: p.q, sort: p.sort })}`, { credentials: 'same-origin', signal }).then(
        async (r) => {
          if (!r.ok) {
            const body = await r.json().catch(() => null);
            throw new ApiError(r.status, body?.error ?? r.statusText);
          }
          return (await r.json()) as DocMeta[];
        },
      ),
    placeholderData: (prev, prevQuery) => {
      // keep showing results while the search term changes, but not across views
      const prevKey = prevQuery?.queryKey[1] as DocsParams | undefined;
      return prevKey && prevKey.filter === p.filter && prevKey.folderId === p.folderId ? prev : undefined;
    },
    staleTime: 15_000,
  });
}

export function useFolders() {
  return useQuery({
    queryKey: foldersKey,
    queryFn: () => api.get<Folder[]>('/api/folders'),
    staleTime: 60_000,
  });
}

// ------------------------------------------------------------ cache helpers

type Snapshot = Array<[QueryKey, DocMeta[] | undefined]>;

/** Apply `fn` to every cached doc list. Returns a snapshot for rollback. */
function patchLists(qc: QueryClient, fn: (list: DocMeta[], params: DocsParams) => DocMeta[]): Snapshot {
  const snap = qc.getQueriesData<DocMeta[]>({ queryKey: ['docs'] });
  for (const [key, data] of snap) {
    if (!data) continue;
    const params = key[1] as DocsParams | undefined;
    if (!params) continue;
    qc.setQueryData<DocMeta[]>(key, fn(data, params));
  }
  return snap;
}

function rollback(qc: QueryClient, snap: Snapshot) {
  for (const [key, data] of snap) qc.setQueryData(key, data);
}

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);

// ------------------------------------------------------------ doc mutations

export function useUpdateDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: UpdateDocInput; silent?: boolean }) =>
      api.patch<DocMeta>(`/api/docs/${id}`, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ['docs'] });
      const now = new Date().toISOString();
      const snap = patchLists(qc, (list, params) => {
        let next = list.map((d) =>
          d.id !== id
            ? d
            : {
                ...d,
                ...(patch.title !== undefined ? { title: patch.title, updatedAt: now } : null),
                ...(patch.starred !== undefined ? { starred: patch.starred } : null),
                ...(patch.folderId !== undefined ? { folderId: patch.folderId } : null),
                ...(patch.trashed !== undefined ? { trashedAt: patch.trashed ? now : null } : null),
              },
        );
        if (patch.trashed === true && params.filter !== 'trash') next = next.filter((d) => d.id !== id);
        if (patch.trashed === false && params.filter === 'trash') next = next.filter((d) => d.id !== id);
        if (patch.starred === false && params.filter === 'starred') next = next.filter((d) => d.id !== id);
        if (patch.folderId !== undefined && params.folderId && params.folderId !== patch.folderId)
          next = next.filter((d) => d.id !== id);
        return next;
      });
      return { snap };
    },
    onError: (e, _v, ctx) => {
      if (ctx) rollback(qc, ctx.snap);
      toast.error(errMsg(e, 'Couldn’t save that change'));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['docs'] }),
  });
}

export function useCreateDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { template?: TemplateId; folderId?: string | null; title?: string }) => api.post<DocMeta>('/api/docs', input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['docs'] }),
    onError: (e) => toast.error(errMsg(e, 'Couldn’t create the document')),
  });
}

export function useDuplicateDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<DocMeta>(`/api/docs/${id}/duplicate`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['docs'] }),
    onError: (e) => toast.error(errMsg(e, 'Couldn’t duplicate the document')),
  });
}

export function useDeleteDoc() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/docs/${id}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: ['docs'] });
      return { snap: patchLists(qc, (l) => l.filter((d) => d.id !== id)) };
    },
    onError: (e, _v, ctx) => {
      if (ctx) rollback(qc, ctx.snap);
      toast.error(errMsg(e, 'Couldn’t delete the document'));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['docs'] }),
  });
}

export function useEmptyTrash() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.del('/api/trash'),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['docs'] });
      return { snap: patchLists(qc, (l, p) => (p.filter === 'trash' ? [] : l)) };
    },
    onError: (e, _v, ctx) => {
      if (ctx) rollback(qc, ctx.snap);
      toast.error(errMsg(e, 'Couldn’t empty the trash'));
    },
    onSuccess: () => toast.success('Trash emptied'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['docs'] }),
  });
}

// ------------------------------------------------------------ folder mutations

export function useCreateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; parentId: string | null }) => api.post<Folder>('/api/folders', input),
    onSuccess: (f) => {
      qc.setQueryData<Folder[]>(foldersKey, (old) => (old ? [...old, f] : [f]));
      qc.invalidateQueries({ queryKey: foldersKey });
    },
    onError: (e) => toast.error(errMsg(e, 'Couldn’t create the folder')),
  });
}

export function useUpdateFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { name?: string; parentId?: string | null } }) =>
      api.patch<Folder>(`/api/folders/${id}`, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: foldersKey });
      const prev = qc.getQueryData<Folder[]>(foldersKey);
      qc.setQueryData<Folder[]>(foldersKey, (old) => old?.map((f) => (f.id === id ? { ...f, ...patch } : f)));
      return { prev };
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(foldersKey, ctx?.prev);
      toast.error(errMsg(e, 'Couldn’t update the folder'));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: foldersKey }),
  });
}

export function useDeleteFolder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.del(`/api/folders/${id}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: foldersKey });
      const prev = qc.getQueryData<Folder[]>(foldersKey);
      // remove folder and its descendants
      const doomed = new Set([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const f of prev ?? []) if (f.parentId && doomed.has(f.parentId) && !doomed.has(f.id)) (doomed.add(f.id), (grew = true));
      }
      qc.setQueryData<Folder[]>(foldersKey, (old) => old?.filter((f) => !doomed.has(f.id)));
      return { prev };
    },
    onError: (e, _v, ctx) => {
      qc.setQueryData(foldersKey, ctx?.prev);
      toast.error(errMsg(e, 'Couldn’t delete the folder'));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: foldersKey });
      qc.invalidateQueries({ queryKey: ['docs'] });
    },
  });
}

// ------------------------------------------------------------ import (XHR for upload progress)

export function uploadImport(file: File, folderId: string | null, onProgress: (fraction: number) => void): Promise<DocMeta> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', file);
    if (folderId) form.append('folderId', folderId);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/import');
    xhr.withCredentials = true;
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as DocMeta);
      else reject(new ApiError(xhr.status, (xhr.response && xhr.response.error) || `Import failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'Network error during upload'));
    xhr.send(form);
  });
}
