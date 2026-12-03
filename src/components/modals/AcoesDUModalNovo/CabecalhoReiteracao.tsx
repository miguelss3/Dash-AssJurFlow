import { RefreshCw } from "lucide-react";
import { dataCivilAtual, formatarData } from "@/lib/prazo";
import { rotuloReiteracao } from "@/lib/reiteracoes";

export interface ReiteracaoEmCurso {
  ordem: number;
  ultimoEnvio: { numero: string; prazo?: string } | null;
}

// Cabeçalho da Chefia/SPED quando a rodada em curso é uma reiteração: mostra
// qual é e o que foi enviado antes. Os campos de número ficam vazios — o
// documento desta reiteração é novo.
export function CabecalhoReiteracao({ reiteracao }: { reiteracao?: ReiteracaoEmCurso | null }) {
  if (!reiteracao) return null;
  const { ordem, ultimoEnvio } = reiteracao;
  const prazo = ultimoEnvio?.prazo?.slice(0, 10);
  const vencido = Boolean(prazo && prazo < dataCivilAtual());

  return (
    <div className="flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-[12px] text-indigo-900">
      <RefreshCw className="w-4 h-4 mt-0.5 shrink-0" />
      <p>
        <strong className="capitalize">{rotuloReiteracao(ordem)}</strong>
        {ultimoEnvio && (
          <>
            {" — "}último envio: <strong>{ultimoEnvio.numero}</strong>
            {prazo && `, prazo ${vencido ? "vencido em" : "até"} ${formatarData(prazo)}`}
          </>
        )}
      </p>
    </div>
  );
}
