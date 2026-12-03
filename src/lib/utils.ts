import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { LABEL_SITUACAO_CONSELHO } from "@/types/processo";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// V2.10 — Tradução do estado do motor de fluxo DU para o rótulo da coluna
// correspondente no Kanban. Usado por badges em cards e modais de detalhes.
const BADGE_SITUACAO_DU: Record<string, string> = {
  MESA_ASSESSOR: "Mesa do Assessor",
  CHEFIA_DILIGENCIA: "Mesa do Chefe",
  AGUARDANDO_ASSINATURA: "Aguardando Assinatura",
  AGUARDANDO_RESPOSTA: "Aguardando Resposta",
};

export function getBadgeSituacaoDU(situacaoFluxo?: string | null): string {
  if (!situacaoFluxo) return "Na Chefia";
  const direto = BADGE_SITUACAO_DU[situacaoFluxo];
  if (direto) return direto;
  const limpo = situacaoFluxo.replace(/_/g, " ").toLowerCase().trim();
  if (!limpo) return "Na Chefia";
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

export function getBadgeSituacaoDUContextual(params: {
  situacaoFluxo?: string | null;
  status?: string | null;
  responsavel?: string | null;
}): string {
  const situacaoSubsidioNorm = String(params.situacaoFluxo || "").trim().toUpperCase();
  const statusNormalizado = String(params.status || "").trim().toLowerCase();
  const responsavelAtribuido = String(params.responsavel || "").trim().length > 0;

  const statusAguardandoDistribuicao =
    statusNormalizado.includes("aguardando distribuicao")
    || statusNormalizado.includes("aguardando distribuição");

  const chefiaSemResponsavel =
    (situacaoSubsidioNorm === "CHEFIA_DILIGENCIA" || situacaoSubsidioNorm === "CHEFIA_DEFESA")
    && !responsavelAtribuido;

  if (statusAguardandoDistribuicao || chefiaSemResponsavel) return "Aguardando Distribuição";
  if (situacaoSubsidioNorm === "AGUARDANDO_ASSINATURA") return "Aguardando Assinatura";
  if (situacaoSubsidioNorm === "AGUARDANDO_ASSINATURA_SECAO") return "Assinatura do Chefe de Seção";
  if (situacaoSubsidioNorm === "AGUARDANDO_APROVACAO_EXTERNA") return "Envio para aprovação do CHEM";
  if (situacaoSubsidioNorm === "AGUARDANDO_CHEM_DILIGENCIA") return "Aguardando Assinatura do CHEM";
  if (situacaoSubsidioNorm === "AGUARDANDO_CHEM_DEFESA") return "Aguardando Assinatura do CHEM";
  if (situacaoSubsidioNorm === "AGUARDANDO_RESPOSTA") return "Aguardando Resposta";
  if (situacaoSubsidioNorm === "APTO_FINALIZAR") return "Liberado para Finalização";
  if (statusNormalizado.includes("aguardando conferencia da chefia")) return "Conferência do Chefe/Admin";
  if (situacaoSubsidioNorm === "APROVADO_EXTERNO_ENVIADO_CHEM" || statusNormalizado.includes("aguardando assinatura do chem")) return "Aguardando Assinatura do CHEM";
  if (situacaoSubsidioNorm === "RESPOSTA_ASSINADA_CHEM") return "Liberado para Finalização";
  // Estados de Chefia vêm ANTES do "tem responsável": o assessor continua
  // atribuído enquanto o card está na Mesa do Chefe, e o kanban o mostra lá —
  // o badge não pode dizer "Mesa do Assessor".
  if (
    situacaoSubsidioNorm === "CHEFIA_DILIGENCIA"
    || situacaoSubsidioNorm === "CHEFIA_DEFESA"
    || situacaoSubsidioNorm === "ENVIADO_ADMIN"
  ) {
    return "Mesa do Chefe";
  }
  if (responsavelAtribuido) return "Mesa do Assessor";
  if (!situacaoSubsidioNorm) return "Aguardando Distribuição";

  return getBadgeSituacaoDU(params.situacaoFluxo);
}

// Estados do Conselho usam o mesmo rótulo do modal de ações; sem eles aqui,
// o badge caía no fallback e mostrava o código cru ("Envio ath").
const BADGE_SITUACAO_PA: Record<string, string> = {
  ...LABEL_SITUACAO_CONSELHO,
  FAZENDO_PORTARIA: "Fazendo Portaria",
  ASSINANDO_PORTARIA: "Aguardando Assinatura da Portaria",
  AGUARDANDO_ENTREGA: "Aguardando Entrega ao Encarregado",
  AGUARDANDO_PRAZO: "Aguardando Entrega ao Encarregado",
  COM_ENCARREGADO: "Com o Encarregado",
  FAZENDO_SOLUCAO: "Fazendo Solução/Parecer",
  ASSINANDO_SOLUCAO: "Aguardando Assinatura da Solução",
  AGUARDANDO_MPM: "Aguardando Manifestação do MPM",
  COM_CONSELHO: "Com o Conselho",
  NA_CHEFIA: "Na Chefia",
  MESA_ASSESSOR: "Mesa do Assessor",
  FINALIZADO: "Finalizado",
};

const normalizarSituacao = (valor?: string | null): string => {
  return String(valor || "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
};

export function getBadgeSituacaoPA(params: {
  situacaoFluxoPA?: string | null;
  situacaoFluxoConselho?: string | null;
  situacaoFluxoIP?: string | null;
  situacaoFluxoLegado?: string | null;
  status?: string | null;
}): string {
  const sitPA = normalizarSituacao(params.situacaoFluxoPA);
  const sitConselho = normalizarSituacao(params.situacaoFluxoConselho);
  const sitIP = normalizarSituacao(params.situacaoFluxoIP);
  const sitLegado = normalizarSituacao(params.situacaoFluxoLegado);
  const st = String(params.status || "").trim();

  const efetiva = sitPA || sitConselho || sitIP || sitLegado;
  if (efetiva && BADGE_SITUACAO_PA[efetiva]) return BADGE_SITUACAO_PA[efetiva];
  if (efetiva) {
    const limpo = efetiva.replace(/_/g, " ").toLowerCase();
    return limpo.charAt(0).toUpperCase() + limpo.slice(1);
  }
  return st || "Sem situacao";
}
