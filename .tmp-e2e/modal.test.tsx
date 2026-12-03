import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { store, toastSpy, authState, historicoDe } from "./fake";
import { AcoesDUModalNovo } from "@/components/modals/AcoesDUModalNovo";

const ID = "p1";
const base = (over: Record<string, any> = {}) => ({
  numeroProcesso: "1048923",
  setor: "DU",
  status: "Mesa do Assessor",
  responsavel: "Cap Fulano",
  prazoFatalDU: "2026-12-15",
  prazoFatal: "2026-12-15",
  finalPrazo: "2026-12-15",
  dataEntrada: "2026-11-01",
  ...over,
});

async function abrir() {
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  render(<AcoesDUModalNovo open onOpenChange={onOpenChange} processoId={ID} numeroProcesso="1048923" onSuccess={onSuccess} />);
  await waitFor(() => expect(screen.queryByText(/Carregando ações/)).toBeNull());
  return { onOpenChange, onSuccess };
}
const botao = (re: RegExp) => screen.getByRole("button", { name: re });
const digitar = (label: RegExp, valor: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: valor } });

beforeEach(() => {
  cleanup();
  store.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.chefia = true;
});

describe("F1 + N2 + F7-rótulo: Chefia assina pedido original (processo antigo 1048923)", () => {
  it("campo de DIEx abre vazio; despacho NÃO sobrescreve o prazo fatal; avisa se resposta > fatal", async () => {
    store.set(`processos/${ID}`, base({
      status: "Mesa do Chefe",
      numeroDocumentoDU: "DIEx 1048923/2026", // espelho legado "fantasma"
      pedidoSubsidios: {
        situacaoFluxo: "CHEFIA_DILIGENCIA", acaoPrincipal: "DILIGENCIA", assinaturaDestino: "chefe",
        numeroDocumentoDU: "DIEx 1048923/2026", numeroDiex: "DIEx 1048923/2026", numeroSaida: "DIEx 1048923/2026",
        dataPrazo: "2026-12-20", prazoResposta: "2026-12-20", possuiPrazoDU: true,
      },
      possuiPrazoDU: true,
    }));
    await abrir();

    // N2: nada pré-preenchido.
    expect((screen.getByLabelText(/Número do DIEx Simplificado/) as HTMLInputElement).value).toBe("");
    // F1: aviso inline (20/12 > 15/12).
    expect(screen.getByText(/ultrapassa o prazo fatal do processo \(15\/12\/2026\)/)).toBeTruthy();

    digitar(/Número do DIEx Simplificado/, "TESTE-1/2026");
    fireEvent.click(botao(/Despachar \/ Encaminhar/));

    await waitFor(() => expect(store.get(`processos/${ID}`).pedidoSubsidios.situacaoFluxo).toBe("AGUARDANDO_RESPOSTA"));
    const d = store.get(`processos/${ID}`);
    // F1: fatal intacto; prazo de resposta só em pedidoSubsidios.
    expect(d.prazoFatalDU).toBe("2026-12-15");
    expect(d.prazoFatal).toBe("2026-12-15");
    expect(d.finalPrazo).toBe("2026-12-15");
    expect(d.pedidoSubsidios.prazoResposta).toBe("2026-12-20");
    expect(toastSpy.warning).toHaveBeenCalledWith(expect.stringMatching(/ultrapassa o prazo fatal/));
    // Histórico etiquetado como pedido original, sem número "fantasma".
    expect(d.pedidoSubsidios.numeroDiexHistorico).toHaveLength(1);
    expect(d.pedidoSubsidios.numeroDiexHistorico[0]).toMatchObject({ numero: "TESTE-1/2026", rotulo: "Pedido original" });
    expect(historicoDe(ID).some((t) => /Documento DIEx nº TESTE-1\/2026 assinado por Chefe da AssJur\. Prazo até 20\/12\/2026\./.test(t))).toBe(true);
  });

  it("sem aviso quando o prazo de resposta é anterior ao fatal", async () => {
    store.set(`processos/${ID}`, base({
      pedidoSubsidios: {
        situacaoFluxo: "CHEFIA_DILIGENCIA", acaoPrincipal: "DILIGENCIA", assinaturaDestino: "chefe",
        dataPrazo: "2026-12-10", prazoResposta: "2026-12-10", possuiPrazoDU: true,
      },
      possuiPrazoDU: true,
    }));
    await abrir();
    expect(screen.queryByText(/ultrapassa o prazo fatal/)).toBeNull();
  });
});

