import { vi } from "vitest";

export const store = new Map<string, any>();
let autoId = 0;

export class FakeTimestamp {
  seconds: number;
  nanoseconds: number;
  constructor(s: number, n = 0) {
    this.seconds = s;
    this.nanoseconds = n;
  }
  static now() {
    return new FakeTimestamp(Math.floor(Date.now() / 1000));
  }
  toDate() {
    return new Date(this.seconds * 1000);
  }
}

export const clone = (v: any): any => {
  if (v === null || typeof v !== "object") return v;
  if (v instanceof FakeTimestamp || v instanceof Date) return v;
  if (Array.isArray(v)) return v.map(clone);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]));
};

const assertNoUndefined = (v: any, path = "") => {
  if (v === undefined) throw new Error(`Unsupported field value: undefined (${path})`);
  if (v && typeof v === "object" && !(v instanceof FakeTimestamp) && !(v instanceof Date)) {
    for (const [k, x] of Object.entries(v)) assertNoUndefined(x, `${path}.${k}`);
  }
};

function setDeep(obj: any, dotted: string, value: any) {
  const parts = dotted.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof cur[parts[i]] !== "object" || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

export const firestoreFake = {
  Timestamp: FakeTimestamp,
  doc: (_db: unknown, ...seg: string[]) => ({ path: seg.join("/") }),
  collection: (_db: unknown, ...seg: string[]) => ({ path: seg.join("/") }),
  query: (c: unknown) => c,
  where: () => ({}),
  limit: () => ({}),
  deleteField: () => ({ __deleteField: true }),
  serverTimestamp: () => ({ __serverTimestamp: true }),
  getDocs: async (ref: { path?: string }) => {
    const docs = ref?.path === "usuarios"
      ? [...store.entries()].filter(([k]) => /^usuarios\/[^/]+$/.test(k)).map(([k, v]) => ({ id: k.split("/")[1], data: () => clone(v), ref: { path: k } }))
      : [];
    return { empty: docs.length === 0, docs, forEach: (cb: (d: any) => void) => docs.forEach(cb) };
  },
  onSnapshot: (_ref: unknown, cb: (s: any) => void) => {
    cb({ docs: [], exists: () => false, data: () => undefined });
    return () => {};
  },
  getDoc: async (ref: { path: string }) => {
    const negado = [...negados.entries()].find(([p]) => ref.path === p || ref.path.startsWith(p + "/"));
    if (negado) throw Object.assign(new Error(negado[1]), { code: negado[1] });
    return {
      exists: () => store.has(ref.path),
      data: () => clone(store.get(ref.path)),
      id: ref.path.split("/").pop(),
    };
  },
  setDoc: async (ref: { path: string }, data: any, opts?: { merge?: boolean }) => {
    assertNoUndefined(data);
    if (opts?.merge && store.has(ref.path)) {
      const atual = clone(store.get(ref.path));
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === "object" && (v as any).__deleteField) delete atual[k];
        else atual[k] = clone(v);
      }
      store.set(ref.path, atual);
      return;
    }
    store.set(ref.path, clone(data));
  },
  updateDoc: async (ref: { path: string }, patch: any) => {
    assertNoUndefined(patch);
    if (!store.has(ref.path)) throw new Error("not-found " + ref.path);
    const cur = clone(store.get(ref.path));
    for (const [k, v] of Object.entries(patch)) setDeep(cur, k, clone(v));
    store.set(ref.path, cur);
  },
  addDoc: async (col: { path: string }, data: any) => {
    assertNoUndefined(data);
    const id = `auto${++autoId}`;
    store.set(`${col.path}/${id}`, clone(data));
    return { id, path: `${col.path}/${id}` };
  },
};

export const toastSpy = {
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
};
export const authState: { chefia: boolean; user: any; fbUser: any } = { chefia: true, user: null, fbUser: null };
// Caminhos que o "servidor" nega: path → código do erro (ex.: permission-denied).
export const negados = new Map<string, string>();

export const historicoDe = (id: string) =>
  [...store.entries()]
    .filter(([k]) => k.startsWith(`processos/${id}/historico/`))
    .map(([, v]) => v.texto as string);




