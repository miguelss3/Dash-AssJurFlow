import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";
import { authState } from "./fake";

const dados = vi.hoisted(() => ({ lista: [] as any[] }));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: any) => ({ options: opts }),
  useNavigate: () => () => {},
}));
vi.mock("@/hooks/useProcessos", () => ({
  useProcessos: () => ({ processos: dados.lista, carregando: false, criar: vi.fn(), atualizar: vi.fn(), remover: vi.fn(), buscarSnapshotBruto: vi.fn() }),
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
vi.mock("@/components/Dashboard", () => ({ Dashboard: () => <div>MARCADOR-DASHBOARD</div> }));
vi.mock("@/components/IndiceMensalCard", () => ({ IndiceMensalCard: () => null }));
vi.mock("@/components/AssessoresTicker", () => ({ AssessoresTicker: () => null }));
vi.mock("@/components/AlertaFeriasPendentes", () => ({ AlertaFeriasPendentes: () => <div>MARCADOR-FERIAS</div> }));
vi.mock("@/components/AlertaProcessosVencidos", () => ({ AlertaProcessosVencidos: () => <div>MARCADOR-VENCIDOS</div> }));
vi.mock("@/components/ComandoAssJurBanner", () => ({ ComandoAssJurBanner: () => null }));
vi.mock("@/components/MesaTrabalho", () => ({ MesaTrabalho: () => <div>MARCADOR-MESA</div> }));

import { Route } from "@/routes/index";
const Index = (Route as any).options.component as () => JSX.Element;

const admin = { uid: "m", email: "m@x", nome: "Miguel", posto: "Cel", setor: "Chefe AsseApAssJur", isAdminUniversal: true };

function celular(valor: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: valor && /max-width:\s*639px/.test(q), media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as any;
}

const base = (id: string, setor: "DU" | "PA", extra: object = {}) => ({
  id, numero: `REF-${id}`, cliente: `PARTE-${id}`, vara: "", parteContraria: "", tipoAcao: "Assunto", responsavel: "Cap Fulano",
  descricao: "mov", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: setor, setor, tipoPA: setor === "PA" ? "Sindicância" : undefined,
  prioridade: "normal", secao: setor, origem: "X", prazoFatal: "2999-12-31", ...extra,
}) as any;

beforeEach(() => {
  cleanup(); localStorage.clear();
  Object.defineProperty(window, "top", { configurable: true, value: window });
  authState.user = admin; authState.chefia = true;
  dados.lista = [base("1", "DU", { cliente: "HOSPITAL SAO GABRIEL" }), base("2", "PA", { cliente: "HOSPITAL SAO GABRIEL" }), base("3", "DU", { cliente: "OUTRA PARTE" })];
});

const digitar = (valor: string) => fireEvent.change(screen.getByPlaceholderText(/Buscar processo/), { target: { value: valor } });

describe("Celular: busca mostra so os cartoes achados, separados em DU e PA", () => {
  it("sem busca o painel aparece normalmente", async () => {
    celular(true);
    render(<Index />);
    expect(await screen.findByText("MARCADOR-DASHBOARD")).toBeTruthy();
    expect(screen.getByText("MARCADOR-MESA")).toBeTruthy();
    expect(screen.getAllByText("MARCADOR-VENCIDOS").length).toBe(2);
  });

  it("ao buscar: somem painel, alertas e mesa; ficam DU (1) e PA (1) so com o que casa", async () => {
    celular(true);
    render(<Index />);
    await screen.findByText("MARCADOR-DASHBOARD");
    digitar("sao gabriel");
    const area = await screen.findByTestId("resultado-busca-mobile");
    expect(screen.queryByText("MARCADOR-DASHBOARD")).toBeNull();
    expect(screen.queryByText("MARCADOR-MESA")).toBeNull();
    expect(screen.queryByText("MARCADOR-VENCIDOS")).toBeNull();
    expect(screen.queryByText("MARCADOR-FERIAS")).toBeNull();
    const du = within(area).getByRole("region", { name: "Resultados DU" });
    const pa = within(area).getByRole("region", { name: "Resultados PA" });
    expect(within(du).getByText("DU (1)")).toBeTruthy();
    expect(within(pa).getByText("PA (1)")).toBeTruthy();
    expect(within(du).getByText("REF-1")).toBeTruthy();
    expect(within(pa).getByText("REF-2")).toBeTruthy();
    expect(within(area).queryByText("REF-3")).toBeNull();
    // cartao enxuto: so Chat e Documentos
    const botoes = within(area).getAllByRole("button").map((b) => b.textContent?.trim());
    expect(botoes).toEqual(expect.arrayContaining(["Chat", "Documentos"]));
    expect(botoes.some((t) => /Ação|Editar|Excluir|Desfazer/.test(t || ""))).toBe(false);
    expect(within(area).getByText(/2 processo\(s\) encontrado\(s\)/)).toBeTruthy();
  });

  it("busca por numero acha so aquele cartao; limpar a busca traz o painel de volta", async () => {
    celular(true);
    render(<Index />);
    digitar("REF-3");
    const area = await screen.findByTestId("resultado-busca-mobile");
    expect(within(area).getByText("REF-3")).toBeTruthy();
    expect(within(area).queryByRole("region", { name: "Resultados PA" })).toBeNull();
    digitar("");
    expect(await screen.findByText("MARCADOR-DASHBOARD")).toBeTruthy();
    expect(screen.queryByTestId("resultado-busca-mobile")).toBeNull();
  });

  it("sem resultado: avisa", async () => {
    celular(true);
    render(<Index />);
    digitar("inexistente-xyz");
    expect(await screen.findByText(/Nenhum processo encontrado para/)).toBeTruthy();
  });

  it("desktop nao muda: painel continua com a busca", async () => {
    celular(false);
    render(<Index />);
    digitar("sao gabriel");
    expect(await screen.findByText("MARCADOR-DASHBOARD")).toBeTruthy();
    expect(screen.queryByTestId("resultado-busca-mobile")).toBeNull();
  });
});
