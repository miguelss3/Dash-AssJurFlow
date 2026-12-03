import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, renderHook, screen, waitFor, fireEvent, cleanup } from "@testing-library/react";
import { store, toastSpy, authState, negados, clone } from "./fake";
import { GestaoEquipe } from "@/components/GestaoEquipe";
import { BotaoGerarReferencia } from "@/components/modals/BotaoGerarReferencia";
import { CadastroDU } from "@/components/modals/CadastroDU";
import { CadastroPA } from "@/components/modals/CadastroPA";

const hoje = new Date();
const diaMes = `${String(hoje.getDate()).padStart(2, "0")}.${String(hoje.getMonth() + 1).padStart(2, "0")}`;
const base = `Ref. ${hoje.getFullYear()}.${diaMes}.`;

beforeEach(() => {
  cleanup(); store.clear(); negados.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.user = null; authState.fbUser = null; authState.chefia = true;
  vi.restoreAllMocks();
});

describe("Admin Universal: o servidor confirma, o campo do perfil não manda", () => {
  const perfis = () => {
    store.set("usuarios/dono", { uid: "dono", nome: "Dono", posto: "Maj", email: "dono@x.br", setor: "Chefe AsseApAssJur", isAdminUniversal: true, ativo: true });
    store.set("usuarios/waszak", { uid: "waszak", nome: "Waszak", posto: "TC", email: "w@x.br", setor: "Chefe AsseApAssJur", isAdminUniversal: true, ativo: true });
  };
  const logar = async (uid: string, email: string) => {
    authState.fbUser = { uid, email, displayName: uid };
    const real: any = await vi.importActual("@/hooks/useAuth");
    return renderHook(() => real.useAuth());
  };

  it("Chefe Geral com o campo verdadeiro, mas NEGADO pelo servidor, deixa de ser admin e o perfil é corrigido", async () => {
    perfis();
    negados.set("logsErro/sonda", "permission-denied");
    const { result } = await logar("waszak", "w@x.br");
    await waitFor(() => expect(result.current.ready).toBe(true));
    await waitFor(() => expect(result.current.user?.isAdminUniversal).toBe(false));
    await waitFor(() => expect(store.get("usuarios/waszak").isAdminUniversal).toBe(false));
  });

  it("o dono confirmado pelo servidor continua admin (e o espelho é gravado se faltava)", async () => {
    store.set("usuarios/dono", { uid: "dono", nome: "Dono", posto: "Maj", email: "dono@x.br", setor: "Chefe AsseApAssJur", ativo: true });
    const { result } = await logar("dono", "dono@x.br");
    await waitFor(() => expect(result.current.user?.isAdminUniversal).toBe(true));
    await waitFor(() => expect(store.get("usuarios/dono").isAdminUniversal).toBe(true));
  });

  it("sem conseguir confirmar (rede), não rebaixa nem promove: mantém o perfil", async () => {
    perfis();
    negados.set("logsErro/sonda", "unavailable");
    const { result } = await logar("dono", "dono@x.br");
    await waitFor(() => expect(result.current.user?.isAdminUniversal).toBe(true));
    expect(store.get("usuarios/dono").isAdminUniversal).toBe(true);
  });

  it("o dono confirmado limpa o campo indevido dos outros perfis (Gestão da Equipe)", async () => {
    perfis();
    authState.user = { uid: "dono", email: "dono@x.br", setor: "Chefe AsseApAssJur", nome: "Dono", posto: "Maj", isAdminUniversal: true };
    render(<GestaoEquipe ehAdminUniversalEfetivo podeGerenciarEquipe />);
    await waitFor(() => expect(store.get("usuarios/waszak").isAdminUniversal).toBe(false));
    expect(store.get("usuarios/dono").isAdminUniversal).toBe(true);
  });

  it("quem NÃO é confirmado não mexe nos campos dos outros e não vê o dono na lista", async () => {
    perfis();
    authState.user = { uid: "waszak", email: "w@x.br", setor: "Chefe AsseApAssJur", nome: "Waszak", posto: "TC", isAdminUniversal: false };
    render(<GestaoEquipe ehAdminUniversalEfetivo={false} podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("w@x.br")).toBeTruthy());
    expect(screen.queryByText("dono@x.br")).toBeNull();
    expect(store.get("usuarios/dono").isAdminUniversal).toBe(true);
  });
});

describe("Referência única em TODO o sistema (DU e PA)", () => {
  const clicar = () => fireEvent.click(screen.getByRole("button", { name: /Gerar nº de referência/ }));

  it("reserva o número em 'referencias' e entrega ao formulário", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5); // → 5000
    const onGerar = vi.fn();
    render(<BotaoGerarReferencia setor="DU" onGerar={onGerar} />);
    clicar();
    await waitFor(() => expect(onGerar).toHaveBeenCalledWith(`${base}5000`));
    expect(store.get(`referencias/${base}5000`)).toMatchObject({ setor: "DU" });
  });

  it("número já reservado por um processo de OUTRO setor (PA) é pulado", async () => {
    store.set(`referencias/${base}5000`, { setor: "PA", criadoPorUid: "outro" });
    vi.spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValueOnce(0.25); // 5000 (ocupado) → 2500
    const onGerar = vi.fn();
    render(<BotaoGerarReferencia setor="DU" onGerar={onGerar} />);
    clicar();
    await waitFor(() => expect(onGerar).toHaveBeenCalledWith(`${base}2500`));
    expect(store.get(`referencias/${base}2500`)).toMatchObject({ setor: "DU" });
  });

  it("sem as regras novas publicadas, avisa que a unicidade entre setores não está garantida", async () => {
    negados.set("referencias", "permission-denied");
    const onGerar = vi.fn();
    render(<BotaoGerarReferencia setor="PA" onGerar={onGerar} />);
    clicar();
    await waitFor(() => expect(onGerar).toHaveBeenCalled());
    expect(toastSpy.warning).toHaveBeenCalledWith(expect.stringMatching(/unicidade entre DU e PA não está garantida/));
  });

  it("o aviso 'Anote-o…' não aparece mais nos cadastros DU e PA", async () => {
    render(<CadastroDU open onOpenChange={() => {}} />);
    clicar();
    await waitFor(() => expect((screen.getByLabelText(/NUP/) as HTMLInputElement).value).toMatch(/^Ref\. /));
    expect(screen.queryByText(/Anote-o/)).toBeNull();
    cleanup();
    render(<CadastroPA open onOpenChange={() => {}} />);
    clicar();
    await waitFor(() => expect((screen.getByLabelText(/Número da Portaria/) as HTMLInputElement).value).toMatch(/^Ref\. /));
    expect(screen.queryByText(/Anote-o/)).toBeNull();
    void clone;
  });
});
