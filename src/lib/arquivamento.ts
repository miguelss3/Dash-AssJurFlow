// Arquivamento de assessores: lógica pura (sem Firebase) para decidir quem
// pode receber os processos de quem sai, dividir a carga entre eles e montar
// o Arquivo da Equipe. Mantida separada da tela para ser testável.

export interface ProcessoArquivo {
  id: string;
  responsavel?: string;
  participantes?: string[];
  status?: string;
  finalizado?: boolean;
  ativo?: boolean;
}

export interface PerfilEquipe {
  id?: string;
  uid?: string;
  nome?: string;
  nomeGuerra?: string;
  posto?: string;
  setor?: string;
  isChefe?: boolean;
  ativo?: boolean;
  arquivado?: boolean;
}

export interface DestinoTransferencia {
  nome: string;
  cargaAtual: number;
}

export interface AtribuicaoTransferencia {
  processoId: string;
  destino: string;
}

export function ehUsuarioArquivado(u: Pick<PerfilEquipe, "arquivado">): boolean {
  return u.arquivado === true;
}

// Mesmo critério de "processo concluído" usado no resto do app.
export function ehProcessoEncerrado(p: Pick<ProcessoArquivo, "status" | "finalizado" | "ativo">): boolean {
  const status = String(p.status || "").trim().toLowerCase();
  return p.finalizado === true || p.ativo === false || status === "concluido" || status === "concluído";
}

function mesmoNome(a?: string, b?: string): boolean {
  return (a || "").trim() === (b || "").trim() && (a || "").trim() !== "";
}

export function processosAtivosDoAssessor<T extends ProcessoArquivo>(processos: T[], nome: string): T[] {
  return processos.filter((p) => mesmoNome(p.responsavel, nome) && !ehProcessoEncerrado(p));
}

// Divide os processos entre os destinos sempre entregando o próximo ao que
// está com MENOS carga naquele momento (empate: ordem em que foram escolhidos),
// para que quem já está sobrecarregado receba menos.
export function distribuirEntreDestinos(
  processoIds: string[],
  destinos: DestinoTransferencia[],
): AtribuicaoTransferencia[] {
  if (destinos.length === 0) return [];
  const cargas = destinos.map((d) => ({ nome: d.nome, carga: d.cargaAtual }));
  return processoIds.map((processoId) => {
    let menor = cargas[0];
    for (const c of cargas) {
      if (c.carga < menor.carga) menor = c;
    }
    menor.carga += 1;
    return { processoId, destino: menor.nome };
  });
}

// Lista de assessores que já tiveram o processo — alimenta o Arquivo da
// Equipe. Sem duplicados e sem vazios.
export function acrescentarParticipantes(
  existentes: string[] | undefined,
  ...nomes: Array<string | undefined>
): string[] {
  const resultado = [...(existentes || [])];
  for (const nome of nomes) {
    const limpo = (nome || "").trim();
    if (limpo && !resultado.includes(limpo)) resultado.push(limpo);
  }
  return resultado;
}

// V-fix 1.3 — Regra única de visibilidade de coluna no Painel (MesaDU/MesaPA):
// colunas fixas e assessores ativos sempre aparecem; um arquivado só aparece
// se ainda tiver item ATIVO (não deveria, mas por segurança) — nunca só por
// ter processos finalizados em seu nome, que ficam só no Arquivo da Equipe.
export interface ColunaPainelContagens {
  itensAtivos: number;
  itensPortariaAssinada: number;
  itensAtrasados: number;
  itensConcluidos: number;
}

export function colunaPainelVisivel(
  nome: string,
  contagens: ColunaPainelContagens,
  opcoes: { nomesFixos: Set<string>; nomesAssessores: Set<string>; nomesArquivados: Set<string> },
): boolean {
  if (opcoes.nomesFixos.has(nome)) return true;
  if (opcoes.nomesAssessores.has(nome)) return true;
  const temItemAtivo =
    contagens.itensAtivos > 0 || contagens.itensPortariaAssinada > 0 || contagens.itensAtrasados > 0;
  if (opcoes.nomesArquivados.has(nome)) return temItemAtivo;
  return temItemAtivo || contagens.itensConcluidos > 0;
}

export type ColunaArquivo = "concluidos" | "repassadosAtivos" | "repassadosConcluidos" | "comEle";

export const COLUNAS_ARQUIVO: Array<{ id: ColunaArquivo; titulo: string; descricao: string }> = [
  { id: "concluidos", titulo: "Concluídos por ele", descricao: "Encerrados enquanto estavam com ele" },
  { id: "repassadosConcluidos", titulo: "Repassados e concluídos", descricao: "Passaram por ele e foram concluídos por outro assessor" },
  { id: "repassadosAtivos", titulo: "Repassados em andamento", descricao: "Passaram por ele e seguem com outro assessor" },
  { id: "comEle", titulo: "Ainda com ele", descricao: "Pendentes de repasse" },
];

export function colunaDoArquivo(p: ProcessoArquivo, nome: string): ColunaArquivo {
  const comEle = mesmoNome(p.responsavel, nome);
  const encerrado = ehProcessoEncerrado(p);
  if (comEle) return encerrado ? "concluidos" : "comEle";
  return encerrado ? "repassadosConcluidos" : "repassadosAtivos";
}

// Processos que o assessor teve: os que estão (ou terminaram) com ele e os
// que passaram por ele e foram registrados em `participantes`.
export function processosDoArquivado<T extends ProcessoArquivo>(processos: T[], nome: string): T[] {
  const vistos = new Set<string>();
  return processos.filter((p) => {
    const teve = mesmoNome(p.responsavel, nome) || (p.participantes || []).some((n) => mesmoNome(n, nome));
    if (!teve || vistos.has(p.id)) return false;
    vistos.add(p.id);
    return true;
  });
}

// Quem pode receber processos de `origem`: mesma seção (DU/PA), ativo, não
// arquivado, fora de férias e diferente do próprio assessor. Sem chefia geral.
export function destinosElegiveis<T extends PerfilEquipe>(
  equipe: T[],
  origem: Pick<PerfilEquipe, "id" | "uid" | "setor">,
  nomesEmFerias: Set<string>,
  nomeDe: (u: T) => string,
): T[] {
  const setor = String(origem.setor || "").trim().toUpperCase();
  if (setor !== "DU" && setor !== "PA") return [];
  const idOrigem = origem.uid || origem.id;
  return equipe.filter((u) => {
    if (u.ativo === false || ehUsuarioArquivado(u)) return false;
    if (String(u.setor || "").trim().toUpperCase() !== setor) return false;
    if ((u.uid || u.id) === idOrigem) return false;
    return !nomesEmFerias.has(nomeDe(u));
  });
}