describe("N6: Resposta Definitiva assinada por CHEM/Cmt no SPED", () => {
  const sped = (acao: "DEFESA" | "DILIGENCIA") => base({
    status: "Aguardando Assinatura no SPED",
    pedidoSubsidios: {
      situacaoFluxo: "AGUARDANDO_ASSINATURA", acaoPrincipal: acao, assinaturaDestino: "chem",
      incluiOficioExterno: true, incluiDiexExterno: false, possuiPrazoDU: true, solicitadoEm: "2026-12-01T10:00:00.000Z",
    },
  });

  it("DEFESA: não pergunta prazo e FINALIZA ao assinar", async () => {
    store.set(`processos/${ID}`, sped("DEFESA"));
    await abrir();
    expect(screen.queryByText(/Existe Prazo para Resposta/)).toBeNull();
    expect(screen.getByText(/finalizado automaticamente/)).toBeTruthy();

    digitar(/Número do Ofício/, "Ofício nº 77/2026");
    fireEvent.click(botao(/Despachar \/ Encaminhar/));

    await waitFor(() => expect(store.get(`processos/${ID}`).finalizado).toBe(true));
    const d = store.get(`processos/${ID}`);
    expect(d.status).toBe("concluido");
    expect(d.pedidoSubsidios.situacaoFluxo).toBe("FINALIZADO");
    expect(d.pedidoSubsidios.numeroDocFinal).toBe("Ofício nº 77/2026"); // N5: sem "Ofício nº Ofício nº"
    expect(d.pedidoSubsidios.numeroDiexHistorico[0]).toMatchObject({ numero: "Ofício nº 77/2026", rotulo: "Resposta definitiva" });
  });

  it("Pedido de subsídios (DILIGENCIA) continua perguntando o prazo", async () => {
    store.set(`processos/${ID}`, sped("DILIGENCIA"));
    await abrir();
    expect(screen.getByText(/Existe Prazo para Resposta/)).toBeTruthy();
  });
});

describe("Reiteração + N4 + N5: CHEM/Cmt assina DIEx + Ofício na 1ª reiteração", () => {
  it("cabeçalho da reiteração, 1 linha combinada, vínculo na lista e mensagem do chat", async () => {
    store.set(`processos/${ID}`, base({
      status: "Aguardando Assinatura no SPED",
      pedidoSubsidios: {
        situacaoFluxo: "AGUARDANDO_ASSINATURA", acaoPrincipal: "DILIGENCIA", assinaturaDestino: "cmt",
        incluiDiexExterno: true, incluiOficioExterno: true, possuiPrazoDU: true, reiteracoes: 1,
        numeroDiexHistorico: [{ numero: "DIEx 100/2026", dataEnvio: "2026-12-01T10:00:00.000Z", prazo: "2026-11-25", rotulo: "Pedido original" }],
        reiteracoesLista: [{ ordem: 1, iniciadaEm: "2026-12-09T10:00:00.000Z" }],
        solicitadoEm: "2026-12-01T10:00:00.000Z",
      },
    }));
    await abrir();

    // Cabeçalho (item 4) e campos de número vazios.
    expect(screen.getByText(/1ª reiteração/i)).toBeTruthy();
    expect(screen.getByText(/último envio:/)).toBeTruthy();
    expect(screen.getByText(/DIEx 100\/2026/)).toBeTruthy();
    expect(screen.getByText(/prazo vencido em 25\/11\/2026/)).toBeTruthy();
    expect((screen.getByLabelText(/Número do DIEx Externo/) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText(/Número do Ofício/) as HTMLInputElement).value).toBe("");

    // Usuário digita COM prefixo, como sugere o exemplo (N5).
    digitar(/Número do DIEx Externo/, "DIEx nº TESTE-REIT-1/2026");
    digitar(/Número do Ofício/, "TESTE-REIT-OF-1/2026");
    fireEvent.change(screen.getByLabelText(/Prazo para resposta/), { target: { value: "2026-12-14" } });
    fireEvent.click(botao(/Despachar \/ Encaminhar/));

    await waitFor(() => expect(store.get(`processos/${ID}`).pedidoSubsidios.situacaoFluxo).toBe("AGUARDANDO_RESPOSTA"));
    const ps = store.get(`processos/${ID}`).pedidoSubsidios;
    const combinado = "DIEx nº TESTE-REIT-1/2026 e Ofício nº TESTE-REIT-OF-1/2026";

    // N4: 2 linhas no total (original + 1 combinada), sem documentos soltos.
    expect(ps.numeroDiexHistorico).toHaveLength(2);
    expect(ps.numeroDiexHistorico[1]).toMatchObject({ numero: combinado, rotulo: "1ª reiteração", prazo: "2026-12-14" });
    // Lista de reiterações preenchida; contador = tamanho da lista.
    expect(ps.reiteracoesLista).toHaveLength(1);
    expect(ps.reiteracoesLista[0]).toMatchObject({ ordem: 1, numero: combinado, assinadoPor: "cmt", prazo: "2026-12-14", diex: "DIEx nº TESTE-REIT-1/2026", oficio: "TESTE-REIT-OF-1/2026" });
    expect(ps.reiteracoes).toBe(1);
    // N5 + item 3 (chat).
    const msgs = historicoDe(ID);
    expect(msgs).toContain(`1ª reiteração assinada por Comandante: ${combinado}. Prazo até 14/12/2026.`);
    expect(msgs.join(" ")).not.toMatch(/nº DIEx nº|nº Ofício nº/);
  });
});

