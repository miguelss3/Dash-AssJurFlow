import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { store, toastSpy, authState, clone } from "./fake";
import { AcoesDUModalNovo } from "@/components/modals/AcoesDUModalNovo";
import { DetalhesModalDU } from "@/components/DetalhesModalDU";
import { CadastroDU } from "@/components/modals/CadastroDU";

const ID = "p1";
const base = (over: Record<string, any> = {}) => ({
  numeroProcesso: "1048923", setor: "DU", status: "Aguardando Assinatura no SPED", responsavel: "Cap Fulano",
  prazoFatalDU: "2026-12-15", prazoFatal: "2026-12-15", finalPrazo: "2026-12-15", dataEntrada: "2026-11-01", ...over,
});
async function abrir() {
  render(<AcoesDUModalNovo open onOpenChange={() => {}} processoId={ID} numeroProcesso="1048923" />);
  await waitFor(() => expect(screen.queryByText(/Carregando ações/)).toBeNull());
}
const despachar = () => fireEvent.click(screen.getByRole("button", { name: /Despachar \/ Encaminhar/ }));
const digitar = (label: RegExp, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });

beforeEach(() => {
  cleanup(); store.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.chefia = true;
});

describe("Revisão #1: finalizar com Chefe da AssJur ignora DIEx/Ofício externo esquecido", () => {
  it("finalização manual (sem número) não grava o externo esquecido como documento final", async () => {
    store.set(`processos/${ID}`, base({
      pedidoSubsidios: {
        situacaoFluxo: "AGUARDANDO_ASSINATURA", acaoPrincipal: "DILIGENCIA", assinaturaDestino: "chefe",
        // resquício: o assessor marcou CHEM, preencheu e depois voltou para "Chefe"
        incluiDiexExterno: true, numeroDiexExterno: "DIEx 999/2026",
        incluiOficioExterno: true, numeroOficioExterno: "Ofício 888/2026",
      },
    }));
    await abrir();
    fireEvent.click(screen.getByRole("button", { name: /Finalizar Processo/ }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Encerrado por teste" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar Encerramento/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).finalizado).toBe(true));
    const ps = store.get(`processos/${ID}`).pedidoSubsidios;
    expect(ps.numeroDocFinal ?? null).toBeNull();
    expect(JSON.stringify(ps.numeroDiexHistorico ?? [])).not.toMatch(/999|888/);
    expect(store.get(`processos/${ID}`).descricao).not.toMatch(/999|888/);
  });
});

describe("Revisão #2 + #6: Resposta Definitiva com reiteração pendente e prazo residual", () => {
  it("descarta a reiteração pendente, zera o contador e não grava prazo no histórico", async () => {
    store.set(`processos/${ID}`, base({
      pedidoSubsidios: {
        situacaoFluxo: "AGUARDANDO_ASSINATURA", acaoPrincipal: "DEFESA", assinaturaDestino: "chem",
        incluiOficioExterno: true, possuiPrazoDU: true, dataPrazo: "2026-12-20", prazoResposta: "2026-12-20",
        reiteracoes: 1,
        reiteracoesLista: [{ ordem: 1, iniciadaEm: "2026-12-09T10:00:00.000Z" }],
        numeroDiexHistorico: [{ numero: "DIEx 100/2026", dataEnvio: "2026-12-01T10:00:00.000Z", rotulo: "Pedido original" }],
      },
    }));
    await abrir();
    digitar(/Número do Ofício/, "77/2026");
    despachar();
    await waitFor(() => expect(store.get(`processos/${ID}`).finalizado).toBe(true));
    const ps = store.get(`processos/${ID}`).pedidoSubsidios;
    expect(ps.reiteracoesLista).toEqual([]);
    expect(ps.reiteracoes).toBe(0);
    const ultimo = ps.numeroDiexHistorico[ps.numeroDiexHistorico.length - 1];
    expect(ultimo).toMatchObject({ numero: "Ofício nº 77/2026", rotulo: "Resposta definitiva" });
    expect(ultimo.prazo).toBeUndefined();
  });
});

describe("Revisão #7: reiteração com número já enviado é recusada", () => {
  it("bloqueia e mantém o estado intacto (nada fica 'enviado' sem linha)", async () => {
    store.set(`processos/${ID}`, base({
      pedidoSubsidios: {
        situacaoFluxo: "AGUARDANDO_ASSINATURA", acaoPrincipal: "DILIGENCIA", assinaturaDestino: "chefe",
        possuiPrazoDU: true, dataPrazo: "2026-12-14", reiteracoes: 1,
        reiteracoesLista: [{ ordem: 1, iniciadaEm: "2026-12-09T10:00:00.000Z" }],
        numeroDiexHistorico: [{ numero: "DIEx 100/2026", dataEnvio: "2026-12-01T10:00:00.000Z", rotulo: "Pedido original" }],
      },
    }));
    await abrir();
    digitar(/Número do DIEx Simplificado/, "DIEx 100/2026");
    despachar();
    await waitFor(() => expect(toastSpy.error).toHaveBeenCalledWith(expect.stringMatching(/já foi enviado antes/)));
    const ps = store.get(`processos/${ID}`).pedidoSubsidios;
    expect(ps.situacaoFluxo).toBe("AGUARDANDO_ASSINATURA");
    expect(ps.reiteracoesLista[0].numero).toBeUndefined();
  });
});

describe("Revisão #3 e #4: detalhes", () => {
  const proc = (pedido: any) => ({
    id: ID, numero: "1048923", cliente: "X", vara: "", parteContraria: "", tipoAcao: "MS", responsavel: "Cap Fulano",
    descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
    prioridade: "normal", secao: "SVP", origem: "SAPIENS", pedidoSubsidios: pedido,
  });

  it("#3: badge usa a mesma contagem do card (lista maior que o contador legado)", () => {
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc({
      reiteracoes: 0,
      reiteracoesLista: [{ ordem: 1, numero: "A", prazo: "2026-12-07" }, { ordem: 2, numero: "B", prazo: "2026-12-14" }],
    }) as any} />);
    expect(screen.getByText("2ª Reiteração")).toBeTruthy();
  });

  it("#4: processo anterior às etiquetas — só o primeiro envio é rotulado, sem inventar o resto", () => {
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc({
      reiteracoes: 1,
      numeroDiexHistorico: [
        { numero: "DIEx 1/2026", dataEnvio: "2026-11-24" },
        { numero: "DIEx 2/2026", dataEnvio: "2026-12-03" },
      ],
    }) as any} />);
    expect(screen.getAllByText("Pedido original")).toHaveLength(1);
    expect(screen.queryByText(/^1ª reiteração$/)).toBeNull();
  });
});

describe("Revisão #10: cadastro usa o setter único do prazo fatal", () => {
  it("edição grava fatal + espelhos + interno de forma consistente", async () => {
    store.set(`processos/${ID}`, { numeroProcesso: "1", setor: "DU", status: "Mesa do Assessor", prazoFatal: "2026-12-20" });
    render(<CadastroDU open onOpenChange={() => {}} processo={{
      id: ID, numero: "1", cliente: "X", vara: "", parteContraria: "", tipoAcao: "MS", responsavel: "",
      descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
      prioridade: "normal", secao: "SVP", origem: "SAPIENS", origemDU: "SAPIENS", secaoDU: "SVP",
      dataEntrada: "2026-11-01", prazoFatal: "2026-12-20",
    } as any} />);
    fireEvent.change(screen.getByLabelText("Prazo Fatal"), { target: { value: "2026-12-18" } });
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).prazoFatalDU).toBe("2026-12-18"));
    expect(store.get(`processos/${ID}`)).toMatchObject({
      prazoFatalDU: "2026-12-18", prazoFatal: "2026-12-18", finalPrazo: "2026-12-18", prazoInternoDU: "2026-12-16",
    });
  });
});
