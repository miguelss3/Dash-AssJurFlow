import { useState } from "react";
import { Wand2 } from "lucide-react";
import { collection, doc, getDoc, getDocs, limit, query, setDoc, Timestamp, where } from "firebase/firestore";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/firebase";
import { useAuth } from "@/hooks/useAuth";
import { registrarErro } from "@/lib/errorLog";
import { gerarReferenciaDisponivel } from "@/lib/referencia";

interface Props {
  setor: "DU" | "PA";
  onGerar: (referencia: string) => void;
  disabled?: boolean;
  // Número que já está no campo: se houver, pede confirmação antes de
  // substituí-lo (e de "queimar" uma referência nova).
  valorAtual?: string;
}

const codigoDoErro = (erro: unknown) => (erro as { code?: string } | null)?.code;

// Gera "Ref. AAAA.DD.MM.NNNN" para processos sem número oficial. A referência
// é ÚNICA em todo o sistema (DU e PA): cada número gerado é reservado na
// coleção `referencias` (doc com o próprio número como ID, que as regras do
// Firestore só deixam criar uma vez e nunca alterar/apagar) — então dois
// usuários, de setores diferentes ou não, nunca recebem o mesmo número.
// Um número reservado e não usado fica "queimado": nunca é reaproveitado.
export function BotaoGerarReferencia({ setor, onGerar, disabled, valorAtual }: Props) {
  const { user } = useAuth();
  const [gerando, setGerando] = useState(false);

  const gerar = async () => {
    if (
      valorAtual?.trim()
      && !window.confirm(`Substituir o número atual (${valorAtual.trim()}) por uma nova referência gerada pelo sistema?`)
    ) {
      return;
    }
    setGerando(true);
    let registroGlobalIndisponivel = false;

    // true = indisponível (já existe). Se não existe, reserva na hora.
    const indisponivel = async (referencia: string): Promise<boolean> => {
      // 1) Já usada como número de algum processo deste setor?
      try {
        const snap = await getDocs(
          query(
            collection(db, "processos"),
            where("setor", "==", setor),
            where("numeroProcesso", "==", referencia),
            limit(1),
          ),
        );
        if (!snap.empty) return true;
      } catch {
        /* sem permissão de leitura de todo o setor — o registro global cobre */
      }

      // 2) Registro global (vale para os dois setores).
      const ref = doc(db, "referencias", referencia);
      try {
        if ((await getDoc(ref)).exists()) return true;
      } catch (erro) {
        if (codigoDoErro(erro) === "permission-denied") {
          registroGlobalIndisponivel = true;
          return false;
        }
        throw erro;
      }
      try {
        await setDoc(ref, { setor, criadoEm: Timestamp.now(), criadoPorUid: user?.uid || "" });
        return false;
      } catch (erro) {
        // Criada por outra pessoa no mesmo instante: a regra recusa o 2º create.
        if (codigoDoErro(erro) === "permission-denied") return true;
        throw erro;
      }
    };

    try {
      const referencia = await gerarReferenciaDisponivel(indisponivel);
      if (!referencia) {
        toast.error("Não foi possível gerar uma referência livre. Tente novamente.");
        return;
      }
      onGerar(referencia);
      if (registroGlobalIndisponivel) {
        toast.warning(
          "Referência gerada, mas o registro global ainda não está ativo (regras do Firestore sem atualização): a unicidade entre DU e PA não está garantida.",
        );
      } else {
        toast.success(`Referência gerada: ${referencia}`);
      }
    } catch (error) {
      registrarErro("BotaoGerarReferencia.gerar", error, { setor });
      toast.error("Não foi possível gerar a referência.");
    } finally {
      setGerando(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 px-2 text-[11px]"
      onClick={() => void gerar()}
      disabled={disabled || gerando}
      title="Gera um número interno único (Ref. ano.dia.mês.nº) para processos sem número oficial"
    >
      <Wand2 className="w-3 h-3 mr-1" /> {gerando ? "Gerando..." : "Gerar nº de referência"}
    </Button>
  );
}
