import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { Archive, Search } from "lucide-react";
import { db } from "@/lib/firebase";
import { Card } from "./ui/card";
import { Input } from "./ui/input";
import { DetalhesModalDU } from "./DetalhesModalDU";
import { DetalhesModalPA } from "./DetalhesModalPA";
import { nomeMilitarUsuario } from "@/lib/userProfiles";
import { ordenarEquipe } from "@/lib/equipe";
import {
  COLUNAS_ARQUIVO,
  colunaDoArquivo,
  ehUsuarioArquivado,
  processosDoArquivado,
  type ColunaArquivo,
} from "@/lib/arquivamento";
import type { AuthUser } from "@/hooks/useAuth";
import type { Processo } from "@/types/processo";

type Modo = "arquivados" | "ativos" | "todos";

interface Integrante extends AuthUser {
  id?: string;
  ativo?: boolean;
  arquivado?: boolean;
  arquivadoEm?: string;
  nomeNoArquivo?: string;
}

interface ArquivoEquipeProps {
  processos: Processo[];
  /** Chefia vê DU e PA; os demais, só a própria seção. */
  ehAdmin: boolean;
  setorUsuario: "DU" | "PA" | "";
  /** Integrante a abrir direto (vindo do botão "Ver arquivo" da Gestão da Equipe). */
  nomeInicial?: string;
}

