import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import { toastSpy } from "./fake";

// Captura o onDragEnd que o MesaDU entrega ao DndContext para simular o arraste.
const dnd = vi.hoisted(() => ({ onDragEnd: null as null | ((e: any) => void) }));
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({ children, onDragEnd }: any) => {
    dnd.onDragEnd = onDragEnd;
    return children;
  },
  DragOverlay: () => null,
  pointerWithin: () => [],
  closestCenter: () => [],
  PointerSensor: class {},
  useSensor: () => ({}),
  useSensors: () => [],
  useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, isDragging: false }),
  useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
}));

import { MesaDU } from "@/components/MesaDU";

const mk = (id: string, situacao: string, responsavel = "Cap Fulano") => ({
  id, numero: id, cliente: "X", vara: "", parteContraria: "", tipoAcao: "MS", responsavel,
  descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "SAPIENS",
  pedidoSubsidios: { situacaoFluxo: situacao },
});

async function arrastar(processo: any, destino: string) {
  const onRedistribuir = vi.fn();
  render(
    <MesaDU
      processos={[processo]} assessores={[{ nome: "Cap Fulano", setor: "DU" }]}
      onEdit={() => {}} onDelete={() => {}} onMove={() => {}} onRedistribuir={onRedistribuir} ehAdmin
    />,
  );
  await act(async () => { dnd.onDragEnd!({ active: { id: processo.id }, over: { id: destino } }); });
  return onRedistribuir;
}

const COL_ASSINATURA = "✍️ Aguardando Assinatura";
const COL_RESPOSTA = "📩 Aguardando Resposta";

beforeEach(() => { cleanup(); Object.values(toastSpy).forEach((f) => f.mockClear()); });

describe("F3: arrastar não pula etapas", () => {
  it("Mesa do assessor → Aguardando Assinatura: BLOQUEADO (era o relato: 'Fluxo retroagido manualmente')", async () => {
    const r = await arrastar(mk("a", "MESA_ASSESSOR"), COL_ASSINATURA);
    expect(r).not.toHaveBeenCalled();
    expect(toastSpy.error).toHaveBeenCalledWith(expect.stringMatching(/só permite retroceder/));
  });
  it("Mesa do assessor → Aguardando Resposta e → Mesa do Chefe: BLOQUEADO", async () => {
    expect(await arrastar(mk("b", "MESA_ASSESSOR"), COL_RESPOSTA)).not.toHaveBeenCalled();
    expect(await arrastar(mk("c", "MESA_ASSESSOR"), "MESA DO CHEFE")).not.toHaveBeenCalled();
  });
  it("Aguardando Resposta → Aguardando Assinatura (retroceder): PERMITIDO", async () => {
    const r = await arrastar(mk("d", "AGUARDANDO_RESPOSTA"), COL_ASSINATURA);
    expect(r).toHaveBeenCalledWith("d", "Cap Fulano", expect.objectContaining({ situacaoFluxo: "AGUARDANDO_ASSINATURA" }));
  });
  it("Aguardando Assinatura → Mesa do Chefe (retroceder): PERMITIDO", async () => {
    const r = await arrastar(mk("e", "AGUARDANDO_ASSINATURA"), "MESA DO CHEFE");
    expect(r).toHaveBeenCalledWith("e", "Cap Fulano", expect.objectContaining({ situacaoFluxo: "enviado_admin" }));
  });
  it("soltar na mesma etapa não faz nada (nem avisa)", async () => {
    const r = await arrastar(mk("f", "AGUARDANDO_RESPOSTA"), COL_RESPOSTA);
    expect(r).not.toHaveBeenCalled();
    expect(toastSpy.error).not.toHaveBeenCalled();
  });
  it("sem assessor (Aguardando Distribuição) continua bloqueado para qualquer etapa", async () => {
    const r = await arrastar(mk("g", "AGUARDANDO_RESPOSTA", ""), COL_ASSINATURA);
    expect(r).not.toHaveBeenCalled();
    expect(toastSpy.error).toHaveBeenCalledWith(expect.stringMatching(/Distribua o processo/));
  });
});
