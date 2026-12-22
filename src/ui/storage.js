// Browser-side persistence in IndexedDB. Everything stays on this device.
//
// files:    content-addressed blobs (scores and audio), keyed by SHA-256, so a
//           file used by several projects is stored once.
// projects: one per score fingerprint: its config (pins, colours, hidden
//           staves...), which audio goes with it, and where playback was.
// meta:     small records, e.g. which project was open last.

const databaseName = "sheetvis";
const databaseVersion = 1;

let databasePromise = null;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB is not available"));
        return;
      }
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        const database = request.result;
        database.createObjectStore("files", { keyPath: "hash" });
        database.createObjectStore("projects", { keyPath: "scoreHash" });
        database.createObjectStore("meta");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("storage is busy in another tab"));
    });
    databasePromise.catch(() => {
      databasePromise = null;
    });
  }
  return databasePromise;
}

async function run(storeName, mode, action) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    let result;
    const request = action(store);
    if (request) {
      request.onsuccess = () => {
        result = request.result;
      };
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("storage write aborted"));
  });
}

export async function storageAvailable() {
  try {
    await openDatabase();
    return true;
  } catch {
    return false;
  }
}

// Asks the browser not to evict our data under storage pressure. Browsers
// may grant this silently or ignore it; either way saving still works.
export async function requestPersistence() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist?.();
    }
  } catch {
    // Best effort.
  }
}

export async function fingerprint(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// ---- Files ----

export async function putFile({ hash, kind, name, type, data }) {
  const existing = await getFile(hash);
  if (existing) {
    return existing;
  }
  const record = { hash, kind, name, type, data, savedAt: Date.now() };
  await run("files", "readwrite", (store) => store.put(record));
  return record;
}

export function getFile(hash) {
  return hash ? run("files", "readonly", (store) => store.get(hash)) : Promise.resolve(undefined);
}

// Deletes stored files no project refers to any more.
export async function removeUnusedFiles() {
  const projects = await listProjects();
  const used = new Set(projects.flatMap((project) => [project.scoreHash, project.audioHash].filter(Boolean)));
  const keys = await run("files", "readonly", (store) => store.getAllKeys());
  const unused = keys.filter((key) => !used.has(key));
  if (unused.length > 0) {
    await run("files", "readwrite", (store) => {
      for (const key of unused) {
        store.delete(key);
      }
    });
  }
  return unused.length;
}

// ---- Projects ----

export function getProject(scoreHash) {
  return run("projects", "readonly", (store) => store.get(scoreHash));
}

export function putProject(project) {
  return run("projects", "readwrite", (store) => store.put({ ...project, updatedAt: Date.now() }));
}

export async function listProjects() {
  const projects = await run("projects", "readonly", (store) => store.getAll());
  return (projects ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(scoreHash) {
  await run("projects", "readwrite", (store) => store.delete(scoreHash));
  await removeUnusedFiles();
}

// ---- Meta ----

export function getMeta(key) {
  return run("meta", "readonly", (store) => store.get(key));
}

export function setMeta(key, value) {
  return run("meta", "readwrite", (store) => store.put(value, key));
}
