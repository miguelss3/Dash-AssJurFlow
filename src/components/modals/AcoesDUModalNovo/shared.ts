// ---------------------------------------------------------------------------
// Tipos, constantes e utilitários compartilhados pelos sub-componentes do
// fluxo DU (V2.1). Mantém o arquivo principal magro e consistente.
// ---------------------------------------------------------------------------

import { ehDiaUtil, formatarData } from "@/lib/prazo";

// V-fix F20 — Aviso (não bloqueante) quando o prazo escolhido cai num fim de
// semana ou feriado nacional. Antes o sistema aceitava a data sem nenhum
// sinal, mesmo sendo óbvio que ninguém vai responder num domingo.
export const AVISO_PRAZO_NAO_UTIL_CLASS =
  "mt-1.5 text-[11px] font-semibold text-amber-700 flex items-center gap-1";

export const avisoPrazoNaoUtil = (dataISO: string): string | null => {
  if (!dataISO.trim() || ehDiaUtil(dataISO)) return null;
  return "⚠️ Essa data cai num fim de semana ou feriado nacional.";
};

// O prazo de resposta do pedido de subsídios não sobrescreve o prazo fatal
// do processo; quando ele o ultrapassa, a resposta chegaria depois do limite
// final — avisa (sem bloquear) para o assessor/Chefia decidirem.
export const avisoPrazoAposFatal = (prazoResposta: string, prazoFatal?: string): string | null => {
  const resposta = prazoResposta.trim().slice(0, 10);
  const fatal = (prazoFatal || "").trim().slice(0, 10);
  if (!resposta || !fatal || resposta <= fatal) return null;
  return `⚠️ Este prazo ultrapassa o prazo fatal do processo (${formatarData(fatal)}).`;
};

export type SituacaoFluxoDU =
  | "MESA_ASSESSOR"
  | "CHEFIA_DILIGENCIA"
  | "AGUARDANDO_ASSINATURA"
  | "AGUARDANDO_RESPOSTA"
  | "FINALIZADO";

export type AcaoPrincipal = "DILIGENCIA" | "DEFESA";

// chefe = Chefe da AssJur assina diretamente (DIEx Simplificado).
// chem  = CHEM aprova via SPED.
// cmt   = Comandante aprova via SPED.
export type AssinaturaDestino = "chefe" | "chem" | "cmt";

export const LABEL_ASSINATURA_DESTINO: Record<AssinaturaDestino, string> = {
  chefe: "Chefe da AssJur",
  chem: "CHEM",
  cmt: "Comandante",
};

export const LABEL_ACAO: Record<AcaoPrincipal, string> = {
  DILIGENCIA: "Pedido de Subsídios",
  DEFESA: "Resposta Definitiva",
};

export const LABEL_SITUACAO: Record<SituacaoFluxoDU, string> = {
  MESA_ASSESSOR: "Mesa do Assessor",
  CHEFIA_DILIGENCIA: "Mesa do Chefe",
  AGUARDANDO_ASSINATURA: "Aguardando Assinatura no SPED",
  AGUARDANDO_RESPOSTA: "Aguardando Resposta",
  FINALIZADO: "Finalizado",
};

// Identidade visual unificada — "Despacho de Documento".
export const DOC_LABEL_CLASS =
  "block text-[11px] font-bold text-slate-900 uppercase tracking-wide mb-2";

export const DOC_INPUT_CLASS =
  "w-full p-2.5 border border-slate-300 rounded-md outline-none text-sm bg-white focus:border-[#0F172A]";

export const DOC_PRIMARY_BTN_CLASS =
  "w-full bg-[#0F172A] hover:bg-slate-800 text-white font-bold py-3 rounded-md flex items-center justify-center gap-2 disabled:opacity-50";

export const DOC_SECONDARY_BTN_CLASS =
  "w-full rounded-md border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100";

export const DOC_DANGER_BTN_CLASS =
  "w-full border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold py-2 rounded-md transition-colors";

// V2.4 — Wrapper colorido do "Bloco de Documento" segundo o signatário.
// Azul claro = interno (Chefe / DIEx Simplificado). Verde = externo (CHEM/Cmt).
export const docContainerClass = (destino: AssinaturaDestino) =>
  destino === "chefe"
    ? "bg-blue-50 border border-blue-200 rounded-xl p-5 space-y-5 shadow-sm"
    : "bg-emerald-50 border border-emerald-200 rounded-xl p-5 space-y-5 shadow-sm";

// V2.4 — Estilo do checkbox "pill" para tipos de documento externo (DIEx / Ofício).
export const docCheckboxPillClass = (selected: boolean) =>
  `flex items-center justify-center gap-2 p-2.5 border rounded-md text-xs font-bold cursor-pointer transition-colors ${
    selected
      ? "bg-emerald-700 text-white border-emerald-700"
      : "bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-100"
  }`;

