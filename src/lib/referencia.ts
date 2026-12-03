// Número de referência interno para processos sem número oficial (NUP/portaria),
// no formato "Ref. AAAA.DD.MM.NNNN" — ex.: "Ref. 2026.03.12.6509" (3/dez/2026).
// NNNN é aleatório (0001–9999) e a unicidade é conferida no Firestore por quem
// chama (ver BotaoGerarReferencia).

const pad = (n: number, tam: number) => String(n).padStart(tam, "0");

export const PREFIXO_REFERENCIA = "Ref.";

export function prefixoReferenciaDoDia(data: Date = new Date()): string {
  return `${PREFIXO_REFERENCIA} ${data.getFullYear()}.${pad(data.getDate(), 2)}.${pad(data.getMonth() + 1, 2)}.`;
}

export function montarReferencia(sequencia: number, data: Date = new Date()): string {
  return `${prefixoReferenciaDoDia(data)}${pad(sequencia, 4)}`;
}

// Aceita também o formato antigo, com espaço antes dos 4 dígitos
// ("Ref. 2026.03.12. 6509"), que já pode ter sido gravado em algum card.
export const ehReferenciaGerada = (texto: string): boolean =>
  /^Ref\. \d{4}\.\d{2}\.\d{2}\. ?\d{4}$/.test(texto.trim());

// Gera uma referência que ainda não existe. `existe` consulta o banco; o
// sorteio é injetável para teste. Falha (null) só se esgotar as tentativas.
export async function gerarReferenciaDisponivel(
  existe: (referencia: string) => Promise<boolean>,
  opcoes: { data?: Date; sortear?: () => number; tentativas?: number } = {},
): Promise<string | null> {
  const { data = new Date(), tentativas = 25 } = opcoes;
  const sortear = opcoes.sortear ?? (() => 1 + Math.floor(Math.random() * 9999));
  for (let i = 0; i < tentativas; i++) {
    const candidata = montarReferencia(sortear(), data);
    if (!(await existe(candidata))) return candidata;
  }
  return null;
}
