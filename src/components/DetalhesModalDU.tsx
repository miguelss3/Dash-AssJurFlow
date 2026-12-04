import DOMPurify from "dompurify";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Processo } from "@/types/processo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Calendar,
  User,
  Mail,
  Building2,
  Clock,
  AlertCircle,
  CheckCircle2,
  Pencil,
  Save,
  X,
  Plus,
  ArrowUpRight,
  ArrowDownLeft,
  type LucideIcon,
} from "lucide-react";
import { formatarData, diasRestantes, calcularPrazoInternoDU, montarPatchPrazoFatalDU, prazoInternoEhDoFluxo } from "@/lib/prazo";
import { avisoPrazoAposFatal, LABEL_ASSINATURA_DESTINO, limparPrefixoDuplicado } from "@/components/modals/AcoesDUModalNovo/shared";
import { contarReiteracoes, listaReiteracoes, reconstruirReiteracoes, rotuloReiteracao } from "@/lib/reiteracoes";
import { getBadgeSituacaoDUContextual } from "@/lib/utils";
import { Separator } from "@/components/ui/separator";
import { useEffect, useState } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { registrarErro } from "@/lib/errorLog";
import { toast } from "sonner";

interface DetalhesModalDUProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  processo: Processo | null;
  /** Consulta do arquivo: esconde todos os botões de edição. */
  somenteLeitura?: boolean;
}