describe("F7 + N3: registrar resposta recebida", () => {
  it("F7: sem pedido enviado (card recém-cadastrado) o botão nem aparece", async () => {
    store.set(`processos/${ID}`, base({ status: "Mesa do Assessor", pedidoSubsidios: { situacaoFluxo: "MESA_ASSESSOR" } }));
    await abrir();
    expect(screen.queryByText(/Registrar Resposta Recebida/)).toBeNull();
  });

  it("F7: recebimento em data futura é recusado e o modal permanece aberto", async () => {
    store.set(`processos/${ID}`, base({
      finalizado: true, status: "concluido",
      pedidoSubsidios: { situacaoFluxo: "FINALIZADO", solicitadoEm: "2026-11-20T10:00:00.000Z", historicoRecebidos: [] },
    }));
    const { onOpenChange } = await abrir();
    fireEvent.click(botao(/Registrar Resposta Recebida/));
    fireEvent.change(screen.getByPlaceholderText(/Ofício 321/), { target: { value: "Ofício 9/2026" } });
    fireEvent.change(document.querySelector('input[type="date"]') as HTMLInputElement, { target: { value: "2027-02-01" } });
    fireEvent.click(botao(/Confirmar Recebimento/));
    await waitFor(() => expect(toastSpy.error).toHaveBeenCalledWith(expect.stringMatching(/não pode estar no futuro/)));
    expect(store.get(`processos/${ID}`).pedidoSubsidios.historicoRecebidos).toHaveLength(0);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("F7: recebimento anterior ao envio do pedido é recusado", async () => {
    store.set(`processos/${ID}`, base({
      finalizado: true, status: "concluido",
      pedidoSubsidios: { situacaoFluxo: "FINALIZADO", solicitadoEm: "2026-11-20T10:00:00.000Z", historicoRecebidos: [] },
    }));
    await abrir();
    fireEvent.click(botao(/Registrar Resposta Recebida/));
    fireEvent.change(screen.getByPlaceholderText(/Ofício 321/), { target: { value: "Ofício 9/2026" } });
    fireEvent.change(document.querySelector('input[type="date"]') as HTMLInputElement, { target: { value: "2026-11-10" } });
    fireEvent.click(botao(/Confirmar Recebimento/));
    await waitFor(() => expect(toastSpy.error).toHaveBeenCalledWith(expect.stringMatching(/anterior ao envio do pedido/)));
  });

  it("N3: registro válido grava o ponto de desfazer (snapshot fiel) e fecha o modal", async () => {
    const antes = base({
      finalizado: true, status: "concluido",
      pedidoSubsidios: { situacaoFluxo: "FINALIZADO", solicitadoEm: "2026-11-20T10:00:00.000Z", historicoRecebidos: [] },
    });
    store.set(`processos/${ID}`, structuredClone(antes));
    const { onOpenChange } = await abrir();
    fireEvent.click(botao(/Registrar Resposta Recebida/));
    fireEvent.change(screen.getByPlaceholderText(/Ofício 321/), { target: { value: "Ofício 9/2026" } });
    fireEvent.change(document.querySelector('input[type="date"]') as HTMLInputElement, { target: { value: "2026-12-02" } });
    fireEvent.click(botao(/Confirmar Recebimento/));
    await waitFor(() => expect(store.get(`processos/${ID}`).pedidoSubsidios.historicoRecebidos).toHaveLength(1));
    const d = store.get(`processos/${ID}`);
    expect(d.descricao).toMatch(/Resposta recebida registrada manualmente/);
    expect(d.descricao).not.toMatch(/tardia/i);
    expect(d.ultimaAcaoFluxo.previousDoc.pedidoSubsidios.historicoRecebidos).toEqual([]);
    expect(d.ultimaAcaoFluxo.previousDoc.status).toBe("concluido");
    expect(d.ultimaAcaoFluxo.previousDoc.ultimaAcaoFluxo).toBeUndefined();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("N2: Mesa do Assessor também abre sem número 'fantasma'", () => {
  it("DIEx externo de rodada anterior não volta pré-preenchido", async () => {
    authState.chefia = false;
    store.set(`processos/${ID}`, base({
      pedidoSubsidios: {
        situacaoFluxo: "MESA_ASSESSOR", acaoPrincipal: "DILIGENCIA", assinaturaDestino: "chem",
        incluiDiexExterno: true, numeroDiexExterno: "DIEx 55/2026", numeroDocumentoDU: "DIEx 55/2026",
        numeroDiexHistorico: [{ numero: "DIEx 55/2026", dataEnvio: "2026-12-01T10:00:00.000Z" }],
      },
    }));
    await abrir();
    // Assessor só escolhe o tipo; nenhum campo de número aparece com valor antigo.
    expect(screen.queryByDisplayValue(/DIEx 55\/2026/)).toBeNull();
  });
});

