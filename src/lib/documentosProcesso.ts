import type { Processo } from "@/types/processo";
import { listaReiteracoes, rotuloReiteracao } from "@/lib/reiteracoes";
import { LABEL_ASSINATURA_DESTINO, limparPrefixoDuplicado } from "@/components/modals/AcoesDUModalNovo/shared";

export interface DocumentoLinha {
  numero: string;
  /** Etiqueta curta acima do número (ex.: "Pedido original", "1ª reiteração"). */
  rotulo?: string;
  /** Data civil (YYYY-MM-DD) do envio, recebimento ou registro. */
  data?: string;
  prazo?: string;
  /** Informação extra de uma linha (ex.: "Assinado por Chefe da AssJur"). */
  detalhe?: string;
}

export interface DocumentosProcesso {
  enviados: DocumentoLinha[];
  recebidos: DocumentoLinha[];
  /** Documentos sem sentido de envio/recebimento (PA: registrados, prorrogações, aditamento). */
  registrados: DocumentoLinha[];
}

// Data civil (YYYY-MM-DD) de um valor salvo, sem passar por UTC.
export function dataCivil(valor?: string | null): string {
  if (!valor) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(valor)) return valor;
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return valor.length >= 10 ? valor.slice(0, 10) : "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const ehPA = (p: Processo) => String(p.setor || p.tipo || "").trim().toUpperCase() === "PA";

function documentosDU(p: Processo): DocumentosProcesso {
  const pedido = p.pedidoSubsidios;
  const historico = pedido?.numeroDiexHistorico || [];
  const rotuloDoItem = (item: unknown) =>
    typeof item === "object" && item !== null ? String((item as { rotulo?: string }).rotulo || "") : "";
  const algumTemRotulo = historico.some((item) => rotuloDoItem(item) !== "");
  const reiteracoes = listaReiteracoes(pedido);

  const enviados: DocumentoLinha[] = historico.map((item, idx) => {
    const objeto = typeof item === "object" && item !== null;
    const numero = limparPrefixoDuplicado(
      objeto ? item.numero || item.nomeDocumento || "Documento sem número" : (item as string),
    );
    // Processo anterior às etiquetas: só o primeiro é identificável com segurança.
    const rotulo = rotuloDoItem(item) || (!algumTemRotulo && idx === 0 ? "Pedido original" : "");
    const reiteracao = rotulo ? reiteracoes.find((r) => rotuloReiteracao(r.ordem) === rotulo) : undefined;
    return {
      numero,
      rotulo: rotulo || undefined,
      data: objeto ? dataCivil(item.dataEnvio) || undefined : undefined,
      prazo: objeto && item.prazo ? dataCivil(item.prazo) || undefined : undefined,
      detalhe: reiteracao?.assinadoPor ? `Assinado por ${LABEL_ASSINATURA_DESTINO[reiteracao.assinadoPor]}` : undefined,
    };
  });

  const historicoRec = pedido?.historicoRecebidos;
  let recebidos: DocumentoLinha[] = [];
  if (Array.isArray(historicoRec) && historicoRec.length > 0) {
    recebidos = historicoRec
      .filter((r) => (r.numero || "").trim() !== "")
      .map((r) => ({ numero: r.numero, data: dataCivil(r.dataRecebimento) || undefined }));
  } else {
    const legado =
      p.respostaDU?.numeroOficioExterno
      || p.respostaDU?.numeroDiex
      || p.respostaDU?.numeroOficio
      || pedido?.numeroRecebido
      || "";
    if (legado) {
      recebidos = [{ numero: legado, data: dataCivil(p.respostaDU?.registradoEm || pedido?.dataRecebido) || undefined }];
    }
  }

  return { enviados, recebidos, registrados: [] };
}

function documentosPA(p: Processo): DocumentosProcesso {
  const enviados: DocumentoLinha[] = [];
  const recebidos: DocumentoLinha[] = [];
  const registrados: DocumentoLinha[] = [];

  for (const d of p.documentosIP || []) {
    const linha = { numero: d.descricao, data: dataCivil(d.data) || undefined };
    (d.tipo === "Recebido" ? recebidos : enviados).push(linha);
  }
  if (p.numeroDIExRemessa) enviados.push({ numero: p.numeroDIExRemessa, rotulo: "DIEx de remessa" });
  if (p.docEnvioAth) enviados.push({ numero: p.docEnvioAth, rotulo: "Envio à ATH" });
  if (p.numeroMemoriaAth) enviados.push({ numero: p.numeroMemoriaAth, rotulo: "Memória à ATH" });

  for (const d of p.documentosRegistrados || []) {
    registrados.push({ numero: d.numero, data: dataCivil(d.data) || undefined });
  }
  for (const pr of p.prorrogacoes || []) {
    registrados.push({
      numero: pr.doc || "Documento não informado",
      rotulo: "Prorrogação",
      data: dataCivil(pr.em) || undefined,
      detalhe: `+${pr.dias ?? "?"} dias`,
    });
  }
  if (p.aditamentoNumero) {
    registrados.push({
      numero: p.aditamentoNumero,
      rotulo: "Publicação do aditamento",
      data: dataCivil(p.aditamentoData) || undefined,
    });
  }

  return { enviados, recebidos, registrados };
}

export function listarDocumentos(p: Processo): DocumentosProcesso {
  return ehPA(p) ? documentosPA(p) : documentosDU(p);
}
