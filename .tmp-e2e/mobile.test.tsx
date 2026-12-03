import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within } from "@testing-library/react";

const dnd = vi.hoisted(() => ({ sensoresRecebidos: [] as any[][] }));
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children }: any) => children,
  DragOverlay: () => null,
  pointerWithin: () => [],
  closestCenter: () => [],
  PointerSensor: class {},
  useSensor: () => ({ sensor: true }),
  useSensors: (...s: any[]) => { dnd.sensoresRecebidos.push(s); return s; },
  useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, isDragging: false }),
  useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
}));

import { MesaDU } from "@/components/MesaDU";
import { MesaPA } from "@/components/MesaPA";

function celular(valor: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: valor && /max-width:\s*639px/.test(q), media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as any;
}

const du = (id: string, responsavel: string, extra: object = {}) => ({
  id, numero: `NUP-${id}`, cliente: `PARTE-${id}`, vara: "", parteContraria: "", tipoAcao: "MS", responsavel,
  descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "SAPIENS", prazoFatal: "2999-12-31",
  pedidoSubsidios: { situacaoFluxo: "MESA_ASSESSOR" }, ...extra,
}) as any;

const processosDU = () => [
  du("1", "Cap Fulano"), du("2", "Cap Fulano"),
  du("3", "Cap Fulano", { status: "concluido", finalizado: true, ativo: false }),
  du("4", "Ten Beltrano"),
  du("5", "", {}),
  du("6", "Ten Beltrano", { pedidoSubsidios: { situacaoFluxo: "enviado_admin" } }),
];

const props = () => ({
  processos: processosDU(),
  assessores: [{ nome: "Cap Fulano", setor: "DU" }, { nome: "Ten Beltrano", setor: "DU", corCard: "#1d4ed8" }, { nome: "Maj Ausente", setor: "DU" }],
  onEdit: vi.fn(), onDelete: vi.fn(), onMove: vi.fn(), onRedistribuir: vi.fn(), ehAdmin: true,
  bloqueiosFerias: { "Maj Ausente": "2026-12-20" },
});

beforeEach(() => { cleanup(); dnd.sensoresRecebidos.length = 0; });

describe("Celular: Mesa DU em linhas", () => {
  it("mostra uma linha por assessor/etapa, com contagens, e nenhuma coluna kanban", () => {
    celular(true);
    render(<MesaDU {...props()} />);
    expect(screen.getByTestId("lista-mesa-mobile")).toBeTruthy();
    const fulano = screen.getByRole("button", { name: "Abrir Cap Fulano" });
    expect(within(fulano).getByText("No prazo 2")).toBeTruthy();
    expect(within(fulano).getByText("Finalizados 1")).toBeTruthy();
    const belt = screen.getByRole("button", { name: "Abrir Ten Beltrano" });
    expect(within(belt).getByText("No prazo 1")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Abrir MESA DO CHEFE" })).getByText("Entrada 1")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: /Abrir .*Aguardando Distribui/ })).getByText("Em andamento 1")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Abrir Maj Ausente" })).getByText(/Em f.rias at. 20\/12\/2026/)).toBeTruthy();
    expect(screen.queryByText("NUP-1")).toBeNull();
    expect(screen.queryByText("NUP-4")).toBeNull();
  });

  it("tocar no assessor abre a janela com as abas No Prazo / Finalizados e os cartoes", () => {
    celular(true);
    render(<MesaDU {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cap Fulano" }));
    const janela = screen.getByRole("dialog");
    expect(within(janela).getByText("NUP-1")).toBeTruthy();
    expect(within(janela).getByText("NUP-2")).toBeTruthy();
    expect(within(janela).queryByText("NUP-4")).toBeNull();
    fireEvent.click(within(janela).getByRole("button", { name: /Finalizados/i }));
    expect(within(janela).getByText("NUP-3")).toBeTruthy();
    expect(within(janela).queryByText("NUP-1")).toBeNull();
  });

  it("a Mesa do Chefe tambem abre em janela", () => {
    celular(true);
    render(<MesaDU {...props()} />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir MESA DO CHEFE" }));
    expect(within(screen.getByRole("dialog")).getByText("NUP-6")).toBeTruthy();
  });

  it("sem arrastar: nenhum sensor no celular; no desktop ha um", () => {
    celular(true);
    render(<MesaDU {...props()} />);
    expect(dnd.sensoresRecebidos.length).toBeGreaterThan(0);
    expect(dnd.sensoresRecebidos.every((s) => s.length === 0)).toBe(true);
    cleanup(); dnd.sensoresRecebidos.length = 0;
    celular(false);
    render(<MesaDU {...props()} />);
    expect(dnd.sensoresRecebidos.every((s) => s.length === 1)).toBe(true);
  });

  it("desktop continua com as colunas (sem lista)", () => {
    celular(false);
    render(<MesaDU {...props()} />);
    expect(screen.queryByTestId("lista-mesa-mobile")).toBeNull();
    expect(screen.getByText("NUP-1")).toBeTruthy();
    expect(screen.getByText("NUP-4")).toBeTruthy();
  });
});

const pa = (id: string, responsavel: string, extra: object = {}) => ({
  id, numero: `PORT-${id}`, cliente: `ACUSADO-${id}`, vara: "", parteContraria: "", tipoAcao: "Sindicancia", responsavel,
  descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "PA", setor: "PA", tipoPA: "Sindicancia",
  prioridade: "normal", secao: "PA", origem: "PA", prazoFatal: "2999-12-31", ...extra,
}) as any;

describe("Celular: Mesa PA em linhas", () => {
  const propsPA = () => ({
    processos: [pa("1", "Cap Paula"), pa("2", "Cap Paula", { status: "concluido", finalizado: true, ativo: false })],
    assessores: [{ nome: "Cap Paula", setor: "PA" }],
    onEdit: vi.fn(), onDelete: vi.fn(), onMove: vi.fn(), onRedistribuir: vi.fn(), ehAdmin: true,
  });

  it("lista as etapas e assessores; abre o assessor em janela", () => {
    celular(true);
    render(<MesaPA {...(propsPA() as any)} />);
    expect(screen.getByTestId("lista-mesa-mobile")).toBeTruthy();
    const paula = screen.getByRole("button", { name: "Abrir Cap Paula" });
    expect(within(paula).getByText(/Finalizados 1/)).toBeTruthy();
    fireEvent.click(paula);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(dnd.sensoresRecebidos.every((s) => s.length === 0)).toBe(true);
  });

  it("desktop sem lista", () => {
    celular(false);
    render(<MesaPA {...(propsPA() as any)} />);
    expect(screen.queryByTestId("lista-mesa-mobile")).toBeNull();
  });
});
