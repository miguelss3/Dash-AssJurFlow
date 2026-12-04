import { useState } from "react";
import { toast } from "sonner";
import { ArchiveRestore, Loader2 } from "lucide-react";
import { auth } from "@/lib/firebase";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { nomeMilitarUsuario } from "@/lib/userProfiles";

interface Perfil {
  id?: string;
  uid?: string;
  email?: string;
  nome?: string;
  nomeGuerra?: string;
  posto?: string;
}

interface ReativarAssessorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alvo: Perfil;
  /** Recarrega a lista de integrantes; o modal só fecha depois dela resolver. */
  onReativado: () => void | Promise<void>;
}

// V-fix 1.4 — Era um confirm() nativo sem espera garantida pela gravação, com
// o botão esmaecido como único sinal de carregamento. Agora é um modal igual
// aos de Arquivar/Excluir Processo: espera a resposta do servidor e a lista
// recarregada antes de fechar, com spinner e toast de sucesso/erro.
export function ReativarAssessorDialog({ open, onOpenChange, alvo, onReativado }: ReativarAssessorDialogProps) {
  const nome = nomeMilitarUsuario(alvo);
  const [executando, setExecutando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function confirmar() {
    setErro(null);
    setExecutando(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("Sessão expirada. Faça login novamente.");

      const resposta = await fetch("/api/reativarUsuario", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ uid: alvo.uid || alvo.id, email: alvo.email }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok || !corpo.ok) {
        throw new Error(corpo.message || `Erro ${resposta.status} ao reativar.`);
      }

      await onReativado();
      toast.success(`${nome} reativado.`);
      onOpenChange(false);
    } catch (e) {
      console.error("Erro ao reativar assessor:", alvo.uid || alvo.id, e);
      const mensagem = e instanceof Error ? e.message : "Não foi possível reativar.";
      setErro(mensagem);
      toast.error(mensagem);
    } finally {
      setExecutando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => (!executando ? onOpenChange(v) : undefined)}>
      <DialogContent className="max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArchiveRestore className="h-5 w-5" /> Reativar {nome}?
          </DialogTitle>
          <DialogDescription>
            O acesso dele ao sistema volta a funcionar. Os processos que foram repassados continuam com os
            novos assessores.
          </DialogDescription>
        </DialogHeader>

        {executando && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Reativando… não feche esta janela.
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
          <Button type="button" onClick={confirmar} disabled={executando}>
            {executando ? "Reativando..." : "Confirmar reativação"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default ReativarAssessorDialog;