// Estilo dos radios em formato "pill de documento".
export const docRadioClass = (selected: boolean) =>
  `flex items-center justify-center gap-2 p-2.5 border rounded-md text-xs font-bold cursor-pointer transition-colors ${
    selected
      ? "bg-[#0F172A] text-white border-[#0F172A]"
      : "bg-white text-[#0F172A] border-slate-300 hover:bg-slate-50"
  }`;

// V-fix F5 — Monta um rótulo legível do(s) documento(s) externo(s)
// (DIEx/Ofício) usado por CHEM/Cmt. Para esse signatário o número não vive
// em `numeroDocumentoDU` (reservado ao DIEx Simplificado assinado pelo
// Chefe) — sem isso, as mensagens do chat saíam com o número em branco.
export const formatarNumeroExterno = (params: {
  incluiDiexExterno: boolean;
  numeroDiexExterno: string;
  incluiOficioExterno: boolean;
  numeroOficioExterno: string;
}): string => {
  const partes: string[] = [];
  if (params.incluiDiexExterno && params.numeroDiexExterno.trim()) {
    partes.push(rotuloDocumento("DIEx", params.numeroDiexExterno));
  }
  if (params.incluiOficioExterno && params.numeroOficioExterno.trim()) {
    partes.push(rotuloDocumento("Ofício", params.numeroOficioExterno));
  }
  return partes.join(" e ");
};

// Prefixa "DIEx nº"/"Ofício nº" sem duplicar quando quem digitou já incluiu o
// prefixo (o exemplo do campo é "DIEx nº 123/2026").
export const rotuloDocumento = (tipo: "DIEx" | "Ofício", numero: string): string => {
  const limpo = numero.trim();
  const jaTemPrefixo = new RegExp(`^${tipo === "Ofício" ? "of[ií]cio" : "diex"}\\b`, "i").test(limpo);
  return jaTemPrefixo ? limpo : `${tipo} nº ${limpo}`;
};

// Mensagem de chat/histórico ao assinar um documento. Quando o documento é o
// de uma reiteração, abre com a ordem dela ("1ª reiteração assinada por …").
export const descricaoAssinatura = (params: {
  numero: string;
  autoridade: string;
  ordemReiteracao?: number | null;
  prazoISO?: string;
}): string => {
  const inicio = params.ordemReiteracao
    ? `${params.ordemReiteracao}ª reiteração assinada por ${params.autoridade}: ${params.numero}`
    : `Documento ${params.numero} assinado por ${params.autoridade}`;
  const fim = params.prazoISO?.trim() ? `Prazo até ${formatarData(params.prazoISO.trim())}.` : "Sem prazo.";
  return `${inicio}. ${fim}`;
};

// Posição da situação na sequência do fluxo DU; o arraste no Kanban só pode
// ir para uma etapa de índice MENOR (retroceder).
export const etapaFluxoDU = (situacao?: string): number => {
  const ordem: Record<SituacaoFluxoDU, number> = {
    MESA_ASSESSOR: 0,
    CHEFIA_DILIGENCIA: 1,
    AGUARDANDO_ASSINATURA: 2,
    AGUARDANDO_RESPOSTA: 3,
    FINALIZADO: 4,
  };
  return ordem[normalizeSituacao(situacao)] ?? 0;
};

// Remove o prefixo repetido que o código antigo gravava quando o usuário já
// digitava "Ofício nº …"/"DIEx nº …" no campo ("Ofício nº Ofício nº 1654…").
export const limparPrefixoDuplicado = (texto: string): string =>
  texto.replace(/\b(?:DIEx|Of[ií]cio)\s*n[º°o.]*\s*(?=(?:DIEx|Of[ií]cio)\b)/gi, "");

// Mapeia QUALQUER estado legado para um dos 4 estados ativos do V2.1.
export const normalizeSituacao = (situacao?: string): SituacaoFluxoDU => {
  switch (situacao) {
    case "MESA_ASSESSOR":
    case "CHEFIA_DILIGENCIA":
    case "AGUARDANDO_ASSINATURA":
    case "AGUARDANDO_RESPOSTA":
      return situacao;
    case "CHEFIA_DEFESA":
    case "aguardando_assinatura_secao":
    case "aguardando_aprovacao_externa":
    case "enviado_admin":
      return "CHEFIA_DILIGENCIA";
    case "AGUARDANDO_CHEM_DILIGENCIA":
    case "AGUARDANDO_CHEM_DEFESA":
    case "aprovado_externo_enviado_chem":
    case "aprovado_externo_aguardando_chem":
      return "AGUARDANDO_ASSINATURA";
    default:
      return "MESA_ASSESSOR";
  }
};
