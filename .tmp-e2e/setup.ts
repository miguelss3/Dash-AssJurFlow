import { vi } from "vitest";

class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as any).ResizeObserver = (globalThis as any).ResizeObserver || RO;
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || (() => {});
Element.prototype.hasPointerCapture = Element.prototype.hasPointerCapture || (() => false);
Element.prototype.releasePointerCapture = Element.prototype.releasePointerCapture || (() => {});
window.matchMedia = window.matchMedia || ((q: string) => ({
  matches: false, media: q, onchange: null,
  addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
}));

vi.mock("firebase/firestore", async () => (await import("./fake")).firestoreFake);
vi.mock("@/lib/firebase", () => ({ db: {}, auth: {} }));
vi.mock("@/lib/errorLog", () => ({ registrarErro: (...a: unknown[]) => console.error("registrarErro", ...a) }));
vi.mock("sonner", async () => ({ toast: (await import("./fake")).toastSpy, Toaster: () => null }));
vi.mock("firebase/auth", async (importOriginal) => {
  const real: any = await importOriginal();
  const { authState } = await import("./fake");
  return { ...real, onAuthStateChanged: (_auth: unknown, cb: (u: unknown) => void) => { cb(authState.fbUser ?? null); return () => {}; } };
});
vi.mock("@/hooks/useAuth", async (importOriginal) => {
  const real: any = await importOriginal();
  const { authState } = await import("./fake");
  return {
    ...real,
    useAuth: () => ({ ready: true, user: authState.user ?? { uid: "u1", email: "a@b.c", nomeGuerra: "Teste", posto: "Cap", nome: "Teste" } }),
  };
});
vi.mock("@/hooks/useComandoEfetivo", async () => {
  const { authState } = await import("./fake");
  return { useComandoEfetivo: () => ({ ehAdminEfetivo: authState.chefia, ehObservador: false }) };
});

