import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { doc, updateDoc, Timestamp, collection, addDoc, setDoc, getDoc } from "firebase/firestore";
import { Lock, Send, CheckCircle2 } from "lucide-react";
import { db } from "@/lib/firebase";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useComandoEfetivo } from "@/hooks/useComandoEfetivo";
import { registrarErro } from "@/lib/errorLog";

// --- Função utilitária para sanitizar objetos recursivamente (undefined → null) ---
const sanitizar = (valor: unknown): unknown => {
  if (valor === undefined) return null;
  if (Array.isArray(valor)) return valor.map(sanitizar);
  if (valor && typeof valor === "object" && !(valor instanceof Date)) {
    // Só recursa em objetos simples: Timestamp/FieldValue (instâncias de
    // classe) viravam mapas e corrompiam o snapshot usado pelo "Desfazer".
    const proto = Object.getPrototypeOf(valor);
    if (proto && proto !== Object.prototype) return valor;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      out[k] = sanitizar(v);
    }
    return out;
  }
  return valor;
};
import {
  AcaoPrincipal,
  AssinaturaDestino,
  DOC_INPUT_CLASS,
  DOC_LABEL_CLASS,
  LABEL_ACAO,
  LABEL_ASSINATURA_DESTINO,
  LABEL_SITUACAO,
  SituacaoFluxoDU,
  descricaoAssinatura,
  avisoPrazoAposFatal,
  formatarNumeroExterno,
  normalizeSituacao,
  rotuloDocumento,
} from "./AcoesDUModalNovo/shared";
import { formatarData } from "@/lib/prazo";
import {
  abrirReiteracao,
  contarReiteracoes,
  descartarReiteracaoPendente,
  listaReiteracoes,
  numeroJaEnviado,
  registrarEnvio,
  reiteracaoPendente,
  ultimoEnvioHistorico,
} from "@/lib/reiteracoes";

// Data civil de hoje (fuso local), no formato YYYY-MM-DD. Evita o bug de
// fuso horário de `new Date().toISOString()` (que usa UTC e pode "recuar"
// um dia em fusos negativos como o do Brasil).
function dataCivilAtual(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
import { FormularioDespacho } from "./AcoesDUModalNovo/FormularioDespacho";
import { MesaChefia } from "./AcoesDUModalNovo/MesaChefia";
import { VigiliaSPED } from "./AcoesDUModalNovo/VigiliaSPED";
import { EntradaResposta } from "./AcoesDUModalNovo/EntradaResposta";

// ---------------------------------------------------------------------------
// V2.1 — AcoesDUModalNovo (orquestrador)
// Responsabilidades: autenticação, carga/persistência do fluxo e roteamento
// para os sub-componentes visuais. Sub-componentes vivem em
// ./AcoesDUModalNovo/* e seguem a identidade "Despacho de Documento".
// ---------------------------------------------------------------------------

interface AcoesDUModalNovoProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  processoId: string;
  numeroProcesso: string;
  onSuccess?: () => void;
}

