import type { EnvioHistoricoDU, PedidoSubsidios, ReiteracaoDU } from "@/types/processo";
import { toDateLocal } from "./prazo";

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

// O número já consta nos documentos enviados deste pedido?
export function numeroJaEnviado(pedido: PedidoBruto, numero: string): boolean {
  const bruto = lerPedido(pedido).numeroDiexHistorico;
  if (!Array.isArray(bruto)) return false;
  const alvo = numero.trim().toLowerCase();
  return bruto.some((item) => (typeof item === "string" ? item : item?.numero || "").trim().toLowerCase() === alvo);
}

// Descarta a reiteração aberta que não chegou a gerar documento (ex.: a
// Chefia optou por encerrar com a Resposta Definitiva). Sem isso ela ficaria
// pendente para sempre, sem número, inflando o total.
export function descartarReiteracaoPendente(pedido: PedidoBruto): {
  lista: ReiteracaoDU[];
  total: number;
  descartada: boolean;
} {
  const lista = listaReiteracoes(pedido);
  const total = contarReiteracoes(pedido);
  if (!reiteracaoPendente(pedido)) return { lista, total, descartada: false };
  return { lista: lista.slice(0, -1), total: Math.max(0, total - 1), descartada: true };
}

// Registra um documento enviado: uma única linha no histórico de Enviados
// (documento combinado DIEx+Ofício numa linha só), com a etiqueta do envio, e
// vincula o documento à reiteração pendente, se houver. A Resposta Definitiva
// não é uma reiteração: encerra a pendente (descartando-a) e não tem prazo.
export function registrarEnvio(pedido: PedidoBruto, envio: EnvioDU) {
  const bruto = lerPedido(pedido).numeroDiexHistorico;
  const historico: Array<string | EnvioHistoricoDU> = Array.isArray(bruto) ? [...bruto] : [];
  const ehResposta = envio.acao === "DEFESA";

  let lista = listaReiteracoes(pedido).map((r) => ({ ...r }));
  let total = contarReiteracoes(pedido);
  let pendente = reiteracaoPendente(pedido) ? lista[lista.length - 1] : null;
  const totalAntes = total;
  if (ehResposta && pendente) {
    lista = lista.slice(0, -1);
    total = Math.max(0, total - 1);
    pendente = null;
  }

  let rotulo: string | undefined;
  if (ehResposta) rotulo = "Resposta definitiva";
  else if (pendente) rotulo = rotuloReiteracao(pendente.ordem);
  else if (totalAntes === 0) rotulo = "Pedido original";

  const prazo = ehResposta ? "" : envio.prazo || "";

  if (pendente) {
    pendente.numero = envio.numero;
    pendente.dataEnvio = envio.dataEnvio;
    if (envio.diex) pendente.diex = envio.diex;
    if (envio.oficio) pendente.oficio = envio.oficio;
    if (envio.assinadoPor) pendente.assinadoPor = envio.assinadoPor;
    if (prazo) pendente.prazo = prazo;
  }

  // Repetir o número só é ignorado fora de uma reiteração; numa reiteração a
  // linha é sempre gravada, para o histórico acompanhar a lista.
  if (!numeroJaEnviado(pedido, envio.numero) || pendente) {
    const item: EnvioHistoricoDU = { numero: envio.numero, dataEnvio: envio.dataEnvio };
    if (prazo) item.prazo = prazo;
    if (rotulo) item.rotulo = rotulo;
    historico.push(item);
  }

  return { historico, lista, total, rotulo, ordem: pendente ? pendente.ordem : null };
}

// Reconstrói a lista de reiterações a partir das etiquetas dos envios
// (usado quando alguém ajusta as etiquetas manualmente em Detalhes — caso de
// processos anteriores às etiquetas). Preserva dados já existentes (ex.:
// signatário) e as reiterações abertas ainda sem documento.
export function reconstruirReiteracoes(
  pedido: PedidoBruto,
  historico: Array<{ numero: string; dataEnvio?: string; prazo?: string; rotulo?: string }>,
): ReiteracaoDU[] {
  const existentes = listaReiteracoes(pedido);
  const porOrdem = new Map(existentes.map((r) => [r.ordem, r]));
  const nova = new Map<number, ReiteracaoDU>();
  for (const h of historico) {
    const m = /^(\d+)ª reiteração$/i.exec(h.rotulo || "");
    if (!m) continue;
    const ordem = Number(m[1]);
    nova.set(ordem, {
      ...(porOrdem.get(ordem) || {}),
      ordem,
      numero: h.numero,
      ...(h.dataEnvio ? { dataEnvio: h.dataEnvio } : {}),
      ...(h.prazo ? { prazo: h.prazo } : {}),
    });
  }
  for (const r of existentes) if (!nova.has(r.ordem) && !r.numero) nova.set(r.ordem, r);
  return [...nova.values()].sort((a, b) => a.ordem - b.ordem);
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

// "2026-12-14" → "14/12" (rótulo curto do card). Usa o mesmo parser de data
// civil do resto do app (toDateLocal), sem regex própria.
export function dataCurta(valor?: unknown): string {
  const d = toDateLocal(valor);
  if (!d) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}
