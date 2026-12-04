import { CardDU } from "./CardDU";
import { CardPA } from "./CardPA";
import type { Processo, StatusProcesso, TipoProcesso, FiltroPrazo } from "@/types/processo";
import { DEFAULT_COLUMN_TABS, DEFAULT_PA_EM_ANDAMENTO_COLUMNS, normalizarPAEmAndamentoColumns } from "@/types/siteSettings";
import type { SiteSettings } from "@/types/siteSettings";
import { useDroppable } from "@dnd-kit/core";
import { useEffect, useMemo, useState } from "react";
import { diasRestantes, formatarData } from "@/lib/prazo";
import { Lock } from "lucide-react";


interface Props {
  responsavel: string;
  tipo: TipoProcesso;
  processos: Processo[];
  processosPortariaAssinada?: Processo[];
  /** V9.13 — Soluções de PA despachadas para assinatura (aba própria, 2ª linha). */
  processosAguardandoAssinaturaSolucao?: Processo[];
  processosAtrasados?: Processo[];
  processosConcluidos?: Processo[];
  ehAdmin?: boolean;
  onEdit: (p: Processo) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, status: StatusProcesso) => void;
  onReativarProcesso?: (processoId: string, payload?: { motivo: string; novoPrazoFatal: string }) => void | Promise<void>;
  siteSettings?: SiteSettings;
  unreadProcessIds?: Set<string>;
  onReadProcess?: (processoId: string) => void;
  /** Quando `true`, a coluna usa largura ampliada (450px) em telas ≥sm. */
  isWide?: boolean;
  /**
   * V9.z — Quando `true`, a coluna divide o espaço disponível igualmente com
   * as demais em vez de ter largura fixa em pixels — usado na linha de
   * colunas fixas (sempre a mesma quantidade) para que todas caibam na tela
   * em 100% de zoom, independente do monitor. A linha de colunas por
   * assessor (quantidade variável) continua com largura fixa e rolagem.
   */
  larguraFluida?: boolean;
  filtro?: FiltroPrazo;
  busca?: string;
  mapaCoresAssessores?: Record<string, string>;
  /**
   * V5.3 — Quando `true`, a coluna assume a visão exclusiva da Mesa do
   * Assessor: apenas duas abas ("Em Andamento" e "Concluídos"), com a aba
   * "Em Andamento" englobando ativos + atrasados + portarias assinadas.
   */
  vistaAssessor?: boolean;
  /**
   * V9.8 — Quando `true`, a coluna mostra só a aba "Concluídos" (sem "No
   * Prazo"/"Em Atraso"/"Portaria Assinada"). Usado na coluna PA "Outros
   * Processos" (Investigação Preliminar/Outros): esses tipos não têm
   * portaria nem prazo regulamentar, só a lista de concluídos por tipo.
   */
  apenasAbaConcluidos?: boolean;
  /**
   * V9.10 — Quando `true`, as abas "Em Andamento"/"Atrasado" ordenam pelo
   * número do processo (crescente) em vez de pelo prazo. Usado nas colunas
   * de tipo (Sindicância/IPM/Conselho).
   */
  ordenarColunaPorNumero?: boolean;
  /**
   * V4.2 — Data de retorno (YYYY-MM-DD) quando este assessor está de férias
   * hoje. Bloqueia visualmente a coluna (cadeado + selo âmbar) e desativa o
   * drop — reforça na tela o mesmo bloqueio que o backend já aplica em
   * handleRedistribuir, pra não depender só do chefe lembrar.
   */
  emFeriasAte?: string;
  /** Versão de celular: grupo dentro de uma janela, em largura total e sem soltar cartões. */
  emJanela?: boolean;
}

