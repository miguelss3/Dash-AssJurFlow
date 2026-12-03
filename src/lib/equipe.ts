// Ordem da lista de integrantes (Gestão da Equipe): primeiro as chefias
// (Chefe Geral/Admin e depois chefes de setor), depois os assessores de DU e
// por fim os de PA. Dentro de cada grupo, por nome.

export interface PerfilEquipe {
  setor?: unknown;
  isChefe?: unknown;
  cargo?: unknown;
  nome?: unknown;
  nomeGuerra?: unknown;
}

export type RotuloGrupoEquipe = "Chefias" | "Assessores DU" | "Assessores PA" | "Outros";

const norm = (v: unknown) => String(v ?? "").trim().toUpperCase();

export function grupoEquipe(u: PerfilEquipe): { grupo: number; sub: number; rotulo: RotuloGrupoEquipe } {
  const setor = norm(u.setor);
  const ehChefeGeral = setor === "CHEFE ASSEAPASSJUR" || norm(u.cargo) === "ADMIN UNIVERSAL";
  const ehChefe = u.isChefe === true || norm(u.isChefe) === "SIM";

  if (ehChefeGeral) return { grupo: 0, sub: 0, rotulo: "Chefias" };
  if (ehChefe) return { grupo: 0, sub: setor === "DU" ? 1 : 2, rotulo: "Chefias" };
  if (setor === "DU") return { grupo: 1, sub: 0, rotulo: "Assessores DU" };
  if (setor === "PA") return { grupo: 2, sub: 0, rotulo: "Assessores PA" };
  return { grupo: 3, sub: 0, rotulo: "Outros" };
}

const nomeParaOrdem = (u: PerfilEquipe) => String(u.nomeGuerra || u.nome || "");

export function ordenarEquipe<T extends PerfilEquipe>(lista: T[]): T[] {
  return [...lista].sort((a, b) => {
    const ga = grupoEquipe(a);
    const gb = grupoEquipe(b);
    if (ga.grupo !== gb.grupo) return ga.grupo - gb.grupo;
    if (ga.sub !== gb.sub) return ga.sub - gb.sub;
    return nomeParaOrdem(a).localeCompare(nomeParaOrdem(b), "pt-BR", { sensitivity: "base" });
  });
}
