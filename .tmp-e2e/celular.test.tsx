import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import { authState } from "./fake";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: any) => ({ options: opts }),
  useNavigate: () => () => {},
}));
vi.mock("@/hooks/useProcessos", () => ({
  useProcessos: () => ({ processos: [], carregando: false, criar: vi.fn(), atualizar: vi.fn(), remover: vi.fn(), buscarSnapshotBruto: vi.fn() }),
}));
vi.mock("@/hooks/useProcessosStats", () => ({ useProcessosStats: () => ({ refresh: () => {} }) }));
vi.mock("@/hooks/useFeriasMilitares", () => ({
  useFeriasMilitares: () => ({ ferias: [], criar: vi.fn(), redistribuir: vi.fn(), marcarRevertido: vi.fn(), excluir: vi.fn(), atualizarPeriodo: vi.fn(), reconhecerConflito: vi.fn() }),
}));
vi.mock("@/hooks/useComandoAssJur", () => ({ useComandoAssJur: () => ({ comando: null, carregando: false, delegar: vi.fn(), revogar: vi.fn() }) }));
vi.mock("@/hooks/useSiteSettings", () => ({
  useSiteSettings: () => ({
    settings: { dashboardTitle: "Painel", dashboardDescription: "d", newProcessLabel: "Novo", footerText: "f", versaoSite: "" },
    loading: false, saveSettings: vi.fn(),
  }),
}));
vi.mock("@/components/Dashboard", () => ({ Dashboard: () => null }));
vi.mock("@/components/IndiceMensalCard", () => ({ IndiceMensalCard: () => null }));
vi.mock("@/components/AssessoresTicker", () => ({ AssessoresTicker: () => null }));
vi.mock("@/components/AlertaFeriasPendentes", () => ({ AlertaFeriasPendentes: () => null }));
vi.mock("@/components/AlertaProcessosVencidos", () => ({ AlertaProcessosVencidos: () => null }));
vi.mock("@/components/ComandoAssJurBanner", () => ({ ComandoAssJurBanner: () => null }));
vi.mock("@/components/MesaTrabalho", () => ({ MesaTrabalho: () => null }));

import { Route } from "@/routes/index";
const Index = (Route as any).options.component as () => JSX.Element;

const admin = { uid: "m", email: "m@x", nome: "Miguel", posto: "Cel", setor: "Chefe AsseApAssJur", isAdminUniversal: true };
const chefeGeral = { uid: "w", email: "w@x", nome: "Waszak", posto: "TC", setor: "Chefe AsseApAssJur", isChefe: true };
const assessor = { uid: "b", email: "b@x", nome: "Becker", posto: "Ten", setor: "DU" };

function emMoldura(valor: boolean) {
  Object.defineProperty(window, "top", { configurable: true, value: valor ? ({} as Window) : window });
}

beforeEach(() => {
  cleanup(); localStorage.clear(); emMoldura(false);
  authState.chefia = true;
});

describe("Visão de celular (só Admin)", () => {
  it("Admin vê o seletor Web | Celular, com Web marcado", async () => {
    authState.user = admin;
    render(<Index />);
    const grupo = await screen.findByRole("radiogroup", { name: /Visualização do site/ });
    expect(grupo).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Web/ }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: /Celular/ }).getAttribute("aria-checked")).toBe("false");
  });

  it("as abas DU/PA da chefia aparecem tambem no celular (nao ficam escondidas)", async () => {
    authState.user = admin;
    render(<Index />);
    const abas = await screen.findByRole("tablist", { name: "Setor" });
    expect(abas.className).not.toMatch(/\bhidden\b/);
    expect(within(abas).getByRole("tab", { name: "DU" })).toBeTruthy();
    expect(within(abas).getByRole("tab", { name: "PA" })).toBeTruthy();
  });

  it("Chefe Geral e assessor NÃO veem o seletor", async () => {
    for (const u of [chefeGeral, assessor]) {
      cleanup();
      authState.user = u;
      render(<Index />);
      await waitFor(() => expect(screen.getByText("Painel")).toBeTruthy());
      expect(screen.queryByRole("radiogroup")).toBeNull();
    }
  });

  it("Celular: troca para a moldura com o site em iframe de 390px; Web volta", async () => {
    authState.user = admin;
    render(<Index />);
    fireEvent.click(await screen.findByRole("radio", { name: /Celular/ }));
    const frame = (await screen.findByTitle(/Site em visualização de celular/)) as HTMLIFrameElement;
    expect(frame.getAttribute("src")).toBe("/");
    expect(frame.style.width).toBe("390px");
    expect(screen.getByRole("radio", { name: /Celular/ }).getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("assjur:visao-celular")).toBe("celular");
    fireEvent.click(screen.getByRole("radio", { name: /Web/ }));
    await waitFor(() => expect(screen.queryByTitle(/Site em visualização de celular/)).toBeNull());
    expect(screen.getByText("Painel")).toBeTruthy();
    expect(localStorage.getItem("assjur:visao-celular")).toBe("web");
  });

  it("a escolha 'celular' fica lembrada ao reabrir", async () => {
    authState.user = admin;
    localStorage.setItem("assjur:visao-celular", "celular");
    render(<Index />);
    expect(await screen.findByTitle(/Site em visualização de celular/)).toBeTruthy();
  });

  it("dentro da moldura (iframe) não há seletor nem moldura dentro de moldura", async () => {
    authState.user = admin;
    localStorage.setItem("assjur:visao-celular", "celular");
    emMoldura(true);
    render(<Index />);
    await waitFor(() => expect(screen.getByText("Painel")).toBeTruthy());
    expect(screen.queryByRole("radiogroup")).toBeNull();
    expect(screen.queryByTitle(/Site em visualização de celular/)).toBeNull();
  });

  it("assessor com 'celular' gravado no navegador continua vendo o site normal", async () => {
    authState.user = assessor;
    localStorage.setItem("assjur:visao-celular", "celular");
    render(<Index />);
    await waitFor(() => expect(screen.getByText("Painel")).toBeTruthy());
    expect(screen.queryByTitle(/Site em visualização de celular/)).toBeNull();
  });
});
