import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, within, act } from "@testing-library/react";
import { useState } from "react";

vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children }: any) => children,
  DragOverlay: () => null,
  pointerWithin: () => [],
  closestCenter: () => [],
  PointerSensor: class {},
  useSensor: () => ({}),
  useSensors: (...s: any[]) => s,
  useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, isDragging: false }),
  useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
}));

import { MesaDU } from "@/components/MesaDU";
import { MesaPA } from "@/components/MesaPA";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";

function celular(valor: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: valor && /max-width:\s*639px/.test(q), media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as any;
}

const du = (id: string, extra: object = {}) => ({
  id, numero: `NUP-${id}`, cliente: `PARTE-${id}`, vara: "", parteContraria: "", tipoAcao: "MS", responsavel: "Cap Fulano",
  descricao: "Ultimo mov", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "SAPIENS", prazoFatal: "2999-12-31", dataEntrada: "2026-11-01",
  pedidoSubsidios: { situacaoFluxo: "MESA_ASSESSOR", numeroDocumentoDU: "DIEx 10/2026" }, ...extra,
}) as any;

const textoBotoes = (el: HTMLElement) => within(el).queryAllByRole("button").map((b) => b.textContent?.trim());

beforeEach(() => { cleanup(); });

describe("Celular: cartao enxuto dentro da janela", () => {
  it("DU: sem Resumo, Acao, Editar, Desfazer, Excluir; so Chat e Documentos; mantem prazos, datas e assessor", () => {
    celular(true);
    render(<MesaDU processos={[du("1")]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cap Fulano" }));
    const janela = screen.getByRole("dialog");
    const botoes = textoBotoes(janela);
    expect(botoes).toEqual(expect.arrayContaining(["No Prazo(1)", "Finalizados(0)", "Chat", "Documentos"]));
    for (const proibido of ["Ação", "Editar", "Desfazer", "Excluir", "Reabrir"]) {
      expect(botoes.some((t) => t?.includes(proibido))).toBe(false);
    }
    expect(within(janela).queryByText("Resumo")).toBeNull();
    expect(within(janela).getByText(/Fatal:/)).toBeTruthy();
    expect(within(janela).getByText(/Entrada:/)).toBeTruthy();
    expect(within(janela).getByText(/Assessor: Cap Fulano/)).toBeTruthy();
  });

  it("Documentos mostra SO enviados e recebidos (nada de prazos, informacoes gerais ou edicao)", async () => {
    celular(true);
    const proc = du("1", {
      pedidoSubsidios: {
        situacaoFluxo: "AGUARDANDO_RESPOSTA", prazoResposta: "2999-01-01",
        numeroDiexHistorico: [{ numero: "DIEx nº 10/2026", dataEnvio: "2026-11-02", rotulo: "Pedido original" }],
        historicoRecebidos: [{ numero: "Ofício nº 77/2026", dataRecebimento: "2026-11-15" }],
      },
    });
    render(<MesaDU processos={[proc]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    fireEvent.click(screen.getByRole("button", { name: /Abrir .*Aguardando Resposta/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Documentos" }));
    const dialogos = await screen.findAllByRole("dialog");
    const docs = dialogos[dialogos.length - 1];
    expect(within(docs).getByRole("region", { name: "Enviados" })).toBeTruthy();
    expect(within(docs).getByRole("region", { name: "Recebidos" })).toBeTruthy();
    expect(within(docs).getByText("DIEx nº 10/2026")).toBeTruthy();
    expect(within(docs).getByText("Pedido original")).toBeTruthy();
    expect(within(docs).getByText("Ofício nº 77/2026")).toBeTruthy();
    expect(within(docs).getByText(/Enviado em/)).toBeTruthy();
    expect(within(docs).getByText(/Recebido em/)).toBeTruthy();
    for (const proibido of [/Informações Gerais/, /Prazos e Datas/, /Parte \/ Cliente/, /Resumo/, /Último Movimento/]) {
      expect(within(docs).queryByText(proibido)).toBeNull();
    }
    expect(within(docs).queryByRole("button", { name: /Editar/ })).toBeNull();
  });

  it("tocar no corpo do cartao (celular) tambem abre so os documentos", async () => {
    celular(true);
    render(<MesaDU processos={[du("1")]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cap Fulano" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByText("NUP-1"));
    const dialogos = await screen.findAllByRole("dialog");
    expect(within(dialogos[dialogos.length - 1]).getByRole("region", { name: "Enviados" })).toBeTruthy();
  });

  it("a janela do celular rola: usa bloco (nao grid) e tem overflow vertical", () => {
    celular(true);
    render(<MesaDU processos={[du("1")]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cap Fulano" }));
    const classes = screen.getByRole("dialog").className.split(/\s+/);
    // Em grid, o filho com overflow-hidden e esmagado na altura da tela e nada rola.
    expect(classes).toContain("block");
    expect(classes).not.toContain("grid");
    expect(classes).toContain("overflow-y-auto");
  });

  it("desktop mantem Acao/Editar/Resumo no cartao", () => {
    celular(false);
    render(<MesaDU processos={[du("1")]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    expect(screen.getByText("Resumo")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Editar/ }).length).toBeGreaterThan(0);
  });

  it("PA: sem Acao/Editar/Desfazer/Excluir; so Chat e Documentos", () => {
    celular(true);
    const pa = {
      id: "p1", numero: "PORT-1", cliente: "ACUSADO", vara: "", parteContraria: "", tipoAcao: "Sindicancia", responsavel: "Cap Paula",
      descricao: "x", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "PA", setor: "PA", tipoPA: "Sindicância",
      prioridade: "normal", secao: "PA", origem: "PA", prazoFatal: "2999-12-31",
    } as any;
    render(<MesaPA processos={[pa]} assessores={[{ nome: "Cap Paula", setor: "PA" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cap Paula" }));
    const botoes = textoBotoes(screen.getByRole("dialog"));
    expect(botoes).toEqual(expect.arrayContaining(["Chat", "Documentos"]));
    for (const proibido of ["Ação", "Editar", "Desfazer", "Excluir"]) {
      expect(botoes.some((t) => t?.includes(proibido))).toBe(false);
    }
  });
});

function pointerDownFora(offsetX: number) {
  const ev = new MouseEvent("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "offsetX", { value: offsetX });
  Object.defineProperty(ev, "offsetY", { value: 0 });
  document.body.dispatchEvent(ev);
}

describe("Janela fecha sem querer ao clicar na barra de rolagem", () => {
  function Exemplo() {
    const [aberto, setAberto] = useState(true);
    return (
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent><DialogTitle>t</DialogTitle><DialogDescription>d</DialogDescription>conteudo</DialogContent>
      </Dialog>
    );
  }

  it("clique na barra de rolagem (fora da area util) NAO fecha; clique fora de verdade fecha", async () => {
    render(<Exemplo />);
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { pointerDownFora(20); });
    expect(screen.queryByRole("dialog")).toBeTruthy();
    await act(async () => { pointerDownFora(0); });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a janela do celular so fecha pelo X (toque fora nao fecha)", async () => {
    celular(true);
    render(<MesaDU processos={[du("1")]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={vi.fn()} onDelete={vi.fn()} onMove={vi.fn()} onRedistribuir={vi.fn()} ehAdmin />);
    fireEvent.click(screen.getByRole("button", { name: "Abrir Cap Fulano" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    await act(async () => { pointerDownFora(0); });
    expect(screen.queryByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Close/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
