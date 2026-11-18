import { get, set, del, keys } from 'idb-keyval';

// Reports written without a connection are kept on the device (IndexedDB,
// which can hold photos) and sent later.
export type QueuedReport = {
  id: string;
  createdAt: number;
  fields: Record<string, string>;
  photos: File[];
};

const PREFIX = 'pending-report:';

export async function queueReport(report: Pick<QueuedReport, 'fields' | 'photos'>) {
  const id = crypto.randomUUID();
  const item: QueuedReport = { id, createdAt: Date.now(), ...report };
  await set(PREFIX + id, item);
  return id;
}

export async function listQueued(): Promise<QueuedReport[]> {
  const all = await keys();
  const items: QueuedReport[] = [];
  for (const key of all) {
    if (typeof key === 'string' && key.startsWith(PREFIX)) {
      const value = await get<QueuedReport>(key);
      if (value) items.push(value);
    }
  }
  return items.sort((a, b) => a.createdAt - b.createdAt);
}

export async function removeQueued(id: string) {
  await del(PREFIX + id);
}