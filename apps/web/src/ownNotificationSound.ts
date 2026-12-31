import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";
import { randomUUID } from "./lib/utils";
import type { NotificationKind } from "./notificationSettings";

/**
 * The sound files the user brought, on this computer only. The database holds the files, and local
 * storage says which ones they are, which other windows of the app hear about.
 */
const STORAGE_KEYS = {
  input: "t3code:own-notification-sound:input:v1",
  completion: "t3code:own-notification-sound:completion:v1",
} satisfies Record<NotificationKind, string>;
/** The one file of older versions, for each kind that has none of its own. */
const SHARED_STORAGE_KEY = "t3code:own-notification-sound:v1";
const OwnSound = Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String }));
type OwnSound = typeof OwnSound.Type;

const DATABASE_NAME = "t3code:notification-sounds";
const STORE_NAME = "files";

const readSound = (key: string): OwnSound => readLocalStorageValue(key, null, OwnSound);

export const readOwnSound = (kind: NotificationKind): OwnSound =>
  readSound(STORAGE_KEYS[kind]) ?? readSound(SHARED_STORAGE_KEY);

export function useOwnSound(kind: NotificationKind): OwnSound {
  const [own] = useLocalStorage(STORAGE_KEYS[kind], null, OwnSound);
  const [shared] = useLocalStorage(SHARED_STORAGE_KEY, null, OwnSound);
  return own ?? shared;
}

function request<T>(run: () => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const pending = run();
    pending.addEventListener("success", () => resolve(pending.result));
    pending.addEventListener("error", () => reject(pending.error));
  });
}

async function withFiles<T>(
  mode: IDBTransactionMode,
  run: (files: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await request(() => {
    const opening = indexedDB.open(DATABASE_NAME, 1);
    opening.addEventListener("upgradeneeded", () => opening.result.createObjectStore(STORE_NAME));
    return opening;
  });
  const result = await request(() =>
    run(database.transaction(STORE_NAME, mode).objectStore(STORE_NAME)),
  ).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  database.close();
  if ("error" in result) throw result.error;
  return result.value;
}

export const readOwnSoundFile = (id: string): Promise<ArrayBuffer | undefined> =>
  withFiles<ArrayBuffer | undefined>("readonly", (files) => files.get(id));

const removeFile = (id: string) => withFiles("readwrite", (files) => files.delete(id));

/** Replaces the file of one kind. Rejects when the browser cannot store it. */
export async function saveOwnSound(
  kind: NotificationKind,
  name: string,
  data: ArrayBuffer,
): Promise<void> {
  const previous = readSound(STORAGE_KEYS[kind]);
  const id = randomUUID();
  await withFiles("readwrite", (files) => files.put(data, id));
  writeLocalStorageValue(STORAGE_KEYS[kind], { id, name }, null, OwnSound);
  if (previous) await removeFile(previous.id);
  const shared = readSound(SHARED_STORAGE_KEY);
  if (shared && Object.values(STORAGE_KEYS).every((key) => readSound(key) !== null)) {
    writeLocalStorageValue(SHARED_STORAGE_KEY, null, null, OwnSound);
    await removeFile(shared.id);
  }
}
