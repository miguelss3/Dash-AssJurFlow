import { useEffect, useState } from "react";
import { Monitor, Smartphone } from "lucide-react";

export type ModoVisao = "web" | "celular";

const CHAVE = "assjur:visao-celular";

// A moldura carrega o próprio site dentro de um iframe; dentro dele não deve
// aparecer o seletor nem outra moldura.
export function estaEmMoldura(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function lerModoVisao(): ModoVisao {
  try {
    return localStorage.getItem(CHAVE) === "celular" ? "celular" : "web";
  } catch {
    return "web";
  }
}

export function useModoVisao(): [ModoVisao, (modo: ModoVisao) => void] {
  const [modo, setModo] = useState<ModoVisao>(lerModoVisao);
  useEffect(() => {
    try {
      localStorage.setItem(CHAVE, modo);
    } catch {
      /* navegação privada: a escolha só vale nesta sessão */
    }
  }, [modo]);
  return [modo, setModo];
}

interface SeletorVisaoProps {
  modo: ModoVisao;
  onChange: (modo: ModoVisao) => void;
}

export function SeletorVisao({ modo, onChange }: SeletorVisaoProps) {
  const opcoes: Array<{ valor: ModoVisao; rotulo: string; Icone: typeof Monitor }> = [
    { valor: "web", rotulo: "Web", Icone: Monitor },
    { valor: "celular", rotulo: "Celular", Icone: Smartphone },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Visualização do site"
      className="inline-flex items-center rounded-xl border border-border bg-background p-0.5 text-xs font-semibold"
    >
      {opcoes.map(({ valor, rotulo, Icone }) => {
        const ativo = modo === valor;
        return (
          <button
            key={valor}
            type="button"
            role="radio"
            aria-checked={ativo}
            onClick={() => onChange(valor)}
            className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 transition-colors ${
              ativo ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icone className="h-3.5 w-3.5" />
            {rotulo}
          </button>
        );
      })}
    </div>
  );
}

interface VisaoCelularProps {
  onChange: (modo: ModoVisao) => void;
}

// Tela cheia só para o Admin: o mesmo site, numa janela com o tamanho de um
// celular, para os estilos responsivos reagirem como no aparelho.
export function VisaoCelular({ onChange }: VisaoCelularProps) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-200">
      <div className="flex items-center justify-between gap-3 border-b border-border bg-background px-4 py-2">
        <p className="text-xs text-muted-foreground">
          Visualização de celular (390 × 844) — só o administrador vê isto.
        </p>
        <SeletorVisao modo="celular" onChange={onChange} />
      </div>
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="rounded-[2.5rem] border-[10px] border-slate-900 bg-slate-900 shadow-2xl">
          <iframe
            title="Site em visualização de celular"
            src="/"
            className="block rounded-[1.9rem] bg-white"
            style={{ width: 390, height: "min(844px, calc(100vh - 120px))" }}
          />
        </div>
      </div>
    </div>
  );
}
