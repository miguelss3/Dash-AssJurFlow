import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Trash2, AlertTriangle, Archive } from "lucide-react";
import { doc, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { nomeMilitarUsuario } from "@/lib/userProfiles";
import { processosAtivosDoAssessor, ehProcessoEncerrado, type PerfilEquipe } from "@/lib/arquivamento";
import type { Processo } from "@/types/processo";

type Perfil = PerfilEquipe & { email?: string; posto?: string };

interface ExcluirAssessorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alvo: Perfil;
  processos: Processo[];
  onExcluido: () => void | Promise<void>;
  /** Fecha este modal e abre o de Arquivar no lugar. */
  onArquivarEmVezDeExcluir: () => void;
}

// V-fix 1.5 — Era um confirm() nativo sem avisar quantos processos (ativos ou
// finalizados) estavam ligados ao integrante. Agora mostra as contagens e,
// havendo processo ativo, bloqueia a exclusão e oferece Arquivar no lugar
// (que já exige transferir/deixar em Aguardando Distribuição antes).
export function ExcluirAssessorDialog({
  open,
  onOpenChange,
  alvo,
  processos,
  onExcluido,
  onArquivarEmVezDeExcluir,
}: ExcluirAssessorDialogProps) {
  const nome = nomeMilitarUsuario(alvo);
  const [executando, setExecutando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const ativosDele = useMemo(() => processosAtivosDoAssessor(processos, nome), [processos, nome]);
  const finalizadosDele = useMemo(
    () =>
      processos.filter(
        (p) => String(p.responsavel || "").trim() === nome && ehProcessoEncerrado(p),
      ),
    [processos, nome],
  );
  const temAtivos = ativosDele.length > 0;

  async function confirmar() {
    if (temAtivos || executando) return;
    setErro(null);
    setExecutando(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("unauthenticated");

      const uid = String(alvo.uid || alvo.id || "").trim();
      const resposta = await fetch("/api/deleteUserAccount", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ uid: uid || undefined, email: alvo.email || undefined }),
      });

      if (!resposta.ok) {
        const corpoErro = await resposta.json().catch(() => ({}));
        console.error("deleteUserAccount error:", resposta.status, corpoErro);
        throw new Error(corpoErro.message || `Erro ${resposta.status} ao remover.`);
      }

      await onExcluido();
      toast.success(`${nome} removido.`);
      onOpenChange(false);
    } catch (e) {
      console.error("Erro ao excluir assessor:", alvo.uid || alvo.id, e);
      // Mesma rede de segurança que já existia: se a função de exclusão não
      // responder, desativa o perfil localmente em vez de deixar o
      // integrante "pela metade" (com acesso, mas sem feedback de erro).
      try {
        const id = String(alvo.id || alvo.uid || "");
        if (!id) throw e;
        await updateDoc(doc(db, "usuarios", id), {
          ativo: false,
          excluidoEm: new Date().toISOString(),
          excluidoPorUid: auth.currentUser?.uid || null,
        });
        await onExcluido();
        toast.warning(`${nome} foi desativado.`);
        onOpenChange(false);
      } catch (e2) {
        console.error("Erro ao desativar assessor (fallback):", alvo.uid || alvo.id, e2);
        const mensagem = e instanceof Error ? e.message : "Erro ao remover usuário.";
        setErro(mensagem);
        toast.error(mensagem);
      }
    } finally {
      setExecutando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (!executando ? onOpenChange(v) : undefined)}>
      <DialogContent className="max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <Trash2 className="h-5 w-5" /> Excluir {nome}?
          </DialogTitle>
          <DialogDescription>
            Remove o cadastro e o acesso dele ao sistema. Esta ação não pode ser desfeita pela interface.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border p-3 text-sm space-y-1">
          <p>
            <strong>{ativosDele.length}</strong> processo(s) ativo(s) com {nome}.
          </p>
          <p>
            <strong>{finalizadosDele.length}</strong> processo(s) finalizado(s) no histórico dele.
          </p>
        </div>

        {temAtivos ? (
          <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <p>
              Há processo(s) ativo(s) com {nome}. Excluir agora os deixaria sem ninguém que os acesse — transfira-os
              ou arquive o integrante primeiro (o arquivamento já exige transferir ou deixar em "Aguardando
              Distribuição").
            </p>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Sem processos ativos. Os finalizados continuam no Arquivo da Equipe mesmo após a exclusão.
          </p>
        )}

        {erro && (
          <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            {erro}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={executando}>
            Cancelar
          </Button>
          {temAtivos ? (
            <Button type="button" onClick={onArquivarEmVezDeExcluir}>
              <Archive className="h-4 w-4 mr-1" /> Arquivar em vez de excluir
            </Button>
          ) : (
            <Button type="button" variant="destructive" onClick={confirmar} disabled={executando}>
              {executando ? "Excluindo..." : "Confirmar exclusão"}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default ExcluirAssessorDialog;
