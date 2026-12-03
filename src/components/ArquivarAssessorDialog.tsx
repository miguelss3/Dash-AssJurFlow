import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Archive, AlertTriangle, Loader2 } from "lucide-react";
import { auth } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { nomeMilitarUsuario } from "@/lib/userProfiles";
import {
  destinosElegiveis,
  distribuirEntreDestinos,
  processosAtivosDoAssessor,
  ehUsuarioArquivado,
  type PerfilEquipe,
} from "@/lib/arquivamento";
import type { Processo } from "@/types/processo";
import type { FeriasMilitar } from "@/hooks/useFeriasMilitares";

type Perfil = PerfilEquipe & { email?: string; posto?: string };

interface ArquivarAssessorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alvo: Perfil;
  equipe: Perfil[];
  processos: Processo[];
  ferias: FeriasMilitar[];
  onRedistribuirProcesso: (
    processoId: string,
    novoResponsavel: string,
    opcoes?: { mensagemHistorico?: string; silencioso?: boolean },
  ) => Promise<void>;
  onArquivado: () => void;
}

function dataCivilHoje(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function ArquivarAssessorDialog({
  open,
  onOpenChange,
  alvo,
  equipe,
  processos,
  ferias,
  onRedistribuirProcesso,
  onArquivado,
}: ArquivarAssessorDialogProps) {
  const nomeAlvo = nomeMilitarUsuario(alvo);
  const hoje = dataCivilHoje();

  const nomesEmFerias = useMemo(
    () =>
      new Set(
        ferias.filter((f) => f.dataInicio <= hoje && hoje < f.dataRetorno).map((f) => f.nomeMilitar),
      ),
    [ferias, hoje],
  );

  const ativosDele = useMemo(() => processosAtivosDoAssessor(processos, nomeAlvo), [processos, nomeAlvo]);

  const destinos = useMemo(
    () => destinosElegiveis(equipe, alvo, nomesEmFerias, (u) => nomeMilitarUsuario(u)),
    [equipe, alvo, nomesEmFerias],
  );

  const [escolhidos, setEscolhidos] = useState<Record<string, boolean>>({});
  const [deixarAguardando, setDeixarAguardando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [executando, setExecutando] = useState(false);
  const [progresso, setProgresso] = useState({ feitos: 0, total: 0 });
  const [erro, setErro] = useState<string | null>(null);

  // Por padrão todos os elegíveis da seção entram na divisão.
  const selecionado = (u: Perfil) => escolhidos[u.uid || u.id || ""] ?? true;
  const destinosEscolhidos = destinos.filter(selecionado);

  const cargaDe = (nome: string) => processosAtivosDoAssessor(processos, nome).length;

  const chaveDestinos = destinosEscolhidos.map((u) => u.uid || u.id).join(",");
  const atribuicoes = useMemo(
    () =>
      deixarAguardando
        ? []
        : distribuirEntreDestinos(
            ativosDele.map((p) => p.id),
            destinosEscolhidos.map((u) => ({ nome: nomeMilitarUsuario(u), cargaAtual: cargaDe(nomeMilitarUsuario(u)) })),
          ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ativosDele, chaveDestinos, deixarAguardando, processos],
  );

  const previa = useMemo(() => {
    const contagem = new Map<string, number>();
    atribuicoes.forEach((a) => contagem.set(a.destino, (contagem.get(a.destino) || 0) + 1));
    return contagem;
  }, [atribuicoes]);

  // Quem sai sendo chefe de setor deixaria a seção sem chefia.
  const ehChefeDeSetor = alvo.isChefe === true && (alvo.setor === "DU" || alvo.setor === "PA");
  const haOutroChefeNoSetor = equipe.some(
    (u) =>
      u.isChefe === true
      && u.setor === alvo.setor
      && (u.uid || u.id) !== (alvo.uid || alvo.id)
      && u.ativo !== false
      && !ehUsuarioArquivado(u),
  );
  const bloqueadoPorChefia = ehChefeDeSetor && !haOutroChefeNoSetor;

  const semDestino = ativosDele.length > 0 && !deixarAguardando && destinosEscolhidos.length === 0;
  const podeConfirmar = !executando && !bloqueadoPorChefia && !semDestino;

  async function confirmar() {
    if (!podeConfirmar) return;
    setErro(null);
    setExecutando(true);

    const lista = deixarAguardando
      ? ativosDele.map((p) => ({ processoId: p.id, destino: "" }))
      : atribuicoes;
    setProgresso({ feitos: 0, total: lista.length });

    try {
      let falhas = 0;
      for (let i = 0; i < lista.length; i++) {
        const { processoId, destino } = lista[i];
        try {
          await onRedistribuirProcesso(processoId, destino, {
            silencioso: true,
            mensagemHistorico: destino
              ? `Processo transferido de ${nomeAlvo} para ${destino} (arquivamento de assessor)`
              : `Processo retornado para Aguardando Distribuição (arquivamento de ${nomeAlvo})`,
          });
        } catch (e) {
          console.error("Falha ao transferir processo no arquivamento:", processoId, e);
          falhas += 1;
        }
        setProgresso({ feitos: i + 1, total: lista.length });
      }

      if (falhas > 0) {
        setErro(
          `${falhas} processo(s) não puderam ser transferidos, então ${nomeAlvo} ainda NÃO foi arquivado. Os que já mudaram de mãos continuam com os novos assessores; tente novamente para concluir.`,
        );
        return;
      }

      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("Sessão expirada. Faça login novamente.");

      const resposta = await fetch("/api/arquivarUsuario", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ uid: alvo.uid || alvo.id, email: alvo.email, motivo }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok || !corpo.ok) {
        throw new Error(corpo.message || `Erro ${resposta.status} ao arquivar.`);
      }

      toast.success(`${nomeAlvo} arquivado. ${lista.length} processo(s) transferido(s).`);
      onArquivado();
      onOpenChange(false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível arquivar o integrante.");
    } finally {
      setExecutando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (!executando ? onOpenChange(v) : undefined)}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Archive className="h-5 w-5" /> Arquivar {nomeAlvo}
          </DialogTitle>
          <DialogDescription>
            O cadastro e tudo o que ele fez ficam guardados no Arquivo da Equipe. O acesso dele ao sistema é encerrado e os processos ativos passam para outros assessores da mesma seção.
          </DialogDescription>
        </DialogHeader>

        {bloqueadoPorChefia && (
          <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <p>
              {nomeAlvo} é o único chefe da seção {alvo.setor}. Designe outro chefe (Editar → “É Chefe? Sim”) antes de arquivá-lo.
            </p>
          </div>
        )}

        <section className="space-y-2">
          <h4 className="text-sm font-bold">
            Processos ativos com {nomeAlvo}: {ativosDele.length}
          </h4>

          {ativosDele.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum processo ativo para transferir.</p>
          ) : (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={deixarAguardando}
                  onChange={(e) => setDeixarAguardando(e.target.checked)}
                  disabled={executando}
                />
                Não dividir agora: devolver todos para “Aguardando Distribuição”
              </label>

              {!deixarAguardando && (
                <div className="rounded-lg border divide-y">
                  <p className="p-2 text-xs text-muted-foreground">
                    Escolha quem recebe. Os processos são divididos de forma equilibrada, sempre entregando ao assessor com menos processos no momento. Quem está de férias não aparece.
                  </p>
                  {destinos.length === 0 && (
                    <p className="p-3 text-sm text-destructive">
                      Não há outro assessor disponível na seção {alvo.setor}. Use a opção de “Aguardando Distribuição”.
                    </p>
                  )}
                  {destinos.map((u) => {
                    const nome = nomeMilitarUsuario(u);
                    const id = u.uid || u.id || nome;
                    return (
                      <label key={id} className="flex items-center justify-between gap-3 p-2 text-sm">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selecionado(u)}
                            onChange={(e) => setEscolhidos((atual) => ({ ...atual, [id]: e.target.checked }))}
                            disabled={executando}
                          />
                          {nome}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          hoje {cargaDe(nome)}
                          {selecionado(u) && previa.get(nome) ? ` → receberá ${previa.get(nome)}` : ""}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>

        <section className="space-y-1">
          <label className="text-[11px] font-bold uppercase text-muted-foreground" htmlFor="motivo-arquivamento">
            Motivo (opcional)
          </label>
          <textarea
            id="motivo-arquivamento"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value.slice(0, 300))}
            disabled={executando}
            rows={2}
            placeholder="Ex.: transferido para outra organização militar"
            className="w-full rounded-xl border border-input bg-background p-2.5 text-sm outline-none"
          />
        </section>

        {executando && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Transferindo {progresso.feitos} de {progresso.total}… não feche esta janela.
          </p>
        )}
        {erro && <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{erro}</p>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={executando}>
            Cancelar
          </Button>
          <Button type="button" onClick={confirmar} disabled={!podeConfirmar}>
            {ativosDele.length > 0 ? "Transferir e arquivar" : "Arquivar"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default ArquivarAssessorDialog;
