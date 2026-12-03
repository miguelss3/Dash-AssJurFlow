import type { EnvioHistoricoDU, PedidoSubsidios, ReiteracaoDU } from "@/types/processo";

// Reiterações do fluxo DU. Cada reiteração é aberta quando o pedido volta à
// Chefia (devolução manual ou Robô Vigia) e fica "pendente" até o documento
// dela ser assinado; aí recebe número, signatário, data e prazo. O total de
// reiterações é o tamanho da lista — processos antigos, que só têm o
// contador `reiteracoes`, continuam valendo pelo maior dos dois.

type PedidoBruto = Partial<PedidoSubsidios> | Record<string, unknown> | null | undefined;

const lerPedido = (pedido: PedidoBruto) => (pedido || {}) as Partial<PedidoSubsidios>;

export function listaReiteracoes(pedido: PedidoBruto): ReiteracaoDU[] {
  const lista = lerPedido(pedido).reiteracoesLista;
  return Array.isArray(lista) ? lista : [];
}

export function contarReiteracoes(pedido: PedidoBruto): number {
  return Math.max(listaReiteracoes(pedido).length, Number(lerPedido(pedido).reiteracoes) || 0);
}

export const rotuloReiteracao = (ordem: number) => `${ordem}ª reiteração`;

export function reiteracaoPendente(pedido: PedidoBruto): ReiteracaoDU | null {
  const lista = listaReiteracoes(pedido);
  const ultima = lista[lista.length - 1];
  return ultima && !ultima.numero ? ultima : null;
}

export function ultimaReiteracaoEnviada(pedido: PedidoBruto): ReiteracaoDU | null {
  const lista = listaReiteracoes(pedido);
  for (let i = lista.length - 1; i >= 0; i--) {
    if (lista[i].numero) return lista[i];
  }
  return null;
}

// Abre uma nova reiteração. Se já há uma pendente (ex.: o Robô Vigia já abriu
// ao devolver o processo e o assessor marcou "Reiteração" ao despachar), não
// abre outra — evita contar a mesma cobrança duas vezes.
export function abrirReiteracao(
  pedido: PedidoBruto,
  agoraISO: string,
): { lista: ReiteracaoDU[]; total: number; aberta: boolean } {
  const lista = listaReiteracoes(pedido);
  const totalAtual = contarReiteracoes(pedido);
  if (reiteracaoPendente(pedido)) return { lista, total: totalAtual, aberta: false };
  const total = totalAtual + 1;
  return { lista: [...lista, { ordem: total, iniciadaEm: agoraISO }], total, aberta: true };
}

export interface EnvioDU {
  numero: string;
  diex?: string;
  oficio?: string;
  assinadoPor?: "chefe" | "chem" | "cmt";
  dataEnvio: string;
  prazo?: string;
  acao?: "DILIGENCIA" | "DEFESA";
}

// Registra um documento enviado: uma única linha no histórico de Enviados
// (documento combinado DIEx+Ofício numa linha só), com a etiqueta do envio, e
// vincula o documento à reiteração pendente, se houver.
export function registrarEnvio(pedido: PedidoBruto, envio: EnvioDU) {
  const bruto = lerPedido(pedido).numeroDiexHistorico;
  const historico: Array<string | EnvioHistoricoDU> = Array.isArray(bruto) ? [...bruto] : [];
  const lista = listaReiteracoes(pedido).map((r) => ({ ...r }));
  const pendente = reiteracaoPendente(pedido) ? lista[lista.length - 1] : null;
  const ehResposta = envio.acao === "DEFESA";

  let rotulo: string | undefined;
  if (ehResposta) rotulo = "Resposta definitiva";
  else if (pendente) rotulo = rotuloReiteracao(pendente.ordem);
  else if (contarReiteracoes(pedido) === 0) rotulo = "Pedido original";

  if (pendente && !ehResposta) {
    pendente.numero = envio.numero;
    pendente.dataEnvio = envio.dataEnvio;
    if (envio.diex) pendente.diex = envio.diex;
    if (envio.oficio) pendente.oficio = envio.oficio;
    if (envio.assinadoPor) pendente.assinadoPor = envio.assinadoPor;
    if (envio.prazo) pendente.prazo = envio.prazo;
  }

  const jaExiste = historico.some(
    (item) => (typeof item === "string" ? item : item?.numero) === envio.numero,
  );
  if (!jaExiste) {
    const item: EnvioHistoricoDU = { numero: envio.numero, dataEnvio: envio.dataEnvio };
    if (envio.prazo) item.prazo = envio.prazo;
    if (rotulo) item.rotulo = rotulo;
    historico.push(item);
  }

  return { historico, lista, rotulo, ordem: pendente && !ehResposta ? pendente.ordem : null };
}

// Último documento enviado (para o cabeçalho "último envio" na Chefia/SPED).
export function ultimoEnvioHistorico(pedido: PedidoBruto): { numero: string; prazo?: string } | null {
  const historico = lerPedido(pedido).numeroDiexHistorico;
  if (!Array.isArray(historico)) return null;
  for (let i = historico.length - 1; i >= 0; i--) {
    const item = historico[i];
    const numero = typeof item === "string" ? item : item?.numero;
    if (numero) return { numero, prazo: typeof item === "string" ? undefined : item.prazo };
  }
  return null;
}

// "2025-12-14" → "14/12" (rótulo curto do card).
export function dataCurta(dataISO?: string | null): string {
  const m = String(dataISO || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : "";
}
