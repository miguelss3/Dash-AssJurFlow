import { lazy, Suspense, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { SoldierAvatar } from "@/components/SoldierAvatar";
import { useAuth, isAdmin, isAdminUniversal } from "@/hooks/useAuth";
import {
  Scale,
  Plus,
  Search,
  LayoutGrid,
  Menu,
  X,
  Settings,
  LogOut,
  Calendar,
  Users,
  Printer,
  Plane,
  Archive,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useProcessos } from "@/hooks/useProcessos";
import { useProcessosStats } from "@/hooks/useProcessosStats";
import { waitForPendingWrites } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useSiteSettings } from "@/hooks/useSiteSettings";
import { useFeriasMilitares } from "@/hooks/useFeriasMilitares";
import { useComandoAssJur } from "@/hooks/useComandoAssJur";
import { Dashboard } from "@/components/Dashboard";
import { IndiceMensalCard } from "@/components/IndiceMensalCard";
import { AssessoresTicker } from "@/components/AssessoresTicker";
import { AlertaFeriasPendentes } from "@/components/AlertaFeriasPendentes";
import { AlertaProcessosVencidos } from "@/components/AlertaProcessosVencidos";
import { ComandoAssJurBanner } from "@/components/ComandoAssJurBanner";
import { MesaTrabalho } from "@/components/MesaTrabalho";
import type { Processo, StatusProcesso, FiltroPrazo } from "@/types/processo";
import type { SiteSettings } from "@/types/siteSettings";
import { statusPrazo, formatarData, montarPatchPrazoFatalDU } from "@/lib/prazo";
import { acrescentarParticipantes } from "@/lib/arquivamento";
import { SeletorVisao, VisaoCelular, estaEmMoldura, useModoVisao } from "@/components/VisaoCelular";
import { ResultadoBuscaMobile } from "@/components/ResultadoBuscaMobile";
import { useEhCelular } from "@/hooks/useEhCelular";
import { exportResultadosBuscaPdf } from "@/lib/indicadoresPdf";
import { registrarErro } from "@/lib/errorLog";
import { toast } from "sonner";

const KanbanBoard = lazy(() =>
  import("@/components/KanbanBoard").then((m) => ({ default: m.KanbanBoard })),
);
const CadastroProcessoModal = lazy(() =>
  import("@/components/CadastroProcessoModal").then((m) => ({ default: m.CadastroProcessoModal })),
);
const Estatisticas = lazy(() =>
  import("@/components/Estatisticas").then((m) => ({ default: m.Estatisticas })),
);
const CalendarioPrazos = lazy(() =>
  import("@/components/CalendarioPrazos").then((m) => ({ default: m.CalendarioPrazos })),
);
const GestaoEquipe = lazy(() =>
  import("@/components/GestaoEquipe").then((m) => ({ default: m.GestaoEquipe })),
);
const FeriasMilitares = lazy(() =>
  import("@/components/FeriasMilitares").then((m) => ({ default: m.FeriasMilitares })),
);
const ArquivoEquipe = lazy(() =>
  import("@/components/ArquivoEquipe").then((m) => ({ default: m.ArquivoEquipe })),
);
const AjustesSite = lazy(() =>
  import("@/components/AjustesSite").then((m) => ({ default: m.AjustesSite })),
);
const AcoesDUModalNovo = lazy(() =>
  import("@/components/modals/AcoesDUModalNovo").then((m) => ({ default: m.AcoesDUModalNovo })),
);
const AcoesPAModalV4 = lazy(() =>
  import("@/components/modals/AcoesPAModalV4").then((m) => ({ default: m.AcoesPAModalV4 })),
);
const AcoesConselhoModalV4 = lazy(() =>
  import("@/components/modals/AcoesConselhoModalV4").then((m) => ({ default: m.AcoesConselhoModalV4 })),
);
const AcoesIPModalV4 = lazy(() =>
  import("@/components/modals/AcoesIPModalV4").then((m) => ({ default: m.AcoesIPModalV4 })),
);

// V5.1 — Router de modal de ações por tipoPA.
const resolverModalPARoute = (tipoPA?: string): "PA" | "CONSELHO" | "IP" | "OUTROS" => {
  const t = (tipoPA || "").trim().toLowerCase();
  // Temporário: "Outros" reaproveita o modal/fluxo de ações do DU até termos
  // um fluxo próprio (evita o modal de IP, que quebrava para esse tipo).
  if (t === "outros") return "OUTROS";
  if (
    t === "investigação preliminar"
    || t === "investigacao preliminar"
    || t === "requerimento administrativo"
  ) return "IP";
  if (t === "conselho de disciplina" || t === "conselho de justificação" || t === "conselho de justificacao") return "CONSELHO";
  return "PA";
};

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "AssJur Flow — 12ª Região Militar" },
      {
        name: "description",
        content:
          "Sistema de Assessoria Jurídica da 12ª Região Militar — gestão de DU, PA, prazos e indicadores.",
      },
      { property: "og:title", content: "AssJur Flow — 12ª Região Militar" },
      {
        property: "og:description",
        content:
          "Mesa de trabalho jurídica com Kanban por assessor, controle de prazos e indicadores de gestão.",
      },
    ],
  }),
  component: Index,
  errorComponent: ({ error }) => {
    const mensagemErro = error instanceof Error ? error.message : "";
    console.error("❌ Erro na rota index:", error);
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="max-w-md rounded-2xl bg-white p-8 text-center shadow-lg">
          <div className="mb-4 text-red-500">
            <svg
              className="mx-auto h-16 w-16"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Erro ao Carregar Dashboard</h1>
          <p className="mt-3 text-sm text-slate-600">
            {mensagemErro ||
              "Ocorreu um erro ao carregar os dados. Verifique sua conexão e as regras do Firebase."}
          </p>
          <div className="mt-6 space-x-2">
            <button
              onClick={() => window.location.reload()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Tentar Novamente
            </button>
            <a
              href="/login"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Voltar ao Login
            </a>
          </div>
        </div>
      </div>
    );
  },
});

type Aba = "mesa" | "prazos" | "ajustes" | "indicadores" | "equipe" | "ferias" | "arquivo";
type FiltroTipo = "todos" | "DU" | "PA";

function normalizarSetor(valor: unknown): "DU" | "PA" | "" {
  const txt = String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();

  if (!txt) return "";
  if (txt === "DU" || txt.includes("DEFESA") || txt.includes("USUARIO")) return "DU";
  if (txt === "PA" || txt.includes("PROCESSO") || txt.includes("ADMIN")) return "PA";
  return "";
}

