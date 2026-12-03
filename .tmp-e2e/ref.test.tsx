import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { store, toastSpy, authState } from "./fake";
import { CadastroDU } from "@/components/modals/CadastroDU";
import { CadastroPA } from "@/components/modals/CadastroPA";
import { DetalhesModalDU } from "@/components/DetalhesModalDU";

const ID = "p1";
beforeEach(() => {
  cleanup(); store.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.chefia = true;
});

describe("Botão 'Gerar nº de referência'", () => {
  it("DU: preenche o número no formato Ref. AAAA.DD.MM. NNNN (sem aviso)", async () => {
    render(<CadastroDU open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Gerar nº de referência/ }));
    const campo = screen.getByLabelText(/NUP/) as HTMLInputElement;
    await waitFor(() => expect(campo.value).toMatch(/^Ref\. \d{4}\.\d{2}\.\d{2}\.\d{4}$/));
    const hoje = new Date();
    const esperado = `Ref. ${hoje.getFullYear()}.${String(hoje.getDate()).padStart(2, "0")}.${String(hoje.getMonth() + 1).padStart(2, "0")}.`;
    expect(campo.value.startsWith(esperado)).toBe(true);
  });

  it("PA: o botão existe e preenche o número", async () => {
    render(<CadastroPA open onOpenChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Gerar nº de referência/ }));
    const campo = screen.getByLabelText(/Número da Portaria/) as HTMLInputElement;
    await waitFor(() => expect(campo.value).toMatch(/^Ref\. \d{4}\.\d{2}\.\d{2}\.\d{4}$/));
  });
});

describe("Card antigo (1038397): etiquetas dos envios ajustáveis em Detalhes", () => {
  const proc = {
    id: ID, numero: "1038397-75.2025.4.01.3200", cliente: "X", vara: "", parteContraria: "", tipoAcao: "Carreira",
    responsavel: "Ten Becker", descricao: "", status: "andamento", criadoEm: "2026-07-02T00:00:00.000Z", tipo: "DU",
    setor: "DU", prioridade: "normal", secao: "SVP", origem: "SAPIENS", dataEntrada: "2026-07-02",
    pedidoSubsidios: {
      situacaoFluxo: "AGUARDANDO_RESPOSTA", reiteracoes: 2, prazoResposta: "2026-12-07",
      numeroDiexHistorico: [
        { numero: "Diex Simplificado-3018", dataEnvio: "2026-07-06" },
        { numero: "Ofício nº 1062", dataEnvio: "2026-08-11" },
        { numero: "Diex Simplificado-5202", dataEnvio: "2026-11-23" },
        { numero: "Diex Simplificado-5372", dataEnvio: "2026-12-03" },
      ],
    },
  };
  const abrirEdicaoEnviados = () => {
    for (const b of screen.getAllByRole("button", { name: /Editar/ })) {
      fireEvent.click(b);
      if (screen.queryAllByLabelText("Etiqueta do envio").length) return;
      fireEvent.click(screen.getByRole("button", { name: /Cancelar/ }));
    }
  };

  it("sem etiquetas: só o 1º é 'Pedido original' e o badge mostra 2ª Reiteração", () => {
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc as any} />);
    expect(screen.getByText("2ª Reiteração")).toBeTruthy();
    expect(screen.getAllByText("Pedido original")).toHaveLength(1);
  });

  it("etiquetar 5202 e 5372 grava a lista de reiterações (card passa a mostrar a 2ª)", async () => {
    store.set(`processos/${ID}`, { setor: "DU", pedidoSubsidios: proc.pedidoSubsidios });
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc as any} />);
    abrirEdicaoEnviados();
    const selects = screen.getAllByLabelText("Etiqueta do envio") as HTMLSelectElement[];
    expect(selects).toHaveLength(4);
    fireEvent.change(selects[0], { target: { value: "Pedido original" } });
    fireEvent.change(selects[2], { target: { value: "1ª reiteração" } });
    fireEvent.change(selects[3], { target: { value: "2ª reiteração" } });
    fireEvent.click(screen.getByRole("button", { name: /^Salvar$/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).pedidoSubsidios.reiteracoesLista?.length).toBe(2));
    const ps = store.get(`processos/${ID}`).pedidoSubsidios;
    expect(ps.reiteracoesLista.map((r: any) => [r.ordem, r.numero])).toEqual([[1, "Diex Simplificado-5202"], [2, "Diex Simplificado-5372"]]);
    expect(ps.reiteracoes).toBe(2);
    expect(ps.numeroDiexHistorico[3].rotulo).toBe("2ª reiteração");
  });

  it("etiqueta repetida é recusada", async () => {
    store.set(`processos/${ID}`, { setor: "DU", pedidoSubsidios: proc.pedidoSubsidios });
    render(<DetalhesModalDU open onOpenChange={() => {}} processo={proc as any} />);
    abrirEdicaoEnviados();
    const selects = screen.getAllByLabelText("Etiqueta do envio") as HTMLSelectElement[];
    fireEvent.change(selects[2], { target: { value: "1ª reiteração" } });
    fireEvent.change(selects[3], { target: { value: "1ª reiteração" } });
    fireEvent.click(screen.getByRole("button", { name: /^Salvar$/ }));
    await waitFor(() => expect(toastSpy.error).toHaveBeenCalledWith(expect.stringMatching(/mais de um envio/)));
  });
});


