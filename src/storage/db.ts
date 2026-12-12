/**
 * Сохранение проектов в IndexedDB: метаданные + настройки (JSON) и
 * аудиофайлы (WAV-блобы: исходная запись, бит, вокал).
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { MelodyAnalysis } from '../lib/analysis';
import type { GenOptions } from '../engine/compose';
import type { VocalFxSettings } from '../audio/vocalChain';
import type { MixSettings, VocalClip } from '../audio/player';

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  bpm: number;
  keyName: string;
  styleUsed: string;
  durationSec: number;
  analysis: MelodyAnalysis | null;
  genOptions: GenOptions | null;
  fx: VocalFxSettings | null;
  clip: VocalClip | null;
  mix: MixSettings | null;
  hasVocal: boolean;
  beatSource: 'engine' | 'ai' | null;
}

type BlobKind = 'recording' | 'beat' | 'vocal';

const DB_NAME = 'songmaronn-create';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('blobs');
      },
    });
  }
  return dbPromise;
}

export async function saveProjectMeta(meta: ProjectMeta): Promise<void> {
  const db = await getDb();
  await db.put('projects', meta);
}

export async function loadProjects(): Promise<ProjectMeta[]> {
  const db = await getDb();
  const all = (await db.getAll('projects')) as ProjectMeta[];
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadProject(id: string): Promise<ProjectMeta | undefined> {
  const db = await getDb();
  return db.get('projects', id) as Promise<ProjectMeta | undefined>;
}

export async function deleteProject(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('projects', id);
  for (const kind of ['recording', 'beat', 'vocal'] as BlobKind[]) {
    await db.delete('blobs', `${id}:${kind}`);
  }
}

export async function saveBlob(projectId: string, kind: BlobKind, blob: Blob): Promise<void> {
  const db = await getDb();
  await db.put('blobs', blob, `${projectId}:${kind}`);
}

export async function loadBlob(projectId: string, kind: BlobKind): Promise<Blob | undefined> {
  const db = await getDb();
  return db.get('blobs', `${projectId}:${kind}`) as Promise<Blob | undefined>;
}

export async function deleteBlob(projectId: string, kind: BlobKind): Promise<void> {
  const db = await getDb();
  await db.delete('blobs', `${projectId}:${kind}`);
}

export function newProjectId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
