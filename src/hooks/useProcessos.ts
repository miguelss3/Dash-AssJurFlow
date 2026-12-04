import { useState, useEffect, useRef } from "react";
import { 
  collection, 
  query, 
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  writeBatch,
  Timestamp,
  type Query,
} from "firebase/firestore";
import { db, auth } from "../lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { toast } from "sonner";
import type { Processo, StatusProcesso, TipoProcesso, Prioridade } from "@/types/processo";
import { isAdmin, type AuthUser } from "./useAuth";
import { registrarErro } from "@/lib/errorLog";

// Sentinela de m\u00f3dulo: garante que a recupera\u00e7\u00e3o de "fantasmas" (docs sem o
// campo `ativo`) rode no m\u00e1ximo UMA vez por sess\u00e3o do navegador, mesmo que o
// hook seja remontado (StrictMode, troca de rota, etc.).
let recuperacaoFantasmasExecutada = false;
import { calcularPrazoFinalPA, calcularPrazoInternoDU, normalizarTextoHistoricoPrazoPA } from "@/lib/prazo";
import { abrirReiteracao } from "@/lib/reiteracoes";
import type { SiteSettings } from "@/types/siteSettings";

export function useProcessos(siteSettings?: SiteSettings, authUser?: AuthUser | null, ehAdminEfetivo?: boolean) {
  const [processos, setProcessos] = useState<Processo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const mergeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // V3.14 — Antes só limpava `undefined` nas chaves de primeiro nível. Um
  // patch como `{ pedidoSubsidios: { ...existente, situacaoFluxo: "X" } }`
  // (ex.: handleReativarProcesso) carrega qualquer `undefined` que já
  // existisse DENTRO de `pedidoSubsidios` (ex.: `solicitadoEm`) — o
  // Firestore rejeita updateDoc() com `undefined` em qualquer profundidade,
  // não só no topo. Agora limpa recursivamente (objetos e arrays),
  // convertendo `undefined` em `null`, sem mexer em Date/Timestamp.
  const sanitizarRecursivo = (valor: unknown): unknown => {
    if (valor === undefined) return null;
    if (Array.isArray(valor)) return valor.map(sanitizarRecursivo);
    if (
      valor !== null &&
      typeof valor === "object" &&
      !(valor instanceof Date) &&
      !(valor instanceof Timestamp)
    ) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
        out[k] = sanitizarRecursivo(v);
      }
      return out;
    }
    return valor;
  };

  const limparCamposUndefined = <T extends Record<string, unknown>>(obj: T): Partial<T> => {
    return Object.fromEntries(
      Object.entries(obj)
        .filter(([, valor]) => valor !== undefined)
        .map(([chave, valor]) => [chave, sanitizarRecursivo(valor)])
    ) as Partial<T>;
  };

  const toIsoString = (valor: unknown): string | undefined => {
    if (!valor) return undefined;
    if (typeof valor === "string") return valor;
    if (valor instanceof Date) return valor.toISOString();
    const v = valor as Record<string, unknown>;
    if (typeof v?.toDate === "function") return (v.toDate as () => Date)().toISOString();
    if (typeof v?.seconds === "number") return new Date(v.seconds * 1000).toISOString();
    return undefined;
  };

  const normalizarSetor = (valor: unknown): "DU" | "PA" | "" => {
    const txt = String(valor ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase();

    if (!txt) return "";
    if (
      txt === "DU"
      || /(^|\s)DU($|\s)/.test(txt)
      || txt.includes("DEFESA")
      || txt.includes("USUARIO")
    ) return "DU";
    if (
      txt === "PA"
      || /(^|\s)PA($|\s)/.test(txt)
      || txt.includes("PROCESSO")
      || txt.includes("ASSESSOR PA")
      || txt.includes("CHEFE PA")
      || txt.includes("ASSJUR")
      || txt.includes("ADMIN")
    ) return "PA";
    return "";
  };

  const dividirEmLotes = <T,>(itens: T[], tamanho: number): T[][] => {
    const lotes: T[][] = [];
    for (let indice = 0; indice < itens.length; indice += tamanho) {
      lotes.push(itens.slice(indice, indice + tamanho));
    }
    return lotes;
  };

  useEffect(() => {
    let unsubProcessos: (() => void) | null = null;
    let gateTimeoutId: ReturnType<typeof setTimeout> | null = null;

    // Aguarda o Firebase Auth resolver o estado de autenticação antes de inscrever o listener
    const unsubAuth = onAuthStateChanged(auth, (firebaseUser) => {
      // Cancela listener anterior se existir
      if (unsubProcessos) { unsubProcessos(); unsubProcessos = null; }
      if (mergeTimerRef.current) {
        clearTimeout(mergeTimerRef.current);
        mergeTimerRef.current = null;
      }
      if (gateTimeoutId) {
        clearTimeout(gateTimeoutId);
        gateTimeoutId = null;
      }

      if (!firebaseUser) {
        setProcessos([]);
        setErro(null);
        setCarregando(false);
        return;
      }

      setProcessos([]);
      setErro(null);
      setCarregando(true);

      const usuarioEfetivo = authUser ?? {
        posto: "",
        nome: firebaseUser.email?.split("@")[0] || "",
        role: "",
        secao: "",
        email: firebaseUser.email || undefined,
        uid: firebaseUser.uid,
      };

      // V4.3 — `ehAdminEfetivo` cobre quem recebeu o comando delegado
      // (Comando da AssJur): sem isso, a query abaixo continuaria presa ao
      // próprio setor do delegado, mesmo ele tendo ganhado visão de chefia
      // no resto da tela.
      const ehAdmin = isAdmin(usuarioEfetivo) || !!ehAdminEfetivo;
      const setorUsuario = normalizarSetor(
        usuarioEfetivo.setor || usuarioEfetivo.role || usuarioEfetivo.secao || usuarioEfetivo.cargo,
      );

      // ---------- RECUPERA\u00c7\u00c3O DE EMERG\u00caNCIA: processos "fantasmas" ----------
      // A query \u00fanica abaixo n\u00e3o filtra por `ativo`, ent\u00e3o documentos sem
      // esse campo j\u00e1 aparecem normalmente. Esta rotina existe s\u00f3 por higiene
      // de dados: outras telas/relat\u00f3rios ainda podem depender do campo
      // `ativo` estar presente e coerente com o status. Aqui, apenas um admin
      // varre a cole\u00e7\u00e3o, identifica os "\u00f3rf\u00e3os" (sem o campo) e injeta `ativo`
      // derivado do status (`concluido` -> false; sen\u00e3o true).
      // \u00c9 uma rotina ONE-SHOT por sess\u00e3o (sentinela de m\u00f3dulo).
      if (ehAdmin && !recuperacaoFantasmasExecutada) {
        recuperacaoFantasmasExecutada = true;
        void (async () => {
          try {
            const snap = await getDocs(
              query(collection(db, "processos"), where("setor", "in", ["DU", "PA"])),
            );
            const fantasmas = snap.docs.filter((d) => {
              const data = d.data() as { ativo?: unknown };
              return data.ativo === undefined || data.ativo === null;
            });
            if (fantasmas.length === 0) return;

            console.warn(
              `\u26a0\ufe0f Recupera\u00e7\u00e3o de fantasmas: encontrados ${fantasmas.length} processo(s)` +
                ` sem o campo 'ativo'. Aplicando corre\u00e7\u00e3o autom\u00e1tica...`,
            );

            // Firestore limita writeBatch a 500 ops; dividimos por seguran\u00e7a.
            const lotes = dividirEmLotes(fantasmas, 400);
            for (const lote of lotes) {
              const batch = writeBatch(db);
              for (const docSnap of lote) {
                const data = docSnap.data() as { status?: string };
                const statusNorm = (data.status || "").toString().toLowerCase().trim();
                const novoAtivo = statusNorm !== "concluido" && statusNorm !== "finalizado";
                batch.update(docSnap.ref, { ativo: novoAtivo });
              }
              await batch.commit();
            }

            console.warn(
              `\u2705 Recupera\u00e7\u00e3o conclu\u00edda: ${fantasmas.length} processo(s) agora aparecem nos listeners.`,
            );
          } catch (err) {
            console.error("\u274c Falha na recupera\u00e7\u00e3o de fantasmas:", err);
            // Permite nova tentativa em sess\u00f5es futuras se a primeira falhar.
            recuperacaoFantasmasExecutada = false;
          }
        })();
      }

      // ---------- Fonte única: um só onSnapshot traz TODOS os processos do
      // escopo do usuário (ativos + concluídos), sem filtro por `ativo` na
      // query. Antes, dois listeners independentes (ativos + últimos 50
      // concluídos) alimentavam o mesmo array `processos`, e mesmo depois de
      // corrigir quando cada um marcava "recebido" (esperando
      // `!fromCache`), o GATE de prontidão podia abrir antes do merge
      // (debounced separadamente) terminar de aplicar os dados mais
      // recentes — causando o flicker de números incorretos no card "Acervo
      // Processual". Com uma ÚNICA fonte, `processos` e o gate são
      // atualizados no MESMO passo de processamento (dentro do próprio
      // debounce de merge, ver `mesclarProcessosAutorizados` abaixo) — não
      // existe mais uma segunda fonte independente para dessincronizar.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let docsAtuais: any[] = [];
      let ultimoEraDoCache = true;
      let gateAberto = false;
      const abrirGate = () => {
        if (gateAberto) return;
        gateAberto = true;
        setCarregando(false);
      };

      // Timeout de resiliência: se o cliente estiver offline ou o servidor
      // demorar demais para confirmar, libera a UI com os melhores dados
      // disponíveis (mesmo que ainda do cache) em vez de travar o
      // carregamento indefinidamente.
      gateTimeoutId = setTimeout(abrirGate, 8000);

      // As distribuições legadas não mudam durante a sessão: cada processo é
      // consultado uma única vez. Antes, TODO snapshot (inclusive o eco de uma
      // escrita local) esperava um getDocs ao servidor antes de atualizar a
      // tela, e dois merges em voo podiam terminar fora de ordem, deixando a
      // lista desatualizada até um reload.
      const responsaveisPorProcesso = new Map<string, string>();
      const processosJaConsultados = new Set<string>();
      let sequenciaMerge = 0;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const carregarResponsaveisLegado = async (processosAtuais: any[]) => {
        const processosPendentes = processosAtuais.filter((procData) => {
          const setorCanonico = normalizarSetor(procData.setor || procData.tipo);
          const responsavelAtual = String(procData.responsavel || "").trim();
          return setorCanonico === "PA" && !responsavelAtual && !processosJaConsultados.has(String(procData.id));
        });

        if (processosPendentes.length === 0) {
          return responsaveisPorProcesso;
        }

        const distribuicoesRef = collection(db, "distribuicoes");
        const lotesIds = dividirEmLotes(
          processosPendentes.map((procData) => String(procData.id)),
          10,
        );

        try {
          await Promise.all(
            lotesIds.map(async (loteIds) => {
              const snapshot = await getDocs(
                query(distribuicoesRef, where("processoId", "in", loteIds)),
              );

              snapshot.docs.forEach((docSnap) => {
                const data = docSnap.data();
                const processoId = String(data.processoId || "").trim();
                const assessorNome = String(data.assessorNome || "").trim();

                if (processoId && assessorNome && !responsaveisPorProcesso.has(processoId)) {
                  responsaveisPorProcesso.set(processoId, assessorNome);
                }
              });
            }),
          );
          processosPendentes.forEach((procData) => processosJaConsultados.add(String(procData.id)));
        } catch (error) {
          console.warn("⚠️ Não foi possível carregar distribuições legadas por processo:", error);
        }

        return responsaveisPorProcesso;
      };

      const mesclarProcessosAutorizados = () => {
        if (mergeTimerRef.current) clearTimeout(mergeTimerRef.current);
        mergeTimerRef.current = setTimeout(() => {
          mergeTimerRef.current = null;

          void (async () => {
            const processosCache = docsAtuais;
            const eraDoCacheNestePasso = ultimoEraDoCache;
            const meuMerge = ++sequenciaMerge;
            const responsaveisLegado = await carregarResponsaveisLegado(processosCache);
            // Um merge mais novo já começou: este resultado está velho.
            if (meuMerge !== sequenciaMerge) return;
            const listaProcessos: Processo[] = [];
      
            processosCache.forEach((procData) => {
              const setorCanonico = normalizarSetor(procData.setor || procData.tipo);
        
              // Mapeia status do sistema antigo/novo para o formato canônico da aplicação.
              const statusOriginalRaw = (procData.status || "").toString();
              const statusOriginalNorm = statusOriginalRaw
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .toLowerCase()
                .trim();

              const statusMapLegacy: Record<string, StatusProcesso> = {
                "aguardando distribuicao": "novo",
                "distribuido": "andamento",
                "em diligencias": "andamento",
                "portaria assinada": "andamento",
                "solucao concluida": "andamento",
                "aguardando assinatura cmt": "andamento",
                "pronto para despacho cmt": "andamento",
                "finalizado": "concluido",
                "concluido": "concluido",
                "novo": "novo",
                "andamento": "andamento",
                "audiencia": "audiencia",
                "recurso": "recurso",
              };

              // Verifica se está finalizado (compatível com dados legados e novos)
              const estaFinalizado =
                procData.finalizado === true ||
                statusOriginalNorm === "finalizado" ||
                statusOriginalNorm === "concluido";

              const statusMapeado: StatusProcesso = estaFinalizado
                ? "concluido"
                : (statusMapLegacy[statusOriginalNorm] || "andamento");

        // Pega a última mensagem do histórico como descrição
        // Prioriza o array historico (sistema antigo), depois tenta outros campos
              const historico = Array.isArray(procData.historico) ? procData.historico : [];
              const ultimaMensagem = historico.length > 0 ? historico[historico.length - 1] : null;
              const descricaoUltimoMovimentoOriginal = ultimaMensagem?.texto 
                || procData.ultimaAtualizacaoDescricao 
                || procData.ultimaAcaoDescricao 
                || procData.descricao 
                || "Sem movimentação";

              const dataAssinatura = toIsoString(procData.dataAssinatura) || procData.dataAssinatura;
              const dataInicioPrazo = toIsoString(procData.dataInicioPrazo) || procData.dataInicioPrazo;
              const descricaoUltimoMovimento = normalizarTextoHistoricoPrazoPA(descricaoUltimoMovimentoOriginal, dataInicioPrazo);
              const prorrogacoes = Array.isArray(procData.prorrogacoes) ? procData.prorrogacoes : undefined;
              const prazoFinalPACalculado = calcularPrazoFinalPA({
                tipoPA: procData.tipoPA,
                dataInicioPrazo,
                dataAssinatura,
                prorrogacoes,
              }, siteSettings);
              // Override manual (editado pelo assessor) tem precedência sobre o cálculo automático.
              const prazoFinalPA = procData.prazoFatalOverride || prazoFinalPACalculado;
              const prazoFatalProcesso = setorCanonico === "PA"
                ? (prazoFinalPA || procData.prazoFatal || procData.finalPrazo)
                : (procData.prazoFatalDU || procData.prazoFatal || procData.finalPrazo);
              const finalPrazoProcesso = setorCanonico === "PA"
                ? (prazoFinalPA || procData.finalPrazo || procData.prazoFatal)
                : (procData.prazoFatalDU || procData.finalPrazo || procData.prazoFatal);
              const responsavelLegado = responsaveisLegado.get(String(procData.id));

              // Investigação Preliminar/Outros não têm coluna fixa de tipo em
              // MesaPA — se caírem no fallback "criado/atualizado por" abaixo,
              // viram uma coluna nova com o nome de quem cadastrou em vez de
              // ficar em "Aguardando Distribuição" (mesmo comportamento do DU).
              const tipoPANorm = String(procData.tipoPA || "")
                .normalize("NFD")
                .replace(/[̀-ͯ]/g, "")
                .toLowerCase()
                .trim();
              const ehIPouOutrosPA =
                tipoPANorm === "investigacao preliminar"
                || tipoPANorm === "outros"
                || tipoPANorm === "requerimento administrativo";

              // V9.z — Mesmo problema do ehIPouOutrosPA acima, mas para
              // IPM/Sindicância/Conselho: enquanto a Portaria ainda está
              // sendo elaborada (ainda não distribuída a nenhum assessor),
              // cair no fallback "criado/atualizado por" abaixo faz o
              // processo virar uma coluna já "distribuída" para quem só
              // cadastrou a portaria, pulando "Aguardando Distribuição"
              // mesmo sem nenhuma distribuição real ter ocorrido.
              const aindaNaoDistribuidoPA =
                procData.situacaoFluxoPA === "FAZENDO_PORTARIA"
                || procData.situacaoFluxoConselho === "FAZENDO_PORTARIA";

              const processoMapeado: Processo = {
                id: procData.id,
                numero: procData.numeroProcesso || procData.numero || "S/N",
                cliente: procData.parte || procData.cliente || "Não informado",
                vara: procData.vara || "N/A",
                parteContraria: procData.parteContraria || "N/A",
                tipoAcao: procData.assunto || procData.tipoAcao || "Sem assunto",
                responsavel: procData.responsavel || responsavelLegado || (setorCanonico === "PA" && !ehIPouOutrosPA && !aindaNaoDistribuidoPA ? (procData.criadoPorNome || procData.atualizadoPorNome || "") : ""),
                prazo: setorCanonico === "DU" && prazoFatalProcesso
                  ? calcularPrazoInternoDU(prazoFatalProcesso, procData.dataEntrada) || undefined
                  : procData.prazoInternoDU || procData.prazo || procData.pedidoSubsidios?.dataPrazo || procData.pedidoSubsidios?.prazoResposta,
                prazoFatal: prazoFatalProcesso,
                descricao: descricaoUltimoMovimento,
                status: statusMapeado,
                criadoEm: toIsoString(procData.criadoEm) || toIsoString(procData.dataEntrada) || new Date().toISOString(),
                tipo: (setorCanonico || procData.tipo || "OUTRO") as TipoProcesso,
                setor: setorCanonico || procData.setor,
                prioridade: (procData.prioridade || "normal") as Prioridade,
                secao: procData.secaoDU || procData.secao || "N/A",
                origem: procData.origemDU || procData.origem || "N/A",
                subtipo: procData.tipoPA || procData.subtipo,
                faseAtual: procData.status || procData.faseAtual,
                inicioPrazo: procData.dataInicialPrazo || procData.inicioPrazo,
                finalPrazo: finalPrazoProcesso,
                entrada: procData.dataEntrada || procData.entrada,
                userId: procData.userId || procData.criadoPorId,
                userEmail: procData.userEmail,
                processoReaberto: procData.processoReaberto === true,
                motivoReabertura: procData.motivoReabertura,
                reabertoEm: toIsoString(procData.reabertoEm) || procData.reabertoEm,
                reabertoPorNome: procData.reabertoPorNome,
                origemDU: procData.origemDU,
                secaoDU: procData.secaoDU,
                isMS: procData.isMS || false,
                dataEntrada: toIsoString(procData.dataEntrada) || procData.dataEntrada,
                observacoes: procData.observacoes,
                tipoPA: procData.tipoPA,
                encarregado: procData.encarregado,
                presidenteConselhoPosto: procData.presidenteConselhoPosto,
                presidenteConselhoNome: procData.presidenteConselhoNome,
                omPresidenteConselho: procData.omPresidenteConselho,
                situacaoFluxo: procData.situacaoFluxo,
                primeiraPortaria: procData.primeiraPortaria,
                interessado: procData.interessado || procData.parte,
                dataAssinatura,
                dataInicioPrazo,
                despachoFinal: procData.despachoFinal,
                prorrogacoes,
                decisaoAutNomeante: procData.decisaoAutNomeante,
                numeroDIExRemessa: procData.numeroDIExRemessa,
                aditamentoNumero: procData.aditamentoNumero,
                aditamentoData: procData.aditamentoData,
                dataDespachoAssinatura: procData.dataDespachoAssinatura,
                documentosRegistrados: procData.documentosRegistrados,
                naMesaChefeGeral: procData.naMesaChefeGeral === true,
                mesaChefeGeralEtapa: procData.mesaChefeGeralEtapa,
                encaminhadoPara: procData.encaminhadoPara,
                resultadoFinalConselho: procData.resultadoFinalConselho,
                teveRecurso: procData.teveRecurso === true,
                membrosConselho: procData.membrosConselho,
                situacaoFluxoPA: procData.situacaoFluxoPA,
                situacaoFluxoConselho: procData.situacaoFluxoConselho,
                situacaoFluxoIP: procData.situacaoFluxoIP,
                tipoSolucaoPA: procData.tipoSolucaoPA,
                manifestacaoMPM: procData.manifestacaoMPM,
                numeroProcessoPenalMPM: procData.numeroProcessoPenalMPM,
                observacaoManifestacaoMPM: procData.observacaoManifestacaoMPM,
                prorrogacaoPendenteMPM: procData.prorrogacaoPendenteMPM === true,
                numeroIPM: procData.numeroIPM,
                participantes: Array.isArray(procData.participantes) ? procData.participantes : undefined,
                atualizadoEm: toIsoString(procData.atualizadoEm),
                pedidoSubsidios: procData.pedidoSubsidios
                  ? {
                      ...procData.pedidoSubsidios,
                      solicitadoEm: toIsoString(procData.pedidoSubsidios?.solicitadoEm) || procData.pedidoSubsidios?.solicitadoEm,
                    }
                  : undefined,
                respostaDU: procData.respostaDU
                  ? {
                      ...procData.respostaDU,
                      registradoEm: toIsoString(procData.respostaDU?.registradoEm) || procData.respostaDU?.registradoEm,
                    }
                  : undefined,
                ultimaAcaoFluxo: procData.ultimaAcaoFluxo
                  ? {
                      ...procData.ultimaAcaoFluxo,
                      criadoEm: toIsoString(procData.ultimaAcaoFluxo?.criadoEm) || procData.ultimaAcaoFluxo?.criadoEm,
                    }
                  : undefined,
              };
        
              listaProcessos.push(processoMapeado);
            });
      
            setProcessos(listaProcessos);
            setErro(null);

            // O gate só abre DEPOIS que `processos` já reflete os dados mais
            // recentes — mesmo passo síncrono do merge, sem a janela de tempo
            // que antes existia entre "carregando=false" e o array real.
            if (!eraDoCacheNestePasso) {
              abrirGate();
            }
          })();
        }, 40);
      };

      // ---------- Query ÚNICA: todos os processos do escopo do usuário ----------
      // Sem filtro por `ativo` — o cliente separa ativos/concluídos ao
      // consumir `processos` (ver Dashboard/Estatisticas/useAcervoProcessual).
      // Como bônus, isso também elimina a necessidade dos índices compostos
      // "setor + ativo" e "setor + ativo + atualizadoEm desc": os filtros
      // abaixo são todos de campo único (in/==), que o Firestore já indexa
      // automaticamente.
      const processosRef = collection(db, "processos");
      let qProcessos: Query;

      if (ehAdmin) {
        qProcessos = query(processosRef, where("setor", "in", ["DU", "PA"]));
      } else if (setorUsuario) {
        qProcessos = query(processosRef, where("setor", "==", setorUsuario));
      } else {
        qProcessos = query(processosRef, where("userId", "==", firebaseUser.uid));
      }

      unsubProcessos = onSnapshot(
        qProcessos,
        { includeMetadataChanges: true },
        (snapshot) => {
          docsAtuais = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
          ultimoEraDoCache = snapshot.metadata.fromCache;
          mesclarProcessosAutorizados();
        },
        (err) => {
          console.error(
            "❌ Erro no listener de processos:" +
              " Verifique se as regras do Firestore permitem a leitura da coleção 'processos' para este usuário.",
            err,
          );
          const codigo = (err as { code?: string })?.code;
          if (codigo === "failed-precondition") {
            toast.error(
              "Índice do Firestore ausente (processos). Abra o console do navegador (F12) e clique no link gerado pelo Firebase para criar o índice.",
              { duration: Infinity, id: "firestore-index-processos" },
            );
          }
          setErro("Erro ao carregar processos");
          // Mesmo em erro, liberamos o gate para evitar UI travada indefinidamente em "…".
          abrirGate();
        }
      );
    }); // fecha onAuthStateChanged

    // Cleanup: desinscreve do listener ao desmontar
    return () => {
      if (mergeTimerRef.current) {
        clearTimeout(mergeTimerRef.current);
        mergeTimerRef.current = null;
      }
      if (gateTimeoutId) {
        clearTimeout(gateTimeoutId);
        gateTimeoutId = null;
      }
      unsubAuth();
      if (unsubProcessos) unsubProcessos();
    };
  }, [authUser, siteSettings, ehAdminEfetivo]);

  // Função para criar novo processo
  const criar = async (dados: Omit<Processo, "id" | "criadoEm" | "userId" | "userEmail">) => {
    try {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error("Usuário não autenticado");
      }

      const processosRef = collection(db, "processos");
      const novoProcesso = {
        ...dados,
        criadoEm: new Date().toISOString(),
        userId: currentUser.uid,
        userEmail: currentUser.email || "",
        // Flag de infraestrutura: todo novo processo nasce ATIVO.
        // Mantida por compatibilidade com relatórios/rotinas que ainda a
        // consultam — a query do listener não filtra mais por este campo.
        ativo: true,
      } as Record<string, unknown>;

      const novoProcessoLimpo = limparCamposUndefined(novoProcesso);
      const novoDocRef = await addDoc(processosRef, novoProcessoLimpo);
      return novoDocRef.id;
    } catch (err: unknown) {
      console.error("❌ Erro ao criar processo:", err);
      registrarErro("useProcessos.criar", err, { dados });
      throw err;
    }
  };

  // V3.15 — Lê o documento DIRETO do Firestore (não o objeto já normalizado
  // de `processos`, que tem campos calculados/derivados no cliente). Usado
  // por ações fora do fluxo padrão (ex.: Reabertura) que precisam guardar um
  // snapshot fiel em `ultimaAcaoFluxo.previousDoc` pro botão "Desfazer"
  // funcionar — sem isso, "Desfazer" usa o snapshot da ÚLTIMA transição de
  // fluxo registrada (que pode ser bem anterior), voltando pro lugar errado.
  const buscarSnapshotBruto = async (id: string): Promise<Record<string, unknown> | null> => {
    const ref = doc(db, "processos", id);
    // O listener principal já mantém o documento em cache, atualizado e com
    // as escritas locais; lê dele primeiro para não somar uma ida ao servidor
    // (latência) ao arrastar/reabrir. Sem cache, cai na leitura normal.
    try {
      const doCache = await getDocFromCache(ref);
      if (doCache.exists()) return doCache.data() as Record<string, unknown>;
    } catch {
      /* documento fora do cache — lê do servidor */
    }
    const snap = await getDoc(ref);
    return snap.exists() ? (snap.data() as Record<string, unknown>) : null;
  };

  // Função para atualizar processo existente
  const atualizar = async (id: string, dados: Partial<Processo>) => {
    try {
      const processoRef = doc(db, "processos", id);

      // Sincroniza a flag de infraestrutura `ativo` com o status quando ele é alterado.
      // Se o status mudar para "concluido", o processo é arquivado (ativo:false) e some
      // do listener principal. Qualquer outro status reativa o processo (ativo:true).
      const dadosComAtivo = dados as Partial<Processo> & { ativo?: boolean };
      if (Object.prototype.hasOwnProperty.call(dados, "status")) {
        dadosComAtivo.ativo = dados.status !== "concluido";
      }

      const dadosLimpos = limparCamposUndefined(dadosComAtivo as Record<string, unknown>);
      if (Object.keys(dadosLimpos).length === 0) return;

      await updateDoc(processoRef, dadosLimpos);
    } catch (err: unknown) {
      console.error("❌ Erro ao atualizar processo:", err);
      registrarErro("useProcessos.atualizar", err, { id, dados });
      throw err;
    }
  };

  // Função para remover processo e todos os dados relacionados
  const remover = async (id: string) => {
    try {
      // Exclusão atômica: se qualquer delete falhar (permissão/rede), nada é removido.
      const batch = writeBatch(db);

      const distribuicoesRef = collection(db, "distribuicoes");
      const qDistrib = query(distribuicoesRef, where("processoId", "==", id));
      const distribSnapshot = await getDocs(qDistrib);
      distribSnapshot.docs.forEach((docSnap) => {
        batch.delete(docSnap.ref);
      });

      const processoRef = doc(db, "processos", id);
      batch.delete(processoRef);
      await batch.commit();
    } catch (err: unknown) {
      console.error("❌ Erro ao remover processo:", err);
      registrarErro("useProcessos.remover", err, { id });
      throw err;
    }
  };

  // Função para mover processo para outro status (Kanban)
  const moverStatus = async (id: string, novoStatus: StatusProcesso) => {
    try {
      await atualizar(id, { status: novoStatus });
    } catch (err: unknown) {
      console.error("❌ Erro ao mover processo:", err);
      throw err;
    }
  };

  // -------------------------------------------------------------------
  // V3.5 — Robô Vigia do Kanban DU.
  // Varre processos DU em AGUARDANDO_RESPOSTA cujo prazo já venceu por mais
  // de N dias de tolerância (configurável em Ajustes do Site → Setor Defesa
  // da União, `prazoToleranciaDUDias` — era fixo em 2 dias) e os devolve
  // automaticamente à mesa do assessor, limpando número/prazo e
  // incrementando o contador de reiterações. Usa dot notation no updateDoc
  // para não sobrescrever os demais campos de `pedidoSubsidios`.
  // -------------------------------------------------------------------
  useEffect(() => {
    if (!processos || processos.length === 0) return;

    const diasTolerancia = Number(siteSettings?.prazoToleranciaDUDias);
    const toleranciaDias = Number.isFinite(diasTolerancia) && diasTolerancia >= 0 ? diasTolerancia : 2;

    const varrerProcessosVencidos = async () => {
      const hoje = new Date();
      hoje.setHours(0, 0, 0, 0);

      const processosParaVerificar = processos.filter((p) => {
        const extra = p as unknown as { finalizado?: boolean; ativo?: boolean };
        return (
          p.setor === "DU"
          && p.pedidoSubsidios?.situacaoFluxo === "AGUARDANDO_RESPOSTA"
          && extra.finalizado !== true
          && extra.ativo !== false
        );
      });

      for (const p of processosParaVerificar) {
        // O prazo que vence aqui é o de RESPOSTA do pedido de subsídios; o
        // prazo fatal do processo é outro e não entra nesta conta.
        const prazoStr =
          p.pedidoSubsidios?.prazoResposta
          || p.pedidoSubsidios?.dataPrazo;
        if (!prazoStr) continue;

        const dataPrazo = new Date(`${prazoStr}T00:00:00`);
        if (Number.isNaN(dataPrazo.getTime())) continue;
        const dataLimite = new Date(dataPrazo);
        dataLimite.setDate(dataLimite.getDate() + toleranciaDias);

        if (hoje > dataLimite) {
          try {
            const processoRef = doc(db, "processos", p.id);
            const aberta = abrirReiteracao(p.pedidoSubsidios, new Date().toISOString());
            const msgSistema =
              "🤖 SISTEMA: Prazo vencido com tolerância ultrapassada. Processo retornado automaticamente para a mesa do assessor para providências de reiteração.";

            await updateDoc(processoRef, {
              "pedidoSubsidios.situacaoFluxo": "MESA_ASSESSOR",
              "pedidoSubsidios.numeroDocumentoDU": "",
              "pedidoSubsidios.numeroDiex": "",
              "pedidoSubsidios.numeroDiexExterno": "",
              "pedidoSubsidios.numeroOficioExterno": "",
              "pedidoSubsidios.numeroSaida": "",
              "pedidoSubsidios.numeroRecebido": "",
              "pedidoSubsidios.dataPrazo": "",
              "pedidoSubsidios.prazoResposta": "",
              "pedidoSubsidios.reiteracoes": aberta.total,
              "pedidoSubsidios.reiteracoesLista": aberta.lista,
              status: "Mesa do Assessor",
              descricao: msgSistema,
              atualizadoEm: Timestamp.now(),
              atualizadoPorNome: "Robô do Sistema",
            });

            await addDoc(collection(db, `processos/${p.id}/historico`), {
              autor: "Robô do Sistema",
              autorId: "sistema",
              texto: msgSistema,
              timestamp: new Date().toISOString(),
            });
          } catch (error) {
            console.error("Erro no Robô Vigia ao tentar resgatar processo:", error);
          }
        }
      }
    };

    void varrerProcessosVencidos();
  }, [processos, siteSettings?.prazoToleranciaDUDias]);

  // -------------------------------------------------------------------
  // Robô Vigia da Assinatura (DU): documento que fica em "Aguardando
  // Assinatura" por mais de N dias (`prazoAssinaturaDUDias`, Ajustes do Site →
  // Setor Defesa da União, padrão 8) volta para a mesa do assessor — evita
  // que um documento esquecido no SPED fique parado na caixa indefinidamente.
  // A data de entrada na etapa é a da última transição de fluxo
  // (`ultimaAcaoFluxo.criadoEm`); sem ela, a última atualização do processo.
  // -------------------------------------------------------------------
  const devolucoesAssinaturaEmCursoRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!processos || processos.length === 0) return;

    const dias = Number(siteSettings?.prazoAssinaturaDUDias);
    const limiteDias = Number.isFinite(dias) && dias >= 1 ? dias : 8;
    const hoje = new Date();
    hoje.setHours(0, 0, 0, 0);

    const aguardandoAssinatura = processos.filter((p) => {
      const extra = p as unknown as { finalizado?: boolean; ativo?: boolean };
      const statusNorm = String(p.status || "").trim().toLowerCase();
      return (
        p.setor === "DU"
        && (p.pedidoSubsidios?.situacaoFluxo === "AGUARDANDO_ASSINATURA" || statusNorm === "aguardando assinatura")
        && extra.finalizado !== true
        && extra.ativo !== false
      );
    });

    for (const p of aguardandoAssinatura) {
      if (devolucoesAssinaturaEmCursoRef.current.has(p.id)) continue;

      const desde = new Date(p.ultimaAcaoFluxo?.criadoEm || p.atualizadoEm || "");
      if (Number.isNaN(desde.getTime())) continue;
      desde.setHours(0, 0, 0, 0);
      const diasParado = Math.round((hoje.getTime() - desde.getTime()) / 86_400_000);
      if (diasParado <= limiteDias) continue;

      devolucoesAssinaturaEmCursoRef.current.add(p.id);
      void (async () => {
        try {
          const msgSistema =
            `🤖 SISTEMA: Documento há mais de ${limiteDias} dias em Aguardando Assinatura. `
            + "Processo devolvido automaticamente para a mesa do assessor.";
          await updateDoc(doc(db, "processos", p.id), {
            "pedidoSubsidios.situacaoFluxo": "MESA_ASSESSOR",
            "pedidoSubsidios.assinaturaPendentePorDecurso": true,
            status: "Mesa do Assessor",
            descricao: msgSistema,
            atualizadoEm: Timestamp.now(),
            atualizadoPorNome: "Robô do Sistema",
          });
          await addDoc(collection(db, `processos/${p.id}/historico`), {
            autor: "Robô do Sistema",
            autorId: "sistema",
            texto: msgSistema,
            timestamp: new Date().toISOString(),
          });
        } catch (error) {
          // Sem permissão (ex.: usuário de outro setor) ou falha de rede: não
          // repete nesta sessão — outro usuário/sessão fará a devolução.
          console.error("Erro no Robô Vigia ao devolver processo da assinatura:", error);
        }
      })();
    }
  }, [processos, siteSettings?.prazoAssinaturaDUDias]);

  return {
    processos,
    carregando,
    erro,
    criar,
    atualizar,
    remover,
    moverStatus,
    buscarSnapshotBruto,
  };
}