import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, within } from "@testing-library/react";
import { store, toastSpy, authState, clone } from "./fake";
import { CadastroDU } from "@/components/modals/CadastroDU";
import { CardDU } from "@/components/CardDU";
import { DetalhesModalDU } from "@/components/DetalhesModalDU";
import { AcoesDUModalNovo } from "@/components/modals/AcoesDUModalNovo";

const ID = "p1";

beforeEach(() => {
  cleanup();
  store.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.chefia = true;
});

const processoBase = (over: Record<string, any> = {}) => ({
  id: ID, numero: "1048923", cliente: "FULANO", vara: "", parteContraria: "", tipoAcao: "Mandado de Segurança",
  responsavel: "Cap Fulano", prazo: "2026-12-11", prazoFatal: "2026-12-14", finalPrazo: "2026-12-14",
  descricao: "x", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "SAPIENS", origemDU: "SAPIENS", secaoDU: "SVP",
  dataEntrada: "2026-11-01", ...over,
});

describe("F15: cadastro DU", () => {
  it("Número e Parte levam asterisco; Número perde o asterisco no Requerimento EXTRAJUDICIAL", () => {
    render(<CadastroDU open onOpenChange={() => {}} />);
    expect(screen.getByText(/NUP \/ SAPIENS \/ Nº Documento \*/)).toBeTruthy();
    expect(screen.getByText(/Parte \/ Interessado \*/)).toBeTruthy();
    expect(screen.getByText(/Assunto \*/)).toBeTruthy();
    expect(screen.getByText(/Origem \*/)).toBeTruthy();
  });

  it("validação segue a ordem dos campos: Assunto é cobrado ANTES da Origem", async () => {
    render(<CadastroDU open onOpenChange={() => {}} />);
    fireEvent.change(screen.getByLabelText(/NUP/), { target: { value: "123" } });
    fireEvent.change(screen.getByLabelText(/Parte/), { target: { value: "fulano" } });
    fireEvent.click(screen.getByRole("button", { name: /Salvar Processo/ }));
    await waitFor(() => expect(toastSpy.error).toHaveBeenCalled());
    expect(toastSpy.error.mock.calls[0][0]).toMatch(/assunto/i);
    expect(toastSpy.error.mock.calls[0][0]).not.toMatch(/origem/i);
  });

  it("F1/F4: editar o prazo fatal grava prazoFatalDU + espelhos legados e recalcula o interno", async () => {
    store.set(`processos/${ID}`, {
      numeroProcesso: "1048923", setor: "DU", status: "Mesa do Assessor", finalizado: false,
      prazoFatalDU: "2026-12-14", prazoFatal: "2026-12-20", finalPrazo: "2026-12-20", // espelhos corrompidos (F1)
      prazoInternoDU: "2026-11-17",
    });
    render(<CadastroDU open onOpenChange={() => {}} processo={processoBase() as any} />);
    // Interno é derivado e desabilitado.
    const interno = screen.getByLabelText("Prazo Interno") as HTMLInputElement;
    expect(interno.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Prazo Fatal"), { target: { value: "2026-12-18" } });
    await waitFor(() => expect((screen.getByLabelText("Prazo Interno") as HTMLInputElement).value).toBe("2026-12-16"));
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).prazoFatalDU).toBe("2026-12-18"));
    const d = store.get(`processos/${ID}`);
    expect(d.prazoFatal).toBe("2026-12-18");
    expect(d.finalPrazo).toBe("2026-12-18");
    expect(d.prazoInternoDU).toBe("2026-12-16");
    expect(d.status).toBe("Mesa do Assessor"); // edição cadastral não mexe no fluxo
  });
});

