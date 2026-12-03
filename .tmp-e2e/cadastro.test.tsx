import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { store, authState, negados } from "./fake";
import { CadastroDU } from "@/components/modals/CadastroDU";
import { CadastroPA } from "@/components/modals/CadastroPA";

beforeEach(() => {
  cleanup(); store.clear(); negados.clear();
  authState.user = null; authState.fbUser = null; authState.chefia = true;
  vi.restoreAllMocks();
});

// No celular (sem prefixo sm:), nenhum grupo de campos pode ficar em 2+ colunas.
function colunasFixas(raiz: HTMLElement) {
  return Array.from(raiz.querySelectorAll<HTMLElement>(".grid")).filter((el) =>
    el.className.split(/\s+/).some((c) => /^grid-cols-[2-9]$/.test(c)),
  );
}

const procDU = {
  id: "p1", numero: "NUP 1", cliente: "PARTE", vara: "", parteContraria: "", tipoAcao: "Solicitação", responsavel: "",
  descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "OM", origemDU: "OM's Subordinadas", secaoDU: "SVP", dataEntrada: "2026-11-01",
} as any;
const procPA = {
  id: "p2", numero: "Portaria 1", cliente: "FULANO", vara: "", parteContraria: "", tipoAcao: "X", responsavel: "",
  descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "PA", setor: "PA", tipoPA: "Conselho de Disciplina",
  prioridade: "normal", secao: "PA", origem: "PA", dataInicioPrazo: "2026-11-02", prorrogacoes: [{ dias: 10, doc: "Doc", inicio: "2026-11-03", fim: "2026-11-13" }],
} as any;

describe("Cadastro organizado e responsivo", () => {
  it("DU: secoes com titulo, campos empilhados no celular e rodape em largura total", () => {
    render(<CadastroDU open onOpenChange={() => {}} />);
    const janela = screen.getByRole("dialog");
    for (const t of ["Identificação", "Classificação", "Datas e prazos", "Observações"]) {
      expect(screen.getByRole("heading", { name: t })).toBeTruthy();
    }
    expect(colunasFixas(janela)).toHaveLength(0);
    expect(janela.className).toMatch(/w-\[calc\(100vw-1rem\)\]/);
    expect(screen.getByRole("button", { name: /Salvar Processo/ }).className).toMatch(/\bw-full\b/);
    expect(screen.getByRole("button", { name: /Cancelar/ }).className).toMatch(/\bw-full\b/);
  });

  it("DU em edicao (com Resultados DU): continua sem colunas fixas e com os campos", () => {
    render(<CadastroDU open onOpenChange={() => {}} processo={procDU} />);
    const janela = screen.getByRole("dialog");
    expect(screen.getByRole("heading", { name: "Resultados DU" })).toBeTruthy();
    expect(screen.getByLabelText(/Nº envio\/saída/)).toBeTruthy();
    expect(screen.getByLabelText(/NUP/)).toBeTruthy();
    expect(colunasFixas(janela)).toHaveLength(0);
  });

  it("PA: secoes com titulo e sem colunas fixas (inclui prorrogacoes na edicao)", () => {
    render(<CadastroPA open onOpenChange={() => {}} processo={procPA} />);
    const janela = screen.getByRole("dialog");
    for (const t of ["Procedimento", "Identificação", "Datas e prazos", "Observações"]) {
      expect(screen.getByRole("heading", { name: t })).toBeTruthy();
    }
    expect(colunasFixas(janela)).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Atualizar/ }).className).toMatch(/\bw-full\b/);
  });
});
