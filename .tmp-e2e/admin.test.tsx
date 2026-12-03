import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, within } from "@testing-library/react";
import { store, authState, clone } from "./fake";
import { GestaoEquipe } from "@/components/GestaoEquipe";
import { AjustesSite } from "@/components/AjustesSite";
import { DEFAULT_SITE_SETTINGS } from "@/types/siteSettings";

const usuarios = {
  "usuarios/admin": { uid: "admin", nome: "Dono do Site", nomeGuerra: "Dono", posto: "Cel", email: "dono@x.mil.br", setor: "Chefe AsseApAssJur", cargo: "Admin Universal", isAdminUniversal: true, isChefe: true, ativo: true },
  "usuarios/chefe": { uid: "chefe", nome: "Novo Chefe", nomeGuerra: "Chefe", posto: "Maj", email: "chefe@x.mil.br", setor: "Chefe AsseApAssJur", isChefe: true, ativo: true },
  "usuarios/ass": { uid: "ass", nome: "Assessor", nomeGuerra: "Ass", posto: "Ten", email: "ass@x.mil.br", setor: "DU", isChefe: false, ativo: true },
};

beforeEach(() => {
  cleanup(); store.clear();
  for (const [k, v] of Object.entries(usuarios)) store.set(k, clone(v));
});

describe("Gestão da Equipe: visibilidade da conta do admin", () => {
  it("Chefe Geral NÃO vê o Admin Universal na lista (nem na contagem)", async () => {
    authState.user = { uid: "chefe", email: "chefe@x.mil.br", setor: "Chefe AsseApAssJur", nome: "Novo Chefe", posto: "Maj" };
    render(<GestaoEquipe ehAdminUniversalEfetivo={false} podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("chefe@x.mil.br")).toBeTruthy());
    expect(screen.queryByText("dono@x.mil.br")).toBeNull();
    expect(screen.getByText("ass@x.mil.br")).toBeTruthy();
    expect(screen.getByText(/Integrantes Cadastrados \(2\)/)).toBeTruthy();
  });

  it("o dono continua vendo a própria conta", async () => {
    authState.user = { uid: "admin", email: "dono@x.mil.br", setor: "Chefe AsseApAssJur", nome: "Dono", posto: "Cel", isAdminUniversal: true };
    render(<GestaoEquipe ehAdminUniversalEfetivo podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("dono@x.mil.br")).toBeTruthy());
    expect(screen.getByText(/Integrantes Cadastrados \(3\)/)).toBeTruthy();
  });
});

describe("Gestão da Equipe: pergunta 'É Chefe?'", () => {
  beforeEach(() => {
    authState.user = { uid: "admin", email: "dono@x.mil.br", setor: "Chefe AsseApAssJur", nome: "Dono", posto: "Cel", isAdminUniversal: true };
  });

  it("aparece só para DU/PA e some para Chefe AsseApAssJur", async () => {
    render(<GestaoEquipe ehAdminUniversalEfetivo podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("ass@x.mil.br")).toBeTruthy());
    const setor = screen.getAllByRole("combobox").find((s) => Array.from((s as HTMLSelectElement).options).some((o) => o.value === "Chefe AsseApAssJur")) as HTMLSelectElement;
    expect(setor.value).toBe("DU");
    expect(screen.getByText("É Chefe?")).toBeTruthy();
    fireEvent.change(setor, { target: { value: "PA" } });
    expect(screen.getByText("É Chefe?")).toBeTruthy();
    fireEvent.change(setor, { target: { value: "Chefe AsseApAssJur" } });
    expect(screen.queryByText("É Chefe?")).toBeNull();
  });

  it("editar um Chefe Geral grava isChefe=true e cargo 'Chefe Geral' sem perguntar", async () => {
    render(<GestaoEquipe ehAdminUniversalEfetivo podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("chefe@x.mil.br")).toBeTruthy());
    const card = screen.getByText("chefe@x.mil.br").closest(".p-5") as HTMLElement;
    fireEvent.click(within(card).getAllByRole("button")[0]);
    await waitFor(() => expect(screen.getByRole("button", { name: /Atualizar/ })).toBeTruthy());
    expect(screen.queryByText("É Chefe?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(store.get("usuarios/chefe").cargo).toBe("Chefe Geral"));
    expect(store.get("usuarios/chefe")).toMatchObject({ isChefe: true, role: "Chefe Geral", setor: "Chefe AsseApAssJur" });
  });

  it("editar a conta do dono preserva o cargo 'Admin Universal'", async () => {
    render(<GestaoEquipe ehAdminUniversalEfetivo podeGerenciarEquipe />);
    await waitFor(() => expect(screen.getByText("dono@x.mil.br")).toBeTruthy());
    const card = screen.getByText("dono@x.mil.br").closest(".p-5") as HTMLElement;
    fireEvent.click(within(card).getAllByRole("button")[0]);
    await waitFor(() => expect(screen.getByRole("button", { name: /Atualizar/ })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Atualizar/ }));
    await waitFor(() => expect(store.get("usuarios/admin").atualizadoEm).toBeTruthy());
    expect(store.get("usuarios/admin").cargo).toBe("Admin Universal");
  });
});

describe("Ajustes do Site: Chefe Geral só vê a parte operacional", () => {
  beforeEach(() => {
    authState.user = { uid: "chefe", email: "chefe@x.mil.br", setor: "Chefe AsseApAssJur", nome: "Novo Chefe", posto: "Maj" };
  });

  it("somenteOperacional: sem 'Setor Geral' e sem 'Logs de Erro'", () => {
    render(<AjustesSite settings={DEFAULT_SITE_SETTINGS as any} onSave={async () => {}} somenteOperacional />);
    expect(screen.queryByText(/Setor Geral/)).toBeNull();
    expect(screen.queryByText(/Logs de Erro/)).toBeNull();
  });

  it("dono (completo): vê os dois", () => {
    render(<AjustesSite settings={DEFAULT_SITE_SETTINGS as any} onSave={async () => {}} />);
    expect(screen.getByText(/Setor Geral/)).toBeTruthy();
    expect(screen.getByText(/Logs de Erro/)).toBeTruthy();
  });
});