export function AssessorGroup({ responsavel, tipo, processos, processosPortariaAssinada = [], processosAguardandoAssinaturaSolucao = [], processosAtrasados = [], processosConcluidos = [], ehAdmin, onEdit, onDelete, onMove, onReativarProcesso, siteSettings, unreadProcessIds, onReadProcess, isWide = false, filtro, busca, mapaCoresAssessores = {}, vistaAssessor = false, apenasAbaConcluidos = false, ordenarColunaPorNumero = false, emFeriasAte, larguraFluida = false, emJanela = false }: Props) {
  const [aba, setAba] = useState<"portaria_assinada" | "andamento" | "solucao_parecer" | "atraso" | "assinando_solucao" | "concluidos">(apenasAbaConcluidos ? "concluidos" : "andamento");
  const corColuna = mapaCoresAssessores[(responsavel || "").trim()];

  useEffect(() => {
    if (filtro === "vencidos") {
      setAba("atraso");
    } else if (filtro === "hoje" || filtro === "semana" || filtro === "todos") {
      setAba("andamento");
    }
  }, [filtro]);

  const { setNodeRef, isOver } = useDroppable({
    id: responsavel, // ID único para esta coluna (nome do assessor)
    disabled: !!emFeriasAte || emJanela,
  });

  const isDU = tipo === "DU";
  const isAguardandoDistribuicao = responsavel.includes("📥 Aguardando");
  const isAguardandoRespostaDU = isDU && responsavel.toLowerCase().includes("aguardando resposta");
  
  const tipoBg = isDU ? "bg-[var(--tipo-du-bg)]" : "bg-[var(--tipo-pa-bg)]";
  const tipoText = isDU ? "text-[var(--tipo-du)]" : "text-[var(--tipo-pa)]";
  const tipoBorder = isDU ? "border-[var(--tipo-du)]/30" : "border-[var(--tipo-pa)]/30";
  
  // Se é "Aguardando Distribuição", usa cor laranja destacada
  const bgClass = isAguardandoDistribuicao ? "bg-orange-50" : tipoBg;
  const textClass = isAguardandoDistribuicao ? "text-orange-700" : tipoText;
  const borderClass = isAguardandoDistribuicao ? "border-orange-300" : tipoBorder;

  const labelSindicanciaPA = useMemo(() => {
    const colunas = normalizarPAEmAndamentoColumns(
      siteSettings?.paEmAndamentoColumns,
      DEFAULT_PA_EM_ANDAMENTO_COLUMNS,
    );
    return colunas.find((coluna) => coluna.id === "sindicancia")?.label || "📗 Sindicancias";
  }, [siteSettings?.paEmAndamentoColumns]);

  // V5.2 — Aba "Portaria Assinada" agora vale para todas as colunas PA
  // (Sindicância, IPM, Conselho, Investigação Preliminar e colunas de assessores).
  // V5.3 — Na visão exclusiva do Assessor (`vistaAssessor`), a aba
  // "Portaria Assinada" é ocultada.
  void labelSindicanciaPA;
  const mostrarAbaPortariaAssinada = tipo === "PA" && !vistaAssessor;

  const ordenarPorPrazo = (lista: Processo[]): Processo[] => {
    const toTime = (valor?: string) => {
      if (!valor) return Number.POSITIVE_INFINITY;
      const data = new Date(`${valor.slice(0, 10)}T00:00:00`).getTime();
      return Number.isNaN(data) ? Number.POSITIVE_INFINITY : data;
    };

    return [...lista].sort((a, b) => {
      const prazoA = toTime(a.prazoFatal || a.finalPrazo);
      const prazoB = toTime(b.prazoFatal || b.finalPrazo);

      if (prazoA !== prazoB) return prazoA - prazoB;

      const inicioA = toTime(a.dataInicioPrazo || a.inicioPrazo);
      const inicioB = toTime(b.dataInicioPrazo || b.inicioPrazo);
      if (inicioA !== inicioB) return inicioA - inicioB;

      return (a.numero || "").localeCompare(b.numero || "");
    });
  };

  // V9.10 — Colunas de tipo (Sindicância/IPM/Conselho) ordenam por número do
  // processo (crescente), não por prazo — extrai o primeiro grupo de dígitos
  // de `numero` (ex.: "Portaria Nr 06/2026" -> 6) para a comparação.
  const ordenarPorNumero = (lista: Processo[]): Processo[] => {
    const numeroSequencial = (valor?: string) => {
      const match = String(valor || "").match(/(\d+)/);
      return match ? parseInt(match[1], 10) : Number.POSITIVE_INFINITY;
    };

    return [...lista].sort((a, b) => {
      const numA = numeroSequencial(a.numero);
      const numB = numeroSequencial(b.numero);
      if (numA !== numB) return numA - numB;
      return (a.numero || "").localeCompare(b.numero || "");
    });
  };

  const processosAtivosOrdenados = useMemo(() => {
    return ordenarColunaPorNumero ? ordenarPorNumero(processos) : ordenarPorPrazo(processos);
  }, [processos, ordenarColunaPorNumero]);

  const processosAtrasadosOrdenados = useMemo(() => {
    return ordenarColunaPorNumero ? ordenarPorNumero(processosAtrasados) : ordenarPorPrazo(processosAtrasados);
  }, [processosAtrasados, ordenarColunaPorNumero]);


  const abasConfiguradas = useMemo(() => {
    const nomeNormalizado = responsavel.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    // Identifica colunas de transição de forma robusta
    const ehColunaAguardandoDistribuicao = nomeNormalizado.includes("aguardando distribuicao");
    const ehColunaTransicao = nomeNormalizado.includes("aguardando assinatura") || ehColunaAguardandoDistribuicao;

    if (ehColunaAguardandoDistribuicao) {
      // V-fix 1.2 — Um processo finalizado sem assessor cai nesta coluna
      // (ver MesaDU.tsx); sem esta aba ele ficava gravado no Firestore sem
      // nenhuma tela que o alcançasse (nem Reabrir, nem Excluir).
      return [
        { id: "andamento", scope: "DU", label: "Em Andamento", order: 1, enabled: true },
        { id: "concluidos", scope: "DU", label: "Finalizados", order: 2, enabled: true },
      ];
    }

    if (ehColunaTransicao) {
      return [{ id: "andamento", scope: "DU", label: "Em Andamento", order: 1, enabled: true }];
    }

    if (apenasAbaConcluidos) {
      return [{ id: "concluidos", scope: "PA", label: "Concluídos", order: 1, enabled: true }];
    }

    if (vistaAssessor) {
      // V9.9 — "Concluídos" por assessor saiu daqui — concluídos agora
      // aparecem agrupados por TIPO (Sindicância/IPM/Conselho/Outros), não
      // por quem tocou o processo.
      // Aba "Concluídos" de volta na Mesa do Assessor: um processo finalizado
      // (ex.: publicação do aditamento registrada) sai de "Mesa do
      // Assessor"/"Solução/Parecer"/"Atrasado" e, sem esta aba, sumia da
      // visão de quem o cadastrou — só a chefia o achava, nas colunas de tipo.
      // V9.16 — "Em Andamento" virou "Mesa do Assessor": só processos
      // recém-distribuídos, sem nenhuma ação ainda (tag "Mesa do Assessor").
      // "Solução/Parecer" é nova: processos com a tag "Fazendo Solução/
      // Parecer" (já com o encarregado ou mais, agora redigindo o parecer
      // final) — some daqui e some para "Atrasado" se o prazo da solução
      // vencer.
      return [
        { id: "andamento", scope: "PA", label: "Mesa do Assessor", order: 1, enabled: true },
        { id: "solucao_parecer", scope: "PA", label: "Solução/Parecer", order: 2, enabled: true },
        { id: "atraso", scope: "PA", label: "Atrasado", order: 3, enabled: true },
        { id: "concluidos", scope: "PA", label: "Concluídos", order: 4, enabled: true },
      ];
    }

    if (isAguardandoRespostaDU) {
      return [
        { id: "andamento", scope: "DU", label: "No Prazo", order: 1, enabled: true },
        { id: "atraso", scope: "DU", label: "Vencidos", order: 2, enabled: true },
      ];
    }

    const scope = tipo === "PA" ? "PA" : "DU";
    const base = siteSettings?.columnTabs?.length
      ? siteSettings.columnTabs
      : DEFAULT_COLUMN_TABS;

    const lista = base
      .filter((item) => item.scope === scope)
      .filter((item) => item.id !== "portaria_assinada" || mostrarAbaPortariaAssinada)
      .filter((item) => item.enabled !== false)
      .sort((a, b) => a.order - b.order)
      .map((item) => ({
        ...item,
        label: String(item.label || "").trim() || item.id,
      }));

    const fallback = DEFAULT_COLUMN_TABS
      .filter((item) => item.scope === scope)
      .filter((item) => item.id !== "portaria_assinada" || mostrarAbaPortariaAssinada)
      .sort((a, b) => a.order - b.order);

    return lista.length > 0 ? lista : fallback;
  }, [apenasAbaConcluidos, isAguardandoRespostaDU, mostrarAbaPortariaAssinada, responsavel, siteSettings?.columnTabs, tipo, vistaAssessor]);

  const abaAtiva = useMemo(() => {
    const existe = abasConfiguradas.some((item) => item.id === aba);
    return existe ? aba : abasConfiguradas[0]?.id || "andamento";
  }, [aba, abasConfiguradas]);

  const isVisaoAssessorPA = vistaAssessor && tipo === "PA";

  const normalizarSituacao = (valor: unknown) =>
    String(valor || "")
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");

  const ehConcluidoPA = (p: Processo) => {
    const st = String(p.status || "").trim().toLowerCase();
    return p.finalizado === true || st === "concluido" || st === "concluído";
  };

  const isNaMesaDoAssessorPA = (processo: Processo) => {
    const stNorm = String(processo.status || "").trim().toLowerCase();
    const isProcessoAtivo =
      processo.setor === "PA" &&
      processo.finalizado !== true &&
      stNorm !== "concluido" &&
      stNorm !== "concluído";

    if (!isProcessoAtivo) return false;

    if (isVisaoAssessorPA) {
      const sitPA = normalizarSituacao(processo.situacaoFluxoPA);
      const sitConselho = normalizarSituacao(processo.situacaoFluxoConselho);
      const sitLegado = normalizarSituacao(processo.situacaoFluxo);
      const emFaseAssessorSolucao =
        sitPA === "FAZENDO_SOLUCAO" ||
        sitPA === "ASSINANDO_SOLUCAO" ||
        // V9.z — IPM aguardando manifestação do MPM: mesma região (Mesa do
        // Assessor), sem prazo — não pode ser inferido como "com encarregado".
        sitPA === "AGUARDANDO_MPM" ||
        // V9.z — Conselho pós-deliberação (ver MesaPA.tsx): `dataInicioPrazo`
        // continua preenchido (da fase COM_CONSELHO), então sem este corte o
        // fallback abaixo (isComEncarregadoInferido) classificaria essas
        // fases como "com encarregado" e tiraria o card da Mesa do Assessor.
        sitConselho === "TRIAGEM_AUTOS" ||
        sitConselho === "FAZENDO_RESPOSTA_RECURSO" ||
        sitConselho === "DECISAO_AUTORIDADE" ||
        sitConselho === "ENVIO_ATH";

      // V9.30 — mesmo cuidado de MesaPA.tsx: `situacaoFluxo` é campo legado,
      // nunca atualizado pelas transições novas. Só confia nele quando não
      // há `situacaoFluxoPA` migrado — senão um valor antigo (ex.: "EM_CURSO")
      // bloqueia o processo da Mesa do Assessor para sempre, mesmo ele já
      // tendo avançado (ex.: FAZENDO_SOLUCAO) pelo campo novo — foi o que
      // fez o card sumir de vez (saiu de "Portaria Assinada" mas também não
      // aparecia mais na Mesa do Assessor).
      const isComEncarregado =
        sitPA === "COM_ENCARREGADO" ||
        sitPA === "ASSINANDO_PORTARIA" ||
        sitPA === "AGUARDANDO_ENTREGA" ||
        sitPA === "AGUARDANDO_PRAZO" ||
        sitConselho === "COM_CONSELHO" ||
        (!sitPA && (sitLegado === "EM_CURSO" || sitLegado === "C_EM_CURSO" || sitLegado === "AGUARDANDO_PRAZO"));

      // Fallback para bases legadas/inconsistentes:
      // se já existe encarregado e há sinal de prazo correndo (início/prorrogação),
      // o processo deve sair da mesa individual.
      const possuiEncarregado = String(processo.encarregado || "").trim().length > 0;
      const prazoJaIniciado = !!(processo.dataInicioPrazo || processo.inicioPrazo);
      const temProrrogacao = Array.isArray(processo.prorrogacoes) && processo.prorrogacoes.length > 0;
      const isComEncarregadoInferido = !emFaseAssessorSolucao && possuiEncarregado && (prazoJaIniciado || temProrrogacao);

      const pertenceAoAssessor = String(processo.responsavel || "").trim() === String(responsavel || "").trim();

      return pertenceAoAssessor && !isComEncarregado && !isComEncarregadoInferido;
    }

    return isProcessoAtivo;
  };

  // V9.16 — Processo com a tag "Fazendo Solução/Parecer": já passou pelo
  // encarregado, assessor está redigindo o parecer final. Tem aba própria
  // ("Solução/Parecer"), separada de "Mesa do Assessor" (recém-distribuído,
  // nenhuma ação ainda).
  const isFaseSolucaoPA = (processo: Processo) =>
    normalizarSituacao(processo.situacaoFluxoPA) === "FAZENDO_SOLUCAO";

  // V9.z — Conselho pós-deliberação (Triagem/Resposta a Recurso/Decisão da
  // Autoridade/Envio à ATH): `prazoFatal`/`finalPrazo` ainda guardam o prazo
  // de 30 dias da fase COM_CONSELHO (nenhuma transição daqui em diante os
  // limpa) — sem este corte, o card aparecia na aba "Atrasado" da própria
  // Mesa do Assessor usando um prazo que não existe mais nessa etapa.
  const semPrazoRealConselho = (processo: Processo) => {
    const sitConselho = normalizarSituacao(processo.situacaoFluxoConselho);
    return (
      sitConselho === "TRIAGEM_AUTOS"
      || sitConselho === "FAZENDO_RESPOSTA_RECURSO"
      || sitConselho === "DECISAO_AUTORIDADE"
      || sitConselho === "ENVIO_ATH"
    );
  };

  const isProcessoAtrasadoPA = (processo: Processo) => {
    if (semPrazoRealConselho(processo)) return false;
    const prazoBase = processo.prazoFatal || processo.finalPrazo;
    return !!prazoBase && diasRestantes(prazoBase) < 0;
  };

  const getListaParaAba = (tabId: string): Processo[] => {
    if (!vistaAssessor) {
      if (tabId === "portaria_assinada") return ordenarColunaPorNumero ? ordenarPorNumero(processosPortariaAssinada) : processosPortariaAssinada;
      if (tabId === "andamento") return processosAtivosOrdenados;
      if (tabId === "atraso") return processosAtrasadosOrdenados;
      if (tabId === "assinando_solucao") return ordenarColunaPorNumero ? ordenarPorNumero(processosAguardandoAssinaturaSolucao) : processosAguardandoAssinaturaSolucao;
      if (tabId === "concluidos") return ordenarColunaPorNumero ? ordenarPorNumero(processosConcluidos) : processosConcluidos;
      return [];
    }

    const universo = [
      ...processos,
      ...processosAtrasados,
      ...processosPortariaAssinada,
      ...processosConcluidos,
    ];

    const dedup = new Map<string, Processo>();
    for (const p of universo) {
      if (p && p.id && !dedup.has(p.id)) dedup.set(p.id, p);
    }
    const lista = Array.from(dedup.values());

    if (tabId === "concluidos") {
      return lista.filter(
        (p) =>
          ehConcluidoPA(p) &&
          String(p.responsavel || "").trim() === String(responsavel || "").trim(),
      );
    }

    if (tabId === "atraso") {
      // Atrasado agrupa qualquer fase vencida (Mesa do Assessor ou Solução/Parecer).
      return ordenarPorPrazo(lista.filter((p) => isNaMesaDoAssessorPA(p) && isProcessoAtrasadoPA(p)));
    }

    if (tabId === "solucao_parecer") {
      return ordenarPorPrazo(lista.filter((p) => isNaMesaDoAssessorPA(p) && isFaseSolucaoPA(p) && !isProcessoAtrasadoPA(p)));
    }

    // "andamento" (Mesa do Assessor): recém-distribuído, nenhuma ação ainda —
    // exclui quem já está em Solução/Parecer (tem aba própria) e atrasados.
    return ordenarPorPrazo(lista.filter((p) => isNaMesaDoAssessorPA(p) && !isFaseSolucaoPA(p) && !isProcessoAtrasadoPA(p)));
  };

  // V9.25 — Quando há busca ativa, salta automaticamente para a PRIMEIRA aba
  // (das configuradas para esta coluna) que realmente contém o resultado.
  // A versão antiga (V2.18) só olhava a contagem bruta das listas originais
  // (`processos.length`, etc.) — depois que "Solução/Parecer"/"Solução para
  // Assinatura" ganharam abas próprias (V9.13/V9.16), um card dessas fases
  // contava para `processos.length > 0` e pulava sempre para "andamento",
  // mesmo não aparecendo lá (fica filtrado fora pela aba errada) — o card
  // buscado "sumia" apesar de ter sido encontrado.
  const contagemAbas = abasConfiguradas.map((tab) => getListaParaAba(tab.id).length).join(",");
  useEffect(() => {
    if (!busca?.trim()) return;
    const primeiraComResultado = abasConfiguradas.find((tab) => getListaParaAba(tab.id).length > 0);
    if (primeiraComResultado) {
      setAba(primeiraComResultado.id as typeof aba);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca, contagemAbas]);

  const processosDaAbaAtiva = getListaParaAba(abaAtiva);

  const CardComponente = tipo === "DU" ? CardDU : CardPA;

  return (
    <div
      ref={setNodeRef}
      style={corColuna && !emFeriasAte ? { borderTopColor: corColuna, borderTopWidth: "4px" } : undefined}
      className={`${
        emJanela
          ? "w-full"
          : larguraFluida
            ? "w-[88vw] sm:flex-1 sm:min-w-[240px]"
            : `shrink-0 w-[88vw] ${isWide ? "sm:w-[400px]" : "sm:w-[340px]"}`
      } snap-start flex flex-col rounded-3xl bg-card border shadow-card overflow-hidden transition-all ${
        emFeriasAte
          ? "border-amber-400 border-2 bg-amber-50/40"
          : isOver
            ? "border-blue-500 border-2 ring-2 ring-blue-200 scale-[1.02]"
            : "border-border"
      }`}
    >
      {/* Header do assessor */}
      <div className="px-4 py-3 border-b border-border space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span
            className={`inline-flex items-center rounded-full px-3 py-1.5 text-[12px] font-bold tracking-wide border ${bgClass} ${textClass} ${borderClass}`}
          >
            {tipo} · {responsavel}
          </span>
          {emFeriasAte && (
            <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide border bg-amber-100 text-amber-800 border-amber-300">
              <Lock className="h-3.5 w-3.5" />
              Em férias até {formatarData(emFeriasAte)}
            </span>
          )}
        </div>

        {(() => {
          // V9.14 — 2ª linha segue a ordem prática do fluxo: 1ª linha é a
          // trilha "Portaria Assinada / No Prazo / Em Atraso" (o processo
          // ainda tramitando); 2ª linha é "Solução para Assinatura /
          // Concluídos" (já despachado/encerrado).
          const idsLinha2 = new Set(["assinando_solucao", "concluidos"]);
          const linha2 = abasConfiguradas.filter((tab) => idsLinha2.has(tab.id));
          const linha1 = abasConfiguradas.filter((tab) => !idsLinha2.has(tab.id));

          const renderTab = (tab: (typeof abasConfiguradas)[number]) => {
            // Conta exatamente o que será renderizado quando essa aba estiver ativa.
            const count = getListaParaAba(tab.id).length;

            return (
              <button
                key={`${responsavel}-${tab.id}`}
                type="button"
                onClick={() => setAba(tab.id as "portaria_assinada" | "andamento" | "solucao_parecer" | "atraso" | "assinando_solucao" | "concluidos")}
                className={`min-h-[52px] px-1.5 py-1 rounded-lg text-[10px] font-bold uppercase transition-colors leading-tight ${
                  abaAtiva === tab.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="block whitespace-nowrap overflow-hidden text-ellipsis">{tab.label}</span>
                <span className="block mt-1 text-[11px]">({count})</span>
              </button>
            );
          };

          return (
            <div className="space-y-1">
              {linha1.length > 0 && (
                <div className="rounded-xl bg-muted p-1 gap-1 grid" style={{ gridTemplateColumns: `repeat(${linha1.length}, minmax(0, 1fr))` }}>
                  {linha1.map(renderTab)}
                </div>
              )}
              {linha2.length > 0 && (
                <div className="rounded-xl bg-muted p-1 gap-1 grid" style={{ gridTemplateColumns: `repeat(${linha2.length}, minmax(0, 1fr))` }}>
                  {linha2.map(renderTab)}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Lista */}
      <div className={`flex-1 p-3 space-y-2.5 min-h-[140px] ${emJanela ? "" : "max-h-[calc(100vh-22rem)] overflow-y-auto scrollbar-thin"}`}>
        {processosDaAbaAtiva.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-border py-10 text-center text-xs text-muted-foreground/60 font-semibold">
            {abaAtiva === "andamento"
              ? (vistaAssessor ? "Nenhum processo na mesa" : "Sem processos no prazo")
              : abaAtiva === "portaria_assinada"
                ? "Sem portarias assinadas"
              : abaAtiva === "solucao_parecer"
                ? "Nenhuma solução/parecer em elaboração"
              : abaAtiva === "atraso"
                ? isAguardandoRespostaDU
                  ? "Sem processos vencidos"
                  : "Sem processos em atraso"
                : "Sem processos concluídos"}
          </div>
        ) : (
          processosDaAbaAtiva.map((p) => (
            <CardComponente
              key={p.id}
              processo={p}
              ehAdmin={ehAdmin}
              onEdit={onEdit}
              onDelete={onDelete}
              onMove={onMove}
              onReativarProcesso={onReativarProcesso}
              siteSettings={siteSettings}
              showActions
              naoLido={!!unreadProcessIds?.has(p.id)}
              onMarcarComoLido={onReadProcess}
              corDestaque={mapaCoresAssessores[(p.responsavel || "").trim()]}
              dentroDaMesaDoAssessor={vistaAssessor}
              compacto={emJanela}
            />
          ))
        )}
      </div>
    </div>
  );
}
