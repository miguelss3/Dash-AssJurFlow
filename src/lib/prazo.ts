import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  DEFAULT_PROCESSUAL_DEADLINES,
  type ProcessualDeadlineSettings,
} from "@/types/siteSettings";

export type StatusPrazo = "overdue" | "today" | "soon" | "safe";

/**
 * Aceita qualquer formato de data vindo do Firestore ou da aplicação:
 *  - Date instance
 *  - Firestore Timestamp (com `.toDate()`)
 *  - { seconds, nanoseconds } (Timestamp serializado)
 *  - String ISO completa (`2026-04-29T13:00:00.000Z`)
 *  - String somente data (`2026-04-29`) — interpretada como meia-noite LOCAL
 *    para não sofrer deslocamento em fusos negativos (ex.: Manaus UTC-4),
 *    o que provocaria "hoje" virar "ontem".
 * Retorna `null` se não conseguir converter.
 */
export function toDateLocal(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "object") {
  const v = value as { toDate?: () => Date; seconds?: number };
    if (typeof v.toDate === "function") {
      try {
        const d = v.toDate();
        return Number.isNaN(d.getTime()) ? null : d;
      } catch {
        /* tenta seconds */
      }
    }
    if (typeof v.seconds === "number") {
      const d = new Date(v.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }

  if (typeof value === "string") {
    const texto = value.trim();
    if (!texto) return null;
    const apenasData = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (apenasData) {
      const d = new Date(
        Number(apenasData[1]),
        Number(apenasData[2]) - 1,
        Number(apenasData[3]),
        0, 0, 0, 0,
      );
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(texto);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  return null;
}

// ---------------------------------------------------------------------------
// Feriados nacionais do Brasil (fixos + móveis, calculados a partir da
// Páscoa pelo algoritmo de Gauss/Meeus) e util de "dia útil anterior" — usado
// pelo cálculo automático de Prazo Interno do DU (CadastroDU.tsx), que não
// pode cair em fim de semana/feriado. Cobre só feriados NACIONAIS: estaduais/
// municipais variam por OM/guarnição e não dá pra assumir um calendário
// único aqui.
// ---------------------------------------------------------------------------

function calcularPascoa(ano: number): { mes: number; dia: number } {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return { mes, dia };
}

function chaveDiaCivil(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function feriadosNacionaisDoAno(ano: number): Set<string> {
  const datas = new Set<string>();
  const add = (mes: number, dia: number) =>
    datas.add(`${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`);

  // Fixos.
  add(1, 1); // Confraternização Universal
  add(4, 21); // Tiradentes
  add(5, 1); // Dia do Trabalho
  add(9, 7); // Independência do Brasil
  add(10, 12); // Nossa Senhora Aparecida
  add(11, 2); // Finados
  add(11, 15); // Proclamação da República
  add(11, 20); // Consciência Negra (Lei 14.759/2023)
  add(12, 25); // Natal

  // Móveis, relativos à Páscoa.
  const pascoa = calcularPascoa(ano);
  const dPascoa = new Date(ano, pascoa.mes - 1, pascoa.dia);
  const comOffset = (offsetDias: number) => {
    const d = new Date(dPascoa);
    d.setDate(d.getDate() + offsetDias);
    datas.add(chaveDiaCivil(d));
  };
  comOffset(-47); // Carnaval (terça-feira)
  comOffset(-2); // Sexta-feira Santa
  comOffset(60); // Corpus Christi

  return datas;
}

// Cache por ano — evita recalcular a Páscoa a cada chamada.
const cacheFeriadosPorAno = new Map<number, Set<string>>();
function feriadosDoAnoCache(ano: number): Set<string> {
  let conjunto = cacheFeriadosPorAno.get(ano);
  if (!conjunto) {
    conjunto = feriadosNacionaisDoAno(ano);
    cacheFeriadosPorAno.set(ano, conjunto);
  }
  return conjunto;
}

export function ehFeriadoNacionalBrasileiro(dataISO: string): boolean {
  const d = toDateLocal(dataISO);
  if (!d) return false;
  return feriadosDoAnoCache(d.getFullYear()).has(chaveDiaCivil(d));
}

export function ehDiaUtil(dataISO: string): boolean {
  const d = toDateLocal(dataISO);
  if (!d) return false;
  const diaSemana = d.getDay(); // 0 = domingo, 6 = sábado
  if (diaSemana === 0 || diaSemana === 6) return false;
  return !ehFeriadoNacionalBrasileiro(dataISO);
}

// Volta dia a dia até cair num dia útil (seg-sex, sem feriado nacional). O
// limite de 30 iterações é só proteção defensiva — nunca deve chegar perto
// disso (a sequência mais longa de dias não úteis seguidos no Brasil é bem
// menor que isso).
export function diaUtilAnteriorOuIgual(dataISO: string): string {
  const d = toDateLocal(dataISO);
  if (!d) return dataISO;
  const cursor = new Date(d);
  for (let i = 0; i < 30 && !ehDiaUtil(chaveDiaCivil(cursor)); i++) {
    cursor.setDate(cursor.getDate() - 1);
  }
  return chaveDiaCivil(cursor);
}

// Prazo interno do DU = 2 dias antes do prazo fatal. Quando isso cair antes
// da data de entrada (sem os 2 dias de folga), usa o próprio prazo fatal —
// nunca um prazo interno "no passado". Em ambos os casos recua para o dia
// útil anterior se cair em fim de semana ou feriado nacional. É a única fonte
// do prazo interno: o card e o formulário de edição derivam dele, então
// nunca divergem entre si nem do prazo fatal.
export function calcularPrazoInternoDU(prazoFatal: unknown, dataEntrada?: unknown): string {
  if (!prazoFatal) return "";
  const dFatal = toDateLocal(prazoFatal);
  if (!dFatal) return "";

  const dInterno = new Date(dFatal);
  dInterno.setDate(dInterno.getDate() - 2);

  const dEntrada = dataEntrada ? toDateLocal(dataEntrada) : null;
  if (dEntrada && chaveDiaCivil(dInterno) < chaveDiaCivil(dEntrada)) {
    return diaUtilAnteriorOuIgual(chaveDiaCivil(dFatal));
  }

  return diaUtilAnteriorOuIgual(chaveDiaCivil(dInterno));
}

// V-fix 2.1 — Sem Prazo Fatal, `processo.prazo` (campo derivado, lido no
// card/detalhe como "Prazo Interno") cai no fallback de
// pedidoSubsidios.dataPrazo/prazoResposta (ver useProcessos.ts) — ou seja,
// não é um Prazo Interno de fato (que, nesse caso, está vazio no cadastro).
// Usada pelo card e pelo modal de detalhes para não rotular essa data como
// "Interno".
export function prazoInternoEhDoFluxo(
  processo: { prazoFatal?: unknown; prazo?: unknown },
  pedidoSubsidios?: { dataPrazo?: unknown; prazoResposta?: unknown } | null,
): boolean {
  const prazoFluxo = pedidoSubsidios?.dataPrazo || pedidoSubsidios?.prazoResposta;
  return !processo.prazoFatal && Boolean(processo.prazo) && processo.prazo === prazoFluxo;
}

// ÚNICO ponto que monta os campos de prazo fatal de um processo DU para
// gravação: o fatal (`prazoFatalDU`, lido pelo app) + os espelhos legados
// (`prazoFatal`, `finalPrazo`) + o interno derivado. Cadastro, edição,
// detalhes e reabertura usam esta função; nenhum outro lugar deve escrever
// esses campos, para eles nunca divergirem entre si.
export function montarPatchPrazoFatalDU(prazoFatal: unknown, dataEntrada?: unknown) {
  const fatal = typeof prazoFatal === "string" ? prazoFatal.trim() : "";
  return {
    prazoFatalDU: fatal || null,
    prazoFatal: fatal || null,
    finalPrazo: fatal || null,
    prazoInternoDU: calcularPrazoInternoDU(fatal, dataEntrada) || null,
  };
}

type ProrrogacaoPA = {
  dias?: number | null;
  inicio?: string | null;
  fim?: string | null;
} | null | undefined;

const PADRAO_HISTORICO_INICIO_PRAZO_PA = /^Prazo do PA iniciado em .*\.$/i;

export function ehConselhoPA(tipoPA: string | undefined | null): boolean {
  return tipoPA === "Conselho de Disciplina" || tipoPA === "Conselho de Justificação";
}

// ---------------------------------------------------------------------------
// V9.4 — Contrato de Integridade de Prazos (PA)
// Hierarquia oficial de leitura do prazo fatal para Processos Administrativos:
//   1º  prazoFatalOverride  (definido manualmente pelo assessor/cadastro)
//   2º  prazoFatal          (valor corrente — pode ter sido calculado por motor)
//   3º  finalPrazo          (campo legado, mantido por compatibilidade)
// Toda UI/cálculo que precise do prazo efetivo de um PA DEVE usar este helper
// em vez de ler o campo bruto, garantindo que ediç ões manuais não sejam
// silenciosamente sobrescritas por recálculos automáticos.
// ---------------------------------------------------------------------------
export function prazoEfetivoPA(processo: {
  prazoFatalOverride?: unknown;
  prazoFatal?: unknown;
  finalPrazo?: unknown;
} | null | undefined): unknown {
  if (!processo) return null;
  return processo.prazoFatalOverride || processo.prazoFatal || processo.finalPrazo || null;
}


function obterConfiguracaoPrazosProcessuais(
  configuracao?: Partial<ProcessualDeadlineSettings> | null,
): ProcessualDeadlineSettings {
  return {
    ...DEFAULT_PROCESSUAL_DEADLINES,
    ...(configuracao || {}),
  };
}

export function obterRegraPrazoPA(tipoPA: string | undefined | null): {
  diasIniciais: number;
  diasProrrogacao: number;
}
export function obterRegraPrazoPA(
  tipoPA: string | undefined | null,
  configuracao: Partial<ProcessualDeadlineSettings> | null | undefined,
): {
  diasIniciais: number;
  diasProrrogacao: number;
}
export function obterRegraPrazoPA(
  tipoPA: string | undefined | null,
  configuracao?: Partial<ProcessualDeadlineSettings> | null,
): {
  diasIniciais: number;
  diasProrrogacao: number;
} {
  const regras = obterConfiguracaoPrazosProcessuais(configuracao);

  if (tipoPA === "IPM") {
    return {
      diasIniciais: regras.prazoIPMInicialDias,
      diasProrrogacao: regras.prazoIPMProrrogacaoDias,
    };
  }

  if (tipoPA === "Sindicância" || tipoPA === "Sindicancia") {
    return {
      diasIniciais: regras.prazoSindicanciaInicialDias,
      diasProrrogacao: regras.prazoSindicanciaProrrogacaoDias,
    };
  }

  // V9.x — Requerimento Administrativo: prazo geral fixo de 30 dias, corrido
  // a partir da data de entrada (sem portaria nem prorrogações, diferente dos
  // demais tipos do motor PA padrão).
  if (tipoPA === "Requerimento Administrativo") {
    return {
      diasIniciais: 30,
      diasProrrogacao: 0,
    };
  }

  return {
    diasIniciais: regras.prazoConselhoInicialDias,
    diasProrrogacao: regras.prazoConselhoProrrogacaoDias,
  };
}

// ---------------------------------------------------------------------------
// V4.5 — Tolerância de PA (por tipo de procedimento: IPM, Sindicância,
// Conselho). Diferente do DU (cujo Robô Vigia reverte automaticamente o
// processo após a tolerância), o PA não tem ação automática sobre os dados —
// a tolerância aqui só reclassifica o nível de urgência exibido na tela
// (badges, Mesa PA, alertas), para dar um aviso mais forte quando a folga
// realmente se esgota, sem alterar nada no processo.
// ---------------------------------------------------------------------------
export function obterToleranciaPA(
  tipoPA: string | undefined | null,
  configuracao?: Partial<ProcessualDeadlineSettings> | null,
): number {
  const regras = obterConfiguracaoPrazosProcessuais(configuracao);

  if (tipoPA === "IPM") return regras.prazoToleranciaIPMDias;
  if (tipoPA === "Sindicância" || tipoPA === "Sindicancia") return regras.prazoToleranciaSindicanciaDias;
  return regras.prazoToleranciaConselhoDias;
}

export type NivelUrgenciaPA = "no_prazo" | "vencido_tolerancia" | "vencido_critico";

// `prazo` já deve ser o prazo EFETIVO do processo (p.prazoFatal || p.finalPrazo
// — useProcessos.ts já resolve prazoFatalOverride antes de popular esses
// campos, então os componentes não precisam reaplicar a hierarquia aqui).
export function nivelUrgenciaPA(
  prazo: unknown,
  tipoPA: string | undefined | null,
  configuracao?: Partial<ProcessualDeadlineSettings> | null,
): NivelUrgenciaPA {
  if (!prazo) return "no_prazo";
  const dias = diasRestantes(prazo);
  if (dias >= 0) return "no_prazo";

  const tolerancia = obterToleranciaPA(tipoPA, configuracao);
  return Math.abs(dias) > tolerancia ? "vencido_critico" : "vencido_tolerancia";
}

// ---------------------------------------------------------------------------
// V4.6 — Mesmo conceito de "nível de urgência" acima, só que para DU, usando
// a tolerância única já existente (`prazoToleranciaDUDias`, Ajustes do Site
// → Setor Defesa da União). O Robô Vigia do DU já reverte automaticamente
// processos "Aguardando Resposta" vencidos além dessa tolerância — isto aqui
// é só para o aviso visual (cards/alertas), que cobre qualquer processo DU
// vencido, não só os presos em Aguardando Resposta.
// ---------------------------------------------------------------------------
export function nivelUrgenciaDU(
  prazo: unknown,
  configuracao?: { prazoToleranciaDUDias?: number } | null,
): NivelUrgenciaPA {
  if (!prazo) return "no_prazo";
  const dias = diasRestantes(prazo);
  if (dias >= 0) return "no_prazo";

  const toleranciaBruta = Number(configuracao?.prazoToleranciaDUDias);
  const tolerancia = Number.isFinite(toleranciaBruta) && toleranciaBruta >= 0 ? toleranciaBruta : 2;
  return Math.abs(dias) > tolerancia ? "vencido_critico" : "vencido_tolerancia";
}

function normalizarDataPrazoPA(valor: string | undefined | null): string | undefined {
  if (!valor) return undefined;

  const texto = String(valor).trim();
  if (!texto) return undefined;
  // V9.z — Ancorado com "$": só pega o atalho direto quando a string é
  // EXATAMENTE uma data civil "YYYY-MM-DD" (sem componente de hora), onde
  // não há nenhuma conversão de fuso a fazer. Sem o "$", esse regex também
  // "casava" o prefixo de qualquer timestamp completo (ex.: Timestamp do
  // Firestore serializado como "2026-12-01T00:49:00.000Z") e devolvia a
  // data em UTC — que pode estar um dia à frente da data civil local em
  // fusos negativos (ex.: 30/11 20h49 em Manaus = 01/12 00h49 UTC). Isso
  // fazia "Finalizado em"/"Registro" mostrarem o dia seguinte ao real.
  const apenasData = texto.match(/^\d{4}-\d{2}-\d{2}$/)?.[0];
  if (apenasData) return apenasData;

  try {
    const data = parseISO(texto);
    if (Number.isNaN(data.getTime())) return undefined;
    return format(data, "yyyy-MM-dd");
  } catch {
    return undefined;
  }
}

function adicionarDiasDataCivil(dataISO: string, dias: number): string | undefined {
  try {
    const data = parseISO(`${dataISO}T00:00:00`);
    if (Number.isNaN(data.getTime())) return undefined;
    data.setDate(data.getDate() + dias);
    return format(data, "yyyy-MM-dd");
  } catch {
    return undefined;
  }
}

function diferencaDiasDataCivil(inicioISO: string, fimISO: string): number | undefined {
  try {
    const inicio = parseISO(`${inicioISO}T00:00:00`);
    const fim = parseISO(`${fimISO}T00:00:00`);
    if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) return undefined;
    return differenceInCalendarDays(fim, inicio);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Prorrogações de PA seguem a mesma convenção do prazo inicial: o dia de
// início conta como dia 1. A prorrogação começa no dia SEGUINTE ao fim do
// prazo anterior (não no mesmo dia — senão os dois períodos se sobrepõem) e
// termina em início + dias − 1. Ex.: prazo até 31/12 + 20 dias → 01/01 a 20/01.
// ---------------------------------------------------------------------------
export function inicioProrrogacaoPA(fimPrazoAnterior: string | undefined | null): string | undefined {
  const fim = normalizarDataPrazoPA(fimPrazoAnterior);
  return fim ? adicionarDiasDataCivil(fim, 1) : undefined;
}

export function fimProrrogacaoPA(inicio: string | undefined | null, dias: number): string | undefined {
  const base = normalizarDataPrazoPA(inicio);
  return base ? adicionarDiasDataCivil(base, Math.max(1, dias) - 1) : undefined;
}

// Dias da prorrogação pelo intervalo (inclusivo). `undefined` se alguma data
// faltar ou se o fim for anterior ao início.
export function diasProrrogacaoPA(inicio: string | undefined | null, fim: string | undefined | null): number | undefined {
  const a = normalizarDataPrazoPA(inicio);
  const b = normalizarDataPrazoPA(fim);
  if (!a || !b) return undefined;
  const diferenca = diferencaDiasDataCivil(a, b);
  return typeof diferenca === "number" && diferenca >= 0 ? diferenca + 1 : undefined;
}

export function calcularFaixasProrrogacaoPA(params: {
  tipoPA?: string | null;
  dataInicioPrazo?: string | null;
  dataAssinatura?: string | null;
  prorrogacoes?: ProrrogacaoPA[] | null;
}, configuracao?: Partial<ProcessualDeadlineSettings> | null): Array<{
  dias: number;
  inicio: string;
  fim: string;
}> {
  const { tipoPA, dataInicioPrazo, dataAssinatura, prorrogacoes } = params;
  const dataBase =
    normalizarDataPrazoPA(dataInicioPrazo)
    || (ehConselhoPA(tipoPA) ? normalizarDataPrazoPA(dataAssinatura) : undefined);

  if (!dataBase) return [];

  const { diasIniciais, diasProrrogacao } = obterRegraPrazoPA(tipoPA, configuracao);
  const prazoInicialFim = adicionarDiasDataCivil(dataBase, diasIniciais - 1);
  if (!prazoInicialFim) return [];

  let fimAnterior = prazoInicialFim;
  const itens = Array.isArray(prorrogacoes) ? prorrogacoes : [];

  return itens.reduce<Array<{ dias: number; inicio: string; fim: string }>>((acc, item) => {
    const diasInformados = item?.dias;
    const diasPadrao = typeof diasInformados === "number" && Number.isFinite(diasInformados)
      ? diasInformados
      : diasProrrogacao;

    const inicioInformado = normalizarDataPrazoPA(item?.inicio || undefined);
    const fimInformado = normalizarDataPrazoPA(item?.fim || undefined);

    // Registros antigos gravavam o início no próprio dia em que o prazo
    // anterior terminava; esses são lidos como começando no dia seguinte.
    const inicio = inicioInformado && inicioInformado !== fimAnterior
      ? inicioInformado
      : inicioProrrogacaoPA(fimAnterior) || fimAnterior;

    let dias = diasPadrao;
    let fim = fimInformado;
    const diasPeloIntervalo = diasProrrogacaoPA(inicio, fim);
    if (fim && diasPeloIntervalo !== undefined) {
      dias = diasPeloIntervalo;
    } else {
      fim = fimProrrogacaoPA(inicio, dias) || inicio;
      dias = Math.max(1, dias);
    }

    fimAnterior = fim;
    acc.push({ dias, inicio, fim });
    return acc;
  }, []);
}

// Validação para as telas de edição: devolve a mensagem do primeiro problema
// encontrado (fim antes do início, ou início antes do fim do prazo anterior),
// ou `null` se estiver tudo coerente.
export function validarProrrogacoesPA(params: {
  tipoPA?: string | null;
  dataInicioPrazo?: string | null;
  dataAssinatura?: string | null;
  prorrogacoes?: ProrrogacaoPA[] | null;
}, configuracao?: Partial<ProcessualDeadlineSettings> | null): string | null {
  const itens = Array.isArray(params.prorrogacoes) ? params.prorrogacoes : [];
  const faixas = calcularFaixasProrrogacaoPA(params, configuracao);
  const dataBase =
    normalizarDataPrazoPA(params.dataInicioPrazo)
    || (ehConselhoPA(params.tipoPA) ? normalizarDataPrazoPA(params.dataAssinatura) : undefined);
  let fimAnterior = dataBase
    ? adicionarDiasDataCivil(dataBase, obterRegraPrazoPA(params.tipoPA, configuracao).diasIniciais - 1)
    : undefined;

  for (let i = 0; i < itens.length; i++) {
    const inicio = normalizarDataPrazoPA(itens[i]?.inicio || undefined);
    const fim = normalizarDataPrazoPA(itens[i]?.fim || undefined);
    const rotulo = `Prorrogação ${i + 1}`;

    if (inicio && fim && fim < inicio) {
      return `${rotulo}: a data final (${formatarData(fim)}) é anterior à data de início (${formatarData(inicio)}).`;
    }
    if (inicio && fimAnterior && inicio < fimAnterior) {
      return `${rotulo}: começa em ${formatarData(inicio)}, antes do fim do prazo anterior (${formatarData(fimAnterior)}).`;
    }
    fimAnterior = faixas[i]?.fim ?? fim ?? fimAnterior;
  }
  return null;
}

export function calcularPrazoFinalPA(params: {
  tipoPA?: string | null;
  dataInicioPrazo?: string | null;
  dataAssinatura?: string | null;
  prorrogacoes?: ProrrogacaoPA[] | null;
}, configuracao?: Partial<ProcessualDeadlineSettings> | null): string | undefined {
  const { tipoPA, dataInicioPrazo, dataAssinatura, prorrogacoes } = params;
  const dataBase =
    normalizarDataPrazoPA(dataInicioPrazo)
    || (ehConselhoPA(tipoPA) ? normalizarDataPrazoPA(dataAssinatura) : undefined);

  if (!dataBase) return undefined;

  const { diasIniciais } = obterRegraPrazoPA(tipoPA, configuracao);
  const faixasProrrogacao = calcularFaixasProrrogacaoPA({
    tipoPA,
    dataInicioPrazo,
    dataAssinatura,
    prorrogacoes,
  }, configuracao);

  if (faixasProrrogacao.length > 0) {
    return faixasProrrogacao[faixasProrrogacao.length - 1].fim;
  }

  try {
    const dataFinal = parseISO(`${dataBase}T00:00:00`);
    if (Number.isNaN(dataFinal.getTime())) return undefined;

    dataFinal.setDate(dataFinal.getDate() + diasIniciais - 1);
    return format(dataFinal, "yyyy-MM-dd");
  } catch {
    return undefined;
  }
}

export function normalizarTextoHistoricoPrazoPA(
  texto: string | undefined | null,
  dataInicioPrazo: string | undefined | null,
): string {
  if (!texto) return "";
  if (!dataInicioPrazo || !PADRAO_HISTORICO_INICIO_PRAZO_PA.test(texto)) return texto;

  const dataFormatada = formatarData(dataInicioPrazo);
  return dataFormatada === "—" ? texto : `Prazo do PA iniciado em ${dataFormatada}.`;
}

export function diasRestantes(prazo: unknown): number {
  if (!prazo) return 999; // Sem prazo = prazo distante
  const d = toDateLocal(prazo);
  if (!d) return 999;
  // differenceInCalendarDays usa fuso LOCAL (correto para Manaus/Brasil).
  return differenceInCalendarDays(d, new Date());
}

// V9.12 — "Concluído Fora do Prazo" deve comparar o prazo fatal com a DATA DE
// CONCLUSÃO do processo, não com hoje. Sem isso, qualquer processo concluído
// dentro do prazo continua marcado como "fora do prazo" para sempre, assim
// que a data de hoje ultrapassa aquele prazo fatal antigo (diasRestantes
// sempre usa "hoje" como referência, o que é certo para processos ativos,
// mas errado para avaliar se ALGO JÁ CONCLUÍDO atrasou ou não).
export function foiConcluidoForaDoPrazo(prazoFatal: unknown, dataConclusao: unknown): boolean {
  if (!prazoFatal || !dataConclusao) return false;
  const fatal = toDateLocal(prazoFatal);
  const conclusao = toDateLocal(dataConclusao);
  if (!fatal || !conclusao) return false;
  return differenceInCalendarDays(conclusao, fatal) > 0;
}

// V9.22 — Prazo para a Chefia/Cmt assinar a Solução já escrita (ASSINANDO_
// SOLUCAO): regulamentarmente fixo em `dias` (padrão 5) a partir da data em
// que o assessor despachou. Independente do prazo da solução/parecer, que
// não se aplica mais nessa fase.
export function calcularPrazoAssinaturaSolucao(dataDespacho: unknown, dias = 5): string | undefined {
  const base = toDateLocal(dataDespacho);
  if (!base) return undefined;
  const data = new Date(base);
  data.setDate(data.getDate() + dias);
  return format(data, "yyyy-MM-dd");
}

// V9.z — Diligência Complementar da Sindicância (ASSINANDO_SOLUCAO →
// COM_ENCARREGADO): prazo em dias corridos (padrão 20, configurável em
// Ajustes do Site) a partir da data que o ASSESSOR registrar nesse momento —
// não da data de publicação do aditamento. Mesma convenção de "dia 1 =
// própria data de início" usada no prazo inicial da Sindicância.
export function calcularPrazoDiligenciaComplementar(dataInicio: unknown, dias = 20): string | undefined {
  const base = toDateLocal(dataInicio);
  if (!base) return undefined;
  const data = new Date(base);
  data.setDate(data.getDate() + dias - 1);
  return format(data, "yyyy-MM-dd");
}

export function statusPrazo(prazo: unknown): StatusPrazo {
  if (!prazo) return "safe"; // Sem prazo = não tem urgência
  const d = diasRestantes(prazo);
  if (d < 0) return "overdue";
  if (d === 0) return "today";
  if (d <= 5) return "soon";
  return "safe";
}

export function rotuloPrazo(prazo: unknown): string {
  if (!prazo) return "—";
  const d = diasRestantes(prazo);
  if (d < 0) return `−${Math.abs(d)}d`;
  if (d === 0) return "Hoje";
  if (d === 1) return "+1d";
  return `+${d}d`;
}

export function rotuloPrazoLongo(prazo: unknown): string {
  if (!prazo) return "Sem prazo definido";
  const d = diasRestantes(prazo);
  if (d < 0) return `Vencido há ${Math.abs(d)} ${Math.abs(d) === 1 ? "dia" : "dias"}`;
  if (d === 0) return "Vence hoje";
  if (d === 1) return "Vence amanhã";
  return `Faltam ${d} dias`;
}

export function formatarData(prazo: unknown): string {
  if (!prazo) return "—";

  // String simples "YYYY-MM-DD" → caminho legado preservado.
  if (typeof prazo === "string") {
    const dataCivil = normalizarDataPrazoPA(prazo);
    if (dataCivil) {
      try {
        return format(parseISO(`${dataCivil}T00:00:00`), "dd/MM/yyyy", { locale: ptBR });
      } catch {
        /* cai no fallback robusto abaixo */
      }
    }
  }

  const d = toDateLocal(prazo);
  if (!d) return "—";
  try {
    return format(d, "dd/MM/yyyy", { locale: ptBR });
  } catch {
    return "—";
  }
}

export function formatarDataCurta(prazo: unknown): string {
  if (!prazo) return "—";
  const d = toDateLocal(prazo);
  if (!d) return "—";
  try {
    return format(d, "dd MMM", { locale: ptBR });
  } catch {
    return "—";
  }
}

export function classesPrazo(status: StatusPrazo): {
  badge: string;
  border: string;
  dot: string;
  text: string;
} {
  switch (status) {
    case "overdue":
      return {
        badge: "bg-[var(--deadline-overdue-bg)] text-[var(--deadline-overdue)] border-[var(--deadline-overdue)]/40",
        border: "border-l-[var(--deadline-overdue)]",
        dot: "bg-[var(--deadline-overdue)] shadow-[0_0_8px_var(--deadline-overdue)]",
        text: "text-[var(--deadline-overdue)]",
      };
    case "today":
      return {
        badge: "bg-[var(--deadline-today-bg)] text-[var(--deadline-today)] border-[var(--deadline-today)]/40",
        border: "border-l-[var(--deadline-today)]",
        dot: "bg-[var(--deadline-today)] shadow-[0_0_8px_var(--deadline-today)]",
        text: "text-[var(--deadline-today)]",
      };
    case "soon":
      return {
        badge: "bg-[var(--deadline-soon-bg)] text-[var(--deadline-soon)] border-[var(--deadline-soon)]/40",
        border: "border-l-[var(--deadline-soon)]",
        dot: "bg-[var(--deadline-soon)] shadow-[0_0_8px_var(--deadline-soon)]",
        text: "text-[var(--deadline-soon)]",
      };
    case "safe":
      return {
        badge: "bg-[var(--deadline-safe-bg)] text-[var(--deadline-safe)] border-[var(--deadline-safe)]/40",
        border: "border-l-[var(--deadline-safe)]",
        dot: "bg-[var(--deadline-safe)] shadow-[0_0_8px_var(--deadline-safe)]",
        text: "text-[var(--deadline-safe)]",
      };
  }
}

/**
 * Mês/ano de referência para o mês corrente, na data local do sistema.
 * Isolada como função nomeada (em vez de `new Date()` inline) para poder
 * ser usada como inicializador "lazy" do useState (`useState(mesAtualLocal)`)
 * e para ser testável isoladamente — ver src/lib/prazo.test.mjs.
 */
export function mesAtualLocal(): Date {
  return new Date();
}

// Data civil de hoje (fuso local), no formato YYYY-MM-DD. Evita o bug de
// fuso horário de `new Date().toISOString().split("T")[0]` (que usa UTC e
// pode "recuar"/"avançar" um dia perto da meia-noite em fusos negativos
// como o do Brasil).
export function dataCivilAtual(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
