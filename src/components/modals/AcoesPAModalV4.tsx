import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addDoc, collection, doc, getDoc, Timestamp, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { calcularPrazoDiligenciaComplementar, dataCivilAtual, fimProrrogacaoPA, formatarData, obterRegraPrazoPA } from "@/lib/prazo";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import {
  LABEL_SITUACAO_PA,
  type SituacaoFluxoPA,
} from "@/types/processo";
import type { SiteSettings } from "@/types/siteSettings";

// ---------------------------------------------------------------------------
// V4.0 — AcoesPAModalV4 (orquestrador de Processos Administrativos)
// V5.3: substituiu definitivamente o `AcoesPAModalNovo` legado. Implementa a
// máquina de estados em 6+1 etapas. NÃO substitui o modal antigo: deve
// ser plugado nas listas/Kanban somente após validação manual.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// V4.4 — Tradutor heurístico de PAs legados.
// Processos PA criados antes da migração não possuem `situacaoFluxoPA`.
// Inferimos a etapa nova lendo as variáveis legadas (dataInicioPrazo,
// dataAssinatura, aguardandoAssinaturaCmt, descricao). Mantemos a ordem
// dos checks do mais avançado para o mais inicial — o primeiro match vence.
// ---------------------------------------------------------------------------
const getSituacaoInicial = (p: Record<string, unknown>): SituacaoFluxoPA => {
  // 1. Já migrado: confia na fase salva.
  const sitNova = p.situacaoFluxoPA as SituacaoFluxoPA | undefined;
  if (sitNova) return sitNova;

  // 2. Finalizado.
  if (p.finalizado || p.status === "concluido") return "FINALIZADO";

  // 3. Fase de Solução (heurística textual em descricao).
  const desc = ((p.descricao as string | undefined) || "").toLowerCase();
  if (desc.includes("confecção da solução") || desc.includes("confeccao da solucao") || desc.includes("parecer")) {
    return "FAZENDO_SOLUCAO";
  }

  // 4. Prazo iniciado → autos com o Encarregado.
  if (p.dataInicioPrazo) return "COM_ENCARREGADO";

  // 5. Portaria assinada (ou status legado AGUARDANDO_PRAZO), aguardando entrega.
  if (
    p.dataAssinatura
    || p.portariaAssinadaEm
    || ((p.situacaoFluxo as string | undefined) || "").toString().toUpperCase() === "AGUARDANDO_PRAZO"
  ) {
    return "AGUARDANDO_ENTREGA";
  }

  // 6. Na Chefia/Cmt aguardando a caneta.
  const sitLegado = ((p.situacaoFluxo as string | undefined) || "").toString().toUpperCase();
  if (sitLegado === "AGUARDANDO_CHEFIA" || p.aguardandoAssinaturaCmt) return "ASSINANDO_PORTARIA";

  // 7. Fallback real: minuta sendo elaborada.
  return "FAZENDO_PORTARIA";
};

interface AcoesPAModalV4Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  processoId: string;
  numeroProcesso: string;
  // V9.29 — Usado para os prazos de Solução/Parecer e Assinatura da Solução
  // configuráveis em Ajustes do Site (antes hardcoded em 10 e 5 dias).
  siteSettings?: SiteSettings;
  onSuccess?: () => void;
}

