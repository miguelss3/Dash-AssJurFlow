import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { store, toastSpy, authState, negados } from "./fake";
import { GestaoEquipe } from "@/components/GestaoEquipe";
import { CadastroDU } from "@/components/modals/CadastroDU";
import { CadastroPA } from "@/components/modals/CadastroPA";

const ID = "p1";
const procDU = (numero: string) => ({
  id: ID, numero, cliente: "HOSPITAL", vara: "", parteContraria: "", tipoAcao: "Solicitação", responsavel: "",
  descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "OM", origemDU: "OM's Subordinadas", secaoDU: "SVP", dataEntrada: "2026-11-01",
});

beforeEach(() => {
  cleanup(); store.clear(); negados.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.user = null; authState.fbUser = null; authState.chefia = true;
  vi.restoreAllMocks();
});

describe("Botão de referência também na edição do processo", () => {
  it("DU: processo SEM número — gera direto, sem confirmação", async () => {
    store.set(`processos/${ID}`, { setor: "DU", numeroProcesso: "" });
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<CadastroDU open onOpenChange={() => {}} processo={procDU("") as any} />);
    fireEvent.click(screen.getByRole("button", { name: /Gerar nº de referência/ }));
    await waitFor(() => expect((screen.getByLabelText(/NUP/) as HTMLInputElement).value).toMatch(/^Ref\. \d{4}\.\d{2}\.\d{2}\.\d{4}$/));
    expect(confirmar).not.toHaveBeenCalled();
  });

  it("DU: processo COM número — pede confirmação; ao recusar, nada muda", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<CadastroDU open onOpenChange={() => {}} processo={procDU("Ofício nº 039/2026-CEEVO") as any} />);
    fireEvent.click(screen.getByRole("button", { name: /Gerar nº de referência/ }));
    await new Promise((r) => setTimeout(r, 50));
    expect((screen.getByLabelText(/NUP/) as HTMLInputElement).value).toBe("Ofício nº 039/2026-CEEVO");
    expect([...store.keys()].some((k) => k.startsWith("referencias/"))).toBe(false);
  });

  it("DU: confirmando, substitui o número e salva no processo", async () => {
    store.set(`processos/${ID}`, { setor: "DU", numeroProcesso: "Ofício nº 039/2026-CEEVO", status: "Mesa do Assessor" });
    const confirmar = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<CadastroDU open onOpenChange={() => {}} processo={procDU("Ofício nº 039/2026-CEEVO") as any} />);
    fireEvent.click(screen.getByRole("button", { name: /Gerar nº de referência/ }));
    await waitFor(() => expect((screen.getByLabelText(/NUP/) as HTMLInputElement).value).toMatch(/^Ref\. /));
    expect(confirmar).toHaveBeenCalledWith(expect.stringContaining("Ofício nº 039/2026-CEEVO"));
    const novo = (screen.getByLabelText(/NUP/) as HTMLInputElement).value;
    expect(store.has(`referencias/${novo}`)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(store.get(`processos/${ID}`).numeroProcesso).toBe(novo));
  });

  it("PA: o botão aparece ao editar", () => {
    store.set(`processos/${ID}`, { setor: "PA", numeroProcesso: "Portaria Nr 12/2026" });
    render(<CadastroPA open onOpenChange={() => {}} processo={{
      id: ID, numero: "Portaria Nr 12/2026", cliente: "FULANO", vara: "", parteContraria: "", tipoAcao: "X", responsavel: "",
      descricao: "", status: "andamento", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "PA", setor: "PA", tipoPA: "Sindicância",
      prioridade: "normal", secao: "PA", origem: "PA",
    } as any} />);
    expect(screen.getByRole("button", { name: /Gerar nº de referência/ })).toBeTruthy();
  });
});

describe("Gestão da Equipe: ordem da lista", () => {
  it("chefias primeiro, depois assessores de DU e por fim os de PA, com cabeçalhos", async () => {
    const mk = (id: string, nome: string, setor: string, extra: object = {}) =>
      store.set(`usuarios/${id}`, { uid: id, nome, nomeGuerra: nome, posto: "Cap", email: `${id}@x.br`, setor, ativo: true, ...extra });
    mk("a", "Ana", "PA");
    mk("z", "Zeca", "DU");
    mk("m", "Marlon", "PA", { isChefe: true });
    mk("b", "Bia", "DU");
    mk("w", "Waszak", "Chefe AsseApAssJur", { isChefe: true });
    authState.user = { uid: "w", email: "w@x.br", setor: "Chefe AsseApAssJur", nome: "Waszak", posto: "TC" };
    render(<GestaoEquipe ehAdminUniversalEfetivo={false} podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("a@x.br")).toBeTruthy());

    const ordem = Array.from(document.querySelectorAll("h4, p.font-extrabold")).map((e) => e.textContent?.replace(/^\w+ /, (m) => m).trim());
    const textos = ordem.map((t) => (t || "").replace(/^(Cap|TC|Maj|Ten) /, ""));
    expect(textos).toEqual([
      "Chefias (2)", "Waszak", "Marlon",
      "Assessores DU (2)", "Bia", "Zeca",
      "Assessores PA (1)", "Ana",
    ]);
  });
});
