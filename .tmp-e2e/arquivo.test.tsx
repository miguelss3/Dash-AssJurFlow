import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, cleanup, within } from "@testing-library/react";
import { store, toastSpy, authState, negados, firestoreFake } from "./fake";
import { auth } from "@/lib/firebase";
import { GestaoEquipe } from "@/components/GestaoEquipe";
import { ArquivarAssessorDialog } from "@/components/ArquivarAssessorDialog";
import { ArquivoEquipe } from "@/components/ArquivoEquipe";

const mk = (id: string, nome: string, setor: string, extra: object = {}) =>
  store.set(`usuarios/${id}`, { uid: id, nome, nomeGuerra: nome, posto: "Cap", email: `${id}@x.br`, setor, ativo: true, ...extra });

const perfil = (id: string) => ({ id, ...store.get(`usuarios/${id}`) });
const equipeDoStore = () =>
  [...store.entries()].filter(([k]) => /^usuarios\/[^/]+$/.test(k)).map(([k, v]) => ({ id: k.split("/")[1], ...v }));

const proc = (id: string, responsavel: string, extra: object = {}) => ({
  id, numero: `Ref. ${id}`, cliente: `PARTE ${id}`, vara: "", parteContraria: "", tipoAcao: "Solicitação", responsavel,
  descricao: "", status: "Mesa do Assessor", criadoEm: "2026-11-01T00:00:00.000Z", tipo: "DU", setor: "DU",
  prioridade: "normal", secao: "SVP", origem: "OM", ...extra,
}) as any;

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  cleanup(); store.clear(); negados.clear();
  Object.values(toastSpy).forEach((f) => f.mockClear());
  authState.user = null; authState.fbUser = null; authState.chefia = true;
  vi.restoreAllMocks();
  (auth as any).currentUser = { uid: "w", getIdToken: async () => "tok" };
  fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }));
  (globalThis as any).fetch = fetchMock;
});