function normalizar(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function nomeDoArquivo(u: Integrante): string {
  return u.nomeNoArquivo || nomeMilitarUsuario(u);
}

export function ArquivoEquipe({ processos, ehAdmin, setorUsuario, nomeInicial }: ArquivoEquipeProps) {
  const [integrantes, setIntegrantes] = useState<Integrante[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [modo, setModo] = useState<Modo>("arquivados");
  const [buscaPessoa, setBuscaPessoa] = useState("");
  const [buscaProcesso, setBuscaProcesso] = useState("");
  const [selecionado, setSelecionado] = useState<string>(nomeInicial || "");
  const [aberto, setAberto] = useState<Processo | null>(null);

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "usuarios"),
      (snapshot) => {
        const vistos = new Set<string>();
        const lista: Integrante[] = [];
        snapshot.docs.forEach((d) => {
          const dados = { id: d.id, ...d.data() } as Integrante;
          const chave = String(dados.uid || dados.id || "");
          if (vistos.has(chave)) return;
          vistos.add(chave);
          lista.push(dados);
        });
        setIntegrantes(lista);
      },
      () => setErro("Não foi possível carregar a equipe."),
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (nomeInicial) {
      setSelecionado(nomeInicial);
      setModo("todos");
    }
  }, [nomeInicial]);

  const pessoas = useMemo(() => {
    const termo = normalizar(buscaPessoa);
    const base = integrantes.filter((u) => {
      const setor = String(u.setor || "").trim().toUpperCase();
      // Só DU/PA tem processos; a chefia geral e perfis sem seção não entram.
      if (setor !== "DU" && setor !== "PA") return false;
      if (!ehAdmin && setorUsuario && setor !== setorUsuario) return false;
      const arquivado = ehUsuarioArquivado(u);
      // Contas excluídas (não arquivadas) não têm arquivo para consultar.
      if (!arquivado && u.ativo === false) return false;
      if (modo === "arquivados" && !arquivado) return false;
      if (modo === "ativos" && arquivado) return false;
      return !termo || normalizar(nomeDoArquivo(u)).includes(termo) || normalizar(u.nome).includes(termo);
    });
    return ordenarEquipe(base);
  }, [integrantes, buscaPessoa, modo, ehAdmin, setorUsuario]);

  const pessoaAtual = integrantes.find((u) => nomeDoArquivo(u) === selecionado);

  const processosDaPessoa = useMemo(() => {
    if (!selecionado) return [];
    const termo = normalizar(buscaProcesso);
    return processosDoArquivado(processos, selecionado).filter((p) => {
      if (!termo) return true;
      return [p.numero, p.cliente, p.parteContraria, p.tipoAcao, p.descricao, p.responsavel]
        .some((campo) => normalizar(campo).includes(termo));
    });
  }, [processos, selecionado, buscaProcesso]);

  const porColuna = useMemo(() => {
    const mapa: Record<ColunaArquivo, Processo[]> = {
      concluidos: [],
      repassadosConcluidos: [],
      repassadosAtivos: [],
      comEle: [],
    };
    processosDaPessoa.forEach((p) => mapa[colunaDoArquivo(p, selecionado)].push(p));
    return mapa;
  }, [processosDaPessoa, selecionado]);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg border overflow-hidden text-sm" role="group" aria-label="Filtro de integrantes">
            {(
              [
                ["arquivados", "Arquivados"],
                ["ativos", "Ativos"],
                ["todos", "Todos"],
              ] as Array<[Modo, string]>
            ).map(([valor, rotulo]) => (
              <button
                key={valor}
                type="button"
                onClick={() => setModo(valor)}
                aria-pressed={modo === valor}
                className={`px-3 py-1.5 font-semibold ${modo === valor ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground"}`}
              >
                {rotulo}
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={buscaPessoa}
              onChange={(e) => setBuscaPessoa(e.target.value)}
              placeholder="Buscar integrante por nome"
              className="pl-8"
              aria-label="Buscar integrante"
            />
          </div>
        </div>

        {erro && <p className="text-sm text-destructive">{erro}</p>}

        {pessoas.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {modo === "arquivados" ? "Nenhum integrante arquivado ainda." : "Nenhum integrante encontrado."}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {pessoas.map((u) => {
              const nome = nomeDoArquivo(u);
              const ativoNaLista = nome === selecionado;
              return (
                <button
                  key={u.uid || u.id}
                  type="button"
                  onClick={() => setSelecionado(nome)}
                  aria-pressed={ativoNaLista}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                    ativoNaLista ? "border-primary bg-primary/10 text-primary" : "bg-background text-foreground"
                  }`}
                >
                  {ehUsuarioArquivado(u) && <Archive className="h-3 w-3" />}
                  {nome}
                  <span className="text-[10px] text-muted-foreground">{String(u.setor || "").toUpperCase()}</span>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {!selecionado ? (
        <Card className="p-10 text-center border-2 border-dashed">
          <p className="text-sm text-muted-foreground">Escolha um integrante para ver tudo o que passou por ele.</p>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-extrabold text-foreground">{selecionado}</h3>
              <p className="text-xs text-muted-foreground">
                {pessoaAtual && ehUsuarioArquivado(pessoaAtual)
                  ? `Arquivado${pessoaAtual.arquivadoEm ? ` em ${new Date(pessoaAtual.arquivadoEm).toLocaleDateString("pt-BR")}` : ""} · somente consulta`
                  : "Integrante ativo · somente consulta"}
                {` · ${processosDaPessoa.length} processo(s)`}
              </p>
            </div>
            <Input
              value={buscaProcesso}
              onChange={(e) => setBuscaProcesso(e.target.value)}
              placeholder="Filtrar processos (número, parte, assunto)"
              className="max-w-sm"
              aria-label="Filtrar processos"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {COLUNAS_ARQUIVO.map((coluna) => {
              const itens = porColuna[coluna.id];
              return (
                <section key={coluna.id} className="rounded-xl border bg-muted/40 p-3 space-y-2" aria-label={coluna.titulo}>
                  <header>
                    <h4 className="text-xs font-bold uppercase tracking-wide text-foreground">
                      {coluna.titulo} ({itens.length})
                    </h4>
                    <p className="text-[10px] text-muted-foreground">{coluna.descricao}</p>
                  </header>
                  {itens.length === 0 && <p className="text-xs text-muted-foreground py-2">Nenhum.</p>}
                  {itens.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setAberto(p)}
                      className="w-full text-left rounded-lg border bg-background p-3 shadow-sm hover:shadow-md transition-shadow"
                    >
                      <p className="text-sm font-bold text-foreground break-words">{p.numero || "Sem número"}</p>
                      <p className="text-xs text-muted-foreground break-words">{p.cliente}</p>
                      {p.tipoAcao && <p className="text-[11px] text-muted-foreground break-words">{p.tipoAcao}</p>}
                      <p className="mt-1 text-[10px] font-semibold uppercase text-muted-foreground">
                        {String(p.setor || p.tipo || "").toUpperCase()} · {String(p.status || "")}
                      </p>
                      {coluna.id !== "concluidos" && coluna.id !== "comEle" && p.responsavel && (
                        <p className="mt-1 text-[10px] font-semibold text-indigo-700">hoje com {p.responsavel}</p>
                      )}
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        </>
      )}

      {aberto && String(aberto.setor || "").trim().toUpperCase() === "PA" && (
        <DetalhesModalPA open onOpenChange={(v) => !v && setAberto(null)} processo={aberto} somenteLeitura />
      )}
      {aberto && String(aberto.setor || "").trim().toUpperCase() !== "PA" && (
        <DetalhesModalDU open onOpenChange={(v) => !v && setAberto(null)} processo={aberto} somenteLeitura />
      )}
    </div>
  );
}

export default ArquivoEquipe;