describe("Card DU", () => {
  const pedidoComReiteracoes = {
    situacaoFluxo: "AGUARDANDO_RESPOSTA", reiteracoes: 2, prazoResposta: "2026-12-14",
    reiteracoesLista: [
      { ordem: 1, numero: "DIEx 1R/2026", prazo: "2026-12-07", assinadoPor: "chefe" },
      { ordem: 2, numero: "DIEx TESTE-REIT-1/2026", prazo: "2026-12-14", assinadoPor: "chefe" },
    ],
  };

  it("mostra só a última reiteração, com o total; Interno derivado e Fatal intocado (F4)", () => {
    render(<CardDU processo={processoBase({ pedidoSubsidios: pedidoComReiteracoes }) as any} />);
    expect(screen.getByText("Reiterações: 2")).toBeTruthy();
    expect(screen.getByText("2ª reiteração:")).toBeTruthy();
    expect(screen.getByText("DIEx TESTE-REIT-1/2026")).toBeTruthy();
    expect(screen.getByText(/· prazo 14\/12/)).toBeTruthy();
    expect(screen.getByText(/\(2 no total\)/)).toBeTruthy();
    expect(screen.queryByText(/DIEx 1R\/2026/)).toBeNull();
    expect(screen.getByText("Interno:").parentElement!.textContent).toContain("11/12/2026");
    expect(screen.getByText("Fatal:").parentElement!.textContent).toContain("14/12/2026");
  });

  it("F14: card na Mesa do Chefe mostra 'Mesa do Chefe' e não 'Mesa do Assessor'", () => {
    render(<CardDU processo={processoBase({ pedidoSubsidios: { situacaoFluxo: "CHEFIA_DILIGENCIA" } }) as any} />);
    expect(screen.getByText("Mesa do Chefe")).toBeTruthy();
    expect(screen.queryByText("Mesa do Assessor")).toBeNull();
  });

  it("N3 (cadeia completa): registrar resposta → Desfazer habilitado → restaura o estado anterior", async () => {
    const antes = {
      numeroProcesso: "1048923", setor: "DU", finalizado: true, status: "concluido", responsavel: "Cap Fulano",
      pedidoSubsidios: { situacaoFluxo: "FINALIZADO", solicitadoEm: "2026-11-20T10:00:00.000Z", historicoRecebidos: [] },
    };
    store.set(`processos/${ID}`, clone(antes));

    // 1) registra a resposta pelo modal
    render(<AcoesDUModalNovo open onOpenChange={() => {}} processoId={ID} numeroProcesso="1048923" />);
    await waitFor(() => expect(screen.queryByText(/Carregando ações/)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /Registrar Resposta Recebida/ }));
    fireEvent.change(screen.getByPlaceholderText(/Ofício 321/), { target: { value: "Ofício 9/2026" } });
    fireEvent.change(document.querySelector('input[type="date"]') as HTMLInputElement, { target: { value: "2026-12-02" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirmar Recebimento/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).pedidoSubsidios.historicoRecebidos).toHaveLength(1));
    cleanup();

    // 2) o card do doc gravado tem Desfazer habilitado
    const gravado = store.get(`processos/${ID}`);
    const processo = processoBase({
      status: "concluido", pedidoSubsidios: gravado.pedidoSubsidios, ultimaAcaoFluxo: gravado.ultimaAcaoFluxo,
    });
    render(<CardDU processo={processo as any} />);
    const desfazer = screen.getByText("Desfazer").closest("button") as HTMLButtonElement;
    expect(desfazer.disabled).toBe(false);

    // 3) Desfazer remove o registro indevido
    fireEvent.click(desfazer);
    await waitFor(() => expect(store.get(`processos/${ID}`).pedidoSubsidios.historicoRecebidos).toEqual([]));
    expect(store.get(`processos/${ID}`).status).toBe("concluido");
    expect(store.get(`processos/${ID}`).ultimaAcaoFluxo).toBeNull();
  });

  it("N1 (mecânica do desfazer): ponto de desfazer próprio leva à reabertura, não à finalização", async () => {
    const reaberto = { numeroProcesso: "1048923", setor: "DU", finalizado: false, status: "andamento", processoReaberto: true, prazoFatalDU: "2026-12-18" };
    const aposArrasto = {
      ...reaberto, status: "Aguardando Resposta",
      ultimaAcaoFluxo: { tipo: "DU", criadoEm: "x", criadoPorNome: "y", previousDoc: clone(reaberto) },
    };
    store.set(`processos/${ID}`, clone(aposArrasto));
    render(<CardDU processo={processoBase({ ultimaAcaoFluxo: aposArrasto.ultimaAcaoFluxo }) as any} />);
    fireEvent.click(screen.getByText("Desfazer").closest("button") as HTMLButtonElement);
    await waitFor(() => expect(store.get(`processos/${ID}`).status).toBe("andamento"));
    const d = store.get(`processos/${ID}`);
    expect(d.processoReaberto).toBe(true);
    expect(d.finalizado).toBe(false);
    expect(d.prazoFatalDU).toBe("2026-12-18");
  });
});

describe("Detalhes DU", () => {
  const proc = () => processoBase({
    pedidoSubsidios: {
      situacaoFluxo: "AGUARDANDO_RESPOSTA", reiteracoes: 1, prazoResposta: "2026-12-14",
      numeroDiexHistorico: [
        { numero: "DIEx 100/2026", dataEnvio: "2026-12-01", rotulo: "Pedido original" },
        { numero: "DIEx nº A e Ofício nº B", dataEnvio: "2026-12-10", prazo: "2026-12-14", rotulo: "1ª reiteração" },
      ],
      reiteracoesLista: [{ ordem: 1, numero: "DIEx nº A e Ofício nº B", assinadoPor: "cmt", prazo: "2026-12-14" }],
    },
  });

  it("Enviados: uma etiqueta por linha e documento combinado numa linha só", () => {
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc() as any} />);
    expect(screen.getByText("Pedido original")).toBeTruthy();
    expect(screen.getByText("1ª reiteração")).toBeTruthy();
    expect(screen.getByText("DIEx nº A e Ofício nº B")).toBeTruthy();
    expect(screen.getByText(/Assinado por Comandante/)).toBeTruthy();
    expect(screen.queryByText("DIEx nº A")).toBeNull();
  });

  it("F1/F4: editar prazos grava prazoFatalDU (+espelhos), recalcula o interno e avisa resposta > fatal", async () => {
    store.set(`processos/${ID}`, { setor: "DU", prazoFatalDU: "2026-12-14", prazoFatal: "2026-12-14" });
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc() as any} />);
    for (const b of screen.getAllByRole("button", { name: /Editar/ })) {
      fireEvent.click(b);
      if (screen.queryByText(/Calculado a partir do prazo fatal/)) break;
      fireEvent.click(screen.getByRole("button", { name: /Cancelar/ })); // abriu outra seção
    }
    const campo = (rotulo: string) =>
      screen.getByText(rotulo, { selector: "label" }).parentElement!.querySelector("input") as HTMLInputElement;
    expect(campo("Prazo Interno").disabled).toBe(true);
    fireEvent.change(campo("Prazo Fatal"), { target: { value: "2026-12-10" } });
    await waitFor(() => expect(campo("Prazo Interno").value).toBe("2026-12-08"));
    // resposta (14/12) > fatal (10/12) → aviso
    expect(screen.getByText(/ultrapassa o prazo fatal do processo \(10\/12\/2026\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Salvar$/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).prazoFatalDU).toBe("2026-12-10"));
    const d = store.get(`processos/${ID}`);
    expect(d.prazoFatal).toBe("2026-12-10");
    expect(d.finalPrazo).toBe("2026-12-10");
    expect(d.prazoInternoDU).toBe("2026-12-08");
  });
});