describe("Arquivar assessor: transferência + arquivamento", () => {
  const prepara = () => {
    mk("b", "Becker", "DU", { posto: "Ten" });
    mk("x", "Xavier", "DU", { posto: "Cap" });
    mk("y", "Yuri", "DU", { posto: "Maj" });
    mk("p", "Paula", "PA");
    return [
      proc("1", "Ten Becker"), proc("2", "Ten Becker"), proc("3", "Ten Becker"), proc("4", "Ten Becker"), proc("5", "Ten Becker"),
      proc("9", "Ten Becker", { status: "concluido", ativo: false }),
    ];
  };

  it("divide os 5 ativos entre os dois assessores da seção (3 e 2), sem tocar nos concluídos nem em outra seção", async () => {
    const processos = prepara();
    const chamadas: Array<[string, string, any]> = [];
    const onRedistribuir = vi.fn(async (id: string, nome: string, op: any) => { chamadas.push([id, nome, op]); });
    const onArquivado = vi.fn();
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("b")} equipe={equipeDoStore()} processos={processos}
        ferias={[]} onRedistribuirProcesso={onRedistribuir} onArquivado={onArquivado} />,
    );
    expect(screen.getByText(/Processos ativos com Ten Becker: 5/)).toBeTruthy();
    expect(screen.queryByText("Cap Paula")).toBeNull(); // PA não é destino
    fireEvent.click(screen.getByRole("button", { name: /Transferir e arquivar/ }));
    await waitFor(() => expect(onArquivado).toHaveBeenCalled());

    expect(chamadas.map((c) => c[0]).sort()).toEqual(["1", "2", "3", "4", "5"]);
    const porDestino: Record<string, number> = {};
    chamadas.forEach((c) => { porDestino[c[1]] = (porDestino[c[1]] || 0) + 1; });
    expect(Object.values(porDestino).sort()).toEqual([2, 3]);
    expect(Object.keys(porDestino).sort()).toEqual(["Cap Xavier", "Maj Yuri"]);
    expect(chamadas.every((c) => c[2].silencioso === true && /arquivamento de assessor/.test(c[2].mensagemHistorico))).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("/api/arquivarUsuario");
    expect(JSON.parse(init.body).uid).toBe("b");
    expect(init.headers.Authorization).toBe("Bearer tok");
  });

  it("quem está de férias não recebe processos", async () => {
    const processos = prepara();
    const hoje = new Date(); const pad = (n: number) => String(n).padStart(2, "0");
    const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const ini = new Date(hoje.getTime() - 86400000); const fim = new Date(hoje.getTime() + 5 * 86400000);
    const ferias = [{ id: "f1", userId: "y", nomeMilitar: "Maj Yuri", setor: "DU", dataInicio: iso(ini), dataRetorno: iso(fim) }] as any;
    const onRedistribuir = vi.fn(async () => {});
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("b")} equipe={equipeDoStore()} processos={processos}
        ferias={ferias} onRedistribuirProcesso={onRedistribuir} onArquivado={() => {}} />,
    );
    expect(screen.queryByText("Maj Yuri")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Transferir e arquivar/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(onRedistribuir.mock.calls.every((c: any[]) => c[1] === "Cap Xavier")).toBe(true);
    expect(onRedistribuir).toHaveBeenCalledTimes(5);
  });

  it("se alguma transferência falhar, NÃO arquiva e avisa", async () => {
    const processos = prepara();
    const onRedistribuir = vi.fn(async (id: string) => { if (id === "3") throw new Error("permission-denied"); });
    const onArquivado = vi.fn();
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("b")} equipe={equipeDoStore()} processos={processos}
        ferias={[]} onRedistribuirProcesso={onRedistribuir} onArquivado={onArquivado} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Transferir e arquivar/ }));
    await waitFor(() => expect(screen.getByText(/ainda NÃO foi arquivado/)).toBeTruthy());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onArquivado).not.toHaveBeenCalled();
    expect(onRedistribuir).toHaveBeenCalledTimes(5);
  });

  it("opção 'Aguardando Distribuição' devolve todos sem responsável", async () => {
    const processos = prepara();
    const onRedistribuir = vi.fn(async () => {});
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("b")} equipe={equipeDoStore()} processos={processos}
        ferias={[]} onRedistribuirProcesso={onRedistribuir} onArquivado={() => {}} />,
    );
    fireEvent.click(screen.getByLabelText(/Não dividir agora/));
    fireEvent.click(screen.getByRole("button", { name: /Transferir e arquivar/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(onRedistribuir.mock.calls.every((c: any[]) => c[1] === "")).toBe(true);
    expect(onRedistribuir).toHaveBeenCalledTimes(5);
  });

  it("sem nenhum destino marcado o botão fica desabilitado", () => {
    const processos = prepara();
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("b")} equipe={equipeDoStore()} processos={processos}
        ferias={[]} onRedistribuirProcesso={async () => {}} onArquivado={() => {}} />,
    );
    const caixas = screen.getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked);
    caixas.forEach((c) => fireEvent.click(c));
    expect((screen.getByRole("button", { name: /Transferir e arquivar/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sem processos ativos, só arquiva (nenhuma transferência)", async () => {
    prepara();
    const onRedistribuir = vi.fn(async () => {});
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("x")} equipe={equipeDoStore()} processos={[]}
        ferias={[]} onRedistribuirProcesso={onRedistribuir} onArquivado={() => {}} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Arquivar$/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(onRedistribuir).not.toHaveBeenCalled();
  });

  it("único chefe da seção não pode ser arquivado", () => {
    mk("c", "Chefão", "DU", { isChefe: true });
    mk("x", "Xavier", "DU");
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("c")} equipe={equipeDoStore()} processos={[]}
        ferias={[]} onRedistribuirProcesso={async () => {}} onArquivado={() => {}} />,
    );
    expect(screen.getByText(/único chefe da seção DU/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /^Arquivar$/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("com outro chefe na seção, o chefe pode ser arquivado", () => {
    mk("c", "Chefão", "DU", { isChefe: true });
    mk("c2", "Chefinho", "DU", { isChefe: true });
    render(
      <ArquivarAssessorDialog open onOpenChange={() => {}} alvo={perfil("c")} equipe={equipeDoStore()} processos={[]}
        ferias={[]} onRedistribuirProcesso={async () => {}} onArquivado={() => {}} />,
    );
    expect((screen.getByRole("button", { name: /^Arquivar$/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("Gestão da Equipe: arquivados", () => {
  const entra = (extra: Partial<React.ComponentProps<typeof GestaoEquipe>> = {}) =>
    render(<GestaoEquipe ehAdminUniversalEfetivo={false} podeGerenciarEquipe processos={[]} ferias={[]}
      onRedistribuirProcesso={async () => {}} onAbrirArquivo={() => {}} {...extra} />);

  beforeEach(() => {
    mk("w", "Waszak", "Chefe AsseApAssJur", { isChefe: true, posto: "TC" });
    mk("m", "Miguel", "Chefe AsseApAssJur", { cargo: "Admin Universal", isAdminUniversal: true, email: "miguelss3@yahoo.com.br" });
    mk("b", "Becker", "DU", { posto: "Ten" });
    mk("o", "Oliveira", "PA", { posto: "Cap", ativo: false, arquivado: true, arquivadoEm: "2026-05-02T12:00:00.000Z", arquivadoPorNome: "TC Waszak", motivoArquivamento: "Transferido" });
    authState.user = { uid: "w", email: "w@x.br", setor: "Chefe AsseApAssJur", nome: "Waszak", posto: "TC" };
  });

  it("arquivado sai da lista principal e aparece na seção Arquivados com motivo", async () => {
    entra();
    await waitFor(() => expect(screen.getByText("b@x.br")).toBeTruthy());
    expect(screen.getByText(/Integrantes Cadastrados \(2\)|Integrantes Cadastrados \(1\)/)).toBeTruthy();
    expect(screen.getByText("Arquivados (1)")).toBeTruthy();
    expect(screen.getByText("Cap Oliveira")).toBeTruthy();
    expect(screen.getByText(/Motivo: Transferido/)).toBeTruthy();
    expect(screen.queryByText("o@x.br")).toBeNull();
  });

  it("botão Arquivar: aparece no assessor; não aparece no dono nem em si mesmo", async () => {
    entra();
    await waitFor(() => expect(screen.getByText("b@x.br")).toBeTruthy());
    expect(screen.getAllByTitle(/Arquivar: guarda o cadastro/)).toHaveLength(1);
  });

  it("sem a função de transferência, nenhum botão Arquivar", async () => {
    entra({ onRedistribuirProcesso: undefined });
    await waitFor(() => expect(screen.getByText("b@x.br")).toBeTruthy());
    expect(screen.queryAllByTitle(/Arquivar: guarda o cadastro/)).toHaveLength(0);
  });

  it("Reativar chama a função do servidor e recarrega", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    entra();
    await waitFor(() => expect(screen.getByText("Cap Oliveira")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Reativar/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, any];
    expect(url).toBe("/api/reativarUsuario");
    expect(JSON.parse(init.body).uid).toBe("o");
  });

  it("Ver arquivo entrega o nome do integrante", async () => {
    const abrir = vi.fn();
    entra({ onAbrirArquivo: abrir });
    await waitFor(() => expect(screen.getByText("Cap Oliveira")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /Ver arquivo/ }));
    expect(abrir).toHaveBeenCalledWith("Cap Oliveira");
  });

  it("quem não gerencia a equipe não vê Arquivar nem Reativar", async () => {
    authState.user = { uid: "b", email: "b@x.br", setor: "DU", nome: "Becker", posto: "Ten" };
    entra({ podeGerenciarEquipe: false });
    await waitFor(() => expect(screen.getByText("Cap Oliveira")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Reativar/ })).toBeNull();
    expect(screen.queryAllByTitle(/Arquivar: guarda o cadastro/)).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Ver arquivo/ })).toBeTruthy();
  });
});

describe("Arquivo da Equipe: consulta", () => {
  const liga = () => {
    (firestoreFake as any).onSnapshot = (_ref: unknown, cb: (s: any) => void) => {
      cb({ docs: equipeDoStore().map(({ id, ...d }) => ({ id, data: () => d })) });
      return () => {};
    };
  };
  const processos = () => [
    proc("1", "Cap Oliveira", { status: "concluido", ativo: false, numero: "Ref. CONCLUIDO-DELE" }),
    proc("2", "Ten Becker", { status: "concluido", ativo: false, participantes: ["Cap Oliveira", "Ten Becker"], numero: "Ref. REPASSADO-CONCLUIDO" }),
    proc("3", "Ten Becker", { participantes: ["Cap Oliveira", "Ten Becker"], numero: "Ref. REPASSADO-ATIVO" }),
    proc("4", "Ten Becker", { numero: "Ref. SO-DO-BECKER" }),
  ];

  beforeEach(() => {
    mk("b", "Becker", "DU", { posto: "Ten" });
    mk("o", "Oliveira", "DU", { posto: "Cap", ativo: false, arquivado: true, arquivadoEm: "2026-05-02T12:00:00.000Z" });
    mk("p", "Paula", "PA", { posto: "Cap" });
    liga();
  });

  it("mostra os arquivados por padrão e monta as colunas do que passou por ele", async () => {
    render(<ArquivoEquipe processos={processos()} ehAdmin setorUsuario="DU" />);
    expect(await screen.findByRole("button", { name: /Cap Oliveira/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ten Becker/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Cap Oliveira/ }));
    const col = (n: string) => within(screen.getByRole("region", { name: new RegExp(n) }));
    expect(col("Concluídos por ele").getByText("Ref. CONCLUIDO-DELE")).toBeTruthy();
    expect(col("Repassados e concluídos").getByText("Ref. REPASSADO-CONCLUIDO")).toBeTruthy();
    expect(col("Repassados em andamento").getByText("Ref. REPASSADO-ATIVO")).toBeTruthy();
    expect(col("Repassados em andamento").getByText(/hoje com Ten Becker/)).toBeTruthy();
    expect(screen.queryByText("Ref. SO-DO-BECKER")).toBeNull();
    expect(screen.getByText(/somente consulta/)).toBeTruthy();
  });

  it("o seletor Ativos/Todos também consulta quem não foi arquivado", async () => {
    render(<ArquivoEquipe processos={processos()} ehAdmin setorUsuario="DU" />);
    await screen.findByRole("button", { name: /Cap Oliveira/ });
    fireEvent.click(screen.getByRole("button", { name: "Ativos" }));
    expect(screen.queryByRole("button", { name: /Cap Oliveira/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ten Becker/ }));
    expect(screen.getByText("Ref. SO-DO-BECKER")).toBeTruthy();
    expect(screen.getByText(/Integrante ativo/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(screen.getByRole("button", { name: /Cap Oliveira/ })).toBeTruthy();
  });

  it("assessor de DU não vê integrantes de PA; chefia vê", async () => {
    const { unmount } = render(<ArquivoEquipe processos={processos()} ehAdmin={false} setorUsuario="DU" />);
    await screen.findByRole("button", { name: /Cap Oliveira/ });
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(screen.queryByRole("button", { name: /Cap Paula/ })).toBeNull();
    unmount();
    render(<ArquivoEquipe processos={processos()} ehAdmin setorUsuario="" />);
    await screen.findByRole("button", { name: /Cap Oliveira/ });
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    expect(screen.getByRole("button", { name: /Cap Paula/ })).toBeTruthy();
  });

  it("busca por nome filtra os integrantes e o filtro de processos filtra os cartões", async () => {
    render(<ArquivoEquipe processos={processos()} ehAdmin setorUsuario="DU" />);
    await screen.findByRole("button", { name: /Cap Oliveira/ });
    fireEvent.click(screen.getByRole("button", { name: "Todos" }));
    fireEvent.change(screen.getByLabelText("Buscar integrante"), { target: { value: "beck" } });
    expect(screen.queryByRole("button", { name: /Cap Oliveira/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ten Becker/ }));
    fireEvent.change(screen.getByLabelText("Filtrar processos"), { target: { value: "REPASSADO-ATIVO" } });
    expect(screen.getByText("Ref. REPASSADO-ATIVO")).toBeTruthy();
    expect(screen.queryByText("Ref. SO-DO-BECKER")).toBeNull();
  });

  it("abrir um processo mostra os detalhes SEM botões de edição", async () => {
    render(<ArquivoEquipe processos={processos()} ehAdmin setorUsuario="DU" />);
    fireEvent.click(await screen.findByRole("button", { name: /Cap Oliveira/ }));
    fireEvent.click(screen.getByText("Ref. CONCLUIDO-DELE"));
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: /Editar/ })).toBeNull();
  });

  it("nomeInicial abre o integrante direto", async () => {
    render(<ArquivoEquipe processos={processos()} ehAdmin setorUsuario="DU" nomeInicial="Cap Oliveira" />);
    expect(await screen.findByText("Ref. CONCLUIDO-DELE")).toBeTruthy();
  });
});