function dataCivilAtual(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizarTexto(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

// Achata hist\u00f3ricos de documentos (DIEx enviados, recebidos, prorroga\u00e7\u00f5es, docs IP)
// em uma \u00fanica string pesquis\u00e1vel, aceitando tanto o formato legado (string) quanto
// o formato estruturado (objeto com campo de n\u00famero/descri\u00e7\u00e3o).
function extrairNumeros<T>(
  itens: Array<string | T> | undefined,
  campo: keyof T,
): string {
  if (!itens?.length) return "";
  return itens
    .map((item) => (typeof item === "string" ? item : item[campo]))
    .filter(Boolean)
    .join(" ");
}

function processoTimestampMs(p: Processo | undefined): number {
  if (!p) return 0;
  const dt = new Date(p.atualizadoEm || p.criadoEm).getTime();
  return Number.isNaN(dt) ? 0 : dt;
}

function Index() {
  const navigate = useNavigate();
  const { user, ready, logout } = useAuth();
  const {
    settings: siteSettings,
    loading: siteSettingsLoading,
    saveSettings: persistSiteSettings,
  } = useSiteSettings(ready && !!user);
  const { comando, revogar: revogarComando } = useComandoAssJur();
  // V4.3 — calculado cedo (antes do useProcessos) porque a busca de
  // processos precisa saber, já na query do Firestore, se quem está logado
  // está agindo com comando delegado — senão continuaria só vendo o próprio
  // setor, mesmo tendo ganhado poderes de chefia no resto da tela.
  const hojeComando = dataCivilAtual();
  const comandoVigente = !!comando && hojeComando >= comando.dataInicio && hojeComando < comando.dataFim;
  // V4.8 — `souDelegadoAtivo` genérico cobre os dois assentos (DONO ou
  // CHEFE_GERAL) e segue valendo para poderes OPERACIONAIS (processos,
  // equipe, férias — iguais nos dois casos). As duas variantes abaixo
  // distinguem qual assento, para os poderes exclusivos de cada um
  // (branding/contas só no caso DONO).
  const souDelegadoAtivo = comandoVigente && comando?.delegadoUid === user?.uid;
  const souDelegadoComoDono = souDelegadoAtivo && comando?.papel === "DONO";
  const souDelegadoComoChefeGeral = souDelegadoAtivo && comando?.papel === "CHEFE_GERAL";
  const ehObservador = comandoVigente && comando?.delegadorUid === user?.uid;

  const { processos, carregando: loadingProcessos, criar, atualizar, remover, buscarSnapshotBruto } = useProcessos(siteSettings, user, souDelegadoAtivo);
  const {
    ferias,
    criar: criarFerias,
    redistribuir: redistribuirFerias,
    marcarRevertido: marcarFeriasRevertida,
    excluir: excluirFerias,
    atualizarPeriodo: editarPeriodoFerias,
    reconhecerConflito: reconhecerConflitoFerias,
  } = useFeriasMilitares();
  // Fonte única das contagens históricas do servidor — compartilhada entre
  // Dashboard e Estatisticas para não duplicar as mesmas consultas getCountFromServer.
  const statsServidor = useProcessosStats(souDelegadoAtivo);
  // Os ativos vêm do listener em tempo real, mas os concluídos são uma
  // contagem do servidor (refresh a cada 60s). Ao reabrir/finalizar um
  // processo, os ativos mudavam na hora e os concluídos ficavam velhos —
  // o reaberto era contado duas vezes (ativo + concluído) até o próximo
  // refresh. Reconta assim que o conjunto de ativos muda, depois que a
  // escrita foi confirmada pelo servidor (senão a contagem ainda vem velha).
  const chaveAtivos = useMemo(
    () => processos.filter((p) => p.status !== "concluido").map((p) => p.id).sort().join(","),
    [processos],
  );
  const chaveAtivosAnteriorRef = useRef<string | null>(null);
  const { refresh: recontarStatsServidor } = statsServidor;
  useEffect(() => {
    if (loadingProcessos) return;
    const anterior = chaveAtivosAnteriorRef.current;
    chaveAtivosAnteriorRef.current = chaveAtivos;
    if (anterior === null || anterior === chaveAtivos) return;
    let cancelado = false;
    void waitForPendingWrites(db).then(() => {
      if (!cancelado) recontarStatsServidor();
    });
    return () => {
      cancelado = true;
    };
  }, [chaveAtivos, loadingProcessos, recontarStatsServidor]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Processo | null>(null);
  const [defaultStatus, setDefaultStatus] = useState<StatusProcesso>("novo");
  const [filtro, setFiltro] = useState<FiltroPrazo>("todos");
  const [filtroTipo, setFiltroTipo] = useState<FiltroTipo>("todos");
  const [busca, setBusca] = useState("");
  const [aba, setAba] = useState<Aba>("mesa");
  const [arquivoNomeInicial, setArquivoNomeInicial] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [, startTransition] = useTransition();
  const [perfilOpen, setPerfilOpen] = useState(false);
  const [perfilSaving, setPerfilSaving] = useState(false);
  const [perfilNome, setPerfilNome] = useState("");
  const [perfilNomeGuerra, setPerfilNomeGuerra] = useState("");
  const [perfilEmail, setPerfilEmail] = useState("");
  const [perfilTelefone, setPerfilTelefone] = useState("");
  const [perfilSenha, setPerfilSenha] = useState("");
  const [perfilSenhaConfirmacao, setPerfilSenhaConfirmacao] = useState("");
  const [processosLidos, setProcessosLidos] = useState<Record<string, number>>({});
  const [processoAcaoSelecionado, setProcessoAcaoSelecionado] = useState<Processo | null>(null);
  const [processoAcaoOpen, setProcessoAcaoOpen] = useState(false);
  const [revogandoComando, setRevogandoComando] = useState(false);

  useEffect(() => {
    if (ready && !user) navigate({ to: "/login" });
  }, [ready, user, navigate]);

  // Usuário logado (sem fallback fixo para evitar flicker visual no reload)
  const usuario = user ?? { posto: "", nome: "", role: "", setor: "" };
  const ehAdminUniversal = isAdminUniversal(user);
  // A visão de celular é só do dono (confirmado no servidor por useAuth) e só
  // fora da própria moldura.
  const [modoVisao, setModoVisao] = useModoVisao();
  const ehCelular = useEhCelular();
  const podeVerVisaoCelular = ehAdminUniversal && !estaEmMoldura();
  // V4.3/V4.8 — equivalente a `ehAdminUniversal`, mas também vale para quem
  // está com o comando do DONO delegado especificamente (não o da Chefia
  // Geral — ver souDelegadoComoDono acima). A própria delegação/revogação
  // do assento do dono (comandoAssJur, papel DONO) continua exclusiva da
  // identidade real (`ehAdminUniversal`) — ver AjustesComando.tsx.
  const ehAdminUniversalEfetivo = ehAdminUniversal || souDelegadoComoDono;

  // V4.7/V4.8 — Chefe Geral da AssJur (cargo permanente, setor == "Chefe
  // AsseApAssJur") OU quem está com o comando DELE delegado temporariamente
  // (ex.: ela saiu de férias e passou pra um substituto). Acesso "quase
  // ilimitado": parte operacional de Ajustes do Site (prazos/tolerâncias,
  // assuntos, colunas, fluxo) e Gestão da Equipe (cadastrar/editar/excluir
  // integrantes — EXCETO a conta do dono do site, protegida à parte). NÃO
  // dá acesso à identidade/branding do site nem ao painel de Comando do
  // assento do dono.
  const ehChefeGeral =
    String(user?.setor || "").trim().toUpperCase() === "CHEFE ASSEAPASSJUR";
  const ehChefeGeralEfetivo = ehAdminUniversalEfetivo || ehChefeGeral || souDelegadoComoChefeGeral;

  // V4.3 — Comando da AssJur: enquanto uma delegação estiver vigente
  // ([dataInicio, dataFim)), quem a recebeu (`delegado`) enxerga/gerencia
  // tudo como chefia (ver `ehAdmin` abaixo); quem delegou (`delegador`) vira
  // observador — mantém a visão ampla (não mexe em `ehAdmin`), mas toda
  // escrita dele é bloqueada no backend (firestore.rules) e nos handlers
  // abaixo.
  const ehAdmin = isAdmin(user) || souDelegadoAtivo;

  // Bloqueia a ação e avisa quando quem está agindo delegou o comando e
  // está em modo observador — chamar no início de cada handler de escrita.
  // O bloqueio real (contra qualquer caminho, inclusive os que escrevem
  // direto no Firestore sem passar por cá) está em firestore.rules; isto
  // aqui é só para dar um aviso amigável em vez de um erro de permissão cru.
  const bloquearSeObservador = (): boolean => {
    if (!ehObservador) return false;
    toast.error("Modo Observador: o comando está delegado. Você não pode alterar nada até revogar ou o período terminar.");
    return true;
  };

  // Wrappers com o mesmo bloqueio para as ações da página Férias de
  // Militares — essas chamam os métodos do hook diretamente (sem passar
  // por um handler próprio aqui), então o aviso amigável precisa entrar
  // nesta borda.
  const criarFeriasComGuard: typeof criarFerias = async (dados) => {
    if (bloquearSeObservador()) return;
    await criarFerias(dados);
  };
  const excluirFeriasComGuard: typeof excluirFerias = async (id) => {
    if (bloquearSeObservador()) return;
    await excluirFerias(id);
  };
  const editarPeriodoFeriasComGuard: typeof editarPeriodoFerias = async (id, dataInicio, dataRetorno) => {
    if (bloquearSeObservador()) return;
    await editarPeriodoFerias(id, dataInicio, dataRetorno);
  };
  const reconhecerConflitoFeriasComGuard: typeof reconhecerConflitoFerias = async (idA, idB) => {
    if (bloquearSeObservador()) return;
    await reconhecerConflitoFerias(idA, idB);
  };
  const redistribuirFeriasComGuard: typeof redistribuirFerias = async (id, distribuicoes) => {
    if (bloquearSeObservador()) return;
    await redistribuirFerias(id, distribuicoes);
  };

  const handleRevogarComando = async () => {
    const confirmado = window.confirm(
      "Revogar o comando delegado e retomar o controle agora? Você volta imediatamente ao modo normal.",
    );
    if (!confirmado) return;
    setRevogandoComando(true);
    try {
      await revogarComando();
      toast.success("Comando revogado. Você está no controle novamente.");
    } catch (error) {
      console.error("Erro ao revogar comando da AssJur:", error);
      toast.error("Não foi possível revogar o comando.");
    } finally {
      setRevogandoComando(false);
    }
  };
  // Cast para Record permite ler campos legados (`secao`, `cargo`) sem quebrar o tipo AuthUser.
  const usuarioLegado = usuario as Record<string, unknown>;
  const setorUsuario = normalizarSetor(
    (usuario.setor as string)
      || (usuario.role as string)
      || (usuarioLegado.secao as string | undefined)
      || (usuarioLegado.cargo as string | undefined),
  );

  // Todos operam na Visão do Setor
  useEffect(() => {
    // Assessores veem apenas processos do seu setor (DU ou PA)
    if (!ehAdmin && setorUsuario && filtroTipo === "todos") {
      setFiltroTipo(setorUsuario);
    }
  }, [ehAdmin, setorUsuario, filtroTipo]);

  // Chefia (acesso a todos os processos) navega em 2 abas distintas: DU ou PA — nunca combinadas
  useEffect(() => {
    if (ehAdmin && filtroTipo === "todos") {
      setFiltroTipo("DU");
    }
  }, [ehAdmin, filtroTipo]);

  // Filtra dados para dashboard/indicadores: assessor vê só seu setor, admin vê todos
  const processosParaDashboard = useMemo(() => {
    if (ehAdmin) {
      return processos;
    }

    return processos.filter((p) => {
      const setorProcesso = normalizarSetor(p.setor || p.tipo);
      return setorProcesso === setorUsuario;
    });
  }, [processos, ehAdmin, setorUsuario]);

  // Setor cujos indicadores (Vencidos, Entradas no mês, Resolutividade etc.)
  // devem ser exibidos no Dashboard e no Índice Mensal: a aba DU/PA selecionada
  // pela chefia, ou o próprio setor do assessor. `filtroTipo` já reflete isso
  // (nunca fica em "todos" após os efeitos acima), com "DU" como fallback
  // apenas no instante inicial antes desses efeitos rodarem.
  const setorAtivoDashboard: "DU" | "PA" =
    filtroTipo !== "todos" ? filtroTipo : (setorUsuario === "PA" ? "PA" : "DU");

  const filtrados = useMemo(() => {
    const buscaAtiva = busca.trim().length > 0;
    const q = buscaAtiva ? normalizarTexto(busca) : "";

    return processos.filter((p) => {
      const setorProcesso = normalizarSetor(p.setor || p.tipo);

      // Trava de segurança: assessor não-admin nunca enxerga processos fora do seu setor,
      // mesmo durante uma busca.
      if (!ehAdmin && setorUsuario) {
        if (setorProcesso === "" || setorProcesso !== setorUsuario) {
          return false;
        }
      }

      // V2.18 — Busca Soberana: quando o usuário digita algo, ignoramos
      // filtroTipo (DU/PA) e filtro de prazos. Retorna qualquer match no banco.
      if (buscaAtiva) {
        const camposBusca = [
          p.numero,
          p.cliente,
          p.parteContraria,
          p.responsavel,
          p.tipoAcao,
          p.descricao,
          p.observacoes,
          p.pedidoSubsidios?.observacoes,
          p.respostaDU?.observacoes,
          // Números de documentos emitidos/recebidos — fluxo DU
          p.numeroDocumentoDU,
          p.numeroDiexExterno,
          p.numeroOficioExterno,
          p.pedidoSubsidios?.numeroDocumentoDU,
          p.pedidoSubsidios?.numeroDiex,
          p.pedidoSubsidios?.numeroSaida,
          p.pedidoSubsidios?.numeroRecebido,
          p.pedidoSubsidios?.numeroDocFinal,
          p.pedidoSubsidios?.numeroDiexExterno,
          p.pedidoSubsidios?.numeroOficioExterno,
          p.respostaDU?.numeroOficio,
          p.respostaDU?.numeroOficioExterno,
          p.respostaDU?.numeroDiex,
          p.respostaDU?.numeroRecebido,
          extrairNumeros(p.pedidoSubsidios?.numeroDiexHistorico, "numero"),
          extrairNumeros(p.pedidoSubsidios?.historicoRecebidos, "numero"),
          // Números de documentos — fluxo PA
          p.numeroDIExRemessa,
          p.numeroMemoriaAth,
          p.docEnvioAth,
          extrairNumeros(p.prorrogacoes, "doc"),
          // Publicação do aditamento e documentos registrados (PA)
          p.aditamentoNumero,
          p.aditamentoData,
          extrairNumeros(p.documentosRegistrados, "numero"),
          // Documentos expedidos/recebidos — fluxo IP
          extrairNumeros(p.documentosIP, "descricao"),
        ];
        return camposBusca.some((campo) => normalizarTexto(campo).includes(q));
      }

      if (filtroTipo !== "todos" && setorProcesso !== filtroTipo) return false;

      if (filtro === "todos") return true;
      if (p.status === "concluido") return false;

      // Filtros de prazo (Vencidos/Hoje/Semana) valem para DU e PA — cada
      // setor usa seus próprios campos de prazo secundário (mesma lógica de
      // Dashboard.tsx/prazosRelevantes: DU = pedidoSubsidios.prazoResposta,
      // PA = finalPrazo).
      if (setorProcesso !== "DU" && setorProcesso !== "PA") return false;

      const prazoSecundario = setorProcesso === "DU" ? p.pedidoSubsidios?.prazoResposta : p.finalPrazo;
      const sFatal = statusPrazo(p.prazoFatal);
      const sResp = statusPrazo(prazoSecundario);

      if (filtro === "vencidos") {
        return sFatal === "overdue" || sResp === "overdue";
      }

      if (filtro === "hoje") {
        if (sFatal === "overdue" || sResp === "overdue") return false;
        return sFatal === "today" || sResp === "today";
      }

      if (filtro === "semana") {
        if (sFatal === "overdue" || sResp === "overdue") return false;
        return sFatal === "today" || sFatal === "soon" || sResp === "today" || sResp === "soon";
      }

      return true;
    });
  }, [processos, filtro, busca, filtroTipo, setorUsuario, ehAdmin]);

  // ...existing code...

  const nomeMilitarAtual = useMemo(() => {
    if (!user) return "Sistema";
    const nomeBase = user.nomeGuerra || user.nome || user.email?.split("@")[0] || "Usuário";
    return user.posto ? `${user.posto} ${nomeBase}`.trim() : nomeBase;
  }, [user]);

  const cabecalhoAtual = useMemo(() => {
    // Corrigido: removendo a chave 'arquivo' para compatibilidade com o tipo Aba
    const mapa: Record<Aba, { titulo: string; descricao: string }> = {
      mesa: {
        titulo: siteSettings.dashboardTitle,
        descricao: siteSettings.dashboardDescription,
      },
      prazos: {
        titulo: "Controle de Prazos",
        descricao: "Calendário consolidado com prazos automáticos e lançamentos manuais.",
      },
      ajustes: {
        titulo: "Ajustes do Site",
        descricao:
          "Edite textos e rótulos do layout principal visível para os usuários autenticados.",
      },
      indicadores: {
        titulo: "Indicadores de Gestão",
        descricao: "Acompanhe produtividade, carga de trabalho e desempenho geral do setor.",
      },
      equipe: {
        titulo: "Gestão da Equipe",
        descricao: "Cadastre, atualize e acompanhe os integrantes autorizados no sistema.",
      },
      ferias: {
        titulo: "Férias de Militares",
        descricao: "Registre períodos de férias e redistribua os processos de quem está ausente.",
      },
      arquivo: {
        titulo: "Arquivo da Equipe",
        descricao: "Consulte tudo o que passou por cada integrante, ativo ou arquivado. Somente leitura.",
      },
    };

    return mapa[aba] || mapa.mesa;
  }, [aba, siteSettings.dashboardDescription, siteSettings.dashboardTitle]);

  const chaveProcessosLidos = useMemo(
    () => (user?.uid ? `assjur:processos:lidos:${user.uid}` : ""),
    [user?.uid],
  );

  useEffect(() => {
    if (!chaveProcessosLidos) {
      setProcessosLidos({});
      return;
    }

    try {
      const raw = window.localStorage.getItem(chaveProcessosLidos);
      if (!raw) {
        setProcessosLidos({});
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, number>;
      setProcessosLidos(parsed && typeof parsed === "object" ? parsed : {});
    } catch {
      setProcessosLidos({});
    }
  }, [chaveProcessosLidos]);

  const processosNaoLidosIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of processos) {
      const ts = processoTimestampMs(p);
      const lidoEm = processosLidos[p.id] || 0;
      if (ts > lidoEm) ids.add(p.id);
    }
    return ids;
  }, [processos, processosLidos]);

  const marcarProcessoComoLido = (processoId: string) => {
    const processo = processos.find((p) => p.id === processoId);
    if (!processo) return;

    const ts = processoTimestampMs(processo);
    setProcessosLidos((prev) => {
      if ((prev[processoId] || 0) >= ts) return prev;
      const next = { ...prev, [processoId]: ts };
      if (chaveProcessosLidos) {
        try {
          window.localStorage.setItem(chaveProcessosLidos, JSON.stringify(next));
        } catch {
          // sem persistencia local
        }
      }
      return next;
    });
  };

  const handleEdit = (p: Processo) => {
    if (bloquearSeObservador()) return;
    setEditing(p);
    setDialogOpen(true);
  };

  const abrirModalAcaoProcesso = (processo: Processo) => {
    setProcessoAcaoSelecionado(processo);
    setProcessoAcaoOpen(true);
  };

  useEffect(() => {
    if (!perfilOpen || !user) return;
    setPerfilNome(user.nome || "");
    setPerfilNomeGuerra(user.nomeGuerra || "");
    setPerfilEmail(user.email || "");
    setPerfilTelefone(user.telefone || "");
    setPerfilSenha("");
    setPerfilSenhaConfirmacao("");
  }, [perfilOpen, user]);

  const handleSalvarPerfil = async () => {
    if (!user) {
      toast.error("Sessao invalida. Faca login novamente.");
      return;
    }

    const nome = perfilNome.trim();
    const nomeGuerra = perfilNomeGuerra.trim();
    const email = perfilEmail.trim().toLowerCase();
    const telefone = perfilTelefone.trim();
    const senha = perfilSenha;
    const senhaConfirmacao = perfilSenhaConfirmacao;

    if (!nome || !email) {
      toast.error("Informe nome e e-mail.");
      return;
    }

    if (senha && senha.length < 6) {
      toast.error("A nova senha precisa ter pelo menos 6 caracteres.");
      return;
    }

    if (senha !== senhaConfirmacao) {
      toast.error("A confirmacao da senha nao confere.");
      return;
    }

    const extrairCodigoErro = (error: unknown): string | undefined => {
      if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
      const code = (error as { code?: unknown }).code;
      return typeof code === "string" ? code : undefined;
    };

    setPerfilSaving(true);
    try {
      const [{ auth, db }, authSdk, fsSdk] = await Promise.all([
        import("@/lib/firebase"),
        import("firebase/auth"),
        import("firebase/firestore"),
      ]);

      const atual = auth.currentUser;
      if (!atual) throw new Error("Sessao nao encontrada");

      const emailAtual = (atual.email || user.email || "").trim().toLowerCase();

      if (email !== emailAtual) {
        await authSdk.updateEmail(atual, email);
      }

      if (senha) {
        await authSdk.updatePassword(atual, senha);
      }

      const nomeExibicao = (nomeGuerra || nome).trim();
      await authSdk.updateProfile(atual, { displayName: nomeExibicao });

      // Tenta sincronizar na coleção usuarios (quando permitido pelas regras)
      try {
        const usuariosRef = fsSdk.collection(db, "usuarios");
        const qUid = fsSdk.query(usuariosRef, fsSdk.where("uid", "==", atual.uid));
        const snapUid = await fsSdk.getDocs(qUid);

        if (!snapUid.empty) {
          await fsSdk.updateDoc(snapUid.docs[0].ref, {
            nome,
            nomeGuerra,
            email,
            telefone,
            atualizadoEm: new Date().toISOString(),
          });
        } else {
          const qEmail = fsSdk.query(usuariosRef, fsSdk.where("email", "==", emailAtual));
          const snapEmail = await fsSdk.getDocs(qEmail);
          if (!snapEmail.empty) {
            await fsSdk.updateDoc(snapEmail.docs[0].ref, {
              nome,
              nomeGuerra,
              email,
              telefone,
              atualizadoEm: new Date().toISOString(),
            });
          }
        }
      } catch (error: unknown) {
        const codigoErro = extrairCodigoErro(error);
        if (codigoErro === "permission-denied") {
          toast.info(
            "Senha/e-mail atualizados. Perfil no Firestore sera sincronizado pela administracao.",
          );
        } else {
          console.warn("Falha ao sincronizar perfil no Firestore:", error);
        }
      }

      // Mantém cache local alinhado para a UI após reload/sessão
      // (sessionStorage: mesmo ciclo de vida do STORAGE_KEY em useAuth.ts)
      try {
        const cachedRaw = window.sessionStorage.getItem("assjur:auth");
        const cached = cachedRaw ? JSON.parse(cachedRaw) : {};
        const atualizado = {
          ...cached,
          ...user,
          nome,
          nomeGuerra: nomeGuerra || undefined,
          email,
          telefone: telefone || undefined,
        };
        window.sessionStorage.setItem("assjur:auth", JSON.stringify(atualizado));
      } catch {
        // sem cache local
      }

      setPerfilOpen(false);
      toast.success("Perfil atualizado com sucesso!");
      window.location.reload();
    } catch (error: unknown) {
      const codigoErro = extrairCodigoErro(error);
      console.error("Erro ao atualizar perfil:", error);
      if (codigoErro === "auth/requires-recent-login") {
        toast.error("Para alterar e-mail ou senha, entre novamente no sistema e tente outra vez.");
      } else if (codigoErro === "auth/email-already-in-use") {
        toast.error("Este e-mail ja esta em uso.");
      } else {
        toast.error("Nao foi possivel atualizar seu perfil.");
      }
    } finally {
      setPerfilSaving(false);
    }
  };

  const handleAdd = (status: StatusProcesso) => {
    if (bloquearSeObservador()) return;
    startTransition(() => {
      setEditing(null);
      setDefaultStatus(status);
      setDialogOpen(true);
    });
  };

  const handleSalvarAjustesSite = async (nextSettings: SiteSettings) => {
    if (bloquearSeObservador()) return;
    try {
      await persistSiteSettings(nextSettings, {
        name: nomeMilitarAtual,
        email: user?.email || "",
      });
      toast.success("Ajustes do site publicados com sucesso.");
    } catch (error) {
      console.error("Erro ao salvar ajustes do site:", error);
      toast.error("Não foi possível publicar os ajustes do site.");
      throw error;
    }
  };

  const handleSave = (dados: Omit<Processo, "id" | "criadoEm">) => {
    if (bloquearSeObservador()) return;
    if (editing) {
      toast.promise(atualizar(editing.id, dados), {
        loading: "Salvando alterações...",
        success: "Processo atualizado.",
        error: "Não foi possível salvar as alterações.",
      });
    } else {
      toast.promise(criar(dados), {
        loading: "Cadastrando processo...",
        success: "Processo cadastrado.",
        error: "Não foi possível cadastrar o processo.",
      });
    }
  };

  const registrarMovimentacao = async (processoId: string, texto: string) => {
    const { db } = await import("@/lib/firebase");
    const { collection, addDoc, doc, getDoc, setDoc } =
      await import("firebase/firestore");

    const agoraISO = new Date().toISOString();
    const autor = nomeMilitarAtual;
    const autorId = user?.uid || "sistema";

    const historicoRef = collection(db, `processos/${processoId}/historico`);
    await addDoc(historicoRef, {
      autor,
      autorId,
      texto,
      timestamp: agoraISO,
    });

    const mensagensRef = doc(db, "mensagens", processoId);
    const mensagensSnap = await getDoc(mensagensRef);
    const historicoExistente = mensagensSnap.exists() ? mensagensSnap.data()?.historico || [] : [];
    await setDoc(mensagensRef, {
      historico: [
        ...historicoExistente,
        {
          id: crypto.randomUUID(),
          autor,
          autorId,
          texto,
          timestamp: agoraISO,
        },
      ],
    });
  };

  const handleRedistribuir = async (
    processoId: string,
    novoResponsavel: string,
    opcoes?: { situacaoFluxo?: string; mensagemHistorico?: string; silencioso?: boolean },
  ) => {
    if (bloquearSeObservador()) return;
    const retrocessoFluxo = opcoes?.situacaoFluxo;
    // Em lote (arquivamento de assessor) o chamador mostra um resumo próprio:
    // sem toasts individuais e propagando a falha para ele tratar.
    const silencioso = opcoes?.silencioso === true;
    const toastId = silencioso
      ? undefined
      : toast.loading(
          retrocessoFluxo
            ? "Retrocedendo fluxo do processo..."
            : novoResponsavel?.trim()
              ? "Redistribuindo processo..."
              : "Removendo distribuição...",
        );
    const dispensarToast = () => {
      if (toastId !== undefined) toast.dismiss(toastId);
    };
    try {
      const { db } = await import("@/lib/firebase");
      const { collection, addDoc, getDocs, query, updateDoc, where } =
        await import("firebase/firestore");

      const processo = processos.find((p) => p.id === processoId);
      if (!processo) {
        dispensarToast();
        return;
      }

      // Caixa bloqueada durante férias — bloqueia QUALQUER caminho que tente
      // atribuir um processo a quem está no período [dataInicio, dataRetorno).
      // Único ponto de escrita de `responsavel` no app (ver handleRedistribuir),
      // então basta travar aqui para cobrir drag-and-drop e a redistribuição
      // feita a partir da página Férias de Militares.
      if (novoResponsavel?.trim()) {
        const hojeCivil = dataCivilAtual();
        const feriasBloqueio = ferias.find(
          (f) => f.nomeMilitar === novoResponsavel.trim() && f.dataInicio <= hojeCivil && hojeCivil < f.dataRetorno,
        );
        if (feriasBloqueio) {
          dispensarToast();
          const aviso = `Caixa bloqueada: ${novoResponsavel} está de férias até ${formatarData(feriasBloqueio.dataRetorno)}.`;
          if (silencioso) throw new Error(aviso);
          toast.error(aviso);
          return;
        }
      }

      const tinhaResponsavelAntes = !!processo.responsavel?.trim();
      const vaiParaAguardando = !novoResponsavel?.trim();

      const msgHistorico = opcoes?.mensagemHistorico
        ?? (vaiParaAguardando
          ? "Processo retornado para Aguardando Distribuição"
          : tinhaResponsavelAntes
            ? `Processo redistribuído para ${novoResponsavel}`
            : `Processo distribuído para ${novoResponsavel}`);

      const agoraISO = new Date().toISOString();
      const autorNome = nomeMilitarAtual;

      const patchProcesso: Partial<Processo> = {
        responsavel: novoResponsavel,
        participantes: acrescentarParticipantes(processo.participantes, processo.responsavel, novoResponsavel),
        descricao: msgHistorico,
        atualizadoEm: agoraISO,
        atualizadoPorNome: autorNome,
      };

      if (retrocessoFluxo) {
        const setorNorm = String(processo.setor || "").trim().toUpperCase();
        const tipoPANorm = String(processo.tipoPA || processo.subtipo || "")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .trim();
        const ehIPPA =
          setorNorm === "PA"
          && (
            tipoPANorm.includes("investigacao preliminar")
            || tipoPANorm.includes("investigacao")
            || tipoPANorm.includes("ipm")
            || tipoPANorm === "outros"
            || tipoPANorm === "requerimento administrativo"
          );

        if (ehIPPA) {
          patchProcesso.situacaoFluxoIP = retrocessoFluxo as Processo["situacaoFluxoIP"];
        } else {
          patchProcesso.pedidoSubsidios = {
            ...(processo.pedidoSubsidios || {}),
            situacaoFluxo: retrocessoFluxo,
            assinaturaPendentePorDecurso: false,
            // V4.13 — Drag-and-drop no Kanban (Mesa DU) força o retorno a
            // MESA_ASSESSOR sem passar pelos handlers do modal, que já
            // limpavam o DIEx/Ofício externo da rodada anterior. Sem isso,
            // soltar um card da coluna da Chefia na coluna do assessor
            // também deixava o número "fantasma" pronto para reaparecer.
            ...(retrocessoFluxo === "MESA_ASSESSOR"
              ? {
                  numeroDocumentoDU: "",
                  numeroDiex: "",
                  numeroSaida: "",
                  numeroDiexExterno: "",
                  numeroOficioExterno: "",
                }
              : {}),
            // V4.13 — Forçar para "Aguardando Resposta" via drag-and-drop é o
            // mesmo tipo de atalho: zera o nº recebido da rodada anterior,
            // senão o campo de resposta já vinha preenchido com o fantasma.
            ...(retrocessoFluxo === "AGUARDANDO_RESPOSTA" ? { numeroRecebido: "" } : {}),
          };
          // O Kanban também classifica pelo texto de `status`; deixá-lo no
          // valor antigo faz o card ficar numa coluna e o rótulo em outra.
          if (setorNorm === "DU") {
            const STATUS_POR_SITUACAO: Record<string, string> = {
              MESA_ASSESSOR: "Mesa do Assessor",
              enviado_admin: "Mesa do Chefe",
              AGUARDANDO_ASSINATURA: "Aguardando Assinatura no SPED",
              AGUARDANDO_RESPOSTA: "Aguardando Resposta",
            };
            const statusNovo = STATUS_POR_SITUACAO[retrocessoFluxo];
            if (statusNovo) patchProcesso.status = statusNovo as Processo["status"];
          }
        }
      }

      // O "Desfazer" do card restaura `ultimaAcaoFluxo.previousDoc`. Um arraste
      // que só retrocede o fluxo (mesmo assessor) registra o próprio ponto de
      // desfazer; sem isso, "Desfazer" caía no ponto de uma ação bem anterior
      // (ex.: a Finalização, perdendo a Reabertura no meio do caminho). Se o
      // responsável muda, a coleção `distribuicoes` também muda e um snapshot
      // do processo sozinho não a restauraria — então o ponto de desfazer
      // antigo (já obsoleto) é descartado em vez de ficar apontando errado.
      const responsavelMudou = (processo.responsavel || "").trim() !== (novoResponsavel || "").trim();
      const camposFluxo = patchProcesso as Record<string, unknown>;
      if (retrocessoFluxo && !responsavelMudou) {
        const snapshotAntes = await buscarSnapshotBruto(processoId);
        if (snapshotAntes) {
          const previousDoc = { ...snapshotAntes };
          delete previousDoc.ultimaAcaoFluxo;
          camposFluxo.ultimaAcaoFluxo = {
            tipo: String(processo.setor || "").trim().toUpperCase() === "PA" ? "PA" : "DU",
            criadoEm: agoraISO,
            criadoPorNome: autorNome,
            previousDoc,
          };
        }
      } else if (responsavelMudou) {
        camposFluxo.ultimaAcaoFluxo = null;
      }

      // Atualiza o processo com responsável, data e autor
      const atualizarProcessoPromise = atualizar(processoId, patchProcesso);

      // Mantém a coleção de distribuições em sincronia com o responsável atual.
      // O board usa assessorNome dessa coleção para decidir a coluna de cada card.
      const distribuicoesRef = collection(db, "distribuicoes");
      const qDistrib = query(distribuicoesRef, where("processoId", "==", processoId));
      const sincronizarDistribuicaoPromise = (async () => {
        const distribSnapshot = await getDocs(qDistrib);

        if (distribSnapshot.empty) {
          await addDoc(distribuicoesRef, {
            processoId,
            assessorId: "manual",
            assessorNome: novoResponsavel,
            prazo: "",
            prioridade: "Normal",
            dataDistribuicao: agoraISO,
            atualizadoEm: agoraISO,
          });
        } else {
          const updates = distribSnapshot.docs.map((docSnap) =>
            updateDoc(docSnap.ref, {
              assessorNome: novoResponsavel,
              dataDistribuicao: agoraISO,
              atualizadoEm: agoraISO,
            }),
          );
          await Promise.all(updates);
        }
      })();

      await atualizarProcessoPromise;
      if (!silencioso) toast.success(msgHistorico, { id: toastId });
      const posProcessamento = Promise.all([
        sincronizarDistribuicaoPromise,
        registrarMovimentacao(processoId, msgHistorico),
      ]);
      if (silencioso) {
        await posProcessamento;
      } else {
        posProcessamento.catch((error) => {
          console.error("❌ Erro em pós-processamento da redistribuição:", error);
        });
      }
    } catch (error) {
      console.error("❌ Erro ao redistribuir processo:", error);
      if (silencioso) throw error;
      toast.error("Não foi possível redistribuir o processo.", { id: toastId });
    }
  };

  // -------------------------------------------------------------------
  // Robô Vigia das Férias — quando o período [dataInicio, dataRetorno) de
  // um militar termina, qualquer processo que ainda esteja com o substituto
  // (e ainda não finalizado) volta automaticamente para a caixa original.
  // Roda só na sessão da chefia/admin (quem tem permissão de redistribuir
  // processos de qualquer assessor do setor) para não disputar a mesma
  // escrita em várias abas abertas por assessores ao mesmo tempo.
  // `feriasAutoRevertRef` evita reprocessar o mesmo par (férias, processo)
  // enquanto o `await` de uma reversão anterior ainda está em voo. Pulado
  // inteiro quando `ehObservador`: a escrita seria negada pelo backend de
  // qualquer forma (comando delegado), então deixa o robô rodar na sessão
  // de quem está de fato no comando (delegado ou outro chefe).
  const feriasAutoRevertRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!ehAdmin || ehObservador || ferias.length === 0 || processos.length === 0) return;

    const hojeCivil = dataCivilAtual();

    const executar = async () => {
      for (const f of ferias) {
        if (hojeCivil < f.dataRetorno) continue;
        const pendentes = f.processosRedistribuidos || [];
        if (pendentes.length === 0) continue;

        for (const processoId of pendentes) {
          const chave = `${f.id}:${processoId}`;
          if (feriasAutoRevertRef.current.has(chave)) continue;

          const processo = processos.find((p) => p.id === processoId);
          const statusNorm = String(processo?.status || "").trim().toLowerCase();
          const concluido = !processo || processo.finalizado === true || statusNorm === "concluido" || statusNorm === "concluído";

          // Já não está mais com o substituto que recebeu ESTE processo
          // especificamente (foi movido manualmente por outro motivo) —
          // não é mais responsabilidade deste robô.
          const distribuicao = f.distribuicoes?.find((d) => d.processoId === processoId);
          const aindaComSubstituto = !!processo && !!distribuicao && processo.responsavel === distribuicao.substitutoNome;

          if (concluido || !aindaComSubstituto) {
            feriasAutoRevertRef.current.add(chave);
            void marcarFeriasRevertida(f.id, processoId).catch((error) => {
              console.error("❌ Erro ao marcar processo de férias como revertido:", error);
              feriasAutoRevertRef.current.delete(chave);
            });
            continue;
          }

          feriasAutoRevertRef.current.add(chave);
          try {
            await handleRedistribuir(processoId, f.nomeMilitar, {
              mensagemHistorico: `🤖 SISTEMA: Período de férias de ${f.nomeMilitar} encerrado em ${formatarData(f.dataRetorno)}. Processo retornado automaticamente.`,
            });
            await marcarFeriasRevertida(f.id, processoId);
          } catch (error) {
            console.error("❌ Erro ao reverter processo pós-férias:", error);
            feriasAutoRevertRef.current.delete(chave);
          }
        }
      }
    };

    void executar();
  }, [ehAdmin, ferias, processos]);

  // Mapa nomeMilitar -> dataRetorno para quem está de férias HOJE — usado
  // pelo bloqueio visual das colunas da Mesa (AssessorGroup) e também já
  // serve de base de leitura para o handleRedistribuir acima.
  const bloqueiosFerias = useMemo(() => {
    const hojeCivil = dataCivilAtual();
    const mapa: Record<string, string> = {};
    ferias.forEach((f) => {
      if (f.dataInicio <= hojeCivil && hojeCivil < f.dataRetorno) {
        mapa[f.nomeMilitar] = f.dataRetorno;
      }
    });
    return mapa;
  }, [ferias]);

  // Avisa a chefia na tela principal quando alguém de férias ainda tem
  // processos ativos não redistribuídos — para não depender só de lembrar
  // de abrir o Plano de Férias.
  const feriasPendentesItens = useMemo(() => {
    const hojeCivil = dataCivilAtual();
    return ferias
      .filter((f) => f.dataInicio <= hojeCivil && hojeCivil < f.dataRetorno)
      .map((f) => {
        const quantidade = processos.filter((p) => {
          if ((p.responsavel || "").trim() !== f.nomeMilitar) return false;
          if (f.processosRedistribuidos?.includes(p.id)) return false;
          const statusNorm = String(p.status || "").trim().toLowerCase();
          const concluido = p.finalizado === true || statusNorm === "concluido" || statusNorm === "concluído";
          return !concluido;
        }).length;
        return { nomeMilitar: f.nomeMilitar, dataRetorno: f.dataRetorno, quantidade };
      })
      .filter((item) => item.quantidade > 0);
  }, [ferias, processos]);

  const handleMoverStatus = async (processoId: string, novoStatus: StatusProcesso) => {
    if (bloquearSeObservador()) return;
    const rotulosStatus: Record<StatusProcesso, string> = {
      novo: "Triagem",
      andamento: "Em Andamento",
      audiencia: "Audiência",
      recurso: "Recurso",
      concluido: "Concluído",
    };
    const toastId = toast.loading(`Movendo para ${rotulosStatus[novoStatus]}...`);
    try {
      const msgHistorico = `Status alterado para ${rotulosStatus[novoStatus]}.`;
      const patch: Record<string, unknown> = {
        status: novoStatus,
        descricao: msgHistorico,
        atualizadoEm: new Date().toISOString(),
        atualizadoPorNome: nomeMilitarAtual,
      };

      patch.finalizado = novoStatus === "concluido";
      if (novoStatus === "concluido") {
        patch.processoReaberto = false;
      }

      await atualizar(processoId, patch as Partial<Processo>);
      toast.success(`Status: ${rotulosStatus[novoStatus]}`, { id: toastId });
      Promise.resolve(registrarMovimentacao(processoId, msgHistorico)).catch((error) => {
        console.error("❌ Erro ao registrar histórico de status:", error);
      });
    } catch (error) {
      console.error("❌ Erro ao mover status:", error);
      toast.error("Não foi possível atualizar o status.", { id: toastId });
    }
  };

  const handleRemover = async (id: string) => {
    if (bloquearSeObservador()) return;
    await toast.promise(remover(id), {
      loading: "Excluindo processo...",
      success: "Processo excluído.",
      error: "Não foi possível excluir o processo.",
    });
  };

  const handleReativarProcesso = async (
    processoId: string,
    payload?: { motivo: string; novoPrazoFatal: string },
  ) => {
    if (bloquearSeObservador()) return;
    try {
      const processo = processos.find((p) => p.id === processoId);
      if (!processo) return;

      const motivo = payload?.motivo?.trim() || "";
      const novoPrazoFatal = payload?.novoPrazoFatal?.trim() || "";
      const setor = normalizarSetor(processo.setor || processo.tipo);

      if (!motivo) {
        toast.error("Informe o motivo da reabertura.");
        return;
      }
      // Prazo fatal novo é obrigatório pra qualquer um que reabrir — o
      // antigo já venceu (por isso o processo está sendo reaberto).
      if (!novoPrazoFatal) {
        toast.error("Informe o novo prazo fatal.");
        return;
      }
      // V9.z — Validação também do lado do servidor/handler (além da do
      // CardPA/CardDU): reabrir com um prazo que já está no passado deixa o
      // processo "vencido" desde o primeiro segundo.
      if (novoPrazoFatal < dataCivilAtual()) {
        toast.error("O novo prazo fatal não pode estar no passado.");
        return;
      }

      const mensagens: string[] = ["Processo reaberto."];
      if (motivo) mensagens.push(`Motivo: ${motivo}.`);
      if (novoPrazoFatal) mensagens.push(`Novo prazo fatal: ${formatarData(novoPrazoFatal)}.`);
      const msgHistorico = mensagens.join(" ");

      // V3.15 — Snapshot fiel (direto do Firestore) de como o processo
      // estava ANTES de reabrir, pro botão "Desfazer" do card voltar pro
      // lugar certo (finalizado) em vez de reaproveitar o `ultimaAcaoFluxo`
      // de uma transição de fluxo bem mais antiga, que é o que acontecia
      // antes — Reabertura nunca registrava seu próprio ponto de desfazer.
      const snapshotAntes = await buscarSnapshotBruto(processoId);
      const previousDoc = snapshotAntes ? { ...snapshotAntes } : null;
      if (previousDoc) delete previousDoc.ultimaAcaoFluxo;

      const patch: Record<string, unknown> = {
        status: "andamento",
        finalizado: false,
        processoReaberto: true,
        motivoReabertura: motivo || null,
        reabertoEm: new Date().toISOString(),
        reabertoPorNome: nomeMilitarAtual,
        descricao: msgHistorico,
        atualizadoEm: new Date().toISOString(),
        atualizadoPorNome: nomeMilitarAtual,
        ...(previousDoc
          ? {
              ultimaAcaoFluxo: {
                tipo: setor || "GERAL",
                criadoEm: new Date().toISOString(),
                criadoPorNome: nomeMilitarAtual,
                previousDoc,
              },
            }
          : {}),
      };

      if (novoPrazoFatal) {
        if (setor === "DU") {
          Object.assign(patch, montarPatchPrazoFatalDU(novoPrazoFatal, processo.dataEntrada));
        } else {
          patch.prazoFatal = novoPrazoFatal;
        }
      }

      if (setor === "PA") {
        // V9.z — Reabertura precisa também voltar o motor de fluxo (PA
        // padrão/Conselho/IP) para um estado ativo. Sem isto, o campo
        // situacaoFluxo* continuava "FINALIZADO" mesmo com
        // finalizado:false/status:"andamento" — o botão "Ação" lia esse
        // campo puro (sem heurística de fallback) e mostrava "Processo
        // encerrado", sem nenhuma opção, mesmo já reaberto.
        if (processo.situacaoFluxoConselho === "FINALIZADO") {
          patch.situacaoFluxoConselho = "COM_CONSELHO";
        } else if (processo.situacaoFluxoIP === "FINALIZADO") {
          patch.situacaoFluxoIP = "MESA_ASSESSOR";
        } else if (processo.situacaoFluxoPA === "FINALIZADO") {
          patch.situacaoFluxoPA = "COM_ENCARREGADO";
        }

        // V9.z — `prazoFatalOverride` tem precedência sobre `prazoFatal` em
        // useProcessos.ts. Sem atualizá-lo aqui, o override antigo (gravado
        // na última transição de fluxo, antes de finalizar) continuava
        // valendo, e o novo prazo digitado na reabertura era ignorado — o
        // card continuava mostrando o prazo antigo (já vencido).
        patch.finalPrazo = novoPrazoFatal;
        patch.prazoFatalOverride = novoPrazoFatal;
        patch.dataInicioPrazo = new Date().toISOString().slice(0, 10);
      }

      if (setor === "DU") {
        // V4.10 — Reabertura começa uma rodada nova: limpa os números/prazo
        // ativos da rodada anterior (já encerrada), senão o próximo
        // despacho "herdava" o DIEx/Ofício antigo como se já estivesse
        // definido (campo aparecia pré-preenchido, "fantasma", em vez de
        // vazio). O histórico (numeroDiexHistorico/historicoRecebidos)
        // continua intacto — só os campos "ativos" desta rodada são zerados.
        patch.pedidoSubsidios = {
          ...(processo.pedidoSubsidios || {}),
          situacaoFluxo: "MESA_ASSESSOR",
          assinaturaPendentePorDecurso: false,
          numeroDocumentoDU: "",
          numeroDiex: "",
          numeroSaida: "",
          numeroDiexExterno: "",
          numeroOficioExterno: "",
          numeroRecebido: "",
          dataPrazo: "",
          prazoResposta: "",
        };
      }

      await atualizar(processoId, patch as Partial<Processo>);
      Promise.resolve(registrarMovimentacao(processoId, msgHistorico)).catch((error) => {
        console.error("❌ Erro ao registrar histórico de reabertura:", error);
      });
      toast.success("Processo reaberto com sucesso.");
    } catch (error) {
      console.error("❌ Erro ao reabrir processo:", error);
      registrarErro("routes.handleReativarProcesso", error, { processoId });
      toast.error("Não foi possível reabrir o processo.");
    }
  };

  // Sidebar nav
  const navMain: { id: Aba; label: string; icon: typeof LayoutGrid }[] = [
    { id: "mesa", label: "Painel de Controle", icon: LayoutGrid },
  ];

  const navSec: { id: Aba; label: string; icon: typeof LayoutGrid }[] = [
    { id: "prazos", label: "Controle de Prazos", icon: Calendar },
    { id: "equipe", label: "Gestão da Equipe", icon: Users },
    { id: "ferias", label: "Férias de Militares", icon: Plane },
    { id: "arquivo", label: "Arquivo da Equipe", icon: Archive },
    ...(ehChefeGeralEfetivo ? [{ id: "ajustes" as const, label: "Ajustes do Site", icon: Settings }] : []),
  ];

  // Tabs principais (estilo AssJur)
  // Apenas ADMIN vê "Arquivo" e "Gestão da Equipe"
  // Assessores (DU ou PA) veem apenas: Mesa, Prazos e Indicadores
  // Aba "Arquivo / Encerrados" é específica de processos finalizados (gestão PA)
  const tabsCompletas: { id: Aba; label: string }[] = [
    { id: "mesa", label: "Mesa de Trabalho" },
    { id: "indicadores", label: "Indicadores de Gestão" },
  ];

  const tabsAssessor: { id: Aba; label: string }[] = [
    { id: "mesa", label: "Mesa de Trabalho" },
    { id: "indicadores", label: "Indicadores de Gestão" },
  ];

  const tabs = ehAdmin ? tabsCompletas : tabsAssessor;

  useEffect(() => {
    // "Ajustes do Site" é exclusivo do Admin Universal, de quem está com o
    // comando delegado, ou do Chefe Geral da AssJur (este último só vê a
    // parte operacional — ver somenteOperacional em AjustesSite).
    if (aba === "ajustes" && !ehChefeGeralEfetivo) {
      setAba("mesa");
      return;
    }
    // Permite aba 'prazos', 'ajustes', 'equipe' e 'ferias' mesmo que não estejam em tabs
    if (aba !== "prazos" && aba !== "ajustes" && aba !== "equipe" && aba !== "ferias" && aba !== "arquivo" && !tabs.some((t) => t.id === aba)) {
      setAba("mesa");
    }
  }, [tabs, aba, ehChefeGeralEfetivo]);

  // Renderiza tela de carregamento enquanto a sessão não foi sincronizada
  if (!ready && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="text-center">
          <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700" />
          <p className="text-sm font-medium text-slate-600">Sincronizando sessao...</p>
        </div>
      </div>
    );
  }

  if (podeVerVisaoCelular && modoVisao === "celular") {
    return <VisaoCelular onChange={setModoVisao} />;
  }

  return (
    <div className="min-h-screen bg-background">
      {/* ===================== SIDEBAR (estilo AssJur Flow) ===================== */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-56 bg-gradient-sidebar text-sidebar-foreground transform transition-transform lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="relative flex flex-col h-full">
          {/* Logo AssJur Flow */}
          <div className="px-5 py-6 flex items-start justify-between border-b border-sidebar-border">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-[oklch(0.6_0.16_230)] flex items-center justify-center shadow-lg shrink-0">
                <Scale className="h-5 w-5 text-white" />
              </div>
              <div>
                <h1 className="font-bold text-lg tracking-tight leading-none font-display text-white">
                  {siteSettings.sidebarTitle}
                </h1>
                <p className="text-[9px] text-[oklch(0.78_0.18_145)] mt-1 tracking-[0.2em] uppercase font-bold">
                  {siteSettings.sidebarSubtitle}
                </p>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden h-8 w-8 text-sidebar-foreground hover:bg-sidebar-accent"
              onClick={() => setSidebarOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {/* Nav */}
          <nav className="flex-1 px-3 pt-4 space-y-1 overflow-y-auto scrollbar-thin">
            {navMain.map((item) => {
              const Icon = item.icon;
              const active = aba === "mesa";
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    startTransition(() => setAba(item.id));
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm transition-[var(--transition-smooth)] ${
                    active
                      ? "bg-[oklch(0.6_0.16_230)] text-white font-bold shadow-lg"
                      : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  }`}
                >
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  <span className="flex-1 text-left">{item.label}</span>
                </button>
              );
            })}

            {navSec.map((item) => {
              const Icon = item.icon;
              const active = aba === item.id;
              return (
                <button
                  key={item.label}
                  onClick={() => {
                    startTransition(() => setAba(item.id));
                    setSidebarOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm transition-colors ${
                    active
                      ? "bg-[oklch(0.6_0.16_230)] text-white font-bold shadow-lg"
                      : "text-sidebar-foreground/85 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                  }`}
                  data-testid={`sidebar-nav-${item.id}`}
                >
                  <Icon className="h-4.5 w-4.5 shrink-0" />
                  <span className="flex-1 text-left">{item.label}</span>
                </button>
              );
            })}

          </nav>

          {/* Índice Mensal — movido do Dashboard para cá, logo acima do usuário */}
          <div className="px-3 pb-2">
            <IndiceMensalCard
              processos={processosParaDashboard}
              setorAtivo={setorAtivoDashboard}
              loadingProcessos={loadingProcessos}
              statsServidor={statsServidor}
            />
          </div>

          {/* Footer com usuário (estilo AssJur) */}
          <div className="border-t border-sidebar-border p-3">
            <div className="flex items-center gap-3 px-2 py-2">
              <SoldierAvatar size={40} className="shadow-md rounded-full" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white leading-tight truncate">
                  {nomeMilitarAtual}
                </p>
                <p className="text-[9px] text-[oklch(0.78_0.18_145)] tracking-wider uppercase font-bold truncate">
                  {usuario.role}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <button
                  type="button"
                  title="Configurações"
                  onClick={() => setPerfilOpen(true)}
                  className="p-1.5 rounded-md hover:bg-sidebar-accent text-sidebar-foreground/70 hover:text-white transition-colors"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="Sair"
                  onClick={async () => {
                    try {
                      await logout();
                    } finally {
                      window.location.assign(`/login?v=${Date.now()}`);
                    }
                  }}
                  className="p-1.5 rounded-md hover:bg-sidebar-accent text-sidebar-foreground/70 hover:text-white transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Overlay mobile */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* ===================== MAIN ===================== */}
      <div className="lg:pl-56">
        {/* Header */}
        <header className="px-4 sm:px-6 lg:px-8 pt-5">
          <div className="flex items-start sm:items-center gap-3 flex-wrap">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden h-9 w-9 shrink-0"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>

            <div className="min-w-0">
              <h2 className="font-bold text-2xl sm:text-3xl tracking-tight leading-tight font-display text-foreground">
                {cabecalhoAtual.titulo}
              </h2>
              <p className="text-sm text-muted-foreground mt-1">{cabecalhoAtual.descricao}</p>
            </div>

            {/* Visão só do Admin Universal — não dos chefes de setor. Aparece
                em todas as abas porque o header é universal (fora do switch de aba). */}
            {ehAdminUniversal && <AssessoresTicker processos={processosParaDashboard} />}

            <div className="flex items-center gap-2 ml-auto shrink-0">
              {podeVerVisaoCelular && <SeletorVisao modo={modoVisao} onChange={setModoVisao} />}
              <Button
                onClick={() => handleAdd("novo")}
                className="h-10 rounded-xl bg-primary text-primary-foreground hover:bg-primary-glow font-semibold px-4 shadow-md"
              >
                <Plus className="h-4 w-4 sm:mr-1.5" />
                <span className="hidden sm:inline">{siteSettings.newProcessLabel}</span>
              </Button>
            </div>
          </div>
        </header>

        {/* Tabs principais — estilo AssJur (underline laranja) */}
        <div className="px-4 sm:px-6 lg:px-8 mt-5 border-b border-border">
          <div className="flex gap-1 overflow-x-auto scrollbar-thin">
            {tabs.map((t) => {
              const active = aba === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => startTransition(() => setAba(t.id))}
                  className={`shrink-0 px-4 py-3 text-sm font-semibold relative transition-colors ${
                    active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                  {active && (
                    <span className="absolute bottom-0 left-2 right-2 h-1 rounded-t-full bg-[oklch(0.7_0.17_50)]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Content */}
        <main className="px-4 sm:px-6 lg:px-8 py-5 space-y-5 max-w-[1700px] mx-auto">
          <ComandoAssJurBanner
            souObservador={ehObservador}
            souDelegado={souDelegadoAtivo}
            delegadoNome={comando?.delegadoNome}
            delegadorNome={comando?.delegadorNome}
            dataFim={comando?.dataFim}
            onRevogar={handleRevogarComando}
            revogando={revogandoComando}
          />

          {aba === "mesa" && (
            <>
              {/* Sub-controles: Minha Mesa | Visão do Setor | DU | PA + busca + filtros à direita */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 bg-card border border-border rounded-full p-1 shrink-0">
                  <div className="px-4 py-1.5 rounded-full text-[12px] font-bold uppercase tracking-wider bg-foreground text-background">
                    Visão do Setor
                  </div>
                </div>

                <div className="relative flex-1 min-w-[240px]">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    id="busca-processos"
                    name="busca-processos"
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar processo, parte, assunto..."
                    className="pl-11 h-11 rounded-full bg-card border-border focus-visible:ring-accent text-sm"
                  />
                </div>

                {busca.trim().length > 0 && filtrados.length > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="h-11 w-11 rounded-full shrink-0"
                    title={`Imprimir os ${filtrados.length} processos encontrados`}
                    onClick={() => {
                      exportResultadosBuscaPdf(filtrados, busca.trim());
                      toast.success(`PDF gerado com ${filtrados.length} processos.`);
                    }}
                  >
                    <Printer className="h-4 w-4" />
                  </Button>
                )}

                {/* Abas DU / PA — exclusivas da chefia (acesso a todos os processos) */}
                {ehAdmin && (
                  <div className="flex gap-1 shrink-0" role="tablist" aria-label="Setor">
                    <button
                      role="tab"
                      aria-selected={filtroTipo === "DU"}
                      onClick={() => startTransition(() => setFiltroTipo("DU"))}
                      className={`px-5 h-11 rounded-full text-[12px] font-bold transition-all border ${
                        filtroTipo === "DU"
                          ? "bg-[var(--tipo-du-bg)] text-[var(--tipo-du)] border-[var(--tipo-du)]/40"
                          : "bg-card text-muted-foreground border-border hover:border-foreground/30"
                      }`}
                    >
                      DU
                    </button>
                    <button
                      role="tab"
                      aria-selected={filtroTipo === "PA"}
                      onClick={() => startTransition(() => setFiltroTipo("PA"))}
                      className={`px-5 h-11 rounded-full text-[12px] font-bold transition-all border ${
                        filtroTipo === "PA"
                          ? "bg-[var(--tipo-pa-bg)] text-[var(--tipo-pa)] border-[var(--tipo-pa)]/40"
                          : "bg-card text-muted-foreground border-border hover:border-foreground/30"
                      }`}
                    >
                      PA
                    </button>
                  </div>
                )}
              </div>

              {/* Celular + busca: o painel some e ficam só os cartões achados (DU e PA). */}
              {ehCelular && busca.trim().length > 0 ? (
                <ResultadoBuscaMobile
                  processos={filtrados}
                  termo={busca}
                  ehAdmin={ehAdmin}
                  siteSettings={siteSettings}
                  unreadProcessIds={processosNaoLidosIds}
                  onReadProcess={marcarProcessoComoLido}
                />
              ) : (
              <>
              {ehAdmin && (
                <AlertaFeriasPendentes
                  itens={feriasPendentesItens}
                  onIrParaFerias={() => startTransition(() => setAba("ferias"))}
                />
              )}

              <AlertaProcessosVencidos
                setor="DU"
                processos={processosParaDashboard}
                siteSettings={siteSettings}
                ehAdmin={ehAdmin}
                nomeMilitarAtual={nomeMilitarAtual}
              />

              <AlertaProcessosVencidos
                setor="PA"
                processos={processosParaDashboard}
                siteSettings={siteSettings}
                ehAdmin={ehAdmin}
                nomeMilitarAtual={nomeMilitarAtual}
              />

              <Dashboard
                processos={processosParaDashboard}
                filtro={filtro}
                onFiltroChange={(f) => startTransition(() => setFiltro(f))}
                setorAtivo={setorAtivoDashboard}
                loadingProcessos={loadingProcessos}
                statsServidor={statsServidor}
              />

              {filtro !== "todos" && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-muted-foreground">Filtro de prazo:</span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-accent/30 text-accent-foreground font-bold border border-accent">
                    {filtro === "vencidos" && "Vencidos"}
                    {filtro === "hoje" && "Vencem hoje"}
                    {filtro === "semana" && "Próximos 7 dias"}
                    <button
                      onClick={() => startTransition(() => setFiltro("todos"))}
                      className="hover:bg-foreground/10 rounded-full p-0.5 -mr-1"
                      aria-label="Limpar filtro"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                </div>
              )}

              <MesaTrabalho
                processos={filtrados}
                filtroTipo={filtroTipo}
                filtro={filtro}
                busca={busca}
                onEdit={handleEdit}
                onDelete={handleRemover}
                onMove={handleMoverStatus}
                onReativarProcesso={handleReativarProcesso}
                onRedistribuir={handleRedistribuir}
                usuario={user || undefined}
                ehAdmin={ehAdmin}
                siteSettings={siteSettings}
                unreadProcessIds={processosNaoLidosIds}
                onReadProcess={marcarProcessoComoLido}
                bloqueiosFerias={bloqueiosFerias}
              />
              </>
              )}
            </>
          )}

          {aba === "prazos" && (
            <Suspense fallback={<TabLoading label="Carregando controle de prazos..." />}>
              <CalendarioPrazos
                processos={processosParaDashboard}
                usuario={usuario}
                ehAdmin={ehAdmin}
              />
            </Suspense>
          )}

          {aba === "ajustes" && ehChefeGeralEfetivo && (
            <Suspense fallback={<TabLoading label="Carregando ajustes do site..." />}>
              <AjustesSite
                settings={siteSettings}
                loading={siteSettingsLoading}
                onSave={handleSalvarAjustesSite}
                somenteOperacional={!ehAdminUniversalEfetivo}
              />
            </Suspense>
          )}


          {aba === "indicadores" && (
            <Suspense fallback={<TabLoading label="Carregando indicadores..." />}>
              <Estatisticas
                processos={processosParaDashboard}
                loadingProcessos={loadingProcessos}
                statsServidor={statsServidor}
              />
            </Suspense>
          )}

          {aba === "equipe" && (
            <Suspense fallback={<TabLoading label="Carregando gestão da equipe..." />}>
              <GestaoEquipe
                ehAdminUniversalEfetivo={ehAdminUniversalEfetivo}
                podeGerenciarEquipe={ehChefeGeralEfetivo}
                processos={processos}
                ferias={ferias}
                onRedistribuirProcesso={handleRedistribuir}
                onAbrirArquivo={(nome) => {
                  setArquivoNomeInicial(nome);
                  startTransition(() => setAba("arquivo"));
                }}
              />
            </Suspense>
          )}

          {aba === "arquivo" && (
            <Suspense fallback={<TabLoading label="Carregando arquivo da equipe..." />}>
              <ArquivoEquipe
                processos={processos}
                ehAdmin={ehAdmin}
                setorUsuario={setorUsuario}
                nomeInicial={arquivoNomeInicial}
              />
            </Suspense>
          )}

          {aba === "ferias" && (
            <Suspense fallback={<TabLoading label="Carregando férias de militares..." />}>
              <FeriasMilitares
                usuario={usuario}
                ehAdmin={ehAdmin}
                processos={processos}
                ferias={ferias}
                onCriarFerias={criarFeriasComGuard}
                onExcluirFerias={excluirFeriasComGuard}
                onEditarPeriodo={editarPeriodoFeriasComGuard}
                onReconhecerConflito={reconhecerConflitoFeriasComGuard}
                onRedistribuirFerias={redistribuirFeriasComGuard}
                onRedistribuirProcesso={handleRedistribuir}
              />
            </Suspense>
          )}
        </main>

        {/* Footer copyright */}
        <footer className="py-3 px-4 sm:px-6 lg:px-8 text-center">
          <p className="text-[11px] text-muted-foreground/50">
            &copy; {new Date().getFullYear()} {siteSettings.footerText}
            {siteSettings.versaoSite ? ` · v${siteSettings.versaoSite}` : ""}
          </p>
        </footer>
      </div>

      {dialogOpen && (
        <Suspense fallback={null}>
          <CadastroProcessoModal
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            processo={editing}
            siteSettings={siteSettings}
            onSuccess={() => {
              setDialogOpen(false);
              setEditing(null);
            }}
          />
        </Suspense>
      )}

      {processoAcaoSelecionado && (
        <Suspense fallback={null}>
          {normalizarSetor(processoAcaoSelecionado.setor || processoAcaoSelecionado.tipo) ===
          "DU" ||
          resolverModalPARoute(processoAcaoSelecionado.tipoPA) === "OUTROS" ? (
            <AcoesDUModalNovo
              open={processoAcaoOpen}
              onOpenChange={(open) => {
                setProcessoAcaoOpen(open);
                if (!open) setProcessoAcaoSelecionado(null);
              }}
              processoId={processoAcaoSelecionado.id}
              numeroProcesso={processoAcaoSelecionado.numero}
            />
          ) : resolverModalPARoute(processoAcaoSelecionado.tipoPA) === "IP" ? (
            <AcoesIPModalV4
              open={processoAcaoOpen}
              onOpenChange={(open) => {
                setProcessoAcaoOpen(open);
                if (!open) setProcessoAcaoSelecionado(null);
              }}
              processoId={processoAcaoSelecionado.id}
              numeroProcesso={processoAcaoSelecionado.numero}
            />
          ) : resolverModalPARoute(processoAcaoSelecionado.tipoPA) === "CONSELHO" ? (
            <AcoesConselhoModalV4
              open={processoAcaoOpen}
              onOpenChange={(open) => {
                setProcessoAcaoOpen(open);
                if (!open) setProcessoAcaoSelecionado(null);
              }}
              processoId={processoAcaoSelecionado.id}
              numeroProcesso={processoAcaoSelecionado.numero}
            />
          ) : (
            <AcoesPAModalV4
              open={processoAcaoOpen}
              onOpenChange={(open) => {
                setProcessoAcaoOpen(open);
                if (!open) setProcessoAcaoSelecionado(null);
              }}
              processoId={processoAcaoSelecionado.id}
              numeroProcesso={processoAcaoSelecionado.numero}
            />
          )}
        </Suspense>
      )}

      <Dialog open={perfilOpen} onOpenChange={setPerfilOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Meu Perfil</DialogTitle>
            <DialogDescription>
              Atualize seus dados e, se desejar, altere sua senha.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="perfil-nome">Nome</Label>
              <Input
                id="perfil-nome"
                value={perfilNome}
                onChange={(e) => setPerfilNome(e.target.value)}
                placeholder="Seu nome completo"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="perfil-nome-guerra">Nome de Guerra</Label>
              <Input
                id="perfil-nome-guerra"
                value={perfilNomeGuerra}
                onChange={(e) => setPerfilNomeGuerra(e.target.value)}
                placeholder="Ex: Becker"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="perfil-email">E-mail</Label>
                <Input
                  id="perfil-email"
                  type="email"
                  value={perfilEmail}
                  onChange={(e) => setPerfilEmail(e.target.value)}
                  placeholder="usuario@dominio.mil.br"
                  autoComplete="email"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="perfil-telefone">Telefone</Label>
                <Input
                  id="perfil-telefone"
                  value={perfilTelefone}
                  onChange={(e) => setPerfilTelefone(e.target.value)}
                  placeholder="(92) 99999-9999"
                  autoComplete="tel"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="perfil-senha">Nova Senha</Label>
                <Input
                  id="perfil-senha"
                  type="password"
                  autoComplete="new-password"
                  value={perfilSenha}
                  onChange={(e) => setPerfilSenha(e.target.value)}
                  placeholder="Deixe em branco para manter"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="perfil-senha-2">Confirmar Nova Senha</Label>
                <Input
                  id="perfil-senha-2"
                  type="password"
                  autoComplete="new-password"
                  value={perfilSenhaConfirmacao}
                  onChange={(e) => setPerfilSenhaConfirmacao(e.target.value)}
                  placeholder="Repita a nova senha"
                />
              </div>
            </div>
          </form>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setPerfilOpen(false)} disabled={perfilSaving}>
              Cancelar
            </Button>
            <Button onClick={handleSalvarPerfil} disabled={perfilSaving}>
              {perfilSaving ? "Salvando..." : "Salvar Alteracoes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TabLoading({ label }: { label: string }) {
  return (
    <div className="rounded-2xl bg-card border border-border p-6 text-sm text-muted-foreground">
      {label}
    </div>
  );
}
