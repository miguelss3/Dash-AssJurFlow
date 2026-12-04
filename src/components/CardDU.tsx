import type { Processo, StatusProcesso } from "@/types/processo";
import { lazy, Suspense, useState, memo } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  FileEdit,
  MessageSquare,
  FileText,
  Trash2,
  Send,
  RotateCcw,
  Clock,
  User,
  Calendar,
  Mail,
  Building2,
  AlertCircle,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { addDoc, collection, doc, getDoc, setDoc, setDoc as setMensagemDoc, Timestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/hooks/useAuth";
import { formatarData, diasRestantes, nivelUrgenciaDU, foiConcluidoForaDoPrazo, dataCivilAtual, ehDiaUtil, prazoInternoEhDoFluxo } from "@/lib/prazo";
import { registrarErro } from "@/lib/errorLog";
import { contarReiteracoes, dataCurta, rotuloReiteracao, ultimaReiteracaoEnviada } from "@/lib/reiteracoes";
import { getBadgeSituacaoDUContextual } from "@/lib/utils";
import { gerarResumoDU } from "@/lib/resumoProcesso";
import { DetalhesModalDU } from "./DetalhesModalDU";
import { DocumentosProcessoModal } from "./DocumentosProcessoModal";
import { ChatModal } from "./ChatModal";
import { useDraggable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import type { SiteSettings } from "@/types/siteSettings";

const AcoesDUModalNovo = lazy(() =>
  import("./modals/AcoesDUModalNovo").then((m) => ({ default: m.AcoesDUModalNovo })),
);

interface CardDUProps {
  processo?: Processo;
  p?: Processo;
  ehAdmin?: boolean;
  onEdit?: (p: Processo) => void;
  onDelete?: (id: string) => void;
  onMove?: (id: string, status: StatusProcesso) => void;
  onReativarProcesso?: (processoId: string, payload?: { motivo: string; novoPrazoFatal: string }) => void | Promise<void>;
  siteSettings?: SiteSettings;
  showActions?: boolean;
  isDragging?: boolean;
  naoLido?: boolean;
  onMarcarComoLido?: (processoId: string) => void;
  corDestaque?: string;
  /** V9.15 — não usado em CardDU; aceito só para compat com CardComponente (AssessorGroup). */
  dentroDaMesaDoAssessor?: boolean;
  /** Celular: cartão enxuto, só com Chat e Documentos (sem ações, edição nem resumo). */
  compacto?: boolean;
}

const CardDUComponent = ({
  processo,
  p: pAntigo,
  ehAdmin = false,
  onEdit,
  onDelete,
  onMove,
  onReativarProcesso,
  siteSettings,
  showActions = true,
  isDragging = false,
  naoLido = false,
  onMarcarComoLido,
  corDestaque,
  compacto = false,
}: CardDUProps) => {
  const p = processo || pAntigo!;
  const { user } = useAuth();
  const marcarComoLido = () => onMarcarComoLido?.(p.id);
  // CORREÇÃO: garantir uso de 'corDestaque' (com 'a')
  const fundoDestaque = /^#([0-9a-fA-F]{6})$/.test(corDestaque || "") ? `${corDestaque}33` : undefined;
  const nivelDU = nivelUrgenciaDU(p.prazoFatal || p.finalPrazo, siteSettings);
  const totalReiteracoes = contarReiteracoes(p.pedidoSubsidios);
  const ultimaReiteracao = ultimaReiteracaoEnviada(p.pedidoSubsidios);

  const { attributes, listeners, setNodeRef, transform, isDragging: isBeingDragged } = useDraggable({
    id: p.id,
    disabled: isDragging,
  });

  const style = {
    transform: CSS.Translate.toString(transform),
    ...(corDestaque
      ? {
          borderLeftColor: corDestaque,
          borderLeftWidth: "4px",
          backgroundColor: fundoDestaque,
        }
      : {}),
  };

  const situacaoSubsidio = p.pedidoSubsidios?.situacaoFluxo;
  const badgeAcaoChefia = getBadgeSituacaoDUContextual({
    situacaoFluxo: situacaoSubsidio,
    status: p.status,
    responsavel: p.responsavel,
  });

  const [modalAcoesDU, setModalAcoesDU] = useState(false);
  const [modalDetalhes, setModalDetalhes] = useState(false);
  const [modalDocumentos, setModalDocumentos] = useState(false);
  const [modalChat, setModalChat] = useState(false);
  const [alertExcluir, setAlertExcluir] = useState(false);
  const [alertDesfazer, setAlertDesfazer] = useState(false);
  const [modalReativar, setModalReativar] = useState(false);
  const [motivoReabertura, setMotivoReabertura] = useState("");
  const [novoPrazoFatal, setNovoPrazoFatal] = useState("");
  const [reativando, setReativando] = useState(false);
  const [desfazendo, setDesfazendo] = useState(false);

  const nomeAutorBase = user?.nomeGuerra || user?.nome || user?.email?.split("@") || "Sistema";
  const autorMilitar = user?.posto ? `${user.posto} ${nomeAutorBase}`.trim() : nomeAutorBase;
  const autorId = user?.uid || "sistema";

  const abrirReativacao = () => {
    setMotivoReabertura("");
    // Começa vazio de propósito — o prazo fatal antigo já venceu (é por isso
    // que o processo está sendo reaberto), então não faz sentido pré-marcar
    // essa data como se já estivesse certa.
    setNovoPrazoFatal("");
    setModalReativar(true);
  };

  const reativarProcesso = async () => {
    if (!onReativarProcesso) return;
    if (!motivoReabertura.trim()) {
      toast.error("Informe o motivo da reabertura.");
      return;
    }
    // Novo prazo fatal é obrigatório pra qualquer um que reabrir — o antigo
    // já está vencido, então reabrir sem definir um novo deixaria o processo
    // "atrasado" desde o primeiro segundo.
    if (!novoPrazoFatal) {
      toast.error("Informe o novo prazo fatal.");
      return;
    }
    // V-fix F18/F20 — Mesma validação client-side que o CardPA já tinha:
    // sem isso, só o handler no servidor rejeitava um prazo no passado, e
    // como esse handler apenas mostrava o toast e retornava (sem lançar
    // erro), o modal fechava como se tivesse dado certo — forçando reabrir
    // o modal do zero pra tentar de novo.
    if (novoPrazoFatal < dataCivilAtual()) {
      toast.error("O novo prazo fatal não pode estar no passado.");
      return;
    }
    try {
      setReativando(true);
      await Promise.resolve(onReativarProcesso(p.id, { motivo: motivoReabertura.trim(), novoPrazoFatal }));
      setModalReativar(false);
      setMotivoReabertura("");
      setNovoPrazoFatal("");
    } catch {
      // Erro já reportado via toast dentro do handler; mantém o modal
      // aberto para o usuário corrigir e tentar de novo.
    } finally {
      setReativando(false);
    }
  };

  const registrarHistoricoDesfazer = async (texto: string) => {
    const agoraISO = new Date().toISOString();
    const historicoRef = collection(db, `processos/${p.id}/historico`);
    await addDoc(historicoRef, { autor: autorMilitar, autorId, texto, timestamp: agoraISO });
    const mensagensRef = doc(db, "mensagens", p.id);
    const mensagensSnap = await getDoc(mensagensRef);
    const historicoExistente = mensagensSnap.exists() ? (mensagensSnap.data()?.historico || []) : [];
    await setMensagemDoc(mensagensRef, {
      historico: [
        ...historicoExistente,
        { id: crypto.randomUUID(), autor: autorMilitar, autorId, texto, timestamp: agoraISO },
      ],
    });
  };

  // V-fix 1.6 — Uma mensagem de chat sobrescreve `descricao` (para aparecer
  // como "Último Movimento" no card), mas não é o que o Desfazer reverte —
  // ele volta ao estado anterior ao movimento real de fluxo. Com chat no
  // meio, `descricao` já não descreve esse movimento; usa o texto guardado
  // em `ultimaAcaoFluxo.descricaoNoMomento` (doc antigo, sem o campo: cai no
  // texto atual mesmo, como já era).
  const descricaoMovimentoReal = String(p.ultimaAcaoFluxo?.descricaoNoMomento || p.descricao || "").trim();

  const desfazerUltimaAcao = async () => {
    const snapshot = p.ultimaAcaoFluxo?.previousDoc;
    if (!snapshot) {
      toast.error("Não há ação para desfazer neste processo.");
      return;
    }
    try {
      setDesfazendo(true);
      // Diz qual ação foi desfeita — não necessariamente o "Último Movimento"
      // exibido no card, que pode já ter sido sobrescrito por uma mensagem
      // de chat (ver descricaoMovimentoReal acima).
      const acaoDesfeita = descricaoMovimentoReal;
      const textoMovimento = `Última ação desfeita por ${autorMilitar}`
        + `${acaoDesfeita ? ` ("${acaoDesfeita}")` : ""}.`;
      const processoRef = doc(db, "processos", p.id);
      await setDoc(processoRef, {
        ...snapshot,
        descricao: textoMovimento,
        atualizadoEm: Timestamp.now(),
        atualizadoPorNome: autorMilitar,
        ultimaAcaoFluxo: null,
      });
      await registrarHistoricoDesfazer(textoMovimento);
      toast.success("Última ação desfeita com sucesso.");
    } catch (error) {
      console.error("Erro ao desfazer última ação:", error);
      registrarErro("CardDU.desfazerUltimaAcao", error, { processoId: p.id });
      toast.error("Não foi possível desfazer a última ação.");
    } finally {
      setDesfazendo(false);
    }
  };

  const confirmarExclusao = () => {
    if (onDelete) {
      onDelete(p.id);
      setAlertExcluir(false);
    }
  };

  // V-fix 2.1 — Sem Prazo Fatal, `p.prazo` herda a data do próprio fluxo
  // (pedidoSubsidios.dataPrazo/prazoResposta — ver useProcessos.ts), que não
  // é o Prazo Interno de fato (esse, nesse caso, está vazio no cadastro).
  // Usa sempre o rótulo do fluxo pra essa data, nunca "Interno".
  const prazoFluxoDU = p.pedidoSubsidios?.dataPrazo || p.pedidoSubsidios?.prazoResposta;
  const ehPrazoDoFluxo = prazoInternoEhDoFluxo(p, p.pedidoSubsidios);
  const jaMostraSubsidios = situacaoSubsidio === "AGUARDANDO_RESPOSTA" && Boolean(p.pedidoSubsidios?.prazoResposta);

  return (
    <>
      <Card
        ref={setNodeRef}
        style={style}
        {...listeners}
        {...attributes}
        className={`p-4 shadow-sm border-l-4 transition-all relative group ${compacto ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"} min-w-0 max-w-full ${p.isMS ? "bg-red-50 border-red-200 border-l-red-600 hover:shadow-lg" : "bg-white border-l-sky-600 hover:shadow-md"} ${isBeingDragged ? "opacity-30 scale-95" : ""} ${naoLido ? "font-bold" : ""}`}
        onClick={() => {
          if (!isBeingDragged && !isDragging) {
            marcarComoLido();
            if (compacto) setModalDocumentos(true);
            else setModalDetalhes(true);
          }
        }}
      >
        {p.isMS && (
          <div className="-mx-4 -mt-4 mb-3 px-4 py-2 bg-red-700 text-red-50 border-b border-red-800 rounded-t-md">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.14em]">
              <AlertCircle className="w-3.5 h-3.5" /> Mandado de Segurança / Urgente
            </div>
          </div>
        )}

        <div className="flex flex-col gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200">DU</span>
              <span className="text-xs font-mono font-bold text-slate-500 break-all min-w-0">{p.numero}</span>
              {p.isMS && (
                <Badge variant="destructive" className="text-[10px] h-5"><AlertCircle className="w-3 h-3 mr-1" /> MS</Badge>
              )}
              {p.prioridade === "urgente" && !p.isMS && (
                <Badge variant="destructive" className="text-[10px] h-5">URGENTE</Badge>
              )}
              {p.prioridade === "normal" && (
                <Badge variant="outline" className="text-[10px] h-5">Normal</Badge>
              )}
              {p.status === "concluido" ? (
                <Badge variant="outline" className="text-[10px] h-5 border-green-400 text-green-800 bg-green-50">
                  Finalizado{p.atualizadoEm ? ` em ${formatarData(p.atualizadoEm)}` : ""}
                </Badge>
              ) : p.processoReaberto ? (
                <Badge variant="outline" className="text-[10px] h-5 border-blue-300 text-blue-700 bg-blue-50">Processo reaberto</Badge>
              ) : badgeAcaoChefia ? (
                <Badge variant="outline" className="text-[10px] h-5 border-amber-300 text-amber-700 bg-amber-50">{badgeAcaoChefia}</Badge>
              ) : null}
              {situacaoSubsidio === "MESA_ASSESSOR" && p.pedidoSubsidios?.assinaturaPendentePorDecurso === true && p.status !== "concluido" && (
                <Badge variant="outline" className="text-[10px] h-5 border-rose-300 text-rose-700 bg-rose-50" title="Voltou de Aguardando Assinatura por decurso de prazo: falta registrar a assinatura.">
                  Assinatura pendente (decurso)
                </Badge>
              )}
              {totalReiteracoes > 0 && (
                <Badge variant="outline" className="text-[10px] h-5 border-indigo-300 text-indigo-700 bg-indigo-50">Reiterações: {totalReiteracoes}</Badge>
              )}
            </div>
          </div>

          <h4 className="font-bold text-sm text-slate-800 leading-tight line-clamp-2">{p.tipoAcao}</h4>

          <div className="flex items-center gap-3 text-[11px] flex-wrap">
            {p.prazo && !ehPrazoDoFluxo && (
              <div className="flex items-center gap-1 text-blue-600">
                <Clock className="w-3 h-3" /> <span className="font-semibold">Interno:</span> <span>{formatarData(p.prazo)}</span>
              </div>
            )}
            {p.prazoFatal && (
              <div className={`flex items-center gap-1 ${diasRestantes(p.prazoFatal) <= 5 ? "text-red-600 font-bold" : "text-orange-600"}`}>
                <AlertCircle className="w-3 h-3" /> <span className="font-semibold">Fatal:</span> <span>{formatarData(p.prazoFatal)}</span>
              </div>
            )}
            {jaMostraSubsidios && (
              <div className="flex items-center gap-1 text-indigo-600">
                <Clock className="w-3 h-3" /> <span className="font-semibold">Subsídios:</span> <span>{formatarData(p.pedidoSubsidios?.prazoResposta)}</span>
              </div>
            )}
            {!jaMostraSubsidios && ehPrazoDoFluxo && (
              <div className="flex items-center gap-1 text-indigo-600">
                <Clock className="w-3 h-3" /> <span className="font-semibold">Resposta:</span> <span>{formatarData(prazoFluxoDU)}</span>
              </div>
            )}
            {ultimaReiteracao && (
              <div className="flex items-center gap-1 text-indigo-700 basis-full">
                <RefreshCw className="w-3 h-3 shrink-0" />
                <span className="font-semibold">{rotuloReiteracao(ultimaReiteracao.ordem)}:</span>
                <span className="break-all">{ultimaReiteracao.numero}</span>
                {ultimaReiteracao.prazo && <span>· prazo {dataCurta(ultimaReiteracao.prazo)}</span>}
                {totalReiteracoes > 1 && <span className="text-indigo-500">({totalReiteracoes} no total)</span>}
              </div>
            )}
          </div>

          {(p.status === "concluido"
            ? foiConcluidoForaDoPrazo(p.prazoFatal || p.finalPrazo, p.atualizadoEm)
            : nivelDU === "vencido_critico") && (
            <span className={`inline-flex items-center gap-1 self-start rounded-full bg-red-600 text-white text-[10px] font-bold px-2 py-0.5 uppercase tracking-wide ${p.status === "concluido" ? "" : "animate-pulse"}`}>
              <AlertCircle className="w-3 h-3" />
              {p.status === "concluido"
                ? `Concluído Fora do Prazo${p.atualizadoEm ? ` em ${formatarData(p.atualizadoEm)}` : ""}`
                : "Vencido"}
            </span>
          )}

          <div className="text-xs text-slate-600 space-y-1 min-w-0">
            <p className="flex items-start gap-1 min-w-0 break-words"><User className="w-3 h-3 mt-0.5 shrink-0" /> <span className="min-w-0"><strong>Parte:</strong> {p.cliente}</span></p>
            {p.dataEntrada && (
              <p className="flex items-start gap-1 text-slate-500"><Calendar className="w-3 h-3 mt-0.5 shrink-0" /> <span><strong>Entrada:</strong> {formatarData(p.dataEntrada)}</span></p>
            )}
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1 min-w-0">
              {p.secaoDU && <p className="flex items-start gap-1 min-w-0 break-words"><Building2 className="w-3 h-3 mt-0.5 shrink-0" /> <span className="min-w-0"><strong>Seção:</strong> {p.secaoDU}</span></p>}
              {p.origemDU && <p className="flex items-start gap-1 min-w-0 break-words"><Mail className="w-3 h-3 mt-0.5 shrink-0" /> <span className="min-w-0"><strong>Origem:</strong> {p.origemDU}</span></p>}
            </div>
            {p.responsavel && (
              <p className="flex items-start gap-1 text-sky-700 font-semibold min-w-0 break-words"><User className="w-3 h-3 mt-0.5 shrink-0" /> <span className="min-w-0">Assessor: {p.responsavel}</span></p>
            )}
          </div>

          {!compacto && (
            <div className="rounded-lg border border-sky-100 bg-sky-50/60 px-3 py-2">
              <div className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wide text-sky-700 mb-1">
                <Sparkles className="w-3 h-3" /> Resumo
              </div>
              <div className="text-[11px] text-slate-600 leading-snug break-words">{gerarResumoDU(p)}</div>
            </div>
          )}
          {compacto && (
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
              <Button
                size="sm"
                variant="outline"
                className="border-slate-300 text-slate-600 text-xs h-9"
                onClick={(e) => { e.stopPropagation(); marcarComoLido(); setModalChat(true); }}
              >
                <MessageSquare className="w-3 h-3 mr-1" /> Chat
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="border-sky-300 text-sky-700 text-xs h-9"
                onClick={(e) => { e.stopPropagation(); marcarComoLido(); setModalDocumentos(true); }}
              >
                <FileText className="w-3 h-3 mr-1" /> Documentos
              </Button>
            </div>
          )}
          {showActions && !compacto && (
            <div className="space-y-2 mt-3 pt-3 border-t border-slate-100">
              <div className="grid grid-cols-3 gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="border-sky-300 text-sky-700 hover:bg-sky-50 text-[11px] h-9 disabled:opacity-60 whitespace-nowrap"
                  onClick={(e) => { e.stopPropagation(); marcarComoLido(); setModalAcoesDU(true); }}
                >
                  <Send className="w-3 h-3 mr-1 shrink-0" /> Ação
                </Button>
                {onEdit && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-amber-300 text-amber-700 hover:bg-amber-50 text-xs h-9"
                    onClick={(e) => { e.stopPropagation(); marcarComoLido(); onEdit(p); }}
                  >
                    <FileEdit className="w-3 h-3 mr-1" /> Editar
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  className="border-slate-300 text-slate-600 hover:bg-slate-50 text-xs h-9"
                  onClick={(e) => { e.stopPropagation(); marcarComoLido(); setModalChat(true); }}
                >
                  <MessageSquare className="w-3 h-3 mr-1" /> Chat
                </Button>
              </div>

              <div className={`grid gap-2 ${p.status === "concluido" ? "grid-cols-3" : "grid-cols-2"}`}>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-indigo-300 text-indigo-700 hover:bg-indigo-50 text-xs h-9"
                  disabled={!p.ultimaAcaoFluxo?.previousDoc || desfazendo}
                  title={descricaoMovimentoReal ? `Desfazer: ${descricaoMovimentoReal}` : undefined}
                  onClick={(e) => { e.stopPropagation(); marcarComoLido(); setAlertDesfazer(true); }}
                >
                  <RotateCcw className="w-3 h-3 mr-1" /> {desfazendo ? "Desfazendo..." : "Desfazer"}
                </Button>
                {p.status === "concluido" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-blue-300 text-blue-700 hover:bg-blue-50 text-xs h-9"
                    onClick={(e) => { e.stopPropagation(); marcarComoLido(); abrirReativacao(); }}
                  >
                    <RotateCcw className="w-3 h-3 mr-1" /> Reabrir
                  </Button>
                )}
                {onDelete && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-red-300 text-red-600 hover:bg-red-50 text-xs h-9 font-semibold"
                    onClick={(e) => { e.stopPropagation(); marcarComoLido(); setAlertExcluir(true); }}
                  >
                    <Trash2 className="w-3 h-3 mr-1" /> Excluir
                  </Button>
                )}
              </div>
            </div>
          )}

          {p.descricao && (
            <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <div className="text-[10px] font-black uppercase tracking-wide text-slate-500 mb-1">Último Movimento</div>
              <div className="text-xs text-slate-700 leading-snug line-clamp-2">{p.descricao}</div>
            </div>
          )}
        </div>
      </Card>

      <Suspense fallback={null}>
        {modalAcoesDU && <AcoesDUModalNovo open={modalAcoesDU} onOpenChange={setModalAcoesDU} processoId={p.id} numeroProcesso={p.numero} onSuccess={() => {}} />}
      </Suspense>

      {modalDetalhes && <DetalhesModalDU open={modalDetalhes} onOpenChange={setModalDetalhes} processo={p} somenteLeitura={compacto} />}
      {modalDocumentos && <DocumentosProcessoModal open={modalDocumentos} onOpenChange={setModalDocumentos} processo={p} />}
      {modalChat && <ChatModal open={modalChat} onOpenChange={setModalChat} processo={p} />}

      {modalReativar && (
        <Dialog open={modalReativar} onOpenChange={setModalReativar}>
          <DialogContent onClick={(e) => e.stopPropagation()}>
            <DialogHeader>
              <DialogTitle>Reabrir Processo {p.numero}</DialogTitle>
              <DialogDescription>
                Informe o motivo da reabertura e defina o novo prazo fatal.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor={`motivo-${p.id}`}>Motivo da reabertura *</Label>
                <Textarea id={`motivo-${p.id}`} value={motivoReabertura} onChange={(e) => setMotivoReabertura(e.target.value)} placeholder="Descreva o motivo" rows={3} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`prazo-fatal-${p.id}`}>Novo prazo fatal *</Label>
                <Input id={`prazo-fatal-${p.id}`} type="date" min={dataCivilAtual()} value={novoPrazoFatal} onChange={(e) => setNovoPrazoFatal(e.target.value)} />
                {novoPrazoFatal.trim() && !ehDiaUtil(novoPrazoFatal) && (
                  <p className="text-[11px] font-semibold text-amber-700">
                    ⚠️ Essa data cai num fim de semana ou feriado nacional.
                  </p>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalReativar(false)} disabled={reativando}>Cancelar</Button>
              <Button type="button" onClick={reativarProcesso} disabled={reativando || !onReativarProcesso}>
                {reativando ? "Reabrindo..." : "Confirmar Reabertura"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {alertExcluir && (
        <AlertDialog open={alertExcluir} onOpenChange={setAlertExcluir}>
          <AlertDialogContent onClick={(e) => e.stopPropagation()}>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 text-red-600"><Trash2 className="w-5 h-5" /> Excluir Processo?</AlertDialogTitle>
              <AlertDialogDescription className="space-y-2">
                <p className="font-semibold text-slate-900">Você está prestes a excluir permanentemente:</p>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-sm">
                  <p><strong>Número:</strong> {p.numero}</p>
                  <p><strong>Tipo:</strong> {p.tipoAcao}</p>
                  <p><strong>Parte:</strong> {p.cliente}</p>
                  <p><strong>Responsável:</strong> {p.responsavel}</p>
                </div>
                <p className="text-red-600 font-semibold">Esta ação não pode ser desfeita!</p>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={(e) => e.stopPropagation()}>Cancelar</AlertDialogCancel>
              <AlertDialogAction onClick={(e) => { e.stopPropagation(); confirmarExclusao(); }} className="bg-red-600 hover:bg-red-700 text-white">Sim, Excluir</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {alertDesfazer && (
        <AlertDialog open={alertDesfazer} onOpenChange={setAlertDesfazer}>
          <AlertDialogContent onClick={(e) => e.stopPropagation()}>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 text-indigo-700">
                <RotateCcw className="w-5 h-5" /> Desfazer ação?
              </AlertDialogTitle>
              <AlertDialogDescription className="space-y-2">
                <p>O processo volta ao estado anterior a este movimento:</p>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-sm text-slate-900">
                  {descricaoMovimentoReal || "Última ação registrada no fluxo."}
                </div>
                {descricaoMovimentoReal !== String(p.descricao || "").trim() && (
                  <p className="text-amber-700 text-xs font-semibold">
                    Não é a mesma coisa que o "Último Movimento" mostrado no card — isso é só a mensagem mais
                    recente do chat.
                  </p>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={(e) => e.stopPropagation()}>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => { e.stopPropagation(); setAlertDesfazer(false); void desfazerUltimaAcao(); }}
                className="bg-indigo-700 hover:bg-indigo-800 text-white"
              >
                Sim, Desfazer
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
};

export const CardDU = memo(CardDUComponent, (prevProps, nextProps) => {
  if (prevProps.isDragging !== nextProps.isDragging) return false;
  if (prevProps.naoLido !== nextProps.naoLido) return false;
  // Precisa vir ANTES do atalho "pPrev === pNext" abaixo: a cor do assessor
  // é carregada de forma assíncrona (getDocs separado) e não faz parte do
  // objeto `processo`, então o objeto pode continuar o mesmo entre renders
  // enquanto só o corDestaque muda de undefined -> cor real. Se essa
  // comparação ficasse depois do atalho, o card ficava sem cor até algo
  // mais (ex.: clicar, mudando `naoLido`) forçar um re-render de verdade.
  if (prevProps.corDestaque !== nextProps.corDestaque) return false;

  const pPrev = prevProps.processo || prevProps.p;
  const pNext = nextProps.processo || nextProps.p;

  if (pPrev === pNext) return true;
  if (!pPrev || !pNext) return pPrev === pNext;

  const psPrev = pPrev.pedidoSubsidios;
  const psNext = nextProps.processo?.pedidoSubsidios ?? nextProps.p?.pedidoSubsidios;

  return (
    pPrev.id === pNext.id
    && pPrev.status === pNext.status
    && pPrev.responsavel === pNext.responsavel
    && pPrev.descricao === pNext.descricao
    && pPrev.prazoFatal === pNext.prazoFatal
    && pPrev.finalPrazo === pNext.finalPrazo
    && pPrev.prazo === pNext.prazo
    && pPrev.processoReaberto === pNext.processoReaberto
    && pPrev.isMS === pNext.isMS
    && pPrev.atualizadoEm === pNext.atualizadoEm
    && (psPrev?.situacaoFluxo ?? null) === (psNext?.situacaoFluxo ?? null)
    && (psPrev?.assinaturaPendentePorDecurso ?? false) === (psNext?.assinaturaPendentePorDecurso ?? false)
    && (psPrev?.reiteracoes ?? null) === (psNext?.reiteracoes ?? null)
    && (psPrev?.reiteracoesLista?.length ?? 0) === (psNext?.reiteracoesLista?.length ?? 0)
    && ultimaReiteracaoEnviada(psPrev)?.numero === ultimaReiteracaoEnviada(psNext)?.numero
    && (psPrev?.prazoResposta ?? null) === (psNext?.prazoResposta ?? null)
  );
});