export function AcoesPAModalV4({
  open,
  onOpenChange,
  processoId,
  numeroProcesso,
  siteSettings,
  onSuccess,
}: AcoesPAModalV4Props) {
  const { user } = useAuth();
  const nomeAutorBase = user?.nomeGuerra || user?.nome || user?.email?.split("@")[0] || "Sistema";
  const autorMilitar = user?.posto ? `${user.posto} ${nomeAutorBase}`.trim() : nomeAutorBase;

  const [dataCiente, setDataCiente] = useState<string>("");
  const [salvando, setSalvando] = useState(false);
  const [carregando, setCarregando] = useState<boolean>(true);
  const [parte, setParte] = useState<string>("");
  const [situacaoAtualState, setSituacaoAtualState] = useState<SituacaoFluxoPA>("FAZENDO_PORTARIA");
  const [tipoPA, setTipoPA] = useState<string>("");
  // V9.z — Ver AcoesPAModalV4 "FAZENDO_SOLUCAO"/"ASSINANDO_SOLUCAO" abaixo.
  const [tipoSolucaoPA, setTipoSolucaoPA] = useState<"definitiva" | "diligencia_complementar">("definitiva");

  // V9.2 — Recebimento manual de autos (fase COM_ENCARREGADO). Só a data de
  // recebimento é confirmada pelo assessor; o prazo para a Solução é sempre
  // calculado automaticamente a partir dela (dias do sistema, Ajustes do Site).
  const [isRecebendoAutos, setIsRecebendoAutos] = useState<boolean>(false);
  const [dataRecebimento, setDataRecebimento] = useState<string>("");

  // V9.z — Pedido de Prorrogação direto aqui (sem abrir o Cadastro inteiro).
  // Só pede nº/data do documento e a data inicial — dias e data final vêm
  // sempre do sistema (obterRegraPrazoPA), nunca digitados.
  const [isSolicitandoProrrogacao, setIsSolicitandoProrrogacao] = useState<boolean>(false);
  const [docProrrogacao, setDocProrrogacao] = useState<string>("");
  const [dataDocProrrogacao, setDataDocProrrogacao] = useState<string>("");
  const [dataInicioProrrogacao, setDataInicioProrrogacao] = useState<string>("");

  // V9.19 — ASSINANDO_SOLUCAO: devolver para correção (com motivo) ou
  // registrar a publicação do aditamento (nº + data), antes de finalizar.
  const [isDevolvendoCorrecao, setIsDevolvendoCorrecao] = useState<boolean>(false);
  const [motivoDevolucao, setMotivoDevolucao] = useState<string>("");
  const [isRegistrandoPublicacao, setIsRegistrandoPublicacao] = useState<boolean>(false);
  const [numeroAditamento, setNumeroAditamento] = useState<string>("");
  const [dataAditamento, setDataAditamento] = useState<string>("");
  // V9.z — Só usado quando tipoSolucaoPA === "diligencia_complementar": data
  // que o próprio assessor registra para começar a contar o novo prazo (não
  // é a data de publicação do aditamento).
  const [dataInicioDiligencia, setDataInicioDiligencia] = useState<string>("");

  // V9.z — AGUARDANDO_MPM (exclusivo IPM): manifestação do MPM depois da
  // Solução assinada, sem publicação — Arquivamento, Denúncia (com nº do
  // processo penal) ou Pedido de Diligência Complementar (volta ao
  // Encarregado com novo prazo, iniciado pelo assessor).
  const [isRegistrandoDenuncia, setIsRegistrandoDenuncia] = useState<boolean>(false);
  const [numeroProcessoPenal, setNumeroProcessoPenal] = useState<string>("");
  const [isPedindoDiligenciaMPM, setIsPedindoDiligenciaMPM] = useState<boolean>(false);
  const [dataInicioDiligenciaMPM, setDataInicioDiligenciaMPM] = useState<string>("");
  // V9.z — "Outras" manifestações do MPM (ex.: declínio de competência):
  // texto livre, finaliza o processo igual ao Arquivamento.
  const [isRegistrandoOutraManifestacao, setIsRegistrandoOutraManifestacao] = useState<boolean>(false);
  const [textoOutraManifestacao, setTextoOutraManifestacao] = useState<string>("");

  // V9.z — IPM: a 1ª prorrogação é decisão interna do Comandante (documento
  // tradicional). Da 2ª em diante, depende de manifestação do MPM — sem
  // número de documento nenhum nesse momento; só quando o MPM se manifestar
  // é que o assessor registra a data de início da nova prorrogação.
  const [prorrogacoesCount, setProrrogacoesCount] = useState<number>(0);
  const [prorrogacaoPendenteMPM, setProrrogacaoPendenteMPM] = useState<boolean>(false);
  const [isResolvendoProrrogacaoMPM, setIsResolvendoProrrogacaoMPM] = useState<boolean>(false);
  const [dataInicioProrrogacaoMPM, setDataInicioProrrogacaoMPM] = useState<string>("");

  // ---------------- Carga ----------------
  useEffect(() => {
    if (!open || !processoId) return;
    let cancelado = false;
    setCarregando(true);
    (async () => {
      try {
        const snap = await getDoc(doc(db, "processos", processoId));
        if (cancelado) return;
        const data = snap.exists() ? (snap.data() as Record<string, unknown>) : {};
        // V4.4 — Tradutor heurístico aplicado na carga.
        const sit = getSituacaoInicial(data);
        setSituacaoAtualState(sit);
        setParte(((data?.cliente as string | undefined) || "").toString());
        setTipoPA(((data?.tipoPA as string | undefined) || "").toString());
        setTipoSolucaoPA(
          (data?.tipoSolucaoPA as string | undefined) === "diligencia_complementar"
            ? "diligencia_complementar"
            : "definitiva",
        );
        setProrrogacoesCount(Array.isArray(data?.prorrogacoes) ? (data.prorrogacoes as unknown[]).length : 0);
        setProrrogacaoPendenteMPM(data?.prorrogacaoPendenteMPM === true);

        // --- ADIÇÃO: AUTO-PREENCHIMENTO DA DATA DE CIENTE ---
        // Se o processo estiver aguardando entrega, preenche com hoje.
        if (sit === "AGUARDANDO_ENTREGA") {
          setDataCiente(dataCivilAtual());
        }
        // ----------------------------------------------------
      } catch (error) {
        console.error("Erro ao carregar fluxo PA:", error);
        toast.error("Não foi possível carregar o fluxo do processo.");
      } finally {
        if (!cancelado) setCarregando(false);
      }
    })();
    return () => {
      cancelado = true;
    };
  }, [open, processoId]);

  const situacaoAtual: SituacaoFluxoPA = useMemo(() => situacaoAtualState, [situacaoAtualState]);

  const somarDiasISO = (baseISO: string, dias: number) => {
    const base = baseISO ? new Date(`${baseISO}T00:00:00`) : new Date();
    if (Number.isNaN(base.getTime())) {
      const hoje = new Date();
      return new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + dias).toISOString().slice(0, 10);
    }
    const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dias);
    return dt.toISOString().slice(0, 10);
  };

  // ---------------- Persistência ----------------
  const avancarFluxo = async (
    novaSituacao: SituacaoFluxoPA,
    extraData: Record<string, unknown> = {},
    msgHistorico: string,
  ) => {
    if (!processoId || !user) return;
    setSalvando(true);
    try {
      const processoRef = doc(db, "processos", processoId);
      // V9.z — Snapshot do doc ANTES da transição, para o botão "Desfazer"
      // (CardPA) poder restaurar — esse fluxo nunca gravava isso, então
      // Desfazer ficava sempre desabilitado para qualquer PA.
      const snapAntes = await getDoc(processoRef);
      const dataAntes = (snapAntes.exists() ? snapAntes.data() : {}) as Record<string, unknown>;
      const previousDoc = { ...dataAntes };
      delete previousDoc.ultimaAcaoFluxo;

      const payload: Record<string, unknown> = {
        situacaoFluxoPA: novaSituacao,
        // V9.18 — "Último Movimento" (descricao) sempre reflete a transição
        // atual por padrão. Metade dos botões esquecia de setar isto, então
        // o card ficava preso ao texto de uma etapa anterior. extraData pode
        // sobrescrever com um texto mais específico quando precisar.
        descricao: msgHistorico,
        atualizadoEm: Timestamp.now(),
        atualizadoPorNome: autorMilitar,
        ...extraData,
        ultimaAcaoFluxo: {
          tipo: "PA",
          criadoEm: new Date().toISOString(),
          criadoPorNome: autorMilitar,
          previousDoc,
        },
      };
      if (novaSituacao === "FINALIZADO") {
        payload.finalizado = true;
      }
      await updateDoc(processoRef, payload);
      await addDoc(collection(db, `processos/${processoId}/historico`), {
        autor: autorMilitar,
        autorId: user.uid || "sistema",
        texto: msgHistorico,
        timestamp: new Date().toISOString(),
      });
      toast.success("Fluxo PA atualizado.");
      if (onSuccess) onSuccess();
      onOpenChange(false);
    } catch (error) {
      console.error("Erro ao avançar fluxo PA:", error);
      toast.error("Não foi possível atualizar o fluxo PA.");
    } finally {
      setSalvando(false);
    }
  };

  // V9.z — Pedido de Prorrogação: lê o doc atual para não perder as
  // prorrogações já registradas (acrescenta, nunca substitui a lista), soma
  // os dias do sistema (por tipoPA) à data inicial informada pelo assessor,
  // e grava o novo Prazo Final como o efetivo da prorrogação mais recente.
  const confirmarProrrogacao = async () => {
    if (!processoId) return;
    if (!docProrrogacao.trim() || !dataDocProrrogacao || !dataInicioProrrogacao) {
      toast.error("Preencha o documento, a data do documento e a data inicial.");
      return;
    }
    setSalvando(true);
    try {
      const snap = await getDoc(doc(db, "processos", processoId));
      const dadosAtuais = (snap.exists() ? snap.data() : {}) as Record<string, unknown>;
      const prorrogacoesAtuais = Array.isArray(dadosAtuais.prorrogacoes)
        ? (dadosAtuais.prorrogacoes as Array<Record<string, unknown>>)
        : [];

      const { diasProrrogacao } = obterRegraPrazoPA(tipoPA, siteSettings);
      const novoFim = fimProrrogacaoPA(dataInicioProrrogacao, diasProrrogacao) || dataInicioProrrogacao;

      const novaProrrogacao = {
        doc: docProrrogacao.trim(),
        dias: diasProrrogacao,
        inicio: dataInicioProrrogacao,
        fim: novoFim,
        em: dataDocProrrogacao,
        por: autorMilitar,
      };

      await avancarFluxo(
        "COM_ENCARREGADO",
        {
          prorrogacoes: [...prorrogacoesAtuais, novaProrrogacao],
          prazoFatal: novoFim,
          finalPrazo: novoFim,
          prazoFatalOverride: novoFim,
        },
        `Prorrogação solicitada: ${docProrrogacao.trim()} (${formatarData(dataDocProrrogacao)}). `
        + `Novo prazo: ${formatarData(novoFim)} (+${diasProrrogacao} dias a partir de ${formatarData(dataInicioProrrogacao)}).`,
      );
      setIsSolicitandoProrrogacao(false);
      setDocProrrogacao("");
      setDataDocProrrogacao("");
      setDataInicioProrrogacao("");
    } catch (error) {
      console.error("Erro ao solicitar prorrogação:", error);
      toast.error("Não foi possível registrar a prorrogação.");
    } finally {
      setSalvando(false);
    }
  };

  // V9.z — Quando o MPM se manifesta: o assessor só registra a data de
  // início (nenhum documento) — a data final e o registro na lista de
  // prorrogações são automáticos, iguais à 1ª prorrogação.
  const resolverProrrogacaoMPM = async () => {
    if (!processoId || !dataInicioProrrogacaoMPM) {
      toast.error("Informe a data de início.");
      return;
    }
    setSalvando(true);
    try {
      const snap = await getDoc(doc(db, "processos", processoId));
      const dadosAtuais = (snap.exists() ? snap.data() : {}) as Record<string, unknown>;
      const prorrogacoesAtuais = Array.isArray(dadosAtuais.prorrogacoes)
        ? (dadosAtuais.prorrogacoes as Array<Record<string, unknown>>)
        : [];

      const { diasProrrogacao } = obterRegraPrazoPA(tipoPA, siteSettings);
      const novoFim = fimProrrogacaoPA(dataInicioProrrogacaoMPM, diasProrrogacao) || dataInicioProrrogacaoMPM;

      const novaProrrogacao = {
        doc: "Manifestação do MPM",
        dias: diasProrrogacao,
        inicio: dataInicioProrrogacaoMPM,
        fim: novoFim,
        em: dataCivilAtual(),
        por: autorMilitar,
      };

      await avancarFluxo(
        "COM_ENCARREGADO",
        {
          prorrogacaoPendenteMPM: false,
          prorrogacoes: [...prorrogacoesAtuais, novaProrrogacao],
          prazoFatal: novoFim,
          finalPrazo: novoFim,
          prazoFatalOverride: novoFim,
        },
        `MPM se manifestou. Prorrogação iniciada em ${formatarData(dataInicioProrrogacaoMPM)}, `
        + `novo prazo: ${formatarData(novoFim)} (+${diasProrrogacao} dias).`,
      );
      setIsResolvendoProrrogacaoMPM(false);
      setDataInicioProrrogacaoMPM("");
    } catch (error) {
      console.error("Erro ao resolver prorrogação via MPM:", error);
      toast.error("Não foi possível registrar a manifestação do MPM.");
    } finally {
      setSalvando(false);
    }
  };

  // V4.0.1 — Classes utilitárias clonadas do AcoesDUModalNovo para garantir
  // identidade visual única entre os fluxos DU e PA.
  const PRIMARY_BTN =
    "w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold py-3 rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
  const SECONDARY_BTN =
    "w-full py-3 rounded-xl text-sm font-bold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed";
  const FORM_CONTAINER = "p-5 border border-slate-200 rounded-xl mb-4 bg-slate-50";

  // ---------------- Renderização por etapa ----------------
  const renderAcoes = () => {
    switch (situacaoAtual) {
      case "FAZENDO_PORTARIA":
        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-1">Elaboração da Portaria</h4>
            <p className="text-xs text-slate-600 mb-4">
              Conclua a minuta da Portaria e despache para assinatura da Chefia/Cmt.
            </p>
            <button
              type="button"
              disabled={salvando}
              className={PRIMARY_BTN}
              onClick={() =>
                void avancarFluxo(
                  "ASSINANDO_PORTARIA",
                  {},
                  "Minuta da Portaria despachada para a Chefia.",
                )
              }
            >
              Despachar para Chefia/Cmt
            </button>
          </div>
        );

      case "ASSINANDO_PORTARIA":
        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-1">Assinatura da Portaria</h4>
            <p className="text-xs text-slate-600 mb-4">
              Aguardando assinatura da Chefia/Cmt. Confirme quando assinada ou devolva para correção.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                disabled={salvando}
                className={`${SECONDARY_BTN} flex-1`}
                onClick={() =>
                  void avancarFluxo(
                    "FAZENDO_PORTARIA",
                    {},
                    "Chefia/Cmt devolveu a minuta da Portaria para correção.",
                  )
                }
              >
                Devolver para Correção
              </button>
              <button
                type="button"
                disabled={salvando}
                className={`${PRIMARY_BTN} flex-1`}
                onClick={() =>
                  void avancarFluxo(
                    "AGUARDANDO_ENTREGA",
                    {},
                    "Portaria assinada. Aguardando entrega ao Encarregado.",
                  )
                }
              >
                Confirmar Assinatura
              </button>
            </div>
          </div>
        );

      case "AGUARDANDO_ENTREGA":
        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-1">Entrega ao Encarregado</h4>
            <p className="text-xs text-slate-600 mb-4">
              Registre a data do ciente do Encarregado para iniciar o prazo regulamentar.
            </p>
            <div className="space-y-3">
              <div>
                <Label htmlFor="data-ciente" className="text-slate-700">
                  Data do Ciente do Encarregado
                </Label>
                <Input
                  id="data-ciente"
                  type="date"
                  value={dataCiente}
                  onChange={(e) => setDataCiente(e.target.value)}
                />
              </div>
              <button
                type="button"
                disabled={salvando || !dataCiente}
                className={PRIMARY_BTN}
                onClick={() => {
                  if (!dataCiente) {
                    toast.error("Informe a data do ciente.");
                    return;
                  }
                  void avancarFluxo(
                    "COM_ENCARREGADO",
                    {
                      dataInicioPrazo: dataCiente,
                      // V9.27 — Zera qualquer prazoFatalOverride antigo (de um
                      // ciclo anterior — devolução, prorrogação manual etc.):
                      // sem isto, o cálculo automático a partir do novo
                      // dataInicioPrazo é ignorado (override sempre vence em
                      // useProcessos), e o card fica "travado" na aba antiga
                      // mesmo com a data de início do prazo atualizada.
                      prazoFatal: null,
                      finalPrazo: null,
                      prazoFatalOverride: null,
                    },
                    "Portaria entregue ao encarregado. Prazo iniciado.",
                  );
                }}
              >
                Entregar e Iniciar Prazo
              </button>
            </div>
          </div>
        );

      case "COM_ENCARREGADO":
        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-1">{tipoPA || "Processo"} em curso</h4>
            <p className="text-xs text-slate-600 mb-4">
              Autos com o Encarregado. Receba as conclusões ou solicite prorrogação de prazo.
            </p>

            {isSolicitandoProrrogacao ? (
              <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 mt-4">
                <h5 className="text-sm font-semibold text-amber-900">Solicitar Prorrogação de Prazo</h5>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label className="text-amber-800">Nº do Documento</Label>
                    <Input
                      value={docProrrogacao}
                      onChange={(e) => setDocProrrogacao(e.target.value)}
                      placeholder="Ex: BAR nº 50"
                      className="border-amber-200"
                    />
                  </div>
                  <div>
                    <Label className="text-amber-800">Data do Documento</Label>
                    <Input
                      type="date"
                      value={dataDocProrrogacao}
                      onChange={(e) => setDataDocProrrogacao(e.target.value)}
                      className="border-amber-200"
                    />
                  </div>
                </div>
                <div>
                  <Label className="text-amber-800">Data Inicial da Prorrogação</Label>
                  <Input
                    type="date"
                    value={dataInicioProrrogacao}
                    onChange={(e) => setDataInicioProrrogacao(e.target.value)}
                    className="border-amber-200"
                  />
                  <p className="text-[11px] text-amber-700 mt-1">
                    {(() => {
                      const dias = obterRegraPrazoPA(tipoPA, siteSettings).diasProrrogacao;
                      return dataInicioProrrogacao
                        ? `Data final: ${formatarData(fimProrrogacaoPA(dataInicioProrrogacao, dias))} (+${dias} dias, automático)`
                        : `Data final calculada automaticamente (+${dias} dias a partir da data inicial)`;
                    })()}
                  </p>
                </div>
                <div className="flex gap-2 mt-2">
                  <button
                    type="button"
                    disabled={salvando || !docProrrogacao.trim() || !dataDocProrrogacao || !dataInicioProrrogacao}
                    className={PRIMARY_BTN}
                    onClick={() => void confirmarProrrogacao()}
                  >
                    Confirmar Prorrogação
                  </button>
                  <button
                    type="button"
                    className={SECONDARY_BTN}
                    disabled={salvando}
                    onClick={() => setIsSolicitandoProrrogacao(false)}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : isRecebendoAutos ? (
              <div className="space-y-3 rounded-lg border border-indigo-300 bg-indigo-50 p-4 mt-4">
                <h5 className="text-sm font-semibold text-indigo-900">Confirmar Recebimento dos Autos</h5>
                <div>
                  <Label className="text-indigo-800">Data do Recebimento</Label>
                  <Input
                    type="date"
                    value={dataRecebimento}
                    onChange={(e) => setDataRecebimento(e.target.value)}
                    className="border-indigo-200"
                  />
                  <p className="text-[11px] text-indigo-700 mt-1">
                    Prazo para a Solução calculado automaticamente ({siteSettings?.prazoSolucaoDias ?? 10} dias do sistema).
                  </p>
                </div>
                <div className="flex gap-2 mt-2">
                  <button
                    type="button"
                    disabled={salvando || !dataRecebimento}
                    className={PRIMARY_BTN}
                    onClick={() => {
                      const prazoCalculado = somarDiasISO(dataRecebimento, siteSettings?.prazoSolucaoDias ?? 10);
                      void avancarFluxo(
                        "FAZENDO_SOLUCAO",
                        {
                          dataInicioPrazo: dataRecebimento,
                          prazoFatal: prazoCalculado,
                          finalPrazo: prazoCalculado,
                          // Override manual: a data de recebimento foi confirmada
                          // pelo assessor; useProcessos respeita prazoFatalOverride
                          // em vez de recalcular.
                          prazoFatalOverride: prazoCalculado,
                          status: "andamento",
                          descricao: `Autos recebidos em ${formatarData(dataRecebimento)}. Prazo para solução: ${formatarData(prazoCalculado)}.`,
                        },
                        `Autos recebidos em ${formatarData(dataRecebimento)}. Prazo para solução: ${formatarData(prazoCalculado)}.`,
                      );
                      setIsRecebendoAutos(false);
                    }}
                  >
                    Confirmar Recebimento
                  </button>
                  <button
                    type="button"
                    className={SECONDARY_BTN}
                    disabled={salvando}
                    onClick={() => setIsRecebendoAutos(false)}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : prorrogacaoPendenteMPM ? (
              // V9.z — Rede de segurança: só é alcançável se o doc já tiver essa
              // flag (de antes dessa correção). Não há mais nenhum botão que a
              // crie — IPM só extende prazo Com o Encarregado 1x; da 2ª em
              // diante é sempre via Diligência Complementar do MPM, depois da
              // Solução (ver AGUARDANDO_MPM).
              isResolvendoProrrogacaoMPM ? (
                <div className="space-y-3 rounded-lg border border-sky-300 bg-sky-50 p-4 mt-4">
                  <h5 className="text-sm font-semibold text-sky-900">Manifestação do MPM</h5>
                  <div>
                    <Label className="text-sky-800">Data de Início da Prorrogação</Label>
                    <Input
                      type="date"
                      value={dataInicioProrrogacaoMPM}
                      onChange={(e) => setDataInicioProrrogacaoMPM(e.target.value)}
                      className="border-sky-200"
                    />
                    <p className="text-[11px] text-sky-700 mt-1">
                      {(() => {
                        const dias = obterRegraPrazoPA(tipoPA, siteSettings).diasProrrogacao;
                        return dataInicioProrrogacaoMPM
                          ? `Data final: ${formatarData(somarDiasISO(dataInicioProrrogacaoMPM, dias))} (+${dias} dias, automático)`
                          : `Data final calculada automaticamente (+${dias} dias a partir da data inicial)`;
                      })()}
                    </p>
                  </div>
                  <div className="flex gap-2 mt-2">
                    <button
                      type="button"
                      disabled={salvando || !dataInicioProrrogacaoMPM}
                      className={PRIMARY_BTN}
                      onClick={() => void resolverProrrogacaoMPM()}
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      className={SECONDARY_BTN}
                      disabled={salvando}
                      onClick={() => setIsResolvendoProrrogacaoMPM(false)}
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-sky-300 bg-sky-50 p-4 mt-4">
                  <h5 className="text-sm font-semibold text-sky-900">Aguardando Manifestação do MPM</h5>
                  <p className="text-xs text-sky-800">
                    A partir da 2ª prorrogação, o IPM depende do MPM — sem prazo corrente até ele se
                    manifestar. Quando isso ocorrer, registre a data de início abaixo.
                  </p>
                  <button
                    type="button"
                    className={PRIMARY_BTN}
                    disabled={salvando}
                    onClick={() => {
                      setDataInicioProrrogacaoMPM("");
                      setIsResolvendoProrrogacaoMPM(true);
                    }}
                  >
                    Registrar Manifestação do MPM
                  </button>
                </div>
              )
            ) : (
              <div className="space-y-2">
                {/* V9.z — IPM só tem direito a 1 prorrogação regulamentar (a do
                    Cmt, 20 dias). Da 2ª em diante, a única extensão possível é
                    a Diligência Complementar pedida pelo MPM, depois da Solução
                    assinada (ver AGUARDANDO_MPM) — não existe mais um atalho de
                    "2ª prorrogação" aqui, nem via MPM, enquanto ainda está Com
                    o Encarregado. */}
                {tipoPA === "IPM" && prorrogacoesCount >= 1 ? (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                    IPM já teve sua única prorrogação regulamentar (Cmt). Uma nova extensão de prazo só é
                    possível via Diligência Complementar pedida pelo MPM, depois da Solução assinada.
                  </p>
                ) : (
                  <button
                    type="button"
                    className={SECONDARY_BTN}
                    disabled={salvando}
                    onClick={() => {
                      setDocProrrogacao("");
                      setDataDocProrrogacao(dataCivilAtual());
                      setDataInicioProrrogacao("");
                      setIsSolicitandoProrrogacao(true);
                    }}
                  >
                    Solicitar Prorrogação de Prazo
                  </button>
                )}
                <button
                  type="button"
                  disabled={salvando}
                  className={PRIMARY_BTN}
                  onClick={() => {
                    setDataRecebimento(dataCivilAtual());
                    setIsRecebendoAutos(true);
                  }}
                >
                  Receber Autos Concluídos
                </button>
              </div>
            )}
          </div>
        );

      case "FAZENDO_SOLUCAO": {
        const despacharSolucao = (tipoSolucao: "definitiva" | "diligencia_complementar") =>
          void avancarFluxo(
            "ASSINANDO_SOLUCAO",
            {
              // V9.22 — marca o início do prazo de 5 dias do Cmt para assinar.
              dataDespachoAssinatura: new Date().toISOString().slice(0, 10),
              tipoSolucaoPA: tipoSolucao,
            },
            `Solução (${tipoSolucao === "diligencia_complementar" ? "Diligência Complementar" : "Definitiva"}) despachada para assinatura da Chefia/Cmt.`,
          );

        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-1">Solução / Parecer</h4>
            <p className="text-xs text-slate-600 mb-4">
              Elabore a Solução do processo e despache para assinatura da Chefia/Cmt.
            </p>
            {tipoPA === "Sindicância" ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-700">Essa Solução é definitiva ou pede Diligência Complementar?</p>
                <button
                  type="button"
                  disabled={salvando}
                  className={PRIMARY_BTN}
                  onClick={() => despacharSolucao("definitiva")}
                >
                  Despachar como Solução Definitiva
                </button>
                <button
                  type="button"
                  disabled={salvando}
                  className={`${SECONDARY_BTN} border-amber-300 text-amber-800 hover:bg-amber-50`}
                  onClick={() => despacharSolucao("diligencia_complementar")}
                >
                  Despachar como Diligência Complementar
                </button>
                <p className="text-[11px] text-slate-500">
                  Diligência Complementar: depois de publicada, o processo volta ao Encarregado com
                  novo prazo (configurável em Ajustes do Site → PA → Sindicância).
                </p>
              </div>
            ) : (
              <button
                type="button"
                disabled={salvando}
                className={PRIMARY_BTN}
                onClick={() => despacharSolucao("definitiva")}
              >
                Despachar Solução para Chefia
              </button>
            )}
          </div>
        );
      }

      case "ASSINANDO_SOLUCAO":
        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-1">Assinatura da Solução</h4>
            <p className="text-xs text-slate-600 mb-4">
              Aguardando assinatura final da Solução pela Chefia/Cmt.
            </p>

            {isDevolvendoCorrecao ? (
              <div className="space-y-3 rounded-lg border border-orange-300 bg-orange-50 p-4">
                <h5 className="text-sm font-semibold text-orange-900">Devolver para Correção</h5>
                <div>
                  <Label className="text-orange-800">Motivo da devolução</Label>
                  <Textarea
                    value={motivoDevolucao}
                    onChange={(e) => setMotivoDevolucao(e.target.value)}
                    placeholder="Descreva o que precisa ser corrigido"
                    rows={3}
                    className="border-orange-200"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={salvando || !motivoDevolucao.trim()}
                    className={`${PRIMARY_BTN} flex-1`}
                    onClick={() => {
                      const motivo = motivoDevolucao.trim();
                      void avancarFluxo(
                        "FAZENDO_SOLUCAO",
                        {
                          // V9.11 — O prazo da solução devolvida não vale mais
                          // (era referente à versão rejeitada): zera
                          // dataInicioPrazo também, não só o prazoFatal — sem
                          // dataInicioPrazo, calcularPrazoFinalPA
                          // (useProcessos) não tem base para recalcular um
                          // prazo fatal "de reposição" sozinho, então o
                          // processo some como "sem prazo definido" até
                          // alguém cadastrar um novo.
                          dataInicioPrazo: null,
                          prazoFatal: null,
                          finalPrazo: null,
                          prazoFatalOverride: null,
                          tipoSolucaoPA: null,
                        },
                        `Chefia/Cmt devolveu a Solução para correção. Motivo: ${motivo} Prazo da solução zerado — aguardando novo prazo.`,
                      );
                      setIsDevolvendoCorrecao(false);
                      setMotivoDevolucao("");
                    }}
                  >
                    Confirmar Devolução
                  </button>
                  <button
                    type="button"
                    className={`${SECONDARY_BTN} flex-1`}
                    disabled={salvando}
                    onClick={() => { setIsDevolvendoCorrecao(false); setMotivoDevolucao(""); }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : isRegistrandoPublicacao ? (
              <div className="space-y-3 rounded-lg border border-indigo-300 bg-indigo-50 p-4">
                <h5 className="text-sm font-semibold text-indigo-900">Registrar Publicação (Aditamento)</h5>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label className="text-indigo-800">Nº do Aditamento</Label>
                    <Input
                      value={numeroAditamento}
                      onChange={(e) => setNumeroAditamento(e.target.value)}
                      placeholder="Ex: Aditamento nº 12/2026"
                      className="border-indigo-200"
                    />
                  </div>
                  <div>
                    <Label className="text-indigo-800">Data da Publicação</Label>
                    <Input
                      type="date"
                      value={dataAditamento}
                      onChange={(e) => setDataAditamento(e.target.value)}
                      className="border-indigo-200"
                    />
                  </div>
                </div>

                {tipoSolucaoPA === "diligencia_complementar" && (
                  <div>
                    <Label className="text-indigo-800">Data de Início do Novo Prazo (Diligência Complementar)</Label>
                    <Input
                      type="date"
                      value={dataInicioDiligencia}
                      onChange={(e) => setDataInicioDiligencia(e.target.value)}
                      className="border-indigo-200"
                    />
                    <p className="text-[11px] text-indigo-700 mt-1">
                      Não é a data da publicação — é a data que você define para começar a contar o
                      prazo de {siteSettings?.prazoSindicanciaDiligenciaComplementarDias ?? 20} dias do Encarregado.
                    </p>
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={
                      salvando
                      || !numeroAditamento.trim()
                      || !dataAditamento
                      || (tipoSolucaoPA === "diligencia_complementar" && !dataInicioDiligencia)
                    }
                    className={`${PRIMARY_BTN} flex-1`}
                    onClick={() => {
                      const numero = numeroAditamento.trim();

                      if (tipoSolucaoPA === "diligencia_complementar") {
                        // V9.z — Diligência Complementar: a publicação é
                        // registrada, mas o PA NÃO finaliza — volta ao
                        // Encarregado com um prazo novo, contado a partir da
                        // data que o assessor registrar aqui (não da
                        // publicação).
                        const dias = siteSettings?.prazoSindicanciaDiligenciaComplementarDias ?? 20;
                        const novoPrazo = calcularPrazoDiligenciaComplementar(dataInicioDiligencia, dias);
                        void avancarFluxo(
                          "COM_ENCARREGADO",
                          {
                            aditamentoNumero: numero,
                            aditamentoData: dataAditamento,
                            dataInicioPrazo: dataInicioDiligencia,
                            prazoFatal: novoPrazo,
                            finalPrazo: novoPrazo,
                            prazoFatalOverride: novoPrazo,
                            // V9.z — NÃO zera tipoSolucaoPA aqui: fica
                            // "diligencia_complementar" enquanto o processo
                            // estiver de volta Com o Encarregado (CardPA usa
                            // isso para mostrar a tag "Diligência
                            // Complementar"). A próxima rodada sobrescreve
                            // naturalmente ao despachar de novo.
                            status: "andamento",
                          },
                          `Publicação registrada: ${numero}, em ${formatarData(dataAditamento)}. `
                          + `Diligência Complementar: processo devolvido ao Encarregado, prazo de ${dias} dias `
                          + `a partir de ${formatarData(dataInicioDiligencia)}.`,
                        );
                      } else {
                        // V9.23 — Registrar a publicação do aditamento já
                        // finaliza o PA: depois de publicado não sobra mais
                        // ação pendente, então não faz sentido um clique extra
                        // em "Finalizar Processo" (removido).
                        void avancarFluxo(
                          "FINALIZADO",
                          {
                            aditamentoNumero: numero,
                            aditamentoData: dataAditamento,
                            finalizado: true,
                            status: "concluido",
                          },
                          `Publicação registrada: ${numero}, em ${formatarData(dataAditamento)}. Processo Administrativo finalizado.`,
                        );
                      }
                      setIsRegistrandoPublicacao(false);
                      setDataInicioDiligencia("");
                    }}
                  >
                    {tipoSolucaoPA === "diligencia_complementar" ? "Salvar Publicação e Devolver ao Encarregado" : "Salvar Publicação e Finalizar"}
                  </button>
                  <button
                    type="button"
                    className={`${SECONDARY_BTN} flex-1`}
                    disabled={salvando}
                    onClick={() => { setIsRegistrandoPublicacao(false); setDataInicioDiligencia(""); }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  className={SECONDARY_BTN}
                  disabled={salvando}
                  onClick={() => setIsDevolvendoCorrecao(true)}
                >
                  Devolver para Correção
                </button>
                {tipoPA === "IPM" ? (
                  <button
                    type="button"
                    className={PRIMARY_BTN}
                    disabled={salvando}
                    onClick={() =>
                      // V9.z — IPM não tem publicação: assinada a Solução,
                      // volta direto à Mesa do Assessor, sem prazo, até o
                      // MPM se manifestar.
                      void avancarFluxo(
                        "AGUARDANDO_MPM",
                        {
                          dataInicioPrazo: null,
                          prazoFatal: null,
                          finalPrazo: null,
                          prazoFatalOverride: null,
                        },
                        "Solução assinada pela Chefia/Cmt. Aguardando manifestação do MPM.",
                      )
                    }
                  >
                    Confirmar Assinatura
                  </button>
                ) : (
                  <button
                    type="button"
                    className={PRIMARY_BTN}
                    disabled={salvando}
                    onClick={() => {
                      setNumeroAditamento("");
                      setDataAditamento("");
                      setDataInicioDiligencia("");
                      setIsRegistrandoPublicacao(true);
                    }}
                  >
                    {tipoSolucaoPA === "diligencia_complementar" ? "Registrar Publicação" : "Registrar Publicação e Finalizar"}
                  </button>
                )}
              </div>
            )}
          </div>
        );

      case "AGUARDANDO_MPM": {
        const dias = siteSettings?.prazoIPMDiligenciaComplementarDias ?? 10;

        return (
          <div className={FORM_CONTAINER}>
            <h4 className="text-sm font-semibold text-slate-800 mb-4">Aguardando Manifestação do MPM</h4>

            {isRegistrandoDenuncia ? (
              <div className="space-y-3 rounded-lg border border-indigo-300 bg-indigo-50 p-4">
                <h5 className="text-sm font-semibold text-indigo-900">Denúncia</h5>
                <div>
                  <Label className="text-indigo-800">Nº do Processo Penal</Label>
                  <Input
                    value={numeroProcessoPenal}
                    onChange={(e) => setNumeroProcessoPenal(e.target.value)}
                    placeholder="Ex: 0001234-56.2026.7.11.0011"
                    className="border-indigo-200"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={salvando || !numeroProcessoPenal.trim()}
                    className={`${PRIMARY_BTN} flex-1`}
                    onClick={() => {
                      const numero = numeroProcessoPenal.trim();
                      void avancarFluxo(
                        "FINALIZADO",
                        {
                          manifestacaoMPM: "denuncia",
                          numeroProcessoPenalMPM: numero,
                          finalizado: true,
                          status: "concluido",
                        },
                        `MPM ofereceu Denúncia. Processo Penal nº ${numero}. IPM finalizado.`,
                      );
                      setIsRegistrandoDenuncia(false);
                      setNumeroProcessoPenal("");
                    }}
                  >
                    Salvar e Finalizar
                  </button>
                  <button
                    type="button"
                    className={`${SECONDARY_BTN} flex-1`}
                    disabled={salvando}
                    onClick={() => { setIsRegistrandoDenuncia(false); setNumeroProcessoPenal(""); }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : isPedindoDiligenciaMPM ? (
              <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
                <h5 className="text-sm font-semibold text-amber-900">Pedido de Diligência Complementar</h5>
                <div>
                  <Label className="text-amber-800">Data de Início do Novo Prazo</Label>
                  <Input
                    type="date"
                    value={dataInicioDiligenciaMPM}
                    onChange={(e) => setDataInicioDiligenciaMPM(e.target.value)}
                    className="border-amber-200"
                  />
                  <p className="text-[11px] text-amber-700 mt-1">
                    Data que você define para começar a contar o prazo de {dias} dias do Encarregado.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={salvando || !dataInicioDiligenciaMPM}
                    className={`${PRIMARY_BTN} flex-1`}
                    onClick={() => {
                      const novoPrazo = calcularPrazoDiligenciaComplementar(dataInicioDiligenciaMPM, dias);
                      void avancarFluxo(
                        "COM_ENCARREGADO",
                        {
                          manifestacaoMPM: "diligencia_complementar",
                          dataInicioPrazo: dataInicioDiligenciaMPM,
                          prazoFatal: novoPrazo,
                          finalPrazo: novoPrazo,
                          prazoFatalOverride: novoPrazo,
                          status: "andamento",
                        },
                        `MPM pediu Diligência Complementar. Processo devolvido ao Encarregado, prazo de ${dias} dias `
                        + `a partir de ${formatarData(dataInicioDiligenciaMPM)}.`,
                      );
                      setIsPedindoDiligenciaMPM(false);
                      setDataInicioDiligenciaMPM("");
                    }}
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    className={`${SECONDARY_BTN} flex-1`}
                    disabled={salvando}
                    onClick={() => { setIsPedindoDiligenciaMPM(false); setDataInicioDiligenciaMPM(""); }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : isRegistrandoOutraManifestacao ? (
              <div className="space-y-3 rounded-lg border border-slate-300 bg-slate-50 p-4">
                <h5 className="text-sm font-semibold text-slate-900">Outras</h5>
                <div>
                  <Label className="text-slate-700">O que o MPM decidiu</Label>
                  <Textarea
                    value={textoOutraManifestacao}
                    onChange={(e) => setTextoOutraManifestacao(e.target.value)}
                    placeholder="Ex: Declínio de competência para a Justiça Federal."
                    rows={3}
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={salvando || !textoOutraManifestacao.trim()}
                    className={`${PRIMARY_BTN} flex-1`}
                    onClick={() => {
                      const texto = textoOutraManifestacao.trim();
                      void avancarFluxo(
                        "FINALIZADO",
                        {
                          manifestacaoMPM: "outras",
                          observacaoManifestacaoMPM: texto,
                          finalizado: true,
                          status: "concluido",
                        },
                        `MPM: ${texto}. IPM finalizado.`,
                      );
                      setIsRegistrandoOutraManifestacao(false);
                      setTextoOutraManifestacao("");
                    }}
                  >
                    Salvar e Finalizar
                  </button>
                  <button
                    type="button"
                    className={`${SECONDARY_BTN} flex-1`}
                    disabled={salvando}
                    onClick={() => { setIsRegistrandoOutraManifestacao(false); setTextoOutraManifestacao(""); }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  className={PRIMARY_BTN}
                  disabled={salvando}
                  onClick={() =>
                    void avancarFluxo(
                      "FINALIZADO",
                      { manifestacaoMPM: "arquivamento", finalizado: true, status: "concluido" },
                      "MPM determinou o Arquivamento. IPM finalizado.",
                    )
                  }
                >
                  Arquivamento
                </button>
                <button
                  type="button"
                  className={SECONDARY_BTN}
                  disabled={salvando}
                  onClick={() => { setNumeroProcessoPenal(""); setIsRegistrandoDenuncia(true); }}
                >
                  Denúncia
                </button>
                <button
                  type="button"
                  className={`${SECONDARY_BTN} border-amber-300 text-amber-800 hover:bg-amber-50`}
                  disabled={salvando}
                  onClick={() => { setDataInicioDiligenciaMPM(""); setIsPedindoDiligenciaMPM(true); }}
                >
                  Pedido de Diligência Complementar
                </button>
                <button
                  type="button"
                  className={SECONDARY_BTN}
                  disabled={salvando}
                  onClick={() => { setTextoOutraManifestacao(""); setIsRegistrandoOutraManifestacao(true); }}
                >
                  Outras
                </button>
              </div>
            )}
          </div>
        );
      }

      case "FINALIZADO":
      default:
        return (
          <div className={FORM_CONTAINER}>
            <p className="text-center text-sm text-slate-600">Processo encerrado.</p>
          </div>
        );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Ações PA - {numeroProcesso}</DialogTitle>
          <DialogDescription className="sr-only">
            Fluxo do Processo Administrativo (V4.0).
          </DialogDescription>
        </DialogHeader>

        <div className="bg-white p-3 flex items-center gap-2 rounded-lg border border-slate-200 mb-6 text-sm text-slate-700 shadow-sm">
          <span className="font-semibold text-slate-800">Situação atual:</span>
          <span>{LABEL_SITUACAO_PA[situacaoAtual]}</span>
          {parte && (
            <span className="ml-auto text-xs text-slate-500">Parte: {parte}</span>
          )}
        </div>

        {carregando ? (
          <div className="p-5 border border-slate-200 rounded-xl mb-4 bg-slate-50 text-center text-sm text-slate-600">
            Carregando ações do processo...
          </div>
        ) : (
          renderAcoes()
        )}
      </DialogContent>
    </Dialog>
  );
}
