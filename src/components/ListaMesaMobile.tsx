import { useState, type ReactNode } from "react";
import { ChevronRight, Lock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatarData } from "@/lib/prazo";

export interface ContagemLinha {
  rotulo: string;
  valor: number;
  /** Destaca em vermelho quando há itens (ex.: Vencidos). */
  alerta?: boolean;
}

export interface LinhaMesaMobile {
  chave: string;
  nome: string;
  tipo: "DU" | "PA";
  contagens: ContagemLinha[];
  naoLidos?: number;
  cor?: string;
  emFeriasAte?: string;
  /** Conteúdo da janela aberta ao tocar: o mesmo grupo da coluna, sem arrastar. */
  conteudo: ReactNode;
}

export interface SecaoMesaMobile {
  titulo?: string;
  linhas: LinhaMesaMobile[];
}

interface Props {
  secoes: SecaoMesaMobile[];
}

// Versão de celular da mesa: uma linha por assessor/etapa. Tocar na linha
// abre a janela com as abas (No prazo, Vencidos, Concluídos) e os cartões.
export function ListaMesaMobile({ secoes }: Props) {
  const [abertaChave, setAbertaChave] = useState<string | null>(null);
  // Procura a linha a cada render para a janela acompanhar as atualizações em tempo real.
  const aberta = secoes.flatMap((s) => s.linhas).find((l) => l.chave === abertaChave) || null;
  const setAberta = (linha: LinhaMesaMobile | null) => setAbertaChave(linha ? linha.chave : null);

  return (
    <div className="space-y-4" data-testid="lista-mesa-mobile">
      {secoes
        .filter((s) => s.linhas.length > 0)
        .map((secao, i) => (
          <div key={secao.titulo || i} className="space-y-2">
            {secao.titulo && (
              <h4 className="px-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {secao.titulo}
              </h4>
            )}
            <ul className="space-y-2">
              {secao.linhas.map((linha) => (
                <li key={linha.chave}>
                  <button
                    type="button"
                    onClick={() => setAberta(linha)}
                    aria-label={`Abrir ${linha.nome}`}
                    style={linha.cor ? { borderLeftColor: linha.cor, borderLeftWidth: 4 } : undefined}
                    className={`flex w-full items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-left shadow-sm active:bg-muted ${
                      linha.emFeriasAte ? "border-amber-400 bg-amber-50/40" : "border-border"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm font-bold text-foreground">
                        <span className="break-words">{linha.nome}</span>
                        {!!linha.naoLidos && (
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">
                            {linha.naoLidos}
                          </span>
                        )}
                      </p>
                      {linha.emFeriasAte && (
                        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                          <Lock className="h-3 w-3" /> Em férias até {formatarData(linha.emFeriasAte)}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {linha.contagens.map((c) => (
                          <span
                            key={c.rotulo}
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                              c.alerta && c.valor > 0
                                ? "border-red-300 bg-red-50 text-red-700"
                                : "border-border bg-muted text-muted-foreground"
                            }`}
                          >
                            {c.rotulo} {c.valor}
                          </span>
                        ))}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}

      <Dialog open={!!aberta} onOpenChange={(v) => !v && setAberta(null)}>
        <DialogContent
          // Janela em tela cheia: não há "fora" para tocar. Fechar só pelo X, e
          // nunca por toques em barras de rolagem ou em avisos que ficam por cima.
          onInteractOutside={(e) => e.preventDefault()}
          className="block top-0 left-0 h-[100dvh] max-h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto overscroll-contain rounded-none border-0 p-3 pt-10 sm:rounded-none"
        >
          <DialogTitle className="sr-only">{aberta?.nome}</DialogTitle>
          <DialogDescription className="sr-only">Processos de {aberta?.nome}. Somente consulta e ações do cartão; sem arrastar.</DialogDescription>
          {aberta?.conteudo}
        </DialogContent>
      </Dialog>
    </div>
  );
}