// Extrai a data civil (YYYY-MM-DD) de um valor salvo, seja ele já uma data
// "pura" (sem hora) ou um timestamp ISO completo. Nunca interpreta uma data
// sem fuso como UTC — isso é o que causava o dia/hora errados na tela (ex.:
// "2026-07-02" virando "01/07/2026, 20:00" ao passar por new Date()).
function dataSomente(valor?: string | null): string {
  if (!valor) return "";
  const soData = valor.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (soData) return valor;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return valor.length >= 10 ? valor.slice(0, 10) : "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Data civil de hoje (fuso local), no formato YYYY-MM-DD.
function dataCivilAtual(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Mapeia o histórico do Firestore (strings legadas OU objetos) para o
// formato uniforme usado no editor.
function mapearHistoricoParaForm(
  raw: Array<string | { numero?: string; dataEnvio?: string; prazo?: string; nomeDocumento?: string; rotulo?: string }> | undefined,
): Array<{ numero: string; dataEnvio: string; prazo: string; rotulo?: string }> {
  if (!Array.isArray(raw)) return [];
  return raw.map((doc) => {
    if (typeof doc === "string") {
      return { numero: doc, dataEnvio: "", prazo: "" };
    }
    return {
      numero: limparPrefixoDuplicado(doc?.numero || doc?.nomeDocumento || ""),
      dataEnvio: dataSomente(doc?.dataEnvio || ""),
      prazo: doc?.prazo || "",
      ...(doc?.rotulo ? { rotulo: doc.rotulo } : {}),
    };
  });
}

// Extrai o número de um item do histórico de enviados (string legada ou objeto).
function numeroDoItemHistorico(
  item: string | { numero?: string; nomeDocumento?: string } | undefined,
): string {
  if (!item) return "";
  return typeof item === "string" ? item : item.numero || item.nomeDocumento || "";
}

// Monta a lista de números enviados a partir do processo salvo (não do rascunho
// em edição) — usada para montar o texto copiado para a área de transferência.
function construirListaEnviados(processo: Processo): string[] {
  const historico = processo.pedidoSubsidios?.numeroDiexHistorico || [];
  return historico.map(numeroDoItemHistorico).filter((s) => s.trim().length > 0);
}

// Monta a lista de números recebidos a partir do processo salvo, com o mesmo
// fallback para o campo legado usado na inicialização do editor.
function construirListaRecebidos(processo: Processo): string[] {
  const historicoRec = processo.pedidoSubsidios?.historicoRecebidos;
  if (Array.isArray(historicoRec) && historicoRec.length > 0) {
    return historicoRec.map((r) => r.numero || "").filter((s) => s.trim().length > 0);
  }
  const numLegado =
    processo.respostaDU?.numeroOficioExterno
    || processo.respostaDU?.numeroDiex
    || processo.respostaDU?.numeroOficio
    || processo.pedidoSubsidios?.numeroRecebido
    || "";
  return numLegado ? [numLegado] : [];
}

export function DetalhesModalDU({ open, onOpenChange, processo, somenteLeitura = false }: DetalhesModalDUProps) {
  const [editandoPrazosDU, setEditandoPrazosDU] = useState(false);
  const [savingPrazosDU, setSavingPrazosDU] = useState(false);
  const [prazoFatalEdit, setPrazoFatalEdit] = useState("");
  const [prazoRespostaEdit, setPrazoRespostaEdit] = useState("");
  const [editandoEnviados, setEditandoEnviados] = useState(false);
  const [savingEnviados, setSavingEnviados] = useState(false);
  const [editandoRecebidos, setEditandoRecebidos] = useState(false);
  const [savingRecebidos, setSavingRecebidos] = useState(false);
  const [historicoEdit, setHistoricoEdit] = useState<
    Array<{ numero: string; dataEnvio: string; prazo: string; rotulo?: string }>
  >([]);
  const [recebidosEdit, setRecebidosEdit] = useState<Array<{ numero: string; dataRecebimento: string }>>([]);

  useEffect(() => {
    if (!open || !processo) return;
    setPrazoFatalEdit(processo.prazoFatal || "");
    setPrazoRespostaEdit(processo.pedidoSubsidios?.prazoResposta || "");
    setEditandoPrazosDU(false);

    setHistoricoEdit(mapearHistoricoParaForm(processo.pedidoSubsidios?.numeroDiexHistorico));

    // Inicializa lista de recebidos: usa historicoRecebidos se existir,
    // caso contrário migra o campo legado para um array de 1 item.
    const historicoRec = processo.pedidoSubsidios?.historicoRecebidos;
    if (Array.isArray(historicoRec) && historicoRec.length > 0) {
      setRecebidosEdit(historicoRec.map((r) => ({ numero: r.numero || "", dataRecebimento: dataSomente(r.dataRecebimento) })));
    } else {
      const numLegado =
        processo.respostaDU?.numeroOficioExterno
        || processo.respostaDU?.numeroDiex
        || processo.respostaDU?.numeroOficio
        || processo.pedidoSubsidios?.numeroRecebido
        || "";
      const dataLegado = processo.respostaDU?.registradoEm || processo.pedidoSubsidios?.dataRecebido || "";
      setRecebidosEdit(numLegado ? [{ numero: numLegado, dataRecebimento: dataSomente(dataLegado) }] : []);
    }
    setEditandoEnviados(false);
    setEditandoRecebidos(false);
  }, [open, processo]);

  if (!processo) return null;

  const sanitizarPatch = <T extends Record<string, unknown>>(patch: T): T => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) out[k] = null;
      else if (typeof v === "string" && v.trim() === "") out[k] = null;
      else out[k] = v;
    }
    return out as T;
  };

  // Exibe só a data (sem hora) e nunca interpreta a data como UTC — evita o
  // dia "recuar" um a menos quando o fuso local é negativo (ex.: Brasília).
  const formatarDataCivil = (valor?: string | null) => {
    const ymd = dataSomente(valor);
    if (!ymd) return "—";
    const [ano, mes, dia] = ymd.split("-");
    return `${dia}/${mes}/${ano.slice(2)}`;
  };

  const handleSalvarPrazosDU = async () => {
    try {
      setSavingPrazosDU(true);
      const processoRef = doc(db, "processos", processo.id);
      // Prazo fatal e interno vêm do setter único (ver montarPatchPrazoFatalDU).
      await updateDoc(processoRef, sanitizarPatch({
        ...montarPatchPrazoFatalDU(prazoFatalEdit, processo.dataEntrada),
        "pedidoSubsidios.prazoResposta": prazoRespostaEdit,
        "pedidoSubsidios.dataPrazo": prazoRespostaEdit,
        atualizadoEm: new Date().toISOString(),
      }));
      setEditandoPrazosDU(false);
      toast.success("Prazos finais do DU atualizados com sucesso.");
    } catch (error) {
      console.error("Erro ao atualizar prazos DU:", error);
      registrarErro("DetalhesModalDU.handleSalvarPrazosDU", error, { processoId: processo.id });
      toast.error("Não foi possível salvar os prazos finais do DU.");
    } finally {
      setSavingPrazosDU(false);
    }
  };

  // Abre o picker nativo do <input type="date"|"datetime-local"> de forma
  // confiável dentro do Dialog (alguns navegadores não disparam ao clique).
  const abrirPickerNativo = (e: React.SyntheticEvent<HTMLInputElement>) => {
    const el = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
    if (typeof el.showPicker === "function") {
      try { el.showPicker(); } catch { /* alguns browsers exigem gesto direto */ }
    }
  };

  const handleSalvarEnviados = async () => {
    try {
      setSavingEnviados(true);

      // Normaliza o histórico: descarta itens vazios. dataEnvio já é uma data
      // civil (YYYY-MM-DD), sem conversão para ISO — evita o bug de fuso
      // horário que fazia a data/hora aparecerem erradas na tela.
      // Mantém `prazo` apenas quando preenchido — evita gravar string vazia.
      const historicoLimpo = historicoEdit
        .map((h) => {
          const numero = h.numero.trim();
          const dataEnvioSomente = dataSomente(h.dataEnvio.trim());
          const prazoTrim = h.prazo.trim();
          const item: { numero: string; dataEnvio?: string; prazo?: string; rotulo?: string } = { numero };
          if (dataEnvioSomente) item.dataEnvio = dataEnvioSomente;
          if (prazoTrim) item.prazo = prazoTrim;
          if (h.rotulo) item.rotulo = h.rotulo;
          return item;
        })
        .filter((h) => h.numero.length > 0);

      // Bloqueia duplicidade dentro da lista de Enviados do próprio card.
      const vistosEnvio = new Set<string>();
      const duplicadoEnvio = historicoLimpo.find((h) => {
        const chave = h.numero.toLowerCase();
        if (vistosEnvio.has(chave)) return true;
        vistosEnvio.add(chave);
        return false;
      });
      if (duplicadoEnvio) {
        toast.error(`O documento "${duplicadoEnvio.numero}" já está na lista de Enviados. Remova a repetição antes de salvar.`);
        setSavingEnviados(false);
        return;
      }

      // Etiqueta repetida (ex.: duas "1ª reiteração") deixaria a lista de
      // reiterações ambígua.
      const rotulosUsados = new Set<string>();
      const rotuloRepetido = historicoLimpo.find((h) => {
        if (!h.rotulo) return false;
        if (rotulosUsados.has(h.rotulo)) return true;
        rotulosUsados.add(h.rotulo);
        return false;
      });
      if (rotuloRepetido) {
        toast.error(`A etiqueta "${rotuloRepetido.rotulo}" está em mais de um envio. Use cada etiqueta uma só vez.`);
        setSavingEnviados(false);
        return;
      }

      const ultimoEnviado =
        historicoLimpo.length > 0 ? historicoLimpo[historicoLimpo.length - 1].numero : "";

      // Um DIEx da Assessoria não pode ser também um recebimento da Unidade —
      // compara contra o que já está salvo em Recebidos (não o rascunho, que
      // pode não estar em edição neste momento).
      const recebidoAtual = construirListaRecebidos(processo)[0] || "";
      if (ultimoEnviado && recebidoAtual && ultimoEnviado === recebidoAtual) {
        toast.error(`O número "${ultimoEnviado}" já está cadastrado como Recebido. Ajuste a lista de Recebidos antes de salvar.`);
        setSavingEnviados(false);
        return;
      }

      const processoRef = doc(db, "processos", processo.id);
      // As etiquetas dos envios alimentam a lista de reiterações (card e
      // cabeçalhos), então ela é reconstruída a partir delas.
      const listaReiteracoesNova = reconstruirReiteracoes(processo.pedidoSubsidios, historicoLimpo);
      await updateDoc(processoRef, sanitizarPatch({
        "pedidoSubsidios.numeroDocumentoDU": ultimoEnviado,
        "pedidoSubsidios.numeroDiex": ultimoEnviado,
        "pedidoSubsidios.numeroDiexHistorico": historicoLimpo,
        "pedidoSubsidios.reiteracoesLista": listaReiteracoesNova,
        "pedidoSubsidios.reiteracoes": Math.max(
          Number(processo.pedidoSubsidios?.reiteracoes) || 0,
          listaReiteracoesNova.length,
        ),
        atualizadoEm: new Date().toISOString(),
      }));
      setEditandoEnviados(false);
      toast.success("Documentos enviados atualizados com sucesso.");
    } catch (error) {
      console.error("Erro ao atualizar documentos enviados DU:", error);
      registrarErro("DetalhesModalDU.handleSalvarEnviados", error, { processoId: processo.id });
      toast.error("Não foi possível salvar os documentos enviados.");
    } finally {
      setSavingEnviados(false);
    }
  };

  const handleSalvarRecebidos = async () => {
    try {
      setSavingRecebidos(true);

      // Limpa e valida a lista de recebidos
      const recebidosLimpos = recebidosEdit
        .map((r) => ({
          numero: r.numero.trim(),
          dataRecebimento: dataSomente(r.dataRecebimento.trim()),
        }))
        .filter((r) => r.numero.length > 0);

      // Bloqueia duplicidade dentro da lista de Recebidos do próprio card.
      const vistosRecebido = new Set<string>();
      const duplicadoRecebido = recebidosLimpos.find((r) => {
        const chave = r.numero.toLowerCase();
        if (vistosRecebido.has(chave)) return true;
        vistosRecebido.add(chave);
        return false;
      });
      if (duplicadoRecebido) {
        toast.error(`O documento "${duplicadoRecebido.numero}" já está na lista de Recebidos. Remova a repetição antes de salvar.`);
        setSavingRecebidos(false);
        return;
      }

      // Mantém o primeiro item como campo legado para compatibilidade
      const primarioRecebido = recebidosLimpos[0] ?? { numero: "", dataRecebimento: "" };
      const recebido = primarioRecebido.numero;
      const recebidoData = primarioRecebido.dataRecebimento;

      // Um DIEx da Assessoria não pode ser também um recebimento da Unidade —
      // compara contra o que já está salvo em Enviados.
      const ultimoEnviadoAtual = construirListaEnviados(processo).slice(-1)[0] || "";
      if (recebido && ultimoEnviadoAtual && recebido === ultimoEnviadoAtual) {
        toast.error(`O número "${recebido}" já está cadastrado como Enviado. Ajuste a lista de Enviados antes de salvar.`);
        setSavingRecebidos(false);
        return;
      }

      const processoRef = doc(db, "processos", processo.id);
      await updateDoc(processoRef, sanitizarPatch({
        "pedidoSubsidios.historicoRecebidos": recebidosLimpos.length > 0 ? recebidosLimpos : null,
        "respostaDU.numeroDiex": recebido,
        "respostaDU.numeroOficioExterno": recebido,
        "pedidoSubsidios.numeroRecebido": recebido,
        "respostaDU.registradoEm": recebido ? (recebidoData || null) : null,
        atualizadoEm: new Date().toISOString(),
      }));
      setEditandoRecebidos(false);
      toast.success("Documentos recebidos atualizados com sucesso.");
    } catch (error) {
      console.error("Erro ao atualizar documentos recebidos DU:", error);
      registrarErro("DetalhesModalDU.handleSalvarRecebidos", error, { processoId: processo.id });
      toast.error("Não foi possível salvar os documentos recebidos.");
    } finally {
      setSavingRecebidos(false);
    }
  };

  const handleHistoricoChange = (
    index: number,
    campo: "numero" | "dataEnvio" | "prazo" | "rotulo",
    valor: string,
  ) => {
    setHistoricoEdit((atual) => {
      const novo = [...atual];
      novo[index] = { ...novo[index], [campo]: valor };
      return novo;
    });
  };
  const adicionarItemHistorico = () =>
    setHistoricoEdit((atual) => [...atual, { numero: "", dataEnvio: dataCivilAtual(), prazo: "" }]);
  const removerItemHistorico = (index: number) =>
    setHistoricoEdit((atual) => atual.filter((_, i) => i !== index));

  // Etiquetas de reiteração oferecidas: de 1ª até uma além do total atual
  // (ou da maior já etiquetada), para dar para etiquetar a próxima também.
  const maiorEtiquetaReiteracao = historicoEdit.reduce((maior, item) => {
    const m = /^(\d+)ª reiteração$/i.exec(item.rotulo || "");
    return m ? Math.max(maior, Number(m[1])) : maior;
  }, 0);
  const opcoesEtiquetaReiteracao = Array.from(
    { length: Math.max(contarReiteracoes(processo.pedidoSubsidios), maiorEtiquetaReiteracao) + 1 },
    (_, i) => i + 1,
  );

  const pedido = processo.pedidoSubsidios;
  const respostaDU = processo.respostaDU;
  const badgeSituacaoDU = getBadgeSituacaoDUContextual({
    situacaoFluxo: pedido?.situacaoFluxo,
    status: processo.status,
    responsavel: processo.responsavel,
  });

  const dataPedidoDU = (() => {
    if (!pedido) return undefined;
    if (pedido.tipoDiligencia === "INTERNO") {
      return pedido.assinaturaChefiaEm || pedido.solicitadoEm;
    }
    if (pedido.tipoDiligencia === "EXTERNO") {
      return pedido.assinaturaChemEm || pedido.solicitadoEm;
    }
    return pedido.solicitadoEm;
  })();

  // V-fix 2.1 — Sem Prazo Fatal, `processo.prazo` herda a data do próprio
  // fluxo (pedidoSubsidios.dataPrazo/prazoResposta — ver useProcessos.ts),
  // que não é o Prazo Interno de fato (vazio no cadastro nesse caso): sem
  // este corte, a mesma data aparecia duas vezes — certa como "Prazo
  // Subsídios" e de novo, errada, como "Prazo Interno".
  const ehPrazoDoFluxo = prazoInternoEhDoFluxo(processo, pedido);
  // V-fix 2.3 — Prazo (interno/fatal/subsídios) de processo já finalizado
  // não conta mais "dias restantes" nem fica com a cor de vencido: o prazo
  // parou de correr quando o processo foi encerrado.
  const processoFinalizado = processo.status === "concluido" || processo.finalizado === true;

  const prazoItens = [
    processo.prazo && !ehPrazoDoFluxo
      ? { tipo: "interno" as const, label: "Prazo Interno", valor: processo.prazo }
      : null,
    processo.prazoFatal ? { tipo: "fatal" as const, label: "Prazo Fatal", valor: processo.prazoFatal } : null,
    processo.pedidoSubsidios?.prazoResposta
      ? { tipo: "subsidios" as const, label: "Prazo Subsídios", valor: processo.pedidoSubsidios.prazoResposta }
      : null,
  ]
    .filter((item): item is { tipo: "interno" | "fatal" | "subsidios"; label: string; valor: string } => Boolean(item))
    .sort((a, b) => {
      const dataA = new Date(a.valor).getTime();
      const dataB = new Date(b.valor).getTime();
      const invalidaA = Number.isNaN(dataA);
      const invalidaB = Number.isNaN(dataB);
      if (invalidaA && invalidaB) return 0;
      if (invalidaA) return 1;
      if (invalidaB) return -1;
      return dataA - dataB;
    });

  const InfoRow = ({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value?: string | null }) => {
    if (!value) return null;
    return (
      <div className="flex items-start gap-3">
        <Icon className="w-4 h-4 text-slate-400 mt-0.5" />
        <div className="flex-1">
          <div className="text-xs text-slate-500 uppercase tracking-wide font-semibold">{label}</div>
          <div className="text-sm text-slate-800 mt-0.5">{value}</div>
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-7xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            <span className="text-xs font-bold px-2 py-1 rounded bg-sky-100 text-sky-700">DU</span>
            <span className="text-base font-mono">{processo.numero}</span>
          </DialogTitle>
          <DialogDescription className="sr-only">Detalhes do processo DU.</DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          <div>
            <h3 className="text-xl font-bold text-slate-800 mb-2">{processo.tipoAcao}</h3>
            <div className="flex items-center gap-2 flex-wrap">
              {processo.prioridade && (
                <Badge variant={processo.prioridade === "urgente" ? "destructive" : "secondary"}>
                  {processo.prioridade === "urgente" ? "URGENTE" : "Normal"}
                </Badge>
              )}
              {processo.isMS && (
                <Badge variant="destructive" className="gap-1"><AlertCircle className="w-3 h-3" /> Mandado de Segurança</Badge>
              )}
              {processo.status !== "concluido" && (
                <Badge variant="outline" className="bg-sky-50 text-sky-800 border-sky-200">{badgeSituacaoDU}</Badge>
              )}
              {contarReiteracoes(pedido) > 0 && (
                <Badge variant="outline" className="bg-orange-100 text-orange-900 border-orange-300 font-semibold">{contarReiteracoes(pedido)}ª Reiteração</Badge>
              )}
              {processo.status === "concluido" && (
                <Badge variant="outline" className="bg-green-50 text-green-800 border-green-300">
                  <CheckCircle2 className="w-3 h-3 mr-1" /> Finalizado{processo.atualizadoEm ? ` em ${formatarData(processo.atualizadoEm)}` : ""}
                </Badge>
              )}
            </div>
          </div>

          <Separator />

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="space-y-4">
              <h4 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Informações Gerais</h4>
              <InfoRow icon={User} label="Parte / Cliente" value={processo.cliente} />
              <InfoRow icon={Mail} label="Origem" value={processo.origemDU} />
              <InfoRow icon={Building2} label="Seção" value={processo.secaoDU} />
              <InfoRow icon={User} label="Responsável" value={processo.responsavel} />
            </div>

            <div className="space-y-4 order-2 lg:col-span-2">
              {(() => {
                // Histórico completo de envios (array de Nº DIEx). Ordem do array =
                // ordem cronológica de envio (mais antigo primeiro).
                const historicoEnviado = pedido?.numeroDiexHistorico || [];
                const docRecebido =
                  respostaDU?.numeroOficioExterno ||
                  respostaDU?.numeroDiex ||
                  respostaDU?.numeroOficio ||
                  pedido?.numeroRecebido ||
                  "";
                const prazoRespostaDoc = pedido?.prazoResposta;
                const diasResposta = prazoRespostaDoc ? diasRestantes(prazoRespostaDoc) : null;
                const respondido = !!docRecebido;

                const rotuloDoEnvio = (item: unknown): string =>
                  typeof item === "object" && item !== null
                    ? String((item as { rotulo?: string }).rotulo || "")
                    : "";
                const reiteracaoDoEnvio = (rotulo: string) =>
                  listaReiteracoes(pedido).find((r) => rotuloReiteracao(r.ordem) === rotulo);
                const historicoTemRotulo = historicoEnviado.some((item) => rotuloDoEnvio(item) !== "");

                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* ENVIADOS — um card por documento do histórico */}
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 uppercase tracking-wide font-semibold mb-2">
                        <ArrowUpRight className="w-4 h-4 text-sky-500 shrink-0" />
                        <span className="whitespace-nowrap">Enviados (Histórico)</span>
                      </div>
                      <div className="flex items-center gap-1.5 mb-2">
                          {editandoEnviados ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => {
                                  setEditandoEnviados(false);
                                  setHistoricoEdit(
                                    mapearHistoricoParaForm(processo.pedidoSubsidios?.numeroDiexHistorico),
                                  );
                                }}
                                disabled={savingEnviados}
                              >
                                <X className="w-3 h-3 mr-1" /> Cancelar
                              </Button>
                              <Button type="button" size="sm" className="h-7 px-2 text-[11px]" onClick={handleSalvarEnviados} disabled={savingEnviados}>
                                <Save className="w-3 h-3 mr-1" /> {savingEnviados ? "Salvando..." : "Salvar"}
                              </Button>
                            </>
                          ) : !somenteLeitura && (
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setEditandoEnviados(true)}>
                              <Pencil className="w-3 h-3 mr-1" /> Editar
                            </Button>
                          )}
                      </div>

                      {editandoEnviados ? (
                        <div className="space-y-3 mt-2">
                          {historicoEdit.length === 0 && (
                            <div className="p-3 border border-dashed border-slate-200 rounded-lg text-center text-xs text-slate-400 italic">
                              Nenhum documento cadastrado. Clique em “Adicionar Enviado”.
                            </div>
                          )}
                          {historicoEdit.map((item, idx) => (
                            <div
                              key={idx}
                              className="p-3 border border-slate-200 bg-slate-50 rounded-lg relative shadow-sm"
                            >
                              <button
                                type="button"
                                onClick={() => removerItemHistorico(idx)}
                                className="absolute top-2 right-2 text-slate-400 hover:text-red-500 transition-colors"
                                title="Remover documento"
                              >
                                <X className="w-4 h-4" />
                              </button>
                              <div className="space-y-2.5 pr-6">
                                <div>
                                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Número DIEx</label>
                                  <Input
                                    value={item.numero}
                                    onChange={(e) => handleHistoricoChange(idx, "numero", e.target.value)}
                                    placeholder="Ex: DIEx nº 123..."
                                    className="h-8 text-xs mt-0.5"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Etiqueta</label>
                                  <select
                                    aria-label="Etiqueta do envio"
                                    value={item.rotulo || ""}
                                    onChange={(e) => handleHistoricoChange(idx, "rotulo", e.target.value)}
                                    className="h-8 w-full text-xs mt-0.5 rounded-md border border-input bg-background px-2"
                                  >
                                    <option value="">(sem etiqueta)</option>
                                    <option value="Pedido original">Pedido original</option>
                                    {opcoesEtiquetaReiteracao.map((n) => (
                                      <option key={n} value={rotuloReiteracao(n)}>{rotuloReiteracao(n)}</option>
                                    ))}
                                    <option value="Resposta definitiva">Resposta definitiva</option>
                                  </select>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                  <div>
                                    <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Data de Envio</label>
                                    <Input
                                      type="date"
                                      value={item.dataEnvio}
                                      onChange={(e) => handleHistoricoChange(idx, "dataEnvio", e.target.value)}
                                      onClick={abrirPickerNativo}
                                      onFocus={abrirPickerNativo}
                                      className="h-8 text-xs mt-0.5 cursor-pointer"
                                    />
                                  </div>
                                  <div>
                                    <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Prazo do Doc</label>
                                    <Input
                                      type="date"
                                      value={item.prazo}
                                      onChange={(e) => handleHistoricoChange(idx, "prazo", e.target.value)}
                                      onClick={abrirPickerNativo}
                                      onFocus={abrirPickerNativo}
                                      className="h-8 text-xs mt-0.5 cursor-pointer"
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>
                          ))}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={adicionarItemHistorico}
                            className="w-full text-xs h-8 border-dashed border-slate-300 text-slate-500 hover:text-slate-800"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar Enviado
                          </Button>
                        </div>
                      ) : historicoEnviado.length > 0 ? (
                        <div className="space-y-2">
                          {historicoEnviado.map((doc, idx) => {
                            const ehUltimo = idx === historicoEnviado.length - 1;
                            const vencido =
                              ehUltimo && !respondido && diasResposta !== null && diasResposta < 0;
                            const corBorda = vencido
                              ? "border-red-200 bg-red-50"
                              : "border-slate-200 bg-white";

                            // Suporte a entradas legadas (string) e ao novo
                            // formato estruturado { numero, dataEnvio, prazo }.
                            const ehObjeto = typeof doc === "object" && doc !== null;
                            const numeroDoc = ehObjeto
                              ? limparPrefixoDuplicado(doc.numero || doc.nomeDocumento || "Documento sem número")
                              : limparPrefixoDuplicado(doc);
                            const dataEnvio = ehObjeto ? doc.dataEnvio : undefined;
                            const prazoDoc = ehObjeto && doc.prazo ? doc.prazo : prazoRespostaDoc;
                            // Processo anterior às etiquetas (nenhum envio tem
                            // `rotulo`): só o primeiro é identificável com
                            // segurança — o resto pode ter linhas duplicadas
                            // do formato antigo, então não é rotulado.
                            const rotuloEnvio = rotuloDoEnvio(doc) || (!historicoTemRotulo && idx === 0 ? "Pedido original" : "");
                            const reiteracaoEnvio = rotuloEnvio ? reiteracaoDoEnvio(rotuloEnvio) : undefined;
                            const assinadoPor = reiteracaoEnvio?.assinadoPor;

                            return (
                              <div
                                key={`${numeroDoc}-${idx}`}
                                className={`rounded-xl border ${corBorda} shadow-sm p-3 hover:border-sky-300 transition-colors`}
                              >
                                <div className="flex items-start gap-3">
                                  <ArrowUpRight className="w-4 h-4 text-sky-600 mt-1 shrink-0" />
                                  <div className="flex-1 min-w-0">
                                    {rotuloEnvio && (
                                      <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-600 mb-0.5">
                                        {rotuloEnvio}
                                      </div>
                                    )}
                                    <div className="text-sm font-semibold text-slate-800 break-words">
                                      {numeroDoc}
                                    </div>
                                    {assinadoPor && (
                                      <div className="text-[11px] text-slate-500">
                                        Assinado por {LABEL_ASSINATURA_DESTINO[assinadoPor]}
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <div className="mt-3 pt-3 border-t border-slate-100 flex items-center gap-2 text-xs">
                                  <span className="text-slate-500">Enviado em:</span>
                                  <span className="font-medium text-slate-700">
                                    {formatarDataCivil(dataEnvio)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="p-3 border border-dashed border-slate-200 rounded-lg text-center text-xs text-slate-400 italic">
                          Nenhum documento enviado.
                        </div>
                      )}
                    </div>

                    {/* RECEBIDO */}
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 uppercase tracking-wide font-semibold mb-2">
                        <ArrowDownLeft className="w-4 h-4 text-sky-500 shrink-0" />
                        <span className="whitespace-nowrap">Recebidos (Histórico)</span>
                      </div>
                      <div className="flex items-center gap-1.5 mb-2">
                          {editandoRecebidos ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => {
                                  setEditandoRecebidos(false);
                                  const historicoRec = processo.pedidoSubsidios?.historicoRecebidos;
                                  if (Array.isArray(historicoRec) && historicoRec.length > 0) {
                                    setRecebidosEdit(historicoRec.map((r) => ({ numero: r.numero || "", dataRecebimento: dataSomente(r.dataRecebimento) })));
                                  } else {
                                    const numLegado =
                                      processo.respostaDU?.numeroOficioExterno
                                      || processo.respostaDU?.numeroDiex
                                      || processo.respostaDU?.numeroOficio
                                      || processo.pedidoSubsidios?.numeroRecebido
                                      || "";
                                    const dataLegado = processo.respostaDU?.registradoEm || processo.pedidoSubsidios?.dataRecebido || "";
                                    setRecebidosEdit(numLegado ? [{ numero: numLegado, dataRecebimento: dataSomente(dataLegado) }] : []);
                                  }
                                }}
                                disabled={savingRecebidos}
                              >
                                <X className="w-3 h-3 mr-1" /> Cancelar
                              </Button>
                              <Button type="button" size="sm" className="h-7 px-2 text-[11px]" onClick={handleSalvarRecebidos} disabled={savingRecebidos}>
                                <Save className="w-3 h-3 mr-1" /> {savingRecebidos ? "Salvando..." : "Salvar"}
                              </Button>
                            </>
                          ) : !somenteLeitura && (
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setEditandoRecebidos(true)}>
                              <Pencil className="w-3 h-3 mr-1" /> Editar
                            </Button>
                          )}
                      </div>
                      {editandoRecebidos ? (
                        <div className="space-y-3 mt-2">
                          {recebidosEdit.length === 0 && (
                            <div className="p-3 border border-dashed border-slate-200 rounded-lg text-center text-xs text-slate-400 italic">
                              Nenhum documento recebido. Clique em "Adicionar Recebido".
                            </div>
                          )}
                          {recebidosEdit.map((item, idx) => (
                            <div
                              key={idx}
                              className="p-3 border border-slate-200 bg-slate-50 rounded-lg relative shadow-sm"
                            >
                              <button
                                type="button"
                                onClick={() => setRecebidosEdit((prev) => prev.filter((_, i) => i !== idx))}
                                className="absolute top-2 right-2 text-slate-400 hover:text-red-500 transition-colors"
                                title="Remover documento recebido"
                              >
                                <X className="w-4 h-4" />
                              </button>
                              <div className="space-y-2.5 pr-6">
                                <div>
                                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Número do Documento Recebido</label>
                                  <Input
                                    value={item.numero}
                                    onChange={(e) => setRecebidosEdit((prev) => prev.map((r, i) => i === idx ? { ...r, numero: e.target.value } : r))}
                                    placeholder="Nº do DIEx, Ofício ou documento de retorno"
                                    className="h-8 text-xs mt-0.5"
                                  />
                                </div>
                                <div>
                                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Data de Recebimento</label>
                                  <Input
                                    type="date"
                                    value={item.dataRecebimento}
                                    max={dataCivilAtual()}
                                    onChange={(e) => setRecebidosEdit((prev) => prev.map((r, i) => i === idx ? { ...r, dataRecebimento: e.target.value } : r))}
                                    onClick={abrirPickerNativo}
                                    onFocus={abrirPickerNativo}
                                    className="h-8 text-xs mt-0.5 cursor-pointer"
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setRecebidosEdit((prev) => [...prev, { numero: "", dataRecebimento: dataCivilAtual() }])}
                            className="w-full text-xs h-8 border-dashed border-slate-300 text-slate-500 hover:text-slate-800"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar Recebido
                          </Button>
                        </div>
                      ) : (() => {
                        // Lista de exibição: prioriza historicoRecebidos, fallback ao campo legado
                        const listaRecebidos: Array<{ numero: string; dataRecebimento: string }> =
                          Array.isArray(processo.pedidoSubsidios?.historicoRecebidos) && processo.pedidoSubsidios!.historicoRecebidos!.length > 0
                            ? processo.pedidoSubsidios!.historicoRecebidos!
                            : (docRecebido ? [{ numero: docRecebido, dataRecebimento: processo.respostaDU?.registradoEm || processo.pedidoSubsidios?.dataRecebido || "" }] : []);

                        return listaRecebidos.length > 0 ? (
                          <div className="space-y-2">
                            {listaRecebidos.map((rec, idx) => (
                              <div
                                key={`${rec.numero}-${idx}`}
                                className="rounded-xl border border-slate-200 bg-white shadow-sm p-3 hover:border-sky-300 transition-colors"
                              >
                                <div className="flex items-start gap-3">
                                  <ArrowDownLeft className="w-4 h-4 text-sky-600 mt-1 shrink-0" />
                                  <div className="flex-1 min-w-0">
                                    <div className="text-sm font-semibold text-slate-800 break-words">
                                      {rec.numero}
                                    </div>
                                  </div>
                                </div>

                                <div className="mt-3 pt-3 border-t border-slate-100 flex items-center gap-2 text-xs">
                                  <span className="text-slate-500">Recebido em:</span>
                                  <span className="font-medium text-slate-700">
                                    {formatarDataCivil(rec.dataRecebimento)}
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="p-3 border border-dashed border-slate-200 rounded-lg text-center text-xs text-slate-400 italic">
                            Nenhum documento recebido.
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="space-y-4 order-1">
              <div className="flex items-center gap-2 text-xs text-slate-500 uppercase tracking-wide font-semibold mb-2">
                <Calendar className="w-4 h-4 text-sky-500 shrink-0" />
                <span className="whitespace-nowrap">Prazos e Datas</span>
              </div>
              <div className="flex items-center gap-1.5 mb-2">
                {editandoPrazosDU ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => {
                          setEditandoPrazosDU(false);
                          setPrazoFatalEdit(processo.prazoFatal || "");
                          setPrazoRespostaEdit(processo.pedidoSubsidios?.prazoResposta || "");
                        }}
                        disabled={savingPrazosDU}
                      >
                        <X className="w-3 h-3 mr-1" /> Cancelar
                      </Button>
                      <Button type="button" size="sm" className="h-7 px-2 text-[11px]" onClick={handleSalvarPrazosDU} disabled={savingPrazosDU}>
                        <Save className="w-3 h-3 mr-1" /> {savingPrazosDU ? "Salvando..." : "Salvar"}
                      </Button>
                    </>
                  ) : !somenteLeitura && (
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setEditandoPrazosDU(true)}>
                      <Pencil className="w-3 h-3 mr-1" /> Editar
                    </Button>
                  )}
              </div>

              {processo.dataEntrada && <InfoRow icon={Calendar} label="Data de Entrada" value={formatarData(processo.dataEntrada)} />}

              {editandoPrazosDU && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                  <div className="grid grid-cols-1 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">Prazo Interno</label>
                      <Input type="date" value={calcularPrazoInternoDU(prazoFatalEdit, processo.dataEntrada)} disabled className="disabled:opacity-100 disabled:cursor-not-allowed bg-muted" />
                      <p className="text-[11px] text-slate-500">Calculado a partir do prazo fatal.</p>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">Prazo Fatal</label>
                      <Input type="date" value={prazoFatalEdit} onChange={(e) => setPrazoFatalEdit(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">Prazo Subsídios</label>
                      <Input type="date" value={prazoRespostaEdit} onChange={(e) => setPrazoRespostaEdit(e.target.value)} />
                      {avisoPrazoAposFatal(prazoRespostaEdit, prazoFatalEdit) && (
                        <p className="text-[11px] font-semibold text-amber-700">{avisoPrazoAposFatal(prazoRespostaEdit, prazoFatalEdit)}</p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {prazoItens.map((item) => {
                const dias = diasRestantes(item.valor);
                const isFatal = item.tipo === "fatal";
                const vencido = !processoFinalizado && isFatal && dias <= 5;
                const icone = isFatal
                  ? <AlertCircle className={`w-4 h-4 mt-0.5 ${processoFinalizado ? "text-slate-400" : vencido ? "text-red-500" : "text-orange-500"}`} />
                  : <Clock className={`w-4 h-4 mt-0.5 ${processoFinalizado ? "text-slate-400" : item.tipo === "subsidios" ? "text-indigo-500" : "text-blue-500"}`} />;

                return (
                  <div key={item.tipo} className="flex items-start gap-3">
                    {icone}
                    <div className="flex-1">
                      <div className="text-xs text-slate-500 uppercase tracking-wide font-semibold">{item.label}</div>
                      <div className={`text-sm mt-0.5 flex items-center gap-2 ${processoFinalizado ? "text-slate-500" : isFatal ? (vencido ? "text-red-600 font-bold" : "text-orange-600") : "text-slate-800"}`}>
                        {formatarData(item.valor)}
                        {!processoFinalizado && dias > 0 && (
                          <Badge variant={vencido ? "destructive" : "outline"} className="text-[10px]">{dias} dias restantes</Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {processo.observacoes && (
            <>
              <Separator />
              <div>
                <h4 className="text-sm font-bold text-slate-700 uppercase tracking-wide mb-3">Observações</h4>
                <div
                  className="text-sm text-slate-600 bg-slate-50 p-4 rounded-lg border border-slate-200 leading-relaxed
                    [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1
                    [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1
                    [&_b]:font-bold [&_strong]:font-bold
                    [&_i]:italic [&_em]:italic
                    [&_u]:underline [&_s]:line-through"
                  // eslint-disable-next-line react/no-danger
                  dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(processo.observacoes ?? "") }}
                />
              </div>
            </>
          )}

          {processo.descricao && (
            <>
              <Separator />
              <div>
                <h4 className="text-xs font-bold text-slate-600 uppercase tracking-wide mb-2">Último Movimento</h4>
                <div className="text-sm text-slate-700 bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <p className="leading-relaxed">{processo.descricao}</p>
                </div>
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
