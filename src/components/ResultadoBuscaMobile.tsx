import { DndContext } from "@dnd-kit/core";
import { CardDU } from "./CardDU";
import { CardPA } from "./CardPA";
import type { Processo } from "@/types/processo";
import type { SiteSettings } from "@/types/siteSettings";

interface Props {
  processos: Processo[];
  termo: string;
  ehAdmin?: boolean;
  siteSettings?: SiteSettings;
  unreadProcessIds?: Set<string>;
  onReadProcess?: (processoId: string) => void;
  mapaCoresAssessores?: Record<string, string>;
}

const ehPA = (p: Processo) => String(p.setor || p.tipo || "").trim().toUpperCase() === "PA";

// Celular: ao buscar, o painel some e ficam só os cartões encontrados,
// separados em DU e PA. Sem arrastar nem ações (cartões enxutos).
export function ResultadoBuscaMobile({
  processos,
  termo,
  ehAdmin,
  siteSettings,
  unreadProcessIds,
  onReadProcess,
  mapaCoresAssessores = {},
}: Props) {
  const duList = processos.filter((p) => !ehPA(p));
  const paList = processos.filter(ehPA);

  const secao = (titulo: string, lista: Processo[], pa: boolean) => {
    if (lista.length === 0) return null;
    const Cartao = pa ? CardPA : CardDU;
    return (
      <section aria-label={`Resultados ${titulo}`} className="space-y-2.5">
        <span
          className={`inline-flex items-center rounded-full px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider border ${
            pa
              ? "bg-[var(--tipo-pa-bg)] text-[var(--tipo-pa)] border-[var(--tipo-pa)]/30"
              : "bg-[var(--tipo-du-bg)] text-[var(--tipo-du)] border-[var(--tipo-du)]/30"
          }`}
        >
          {titulo} ({lista.length})
        </span>
        {lista.map((p) => (
          <Cartao
            key={p.id}
            processo={p}
            ehAdmin={ehAdmin}
            siteSettings={siteSettings}
            showActions={false}
            naoLido={!!unreadProcessIds?.has(p.id)}
            onMarcarComoLido={onReadProcess}
            corDestaque={mapaCoresAssessores[(p.responsavel || "").trim()]}
            compacto
          />
        ))}
      </section>
    );
  };

  return (
    <DndContext sensors={[]}>
      <div className="space-y-5" data-testid="resultado-busca-mobile">
        <p className="text-xs text-muted-foreground">
          {processos.length === 0
            ? `Nenhum processo encontrado para “${termo.trim()}”.`
            : `${processos.length} processo(s) encontrado(s) para “${termo.trim()}”.`}
        </p>
        {secao("DU", duList, false)}
        {secao("PA", paList, true)}
      </div>
    </DndContext>
  );
}