export function AcoesDUModalNovo({
  open,
  onOpenChange,
  processoId,
  numeroProcesso,
  onSuccess,
}: AcoesDUModalNovoProps) {
  const { user } = useAuth();
  const { ehAdminEfetivo: ehChefia } = useComandoEfetivo();
  const nomeAutorBase = user?.nomeGuerra || user?.nome || user?.email?.split("@")[0] || "Sistema";
  const autorMilitar = user?.posto ? `${user.posto} ${nomeAutorBase}`.trim() : nomeAutorBase;

  // ---------------- Estado mínimo do V2.1 ----------------
  const [situacaoFluxo, setSituacaoFluxo] = useState<SituacaoFluxoDU>("MESA_ASSESSOR");
  const [assinaturaPendenteDecurso, setAssinaturaPendenteDecurso] = useState(false);
  const [acaoPrincipal, setAcaoPrincipal] = useState<AcaoPrincipal>("DILIGENCIA");
  const [assinaturaDestino, setAssinaturaDestino] = useState<AssinaturaDestino>("chefe");
  const [dataPrazo, setDataPrazo] = useState("");
  const [numeroDocumentoDU, setNumeroDocumentoDU] = useState("");
  const [numeroRecebido, setNumeroRecebido] = useState("");
  const [possuiPrazoDU, setPossuiPrazoDU] = useState<boolean>(true);
  const [isReiteracao, setIsReiteracao] = useState<boolean>(false);
  // V2.4 — Composição de documento(s) externos.
  const [incluiDiexExterno, setIncluiDiexExterno] = useState<boolean>(false);
  const [incluiOficioExterno, setIncluiOficioExterno] = useState<boolean>(false);
  const [numeroDiexExterno, setNumeroDiexExterno] = useState<string>("");
  const [numeroOficioExterno, setNumeroOficioExterno] = useState<string>("");
  const [carregandoFluxo, setCarregandoFluxo] = useState(false);
  // V2.8 — Memória do despacho anterior, alimentada na carga inicial.
  // Usada pelo banner de Reiteração no FormularioDespacho.
  const [numeroAnterior, setNumeroAnterior] = useState<string>("");
  const [prazoAnterior, setPrazoAnterior] = useState<string>("");
  // V3.6 — Registro de resposta tardia: cobre o caso em que o Robô Vigia já
  // devolveu o processo à mesa do assessor (2 dias de tolerância vencidos)
  // mas a resposta da Unidade chega depois disso. Não altera o fluxo, só
  // registra o documento na lista de Recebidos.
  const [tardioAberto, setTardioAberto] = useState(false);
  const [numeroRecebidoTardio, setNumeroRecebidoTardio] = useState("");
  const [dataRecebidoTardio, setDataRecebidoTardio] = useState("");
  const [salvandoTardio, setSalvandoTardio] = useState(false);
  // V3.7 — Processo já concluído: o despacho (signatário/objeto/etc.) some
  // do corpo do modal, restando só o complemento de registrar uma resposta
  // que chegou atrasada. Ver carregarFluxo() para o cálculo.
  const [processoConcluido, setProcessoConcluido] = useState(false);
  // V-fix F8/F14 — Um processo ainda "Aguardando Distribuição" não tem
  // assessor (`responsavel`) atribuído. Despachar para a Chefia nesse
  // estado deixava o card num limbo: avançava `situacaoFluxo` sem nunca
  // ganhar um responsável, e o Kanban/modal passavam a mostrar status
  // divergentes entre si (ver MesaDU.tsx).
  const [temResponsavel, setTemResponsavel] = useState(true);
  // Prazo fatal do processo (só leitura aqui): serve para avisar quando o
  // prazo de resposta do pedido o ultrapassa.
  const [prazoFatalProcesso, setPrazoFatalProcesso] = useState("");
  // Só é possível registrar uma resposta recebida se houve um pedido de
  // subsídios enviado (`solicitadoEm` é gravado ao entrar em
  // AGUARDANDO_RESPOSTA); `dataSolicitacao` é o piso da data de recebimento.
  const [temPedidoEnviado, setTemPedidoEnviado] = useState(false);
  const [dataSolicitacao, setDataSolicitacao] = useState("");
  // Reiteração em curso (aberta, ainda sem documento assinado) e último envio
  // — alimentam o cabeçalho da Chefia/SPED e as mensagens de assinatura.
  const [reiteracaoEmCurso, setReiteracaoEmCurso] = useState<{
    ordem: number;
    ultimoEnvio: { numero: string; prazo?: string } | null;
  } | null>(null);
  // V-fix F9 — Confirmação + motivo exigidos para encerrar manualmente.
  const [modalFinalizarAberto, setModalFinalizarAberto] = useState(false);
  const [motivoFinalizacaoManual, setMotivoFinalizacaoManual] = useState("");
  const [finalizandoManual, setFinalizandoManual] = useState(false);
  // V-fix F10 — Confirmação + motivo exigidos para "Devolver ao Assessor"
  // (compartilhado entre a devolução na Chefia e a minuta rejeitada no SPED).
  const [modalDevolverAberto, setModalDevolverAberto] = useState(false);
  const [motivoDevolucao, setMotivoDevolucao] = useState("");
  const [devolvendoAssessor, setDevolvendoAssessor] = useState(false);

  // ---------------- Carga ----------------
  // V4.2 — Contador de corrida: se o usuário abrir o modal de um processo e,
  // antes do getDoc() responder, trocar para outro (ou fechar e reabrir),
  // a resposta antiga chegando depois sobrescrevia o estado com os dados do
  // processo ERRADO (ex.: número de ofício de outro processo "fantasma" no
  // campo). Só a carga mais recente pode aplicar seu resultado.
  const cargaEmCursoRef = useRef(0);
  const carregarFluxo = async () => {
    if (!processoId) return;
    const minhaCarga = ++cargaEmCursoRef.current;
    setCarregandoFluxo(true);
    try {
      const snap = await getDoc(doc(db, "processos", processoId));
      if (cargaEmCursoRef.current !== minhaCarga) return;
      if (!snap.exists()) return;
      const data = snap.data();
      const pedido = data?.pedidoSubsidios || {};
      // Documento devolvido por decurso: o processo está na mesa do assessor,
      // mas a ação pendente continua sendo registrar a assinatura — o modal
      // se comporta como na etapa "Aguardando Assinatura".
      const pendentePorDecurso =
        pedido?.assinaturaPendentePorDecurso === true
        && normalizeSituacao(pedido?.situacaoFluxo) === "MESA_ASSESSOR";

      // Mesmo critério de conclusão usado no resto do app (Estatisticas/
      // indicadoresPdf): `status === "concluido"` sozinho não pega
      // `finalizado === true` com status desatualizado.
      const statusNorm = String(data?.status || "").trim().toLowerCase();
      setProcessoConcluido(
        data?.finalizado === true || statusNorm === "concluido" || statusNorm === "concluído",
      );
      setTemResponsavel(Boolean(String(data?.responsavel || "").trim()));
      setPrazoFatalProcesso(
        String(data?.prazoFatalDU || data?.prazoFatal || data?.finalPrazo || "").slice(0, 10),
      );
      const solicitadoEm = String(pedido?.solicitadoEm || "").trim();
      setTemPedidoEnviado(solicitadoEm.length > 0);
      const pendente = reiteracaoPendente(pedido);
      setReiteracaoEmCurso(
        pendente ? { ordem: pendente.ordem, ultimoEnvio: ultimoEnvioHistorico(pedido) } : null,
      );
      const dSolicitado = solicitadoEm ? new Date(solicitadoEm) : null;
      setDataSolicitacao(
        dSolicitado && !Number.isNaN(dSolicitado.getTime())
          ? `${dSolicitado.getFullYear()}-${String(dSolicitado.getMonth() + 1).padStart(2, "0")}-${String(dSolicitado.getDate()).padStart(2, "0")}`
          : "",
      );

      setSituacaoFluxo(pendentePorDecurso ? "AGUARDANDO_ASSINATURA" : normalizeSituacao(pedido?.situacaoFluxo));
      setAssinaturaPendenteDecurso(pendentePorDecurso);
      setAcaoPrincipal((pedido?.acaoPrincipal as AcaoPrincipal) || "DILIGENCIA");
      const dataPrazoCarregada = (pedido?.dataPrazo || pedido?.prazoResposta || "").toString();
      setDataPrazo(dataPrazoCarregada);
      setNumeroRecebido((pedido?.numeroRecebido || "").toString());

      // ---------------------------------------------------------------
      // V2.2 — Fallback robusto para `assinaturaDestino` em cards legados.
      // 1º) tenta o campo novo (top-level ou em pedidoSubsidios).
      // 2º) se vazio, deduz pelo legado tipoDiligencia/tipoDestino:
      //     "EXTERNO"/"CHEM" → "chem"; demais → "chefe".
      // ---------------------------------------------------------------
      const destinoBruto = (data?.assinaturaDestino || pedido?.assinaturaDestino || "")
        .toString()
        .trim()
        .toLowerCase();
      let destinoFinal: AssinaturaDestino;
      if (destinoBruto === "chem" || destinoBruto === "cmt" || destinoBruto === "chefe") {
        destinoFinal = destinoBruto;
      } else {
        const tipoLegado = (
          pedido?.tipoDiligencia
          || pedido?.tipoDestino
          || data?.tipoDiligencia
          || data?.tipoDestino
          || ""
        )
          .toString()
          .trim()
          .toUpperCase();
        destinoFinal = tipoLegado === "EXTERNO" || tipoLegado === "CHEM" ? "chem" : "chefe";
      }
      setAssinaturaDestino(destinoFinal);

      // V4.11 — `pedidoSubsidios` é a fonte da verdade; o espelho top-level
      // (data.numeroDocumentoDU) é legado e NADA no código atual volta a
      // escrevê-lo/zerá-lo. Em processos antigos ele ficava com um valor
      // "fantasma" que sobrepunha o campo já corretamente limpo em
      // pedidoSubsidios. Por isso o top-level agora só serve de fallback.
      //
      // Na Mesa do Assessor e na Chefia o documento ainda NÃO existe: quem
      // define o número é a Chefia ao assinar (ou o SPED, para CHEM/Cmt). Os
      // números gravados nesses estados são resquícios de uma rodada anterior
      // (ex.: o DIEx do pedido de subsídios em processos antigos) e apareciam
      // pré-preenchidos. Ficam disponíveis só no banner de reiteração.
      const situacaoCarregada = normalizeSituacao(pedido?.situacaoFluxo);
      const documentoAindaNaoGerado =
        !pendentePorDecurso
        && (situacaoCarregada === "MESA_ASSESSOR" || situacaoCarregada === "CHEFIA_DILIGENCIA");
      setNumeroDocumentoDU(
        documentoAindaNaoGerado
          ? ""
          : (pedido?.numeroDocumentoDU || pedido?.numeroSaida || data?.numeroDocumentoDU || "").toString(),
      );

      // ---------------------------------------------------------------
      // V2.2 — `possuiPrazoDU` em legados: se não houver flag salva,
      // deduz pela presença de qualquer prazo (dataPrazo/prazoResposta).
      // Isso evita esconder o calendário em cards antigos.
      // ---------------------------------------------------------------
      let possuiPrazoSalvo: boolean;
      if (typeof data?.possuiPrazoDU === "boolean") {
        possuiPrazoSalvo = data.possuiPrazoDU;
      } else if (typeof pedido?.possuiPrazoDU === "boolean") {
        possuiPrazoSalvo = pedido.possuiPrazoDU;
      } else {
        possuiPrazoSalvo = dataPrazoCarregada.trim().length > 0;
      }
      setPossuiPrazoDU(possuiPrazoSalvo);

      // ---------------------------------------------------------------
      // V2.4 — Composição de documentos externos. Lê tanto top-level
      // quanto pedidoSubsidios para garantir compat. com cards antigos.
      // ---------------------------------------------------------------
      const incluiDiex =
        typeof data?.incluiDiexExterno === "boolean"
          ? data.incluiDiexExterno
          : typeof pedido?.incluiDiexExterno === "boolean"
            ? pedido.incluiDiexExterno
            : false;
      const incluiOficio =
        typeof data?.incluiOficioExterno === "boolean"
          ? data.incluiOficioExterno
          : typeof pedido?.incluiOficioExterno === "boolean"
            ? pedido.incluiOficioExterno
            : false;
      setIncluiDiexExterno(incluiDiex);
      setIncluiOficioExterno(incluiOficio);
      // V4.11 — Mesmo caso do numeroDocumentoDU acima: pedidoSubsidios primeiro.
      setNumeroDiexExterno(
        documentoAindaNaoGerado ? "" : (pedido?.numeroDiexExterno || data?.numeroDiexExterno || "").toString(),
      );
      setNumeroOficioExterno(
        documentoAindaNaoGerado ? "" : (pedido?.numeroOficioExterno || data?.numeroOficioExterno || "").toString(),
      );

      // V2.8 — Snapshot do despacho anterior para o banner de Reiteração.
      // Captura o número/prazo "como estavam" ao abrir o modal — o que o
      // assessor digitar agora não polui a memória histórica.
      setNumeroAnterior(
        (
          pedido?.numeroDocumentoDU
          || pedido?.numeroDiex
          || pedido?.numeroSaida
          || data?.numeroDocumentoDU
          || ""
        ).toString(),
      );
      setPrazoAnterior(
        (pedido?.dataPrazo || pedido?.prazoResposta || "").toString(),
      );
    } catch (error) {
      console.error("Erro ao carregar fluxo DU:", error);
      registrarErro("AcoesDUModalNovo.carregarFluxo", error, { processoId });
      toast.error("Não foi possível carregar o fluxo do processo.");
    } finally {
      if (cargaEmCursoRef.current === minhaCarga) setCarregandoFluxo(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    // V4.2 — Zera o estado ANTES de buscar os dados do processo atual.
    // Sem isso, ao trocar de processo o modal continuava mostrando, por um
    // instante (ou indefinidamente, numa corrida de buscas), os valores do
    // processo anterior — incluindo campos como número de ofício que ainda
    // não existem para o processo recém-aberto.
    setSituacaoFluxo("MESA_ASSESSOR");
    setAssinaturaPendenteDecurso(false);
    setAcaoPrincipal("DILIGENCIA");
    setAssinaturaDestino("chefe");
    setDataPrazo("");
    setNumeroDocumentoDU("");
    setNumeroRecebido("");
    setPossuiPrazoDU(true);
    setIsReiteracao(false);
    setIncluiDiexExterno(false);
    setIncluiOficioExterno(false);
    setNumeroDiexExterno("");
    setNumeroOficioExterno("");
    setNumeroAnterior("");
    setPrazoAnterior("");
    setProcessoConcluido(false);
    setTemResponsavel(true);
    setPrazoFatalProcesso("");
    setTemPedidoEnviado(false);
    setDataSolicitacao("");
    setReiteracaoEmCurso(null);
    setTardioAberto(false);
    setNumeroRecebidoTardio("");
    setDataRecebidoTardio("");
    setModalFinalizarAberto(false);
    setMotivoFinalizacaoManual("");
    setModalDevolverAberto(false);
    setMotivoDevolucao("");
    carregarFluxo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, processoId]);

  // ---------------- Persistência ----------------
  const registrarHistorico = async (texto: string) => {
    const agoraISO = new Date().toISOString();
    await addDoc(collection(db, `processos/${processoId}/historico`), {
      autor: autorMilitar,
      autorId: user?.uid || "sistema",
      texto,
      timestamp: agoraISO,
    });
    const mensagensRef = doc(db, "mensagens", processoId);
    const mensagensSnap = await getDoc(mensagensRef);
    const historicoExistente = mensagensSnap.exists() ? (mensagensSnap.data()?.historico || []) : [];
    await setDoc(mensagensRef, {
      historico: [
        ...historicoExistente,
        { id: crypto.randomUUID(), autor: autorMilitar, autorId: user?.uid || "sistema", texto, timestamp: agoraISO },
      ],
    });
  };

  const avancarFluxo = async (
    proximaSituacao: SituacaoFluxoDU,
    extras?: {
      acaoPrincipal?: AcaoPrincipal;
      assinaturaDestino?: AssinaturaDestino;
      dataPrazo?: string;
      numeroDocumentoDU?: string;
      numeroRecebido?: string;
      possuiPrazoDU?: boolean;
      descricaoOverride?: string;
      reiteracoesIncrement?: number;
      // V2.4 — Composição de documentos externos.
      incluiDiexExterno?: boolean;
      incluiOficioExterno?: boolean;
      numeroDiexExterno?: string;
      numeroOficioExterno?: string;
      // V3.9 — Limpeza de campos legados (Faxina Profunda da Reiteração).
      numeroDiex?: string;
      numeroSaida?: string;
      prazoResposta?: string;
      dataRecebido?: string;
    },
  ) => {
    if (!processoId || !user) return;
    try {
      const processoRef = doc(db, "processos", processoId);
      const snap = await getDoc(processoRef);
      const dataAtual = (snap.exists() ? snap.data() : {}) as Record<string, unknown>;
      const pedidoAtual = (dataAtual?.pedidoSubsidios as Record<string, unknown>) || {};

      const acaoEfetiva = extras?.acaoPrincipal ?? acaoPrincipal;
      const destinoEfetivo = extras?.assinaturaDestino ?? assinaturaDestino;
      const prazoEfetivo = (extras?.dataPrazo ?? dataPrazo).trim();
      const numeroDocEfetivo = (extras?.numeroDocumentoDU ?? numeroDocumentoDU).trim();
      const numeroRecebidoEfetivo = (extras?.numeroRecebido ?? numeroRecebido).trim();
      const possuiPrazoEfetivo = extras?.possuiPrazoDU ?? possuiPrazoDU;
      // V2.4 — Composição de documento(s) externo(s). Só valem quando o
      // signatário é CHEM/Cmt: com o Chefe da AssJur, os campos externos são
      // apenas escondidos na tela (o estado continua), então sem esta trava
      // um DIEx/Ofício externo "esquecido" seria gravado como documento.
      const externosValem = destinoEfetivo !== "chefe";
      const incluiDiexEfetivo = externosValem && (extras?.incluiDiexExterno ?? incluiDiexExterno);
      const incluiOficioEfetivo = externosValem && (extras?.incluiOficioExterno ?? incluiOficioExterno);
      const numeroDiexExternoEfetivo = externosValem ? (extras?.numeroDiexExterno ?? numeroDiexExterno).trim() : "";
      const numeroOficioExternoEfetivo = externosValem ? (extras?.numeroOficioExterno ?? numeroOficioExterno).trim() : "";
      const agoraISO = new Date().toISOString();

      const descricao =
        extras?.descricaoOverride
        || `Fluxo DU atualizado para ${LABEL_SITUACAO[proximaSituacao]}.`;

      // V2.5 — Histórico imutável de DIEx/Ofícios, agora com uma linha por
      // documento enviado (DIEx + Ofício juntos numa linha só), etiquetada
      // ("Pedido original", "1ª reiteração"…) e vinculada à reiteração
      // correspondente em `reiteracoesLista`. Entradas legadas (string) são
      // preservadas como estão.
      let pedidoBase: Record<string, unknown> = pedidoAtual;
      if ((extras?.reiteracoesIncrement ?? 0) > 0) {
        const aberta = abrirReiteracao(pedidoAtual, agoraISO);
        pedidoBase = { ...pedidoAtual, reiteracoesLista: aberta.lista, reiteracoes: aberta.total };
      }
      // Para CHEM/Cmt, `numeroDocEfetivo` já é o rótulo combinado dos externos
      // ("DIEx nº X e Ofício nº Y"); quando a transição zera esses campos, os
      // números continuam no formulário.
      const diexEnvio = externosValem && incluiDiexExterno ? numeroDiexExterno.trim() : "";
      const oficioEnvio = externosValem && incluiOficioExterno ? numeroOficioExterno.trim() : "";
      const numeroEnvio =
        numeroDocEfetivo
        || formatarNumeroExterno({
          incluiDiexExterno: incluiDiexEfetivo,
          numeroDiexExterno: numeroDiexExternoEfetivo,
          incluiOficioExterno: incluiOficioEfetivo,
          numeroOficioExterno: numeroOficioExternoEfetivo,
        });
      // Uma reiteração precisa de um documento novo: repetir um número já
      // enviado deixaria a reiteração "enviada" sem linha própria no histórico.
      if (
        numeroEnvio
        && acaoEfetiva !== "DEFESA"
        && reiteracaoPendente(pedidoBase)
        && numeroJaEnviado(pedidoBase, numeroEnvio)
      ) {
        toast.error(`O documento "${numeroEnvio}" já foi enviado antes. Uma reiteração precisa de um documento novo.`);
        return;
      }
      const envioRegistrado = numeroEnvio
        ? registrarEnvio(pedidoBase, {
            numero: numeroEnvio,
            diex: diexEnvio,
            oficio: oficioEnvio,
            assinadoPor: destinoEfetivo,
            dataEnvio: agoraISO,
            prazo: possuiPrazoEfetivo ? prazoEfetivo : "",
            acao: acaoEfetiva,
          })
        : null;
      const numeroDiexHistorico = envioRegistrado
        ? envioRegistrado.historico
        : (Array.isArray(pedidoBase?.numeroDiexHistorico) ? (pedidoBase.numeroDiexHistorico as unknown[]) : []);
      const reiteracoesLista = envioRegistrado ? envioRegistrado.lista : listaReiteracoes(pedidoBase);

      // V3.12 — Histórico de recebidos: a tela de Detalhes (DetalhesModalDU)
      // e a Resposta Tardia já leem/gravam em `historicoRecebidos`, e assim
      // que esse array existe uma vez, a tela passa a ignorar o campo legado
      // singular `numeroRecebido` por completo. Esta transição (Aguardando
      // Resposta → Mesa do Assessor) só gravava no campo legado — então,
      // num card que já tivesse `historicoRecebidos` de uma reiteração ou
      // edição anterior, a resposta nova era salva mas nunca aparecia na
      // tela. Acumula aqui do mesmo jeito que o resto do app já faz.
      const historicoRecebidosExistente: Array<{ numero?: string; dataRecebimento?: string }> =
        Array.isArray(pedidoAtual?.historicoRecebidos)
          ? (pedidoAtual.historicoRecebidos as Array<{ numero?: string; dataRecebimento?: string }>)
          : [];
      const jaRegistradoComoRecebido = historicoRecebidosExistente.some(
        (r) => (r?.numero || "").trim().toLowerCase() === numeroRecebidoEfetivo.toLowerCase(),
      );
      const historicoRecebidos =
        numeroRecebidoEfetivo && !jaRegistradoComoRecebido
          ? [
              ...historicoRecebidosExistente,
              {
                numero: numeroRecebidoEfetivo,
                dataRecebimento: extras?.dataRecebido || dataCivilAtual(),
              },
            ]
          : historicoRecebidosExistente;

      // O total de reiterações é o tamanho da lista (ou o contador legado,
      // se for maior — processos anteriores à lista).
      const reiteracoesEfetivo = envioRegistrado
        ? envioRegistrado.total
        : contarReiteracoes({ ...pedidoBase, reiteracoesLista });

      // V2.23 — Sanitização defensiva: o Firestore rejeita writes com
      // `undefined` ("Unsupported field value: undefined"). Convertemos
      // recursivamente undefined → null nos objetos que serão gravados.
      const pedidoSubsidiosPatch = sanitizar({
        ...pedidoAtual,
        assinaturaPendentePorDecurso: false,
        acaoPrincipal: acaoEfetiva,
        assinaturaDestino: destinoEfetivo,
        dataPrazo: prazoEfetivo,
        prazoResposta: extras?.prazoResposta !== undefined ? extras.prazoResposta.trim() : prazoEfetivo,
        numeroDocumentoDU: numeroDocEfetivo,
        numeroSaida: extras?.numeroSaida !== undefined ? extras.numeroSaida.trim() : numeroDocEfetivo, // espelho legado
        numeroDiex:
          extras?.numeroDiex !== undefined
            ? extras.numeroDiex.trim()
            : numeroDocEfetivo || (pedidoAtual?.numeroDiex as string) || "",
        numeroDiexHistorico,
        numeroRecebido: numeroRecebidoEfetivo,
        historicoRecebidos,
        dataRecebido: extras?.dataRecebido !== undefined ? extras.dataRecebido : (pedidoAtual?.dataRecebido || null),
        possuiPrazoDU: possuiPrazoEfetivo,
        // V2.4 — Composição de documentos externos persistida no pedido.
        incluiDiexExterno: incluiDiexEfetivo,
        incluiOficioExterno: incluiOficioEfetivo,
        numeroDiexExterno: numeroDiexExternoEfetivo,
        numeroOficioExterno: numeroOficioExternoEfetivo,
        reiteracoes: reiteracoesEfetivo,
        reiteracoesLista,
        situacaoFluxo: proximaSituacao,
        solicitadoEm:
          proximaSituacao === "AGUARDANDO_RESPOSTA"
            ? agoraISO
            : (pedidoAtual?.solicitadoEm as string) || "",
        solicitadoPorNome:
          proximaSituacao === "AGUARDANDO_RESPOSTA"
            ? autorMilitar
            : (pedidoAtual?.solicitadoPorNome as string) || "",
      }) as Record<string, unknown>;

      const previousDoc = sanitizar({ ...dataAtual }) as Record<string, unknown>;
      delete previousDoc.ultimaAcaoFluxo;

      // V2.22 — Mantém as mutações de documento confinadas ao
      // objeto `pedidoSubsidios` para evitar contaminação cruzada com
      // `respostaDU` (causa do bug de DIEx duplicado V2.21).
      const payloadUpdate: Record<string, unknown> = {
        pedidoSubsidios: pedidoSubsidiosPatch,
        assinaturaDestino: destinoEfetivo,
        possuiPrazoDU: possuiPrazoEfetivo,
        status: LABEL_SITUACAO[proximaSituacao],
        descricao,
        atualizadoEm: Timestamp.now(),
        atualizadoPorNome: autorMilitar,
        ultimaAcaoFluxo: {
          tipo: "DU",
          criadoEm: agoraISO,
          criadoPorNome: autorMilitar,
          previousDoc,
          // V-fix 1.6 — Preserva o texto do movimento real sendo guardado
          // aqui: uma mensagem de chat depois sobrescreve `descricao` (para
          // aparecer como "Último Movimento" no card), mas não deve apagar
          // o que o Desfazer efetivamente vai reverter.
          descricaoNoMomento: descricao,
        },
      };

      // O prazo de resposta do pedido de subsídios vive só em
      // `pedidoSubsidios` (dataPrazo/prazoResposta). O prazo fatal do
      // processo é definido no cadastro/reabertura e não pode ser
      // sobrescrito por um despacho — antes, cada despacho/reiteração
      // copiava o prazo de resposta para prazoFatal/prazoFatalDU/finalPrazo.
      await updateDoc(processoRef, sanitizar(payloadUpdate) as Record<string, unknown>);
      await registrarHistorico(descricao);

      const avisoFatal = possuiPrazoEfetivo && acaoEfetiva !== "DEFESA"
        ? avisoPrazoAposFatal(
            prazoEfetivo,
            String(dataAtual?.prazoFatalDU || dataAtual?.prazoFatal || dataAtual?.finalPrazo || ""),
          )
        : null;
      if (avisoFatal) toast.warning(avisoFatal);

      setSituacaoFluxo(proximaSituacao);
      if (extras?.acaoPrincipal !== undefined) setAcaoPrincipal(extras.acaoPrincipal);
      if (extras?.assinaturaDestino !== undefined) setAssinaturaDestino(extras.assinaturaDestino);
      if (extras?.dataPrazo !== undefined) setDataPrazo(extras.dataPrazo);
      if (extras?.numeroDocumentoDU !== undefined) setNumeroDocumentoDU(extras.numeroDocumentoDU);
      if (extras?.numeroRecebido !== undefined) setNumeroRecebido(extras.numeroRecebido);
      if (extras?.possuiPrazoDU !== undefined) setPossuiPrazoDU(extras.possuiPrazoDU);
      if (extras?.incluiDiexExterno !== undefined) setIncluiDiexExterno(extras.incluiDiexExterno);
      if (extras?.incluiOficioExterno !== undefined) setIncluiOficioExterno(extras.incluiOficioExterno);
      if (extras?.numeroDiexExterno !== undefined) setNumeroDiexExterno(extras.numeroDiexExterno);
      if (extras?.numeroOficioExterno !== undefined) setNumeroOficioExterno(extras.numeroOficioExterno);

      if (onSuccess) onSuccess();
    } catch (error) {
      console.error("Erro ao avançar fluxo DU:", error);
      registrarErro("AcoesDUModalNovo.avancarFluxo", error, { processoId, proximaSituacao });
      toast.error("Falha ao atualizar o fluxo DU.");
    }
  };

  const finalizarProcesso = async (motivoManual?: string) => {
    if (!processoId || !user) return;
    // V-fix 1.2 — Sem assessor, o processo finalizado some do Painel, da
    // busca, do Controle de Prazos e dos Indicadores (só sobra no Arquivo da
    // Equipe, que é somente leitura). Distribua antes de encerrar.
    if (!temResponsavel) {
      toast.error("Distribua o processo a um assessor antes de finalizar.");
      return;
    }
    try {
      const processoRef = doc(db, "processos", processoId);
      const snap = await getDoc(processoRef);
      const dataAtual = (snap.exists() ? snap.data() : {}) as Record<string, unknown>;
      const pedidoAtual = (dataAtual?.pedidoSubsidios as Record<string, unknown>) || {};
      const previousDoc = { ...dataAtual };
      delete (previousDoc as Record<string, unknown>).ultimaAcaoFluxo;

      const agoraISO = new Date().toISOString();

      // --- LÓGICA DE CAPTURA DE HISTÓRICO ---
      // Os externos só valem com CHEM/Cmt: com o Chefe da AssJur os campos
      // são apenas escondidos na tela, e o que sobrou digitado não é documento.
      const externosValem = assinaturaDestino !== "chefe";
      const incluiDiexFinal = externosValem && incluiDiexExterno;
      const incluiOficioFinal = externosValem && incluiOficioExterno;
      const numeroDocEfetivo = numeroDocumentoDU.trim();
      const numeroDiexExternoEfetivo = incluiDiexFinal ? numeroDiexExterno.trim() : "";
      const numeroOficioExternoEfetivo = incluiOficioFinal ? numeroOficioExterno.trim() : "";

      // Uma única linha por documento (DIEx + Ofício juntos), etiquetada e
      // vinculada à reiteração em curso, se houver (ver lib/reiteracoes).
      const rotuloDocFinal = numeroDocEfetivo
        || formatarNumeroExterno({
          incluiDiexExterno: incluiDiexFinal,
          numeroDiexExterno: numeroDiexExternoEfetivo,
          incluiOficioExterno: incluiOficioFinal,
          numeroOficioExterno: numeroOficioExternoEfetivo,
        });
      if (
        rotuloDocFinal
        && acaoPrincipal !== "DEFESA"
        && reiteracaoPendente(pedidoAtual)
        && numeroJaEnviado(pedidoAtual, rotuloDocFinal)
      ) {
        toast.error(`O documento "${rotuloDocFinal}" já foi enviado antes. Uma reiteração precisa de um documento novo.`);
        return;
      }
      const envioFinal = rotuloDocFinal
        ? registrarEnvio(pedidoAtual, {
            numero: rotuloDocFinal,
            diex: numeroDiexExternoEfetivo,
            oficio: numeroOficioExternoEfetivo,
            assinadoPor: assinaturaDestino,
            dataEnvio: agoraISO,
            prazo: dataPrazo.trim(),
            acao: acaoPrincipal,
          })
        : null;
      const numeroDiexHistorico = envioFinal
        ? envioFinal.historico
        : (Array.isArray(pedidoAtual?.numeroDiexHistorico) ? (pedidoAtual.numeroDiexHistorico as unknown[]) : []);
      // Encerrar sem documento de reiteração (ex.: Resposta Definitiva ou
      // finalização manual) descarta a reiteração que ficou aberta, em vez de
      // deixá-la pendente e contada para sempre.
      const reiteracaoFinal = envioFinal
        ? { lista: envioFinal.lista, total: envioFinal.total }
        : descartarReiteracaoPendente(pedidoAtual);
      const reiteracoesLista = reiteracaoFinal.lista;

      // V-fix F6 — O nº do documento desta rodada final é o "documento
      // final" do processo: grava em `numeroDocFinal`, sem sobrescrever
      // `numeroDocumentoDU`/`numeroDiex`/`numeroSaida` — campos que guardam
      // o nº do PEDIDO de subsídios original e que o CadastroDU lê em
      // "Nº envio/saída" (ver preencherParaEdicao em CadastroDU.tsx).
      const numeroDocFinalEfetivo =
        rotuloDocFinal
        || (pedidoAtual.numeroDocFinal as string)
        || "";
      const descricao = [
        "Processo finalizado no fluxo DU.",
        rotuloDocFinal ? `Documento final: ${rotuloDocFinal}.` : "",
        motivoManual?.trim() ? `Motivo: ${motivoManual.trim()}.` : "",
      ].filter(Boolean).join(" ");

      const patchPedidoSubsidios = {
        ...pedidoAtual,
        assinaturaPendentePorDecurso: false,
        situacaoFluxo: "FINALIZADO",
        numeroDiexHistorico,
        reiteracoesLista,
        reiteracoes: reiteracaoFinal.total,
        numeroDocFinal: numeroDocFinalEfetivo || null,
      };

      // Sanitização defensiva para todos os campos do updateDoc
      const payload = {
        status: "concluido",
        descricao: descricao || "Processo finalizado pela chefia.",
        finalizado: true,
        pedidoSubsidios: patchPedidoSubsidios,
        atualizadoEm: Timestamp.now(),
        atualizadoPorNome: autorMilitar || "Sistema",
        ultimaAcaoFluxo: {
          tipo: "DU",
          criadoEm: agoraISO || new Date().toISOString(),
          criadoPorNome: autorMilitar || "Sistema",
          previousDoc: previousDoc || null,
          // V-fix 1.6 — ver avancarFluxo: preserva o texto real do movimento.
          descricaoNoMomento: descricao || "Processo finalizado pela chefia.",
        },
      };
      await updateDoc(processoRef, sanitizar(payload) as Record<string, unknown>);

      await registrarHistorico(descricao);
      toast.success("Processo finalizado com sucesso.");
      onOpenChange(false);
      if (onSuccess) onSuccess();
    } catch (error) {
      console.error("Erro ao finalizar processo:", error);
      registrarErro("AcoesDUModalNovo.finalizarProcesso", error, { processoId });
      toast.error("Não foi possível finalizar o processo.");
    }
  };

  // Processo finalizado: `situacaoFluxo` cai no fallback "MESA_ASSESSOR" (ver
  // normalizeSituacao em shared.ts), o que exibiria "Mesa do Assessor" de
  // forma enganosa aqui — sobrepõe com "Finalizado" quando é o caso. Sem
  // assessor, o Kanban coloca o card em "Aguardando Distribuição" (exceto nas
  // colunas de Assinatura/Resposta), então o cabeçalho segue a mesma regra.
  const cabecalhoSituacao = useMemo(() => {
    if (processoConcluido) return "Finalizado";
    if (assinaturaPendenteDecurso && situacaoFluxo === "AGUARDANDO_ASSINATURA") {
      return "Mesa do Assessor — assinatura pendente (devolvido por decurso de prazo)";
    }
    if (!temResponsavel && (situacaoFluxo === "MESA_ASSESSOR" || situacaoFluxo === "CHEFIA_DILIGENCIA")) {
      return "Aguardando Distribuição";
    }
    return LABEL_SITUACAO[situacaoFluxo];
  }, [situacaoFluxo, processoConcluido, temResponsavel, assinaturaPendenteDecurso]);

  // ---------------- V2.7 — Handler Universal "Despachar / Encaminhar" ----------------
  // Roteia a transição com base em (situacaoFluxo, papel, signatário). Mantém
  // a máquina de estados estabelecida nos handlers anteriores, agora unificada
  // sob um único botão no rodapé.
  const handleDespachoUniversal = () => {
    switch (situacaoFluxo) {
      case "MESA_ASSESSOR": {
        // V-fix F8/F14 — Sem assessor distribuído não há quem despache: o
        // card ficaria em "situacaoFluxo: CHEFIA_DILIGENCIA" sem nenhum
        // responsável, um estado órfão que o Kanban não sabe exibir.
        if (!temResponsavel) {
          toast.error("Distribua o processo a um assessor antes de despachar para a Chefia.");
          return;
        }
        const ehReiteracao = acaoPrincipal === "DILIGENCIA" && isReiteracao;
        // V3.10 — Se o assessor já definiu o prazo ao despachar, a flag
        // possuiPrazoDU precisa ir junto com o mesmo valor "true". Sem isso,
        // o Firestore ficava com dataPrazo preenchido mas possuiPrazoDU=false,
        // e a Chefia via o toggle em "Não" mesmo com o prazo já definido.
        const temPrazoInformado = acaoPrincipal === "DILIGENCIA" && Boolean(dataPrazo.trim());
        void avancarFluxo("CHEFIA_DILIGENCIA", {
          assinaturaDestino,
          acaoPrincipal,
          possuiPrazoDU: temPrazoInformado,
          ...(temPrazoInformado ? { dataPrazo: dataPrazo.trim() } : {}),
          ...(ehReiteracao ? { reiteracoesIncrement: 1 } : {}),
          descricaoOverride: ehReiteracao
            ? "Reiteração de Pedido de Subsídios despachada para a Chefia."
            : `Despachado para a Chefia. Ação: ${LABEL_ACAO[acaoPrincipal]}. `
              + `Assinatura: ${LABEL_ASSINATURA_DESTINO[assinaturaDestino]}.`,
        });
        setIsReiteracao(false);
        return;
      }

      case "CHEFIA_DILIGENCIA": {
        if (!ehChefia) return;
        if (assinaturaDestino === "chefe") {
          // Chefe assina diretamente: prazo → AGUARDANDO_RESPOSTA, sem prazo → encerra.
          const numero = numeroDocumentoDU.trim();
          if (!numero) {
            toast.error("Informe o número do DIEx Simplificado.");
            return;
          }
          // V3.11 — Resposta Definitiva assinada pelo Chefe não espera
          // retorno de ninguém: a assinatura É a resposta final, então
          // finaliza na hora, sem passar pelo "existe prazo?".
          if (acaoPrincipal === "DEFESA") {
            void finalizarProcesso();
            return;
          }
          if (possuiPrazoDU) {
            if (!dataPrazo.trim()) {
              toast.error("Defina o prazo para resposta antes de assinar.");
              return;
            }
            void avancarFluxo("AGUARDANDO_RESPOSTA", {
              numeroDocumentoDU: numero,
              numeroRecebido: "",
              possuiPrazoDU: true,
              dataPrazo: dataPrazo.trim(),
              assinaturaDestino: "chefe",
              acaoPrincipal: "DILIGENCIA",
              descricaoOverride: descricaoAssinatura({
                numero: rotuloDocumento("DIEx", numero),
                autoridade: "Chefe da AssJur",
                ordemReiteracao: reiteracaoEmCurso?.ordem,
                prazoISO: dataPrazo,
              }),
            });
          } else {
            void finalizarProcesso();
          }
        } else {
          // CHEM/Cmt: aprovação manda à Vigília SPED.
          void avancarFluxo("AGUARDANDO_ASSINATURA", {
            assinaturaDestino,
            descricaoOverride:
              `Chefia aprovou via SPED. Aguardando assinatura do `
              + `${LABEL_ASSINATURA_DESTINO[assinaturaDestino]}.`,
          });
        }
        return;
      }

      case "AGUARDANDO_ASSINATURA": {
        // V2.7 — Eliminado o conceito de 2 estágios. Com os números obrigatórios
        // preenchidos, o clique único registra e roteia conforme o prazo.
        // V-fix F5 — Para CHEM/Cmt o número não vive em `numeroDocumentoDU`
        // (esse campo é exclusivo do DIEx Simplificado assinado pelo Chefe):
        // monta o rótulo a partir do(s) documento(s) externo(s) escolhido(s).
        const numero =
          assinaturaDestino === "chefe"
            ? numeroDocumentoDU.trim()
            : formatarNumeroExterno({
                incluiDiexExterno,
                numeroDiexExterno,
                incluiOficioExterno,
                numeroOficioExterno,
              });
        if (!numero) {
          toast.error(
            assinaturaDestino === "chefe"
              ? "Informe o número do documento gerado."
              : "Informe o número do documento assinado.",
          );
          return;
        }
        const rotuloAutoridade = LABEL_ASSINATURA_DESTINO[assinaturaDestino];
        // Resposta Definitiva não espera retorno, mas o processo NÃO é
        // finalizado aqui: volta à Mesa do Assessor, que o finaliza
        // manualmente (botão "Finalizar Processo"). Sem prazo de resposta.
        const temPrazoResposta = acaoPrincipal !== "DEFESA" && possuiPrazoDU;
        if (temPrazoResposta) {
          if (!dataPrazo.trim()) {
            toast.error("Defina o prazo para resposta.");
            return;
          }
          void avancarFluxo("AGUARDANDO_RESPOSTA", {
            numeroDocumentoDU: numero,
            numeroRecebido: "",
            possuiPrazoDU: true,
            dataPrazo: dataPrazo.trim(),
            assinaturaDestino,
            descricaoOverride: descricaoAssinatura({
              numero,
              autoridade: rotuloAutoridade,
              ordemReiteracao: reiteracaoEmCurso?.ordem,
              prazoISO: dataPrazo,
            }),
          });
        } else {
          // V4.12 — Assinatura externa (CHEM/Cmt) sem prazo: fecha a rodada e
          // volta direto à Mesa do Assessor. Faltava limpar o DIEx/Ofício
          // externo desta rodada (já registrados no histórico acima) — por
          // isso um processo que passasse por aqui guardava o número antigo
          // "fantasma" pronto para reaparecer pré-preenchido na rodada seguinte.
          void avancarFluxo("MESA_ASSESSOR", {
            numeroDocumentoDU: numero,
            numeroDiexExterno: "",
            numeroOficioExterno: "",
            possuiPrazoDU: false,
            assinaturaDestino,
            descricaoOverride: descricaoAssinatura({
              numero,
              autoridade: rotuloAutoridade,
              ordemReiteracao: reiteracaoEmCurso?.ordem,
            }),
          });
        }
        return;
      }

      case "AGUARDANDO_RESPOSTA": {
        const numero = numeroRecebido.trim();
        if (!numero) {
          toast.error("Informe o número do documento recebido.");
          return;
        }
        // Salva a data do dia no campo dataRecebido (AAAA-MM-DD). Usa
        // dataCivilAtual() (fuso local) em vez de toISOString() — evita o
        // mesmo bug de fuso já corrigido alhures: UTC pode "recuar" um dia
        // em fusos negativos como o do Brasil perto da meia-noite.
        const dataRecebido = dataCivilAtual();
        // V4.10 — Limpa os números do documento que foi ENVIADO nesta
        // rodada: a resposta já chegou, e se a próxima rodada precisar de
        // um documento novo, o campo não deve vir com o número antigo
        // "fantasma" (ver handleDevolverAssessor/handleMinutaRejeitada).
        void avancarFluxo("MESA_ASSESSOR", {
          numeroRecebido: numero,
          dataRecebido,
          numeroDocumentoDU: "",
          numeroDiex: "",
          numeroSaida: "",
          numeroDiexExterno: "",
          numeroOficioExterno: "",
          descricaoOverride: `Resposta recebida: ${numero}. Em análise pelo assessor.`,
        });
        return;
      }
    }
  };

  // V3.3 — Reiteração manda o processo de volta à CHEFIA (o próprio rótulo
  // do botão é "Reiterar Pedido (Devolver à Chefia)") para que uma nova
  // rodada de assinatura/aprovação aconteça, com o contador de reiterações
  // incrementado e os números/prazo da rodada vencida limpos (o histórico
  // permanece preservado em pedidoSubsidios.numeroDiexHistorico).
  // V-fix F10 — Antes mandava para "MESA_ASSESSOR", contradizendo o rótulo
  // e exigindo que o assessor reabrisse manualmente o despacho com a caixa
  // "Reiteração" (sempre desmarcada de novo).
  const handleReiterar = () => {
    void avancarFluxo("CHEFIA_DILIGENCIA", {
      numeroDocumentoDU: "",
      numeroDiex: "",
      numeroDiexExterno: "",
      numeroOficioExterno: "",
      numeroSaida: "",
      numeroRecebido: "",
      dataPrazo: "",
      prazoResposta: "",
      reiteracoesIncrement: 1,
      descricaoOverride: "Reiteração de Pedido de Subsídios devolvida à Chefia.",
    });
  };

  // V2.7 — Marcha à Ré: minuta rejeitada na assinatura externa (Vigília SPED).
  // V4.10 — Limpa os números do documento desta rodada (rejeitada): o
  // assessor vai preparar uma minuta nova, o campo não deve vir pré-
  // preenchido com o número antigo "fantasma".
  // V-fix F10 — Agora exige um motivo (confirmado pelo modal de confirmação
  // no rodapé) em vez de devolver com um clique só.
  const handleMinutaRejeitada = (motivo: string) => {
    void avancarFluxo("MESA_ASSESSOR", {
      possuiPrazoDU: false,
      numeroDocumentoDU: "",
      numeroDiex: "",
      numeroSaida: "",
      numeroDiexExterno: "",
      numeroOficioExterno: "",
      descricaoOverride: `Minuta rejeitada no SPED. Devolvida ao assessor para correções. Motivo: ${motivo}.`,
    });
  };

  // V2.7 — Devolver ao Assessor (Chefia desiste sem ação).
  // V4.10 — Mesma limpeza: a chefia desistiu desta rodada, então o número
  // (se já tinha sido informado) não deve sobrar pré-preenchido na próxima.
  // V-fix F10 — Agora exige um motivo (confirmado pelo modal de confirmação
  // no rodapé) em vez de devolver com um clique só.
  const handleDevolverAssessor = (motivo: string) => {
    void avancarFluxo("MESA_ASSESSOR", {
      numeroDocumentoDU: "",
      numeroDiex: "",
      numeroSaida: "",
      numeroDiexExterno: "",
      numeroOficioExterno: "",
      descricaoOverride: `Chefia devolveu o processo ao assessor sem ação. Motivo: ${motivo}.`,
    });
  };

  // V-fix F10 — Dispara qualquer uma das duas devoluções pendentes
  // (Chefia desistiu / minuta rejeitada no SPED) após a confirmação.
  const confirmarDevolverAssessor = async () => {
    const motivo = motivoDevolucao.trim();
    if (!motivo) {
      toast.error("Informe o motivo da devolução.");
      return;
    }
    setDevolvendoAssessor(true);
    try {
      if (situacaoFluxo === "AGUARDANDO_ASSINATURA") {
        await Promise.resolve(handleMinutaRejeitada(motivo));
      } else {
        await Promise.resolve(handleDevolverAssessor(motivo));
      }
      setModalDevolverAberto(false);
      setMotivoDevolucao("");
    } finally {
      setDevolvendoAssessor(false);
    }
  };

  // Registra uma resposta recebida fora do fluxo ativo (o Robô Vigia já
  // devolveu o processo à mesa do assessor, ou o processo já foi concluído).
  // Só adiciona o documento à lista de Recebidos e ao histórico — não mexe
  // no fluxo. Exige um pedido de subsídios enviado, data de recebimento não
  // futura e não anterior ao envio do pedido, e grava o ponto de desfazer.
  const handleRegistrarRespostaTardia = async () => {
    const numero = numeroRecebidoTardio.trim();
    if (!numero) {
      toast.error("Informe o número do documento recebido.");
      return;
    }
    if (!processoId || !user) return;

    const dataRecebimento = (dataRecebidoTardio || dataCivilAtual()).trim();
    if (dataRecebimento > dataCivilAtual()) {
      toast.error("A data de recebimento não pode estar no futuro.");
      return;
    }
    if (dataSolicitacao && dataRecebimento < dataSolicitacao) {
      toast.error(`A data de recebimento não pode ser anterior ao envio do pedido (${formatarData(dataSolicitacao)}).`);
      return;
    }

    setSalvandoTardio(true);
    try {
      const processoRef = doc(db, "processos", processoId);
      const snap = await getDoc(processoRef);
      const dataAtual = (snap.exists() ? snap.data() : {}) as Record<string, unknown>;
      const pedidoAtual = (dataAtual?.pedidoSubsidios as Record<string, unknown>) || {};
      if (!String(pedidoAtual?.solicitadoEm || "").trim()) {
        toast.error("Não há pedido de subsídios enviado neste processo para registrar uma resposta.");
        return;
      }
      const historicoRecebidosAtual = Array.isArray(pedidoAtual?.historicoRecebidos)
        ? (pedidoAtual.historicoRecebidos as Array<{ numero?: string; dataRecebimento?: string }>)
        : [];

      const jaExiste = historicoRecebidosAtual.some(
        (r) => (r?.numero || "").trim().toLowerCase() === numero.toLowerCase(),
      );
      if (jaExiste) {
        toast.error(`O documento "${numero}" já está registrado como recebido.`);
        return;
      }

      const novoHistoricoRecebidos = [
        ...historicoRecebidosAtual,
        { numero, dataRecebimento },
      ];
      const descricao = `Resposta recebida registrada manualmente: ${numero} (recebido em ${formatarData(dataRecebimento)}).`;

      const agoraISO = new Date().toISOString();
      const previousDoc = sanitizar({ ...dataAtual }) as Record<string, unknown>;
      delete previousDoc.ultimaAcaoFluxo;

      await updateDoc(processoRef, sanitizar({
        "pedidoSubsidios.historicoRecebidos": novoHistoricoRecebidos,
        "pedidoSubsidios.numeroRecebido": numero,
        descricao,
        atualizadoEm: Timestamp.now(),
        atualizadoPorNome: autorMilitar,
        ultimaAcaoFluxo: {
          tipo: "DU",
          criadoEm: agoraISO,
          criadoPorNome: autorMilitar,
          previousDoc,
          // V-fix 1.6 — ver avancarFluxo: preserva o texto real do movimento.
          descricaoNoMomento: descricao,
        },
      }) as Record<string, unknown>);

      await registrarHistorico(descricao);

      toast.success("Resposta recebida registrada com sucesso.");
      setNumeroRecebido(numero);
      setNumeroRecebidoTardio("");
      setDataRecebidoTardio("");
      setTardioAberto(false);
      if (onSuccess) onSuccess();
      onOpenChange(false);
    } catch (error) {
      console.error("Erro ao registrar resposta recebida:", error);
      registrarErro("AcoesDUModalNovo.handleRegistrarRespostaTardia", error, { processoId });
      toast.error("Não foi possível registrar a resposta recebida.");
    } finally {
      setSalvandoTardio(false);
    }
  };

  // V2.7 — Validação de bloqueio do botão universal por fase.
  const despachoBloqueado = useMemo(() => {
    switch (situacaoFluxo) {
      case "MESA_ASSESSOR":
        // V-fix F8/F14 — Sem assessor distribuído, não há despacho possível.
        if (!temResponsavel) return true;
        // Para DILIGENCIA exigimos prazo; DEFESA é livre.
        if (acaoPrincipal === "DILIGENCIA" && !dataPrazo.trim()) return true;
        // CHEM/Cmt assinam por fora do sistema (DIEx externo ou Ofício) — o
        // tipo não é mais opcional, o assessor precisa escolher um dos dois.
        if (assinaturaDestino !== "chefe" && !incluiDiexExterno && !incluiOficioExterno) return true;
        return false;
      case "CHEFIA_DILIGENCIA":
        if (!ehChefia) return true;
        if (assinaturaDestino === "chefe") {
          if (!numeroDocumentoDU.trim()) return true;
          if (possuiPrazoDU && !dataPrazo.trim()) return true;
          return false;
        }
        // chem/cmt → aprovação para SPED não exige campos.
        return false;
      case "AGUARDANDO_ASSINATURA": {
        // Campos obrigatórios das colunas fixas (input de número da Vigília).
        // V-fix F11 — Era um "OU" entre DIEx e Ofício: bastava preencher UM
        // dos dois números para liberar o botão, mesmo com os DOIS tipos
        // marcados (documento duplo) — o segundo seguia em branco. Agora
        // cada tipo marcado precisa do seu próprio número preenchido.
        const externoOk =
          assinaturaDestino === "chefe"
            ? numeroDocumentoDU.trim().length > 0
            : (incluiDiexExterno || incluiOficioExterno)
              && (!incluiDiexExterno || numeroDiexExterno.trim().length > 0)
              && (!incluiOficioExterno || numeroOficioExterno.trim().length > 0);
        if (!externoOk) return true;
        if (acaoPrincipal !== "DEFESA" && possuiPrazoDU && !dataPrazo.trim()) return true;
        return false;
      }
      case "AGUARDANDO_RESPOSTA":
        return numeroRecebido.trim().length === 0;
      default:
        return true;
    }
  }, [
    situacaoFluxo,
    acaoPrincipal,
    assinaturaDestino,
    dataPrazo,
    possuiPrazoDU,
    numeroDocumentoDU,
    numeroRecebido,
    incluiDiexExterno,
    incluiOficioExterno,
    numeroDiexExterno,
    numeroOficioExterno,
    ehChefia,
    temResponsavel,
  ]);

  // ---------------- Roteamento de visões ----------------
  const renderVisaoAssessor = () => {
    if (situacaoFluxo === "CHEFIA_DILIGENCIA") {
      return (
        <div className="bg-slate-50 p-6 rounded-xl border border-slate-200 text-center animate-in fade-in">
          <Lock className="w-8 h-8 text-slate-500 mx-auto mb-2" />
          <h4 className="font-bold text-slate-900 text-sm">Aguardando ação da Chefia</h4>
          <p className="text-[11px] text-slate-600 mt-1">
            O processo já foi despachado. Acompanhe o andamento pelo Kanban.
          </p>
        </div>
      );
    }
    if (situacaoFluxo === "AGUARDANDO_ASSINATURA") {
      return (
        <VigiliaSPED
          reiteracao={reiteracaoEmCurso}
          acaoPrincipal={acaoPrincipal}
          prazoFatal={prazoFatalProcesso}
          assinaturaDestino={assinaturaDestino}
          numeroDocumentoDU={numeroDocumentoDU}
          setNumeroDocumentoDU={setNumeroDocumentoDU}
          possuiPrazoDU={possuiPrazoDU}
          setPossuiPrazoDU={setPossuiPrazoDU}
          dataPrazo={dataPrazo}
          setDataPrazo={setDataPrazo}
          incluiDiexExterno={incluiDiexExterno}
          setIncluiDiexExterno={setIncluiDiexExterno}
          incluiOficioExterno={incluiOficioExterno}
          setIncluiOficioExterno={setIncluiOficioExterno}
          numeroDiexExterno={numeroDiexExterno}
          setNumeroDiexExterno={setNumeroDiexExterno}
          numeroOficioExterno={numeroOficioExterno}
          setNumeroOficioExterno={setNumeroOficioExterno}
        />
      );
    }
    if (situacaoFluxo === "AGUARDANDO_RESPOSTA") {
      return (
        <EntradaResposta
          numeroRecebido={numeroRecebido}
          setNumeroRecebido={setNumeroRecebido}
        />
      );
    }
    return (
      <div className="space-y-3">
        {!temResponsavel && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-[12px] text-amber-900">
            <strong>Processo ainda não distribuído.</strong> Arraste o card para a coluna
            de um assessor antes de despachar para a Chefia.
          </div>
        )}
        <FormularioDespacho
          prazoFatal={prazoFatalProcesso}
          acaoPrincipal={acaoPrincipal}
        setAcaoPrincipal={setAcaoPrincipal}
        assinaturaDestino={assinaturaDestino}
        setAssinaturaDestino={setAssinaturaDestino}
        dataPrazo={dataPrazo}
        setDataPrazo={setDataPrazo}
        isReiteracao={isReiteracao}
        setIsReiteracao={setIsReiteracao}
        numeroDocumentoDU={numeroDocumentoDU}
        setNumeroDocumentoDU={setNumeroDocumentoDU}
        incluiDiexExterno={incluiDiexExterno}
        setIncluiDiexExterno={setIncluiDiexExterno}
        incluiOficioExterno={incluiOficioExterno}
        setIncluiOficioExterno={setIncluiOficioExterno}
        numeroDiexExterno={numeroDiexExterno}
        setNumeroDiexExterno={setNumeroDiexExterno}
        numeroOficioExterno={numeroOficioExterno}
        setNumeroOficioExterno={setNumeroOficioExterno}
        numeroAnterior={numeroAnterior}
        prazoAnterior={prazoAnterior}
        />
      </div>
    );
  };

  const renderVisaoChefe = () => {
    switch (situacaoFluxo) {
      case "CHEFIA_DILIGENCIA":
        return (
          <MesaChefia
            reiteracao={reiteracaoEmCurso}
            prazoFatal={prazoFatalProcesso}
            assinaturaDestino={assinaturaDestino}
            acaoPrincipal={acaoPrincipal}
            numeroDocumentoDU={numeroDocumentoDU}
            setNumeroDocumentoDU={setNumeroDocumentoDU}
            possuiPrazoDU={possuiPrazoDU}
            setPossuiPrazoDU={setPossuiPrazoDU}
            dataPrazo={dataPrazo}
            setDataPrazo={setDataPrazo}
            incluiDiexExterno={incluiDiexExterno}
            setIncluiDiexExterno={setIncluiDiexExterno}
            incluiOficioExterno={incluiOficioExterno}
            setIncluiOficioExterno={setIncluiOficioExterno}
            numeroDiexExterno={numeroDiexExterno}
            setNumeroDiexExterno={setNumeroDiexExterno}
            numeroOficioExterno={numeroOficioExterno}
            setNumeroOficioExterno={setNumeroOficioExterno}
          />
        );
      case "AGUARDANDO_ASSINATURA":
      case "AGUARDANDO_RESPOSTA":
      default:
        return renderVisaoAssessor();
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* V-fix 2.2 — Campos condicionais (ex.: "Tipo(s) de documento externo"
          ao trocar pra CHEM/Cmt, prazo que some em Resposta Definitiva)
          mudavam a altura do conteúdo; como o modal padrão fica centralizado
          verticalmente, ele recentralizava a cada troca e deslocava os
          botões que já estavam na tela — um clique a mais virava clique no
          elemento errado. Ancorado perto do topo, ele só cresce pra baixo. */}
      <DialogContent className="max-w-2xl max-h-[calc(100vh-4rem)] overflow-y-auto top-8 translate-y-0">
        <DialogHeader>
          <DialogTitle>Ações DU - {numeroProcesso}</DialogTitle>
          <DialogDescription className="sr-only">
            Fluxo inteligente de tramitação da Defesa da União.
          </DialogDescription>
        </DialogHeader>

        <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <strong>Situação atual:</strong> {cabecalhoSituacao}
        </div>

        {carregandoFluxo ? (
          <div className="bg-slate-50 p-6 rounded-xl border border-slate-200 text-center text-sm text-slate-600">
            Carregando ações do processo...
          </div>
        ) : processoConcluido ? (
          // V3.7 — Processo já finalizado: despacho/signatário não fazem mais
          // sentido aqui. Só resta o complemento de resposta tardia abaixo.
          <div className="bg-emerald-50 p-6 rounded-xl border border-emerald-200 text-center animate-in fade-in">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
            <h4 className="font-bold text-emerald-900 text-sm">Processo finalizado</h4>
            <p className="text-[11px] text-emerald-800 mt-1">
              Este processo já foi concluído. Use o campo abaixo apenas se uma resposta da Unidade chegar atrasada.
            </p>
          </div>
        ) : ehChefia ? (
          renderVisaoChefe()
        ) : (
          renderVisaoAssessor()
        )}

        {/* V2.7 — Rodapé universal "Despachar / Encaminhar". Espelha o SPED:
            uma única ação primária por fase, com secundários condicionais. */}
        {!carregandoFluxo && (
          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-col gap-2">
            {/* Despacho/signatário só fazem sentido enquanto o processo está
                em curso — some inteiro (botão principal, devoluções,
                reiteração) quando já foi finalizado. */}
            {!processoConcluido && (
              <>
                {/* 1. Ação principal — único botão primário por fase. */}
                <button
                  onClick={handleDespachoUniversal}
                  disabled={despachoBloqueado}
                  className="w-full py-3 rounded-xl text-sm font-bold border border-transparent bg-[#0F172A] hover:bg-slate-800 text-white flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Send className="w-4 h-4" />
                  Despachar / Encaminhar
                </button>

                {/* 2. Retorno / Devolução — contorno âmbar. Padronizado para
                     "Devolver ao Assessor" tanto na Chefia quanto no SPED. */}
                {ehChefia && situacaoFluxo === "CHEFIA_DILIGENCIA" && (
                  <button
                    onClick={() => { setMotivoDevolucao(""); setModalDevolverAberto(true); }}
                    className="w-full py-3 rounded-xl text-sm font-bold bg-white border border-amber-400 text-amber-700 hover:bg-amber-50"
                  >
                    Devolver ao Assessor
                  </button>
                )}

                {situacaoFluxo === "AGUARDANDO_ASSINATURA" && (
                  <button
                    onClick={() => { setMotivoDevolucao(""); setModalDevolverAberto(true); }}
                    className="w-full py-3 rounded-xl text-sm font-bold bg-white border border-amber-400 text-amber-700 hover:bg-amber-50"
                  >
                    Devolver ao Assessor
                  </button>
                )}

                {/* V3.2 — Reiteração rápida na fase de aguardo de resposta. */}
                {situacaoFluxo === "AGUARDANDO_RESPOSTA" && (
                  <button
                    onClick={handleReiterar}
                    className="w-full py-3 rounded-xl text-sm font-bold bg-white border border-blue-400 text-blue-700 hover:bg-blue-50"
                  >
                    Reiterar Pedido (Devolver à Chefia)
                  </button>
                )}
              </>
            )}

            {/* Resgate de resposta recebida: o Robô Vigia já devolveu o processo
                 à mesa do assessor (tolerância vencida) ou o processo já foi
                 concluído, mas a resposta da Unidade chegou depois. Só existe
                 quando há um pedido de subsídios enviado — num processo
                 recém-cadastrado não há resposta a registrar. Não reabre o
                 fluxo; quem decide isso é o assessor, em ação separada. */}
            {(situacaoFluxo === "MESA_ASSESSOR" || processoConcluido) && temPedidoEnviado && (
              <div className="rounded-xl border border-teal-300 bg-teal-50/60 p-3">
                {!tardioAberto ? (
                  <button
                    type="button"
                    onClick={() => {
                      setNumeroRecebidoTardio("");
                      setDataRecebidoTardio(dataCivilAtual());
                      setTardioAberto(true);
                    }}
                    className="w-full py-2.5 rounded-lg text-sm font-bold bg-white border border-teal-400 text-teal-800 hover:bg-teal-100"
                  >
                    Registrar Resposta Recebida
                  </button>
                ) : (
                  <div className="space-y-3">
                    <p className="text-[11px] text-teal-900">
                      Use quando a resposta da Unidade chegar com o processo já fora
                      de "Aguardando Resposta" (devolvido à sua mesa ou concluído).
                    </p>
                    <div>
                      <label className={DOC_LABEL_CLASS}>Número do Documento Recebido</label>
                      <input
                        type="text"
                        name="numero-recebido-tardio"
                        autoComplete="off"
                        value={numeroRecebidoTardio}
                        onChange={(e) => setNumeroRecebidoTardio(e.target.value)}
                        placeholder="Ex: Ofício 321/2026"
                        className={DOC_INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className={DOC_LABEL_CLASS}>Data de Recebimento</label>
                      <input
                        type="date"
                        value={dataRecebidoTardio}
                        min={dataSolicitacao || undefined}
                        max={dataCivilAtual()}
                        onChange={(e) => setDataRecebidoTardio(e.target.value)}
                        className={DOC_INPUT_CLASS}
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setTardioAberto(false);
                          setNumeroRecebidoTardio("");
                          setDataRecebidoTardio("");
                        }}
                        disabled={salvandoTardio}
                        className="flex-1 py-2 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRegistrarRespostaTardia()}
                        disabled={salvandoTardio || !numeroRecebidoTardio.trim()}
                        className="flex-1 py-2 rounded-lg text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        {salvandoTardio ? "Salvando..." : "Confirmar Recebimento"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. Encerramento — contorno vermelho, disponível enquanto o
                 processo ainda não foi finalizado. V-fix 1.2 — sem assessor
                 distribuído, finalizar deixaria o processo inacessível
                 (some do Painel/busca/Controle de Prazos/Indicadores). */}
            {!processoConcluido && (
              <button
                onClick={() => {
                  if (!temResponsavel) {
                    toast.error("Distribua o processo a um assessor antes de finalizar.");
                    return;
                  }
                  setMotivoFinalizacaoManual("");
                  setModalFinalizarAberto(true);
                }}
                disabled={!temResponsavel}
                title={!temResponsavel ? "Distribua o processo a um assessor antes de finalizar." : undefined}
                className="w-full py-3 rounded-xl text-sm font-bold bg-white border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-white"
              >
                Finalizar Processo
              </button>
            )}
          </div>
        )}
      </DialogContent>

      {/* V-fix F9 — Encerramento manual (fora do fluxo normal) agora exige
          confirmação explícita e um motivo, em vez de encerrar com 1 clique
          sem documento nem justificativa. */}
      <Dialog open={modalFinalizarAberto} onOpenChange={setModalFinalizarAberto}>
        <DialogContent className="max-w-md" onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Finalizar processo {numeroProcesso}?</DialogTitle>
            <DialogDescription>
              Esta ação encerra o fluxo DU imediatamente. Informe o motivo do encerramento
              manual (fora da sequência normal de despacho/assinatura).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label className={DOC_LABEL_CLASS}>Motivo do encerramento *</label>
            <textarea
              value={motivoFinalizacaoManual}
              onChange={(e) => setMotivoFinalizacaoManual(e.target.value)}
              placeholder="Ex: processo arquivado a pedido da parte, sem necessidade de resposta."
              className={`${DOC_INPUT_CLASS} min-h-[80px]`}
            />
          </div>
          <div className="flex gap-2 mt-2">
            <button
              type="button"
              onClick={() => setModalFinalizarAberto(false)}
              disabled={finalizandoManual}
              className="flex-1 py-2 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={async () => {
                const motivo = motivoFinalizacaoManual.trim();
                if (!motivo) {
                  toast.error("Informe o motivo do encerramento.");
                  return;
                }
                setFinalizandoManual(true);
                try {
                  await finalizarProcesso(motivo);
                  setModalFinalizarAberto(false);
                  setMotivoFinalizacaoManual("");
                } finally {
                  setFinalizandoManual(false);
                }
              }}
              disabled={finalizandoManual || !motivoFinalizacaoManual.trim()}
              className="flex-1 py-2 rounded-lg text-xs font-bold bg-red-700 text-white hover:bg-red-800 disabled:opacity-50"
            >
              {finalizandoManual ? "Finalizando..." : "Confirmar Encerramento"}
            </button>
          </div>
        </DialogContent>
      </Dialog>

      {/* V-fix F10 — "Devolver ao Assessor" (Chefia desiste / minuta
          rejeitada no SPED) agora exige confirmação + motivo. */}
      <Dialog open={modalDevolverAberto} onOpenChange={setModalDevolverAberto}>
        <DialogContent className="max-w-md" onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Devolver ao Assessor?</DialogTitle>
            <DialogDescription>
              O processo volta para a mesa do assessor responsável, sem despacho nem assinatura.
              Informe o motivo da devolução.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label className={DOC_LABEL_CLASS}>Motivo da devolução *</label>
            <textarea
              value={motivoDevolucao}
              onChange={(e) => setMotivoDevolucao(e.target.value)}
              placeholder="Ex: minuta com inconsistências, revisar antes de reenviar."
              className={`${DOC_INPUT_CLASS} min-h-[80px]`}
            />
          </div>
          <div className="flex gap-2 mt-2">
            <button
              type="button"
              onClick={() => setModalDevolverAberto(false)}
              disabled={devolvendoAssessor}
              className="flex-1 py-2 rounded-lg text-xs font-bold bg-white border border-slate-300 text-slate-600 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void confirmarDevolverAssessor()}
              disabled={devolvendoAssessor || !motivoDevolucao.trim()}
              className="flex-1 py-2 rounded-lg text-xs font-bold bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {devolvendoAssessor ? "Devolvendo..." : "Confirmar Devolução"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
