// Verificação manual: confirma que o mês inicial do "Controle de Prazos"
// (mesAtualLocal, usado em CalendarioPrazos.tsx) sempre corresponde ao mês
// corrente do sistema, independentemente do dia do mês em que é executado.
//
// Rodar com: npx tsx src/lib/prazo.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { format } from "date-fns";
import {
  calcularFaixasProrrogacaoPA,
  calcularPrazoFinalPA,
  calcularPrazoInternoDU,
  mesAtualLocal,
  validarProrrogacoesPA,
} from "./prazo.ts";

// Prazos de Conselho: dia de início = dia 1; prorrogação começa no dia
// seguinte ao fim do prazo anterior.
const CONSELHO = "Conselho de Disciplina";

test("Conselho: assinatura 30/11 → início 01/12 → fatal 30/12 (30 dias corridos)", () => {
  assert.equal(calcularPrazoFinalPA({ tipoPA: CONSELHO, dataInicioPrazo: "2026-12-01" }), "2026-12-30");
});

test("Prorrogação sem datas começa no dia seguinte ao prazo anterior", () => {
  const [faixa] = calcularFaixasProrrogacaoPA({
    tipoPA: CONSELHO,
    dataInicioPrazo: "2026-12-02", // prazo inicial até 31/12
    prorrogacoes: [{ dias: 20 }],
  });
  assert.deepEqual(faixa, { dias: 20, inicio: "2027-01-01", fim: "2027-01-20" });
});

test("Registro antigo com início = último dia do prazo anterior é lido sem sobreposição", () => {
  const [faixa] = calcularFaixasProrrogacaoPA({
    tipoPA: CONSELHO,
    dataInicioPrazo: "2026-12-02",
    prorrogacoes: [{ dias: 20, inicio: "2026-12-31", fim: "2027-01-20" }],
  });
  assert.deepEqual(faixa, { dias: 20, inicio: "2027-01-01", fim: "2027-01-20" });
});

test("Prorrogação com fim antes do início é recusada (não vira +0 dias)", () => {
  const erro = validarProrrogacoesPA({
    tipoPA: CONSELHO,
    dataInicioPrazo: "2026-12-02",
    prorrogacoes: [{ dias: 20, inicio: "2027-01-01", fim: "2026-12-20" }],
  });
  assert.match(erro ?? "", /anterior à data de início/);
});

test("Prorrogação que começa antes do fim do prazo anterior é recusada", () => {
  const erro = validarProrrogacoesPA({
    tipoPA: CONSELHO,
    dataInicioPrazo: "2026-12-02",
    prorrogacoes: [{ dias: 20, inicio: "2026-12-20", fim: "2027-01-08" }],
  });
  assert.match(erro ?? "", /antes do fim do prazo anterior/);
});

test("Prorrogações coerentes passam na validação", () => {
  const erro = validarProrrogacoesPA({
    tipoPA: CONSELHO,
    dataInicioPrazo: "2026-12-02",
    prorrogacoes: [
      { dias: 20, inicio: "2027-01-01", fim: "2027-01-20" },
      { dias: 20, inicio: "2027-01-21", fim: "2027-02-09" },
    ],
  });
  assert.equal(erro, null);
});

// Dias do mês representativos: início, meio, fim (incl. mês bissexto e
// virada de ano) — cobre os casos onde um bug de "mês anterior" apareceria.
const DIAS_DE_REFERENCIA = [
  new Date(2026, 0, 1, 0, 5),   // 1º de janeiro, logo após meia-noite
  new Date(2026, 1, 28, 23, 55), // 28 de fevereiro (não bissexto), quase meia-noite
  new Date(2024, 1, 29, 12, 0),  // 29 de fevereiro (ano bissexto)
  new Date(2026, 6, 4, 21, 18),  // hoje (4 de julho de 2026), horário real do bug relatado
  new Date(2026, 11, 31, 23, 59), // 31 de dezembro
];

for (const diaSimulado of DIAS_DE_REFERENCIA) {
  test(`mesAtualLocal() abre no mês corrente quando "hoje" é ${diaSimulado.toDateString()}`, () => {
    const RealDate = Date;
    class DataSimulada extends RealDate {
      constructor(...args) {
        if (args.length === 0) return new RealDate(diaSimulado);
        return new RealDate(...args);
      }
      static now() {
        return diaSimulado.getTime();
      }
    }
    // @ts-expect-error — substituição temporária apenas para o teste
    globalThis.Date = DataSimulada;

    try {
      const mesInicial = mesAtualLocal();
      assert.equal(
        format(mesInicial, "yyyy-MM"),
        format(diaSimulado, "yyyy-MM"),
        `Esperado mês/ano de ${diaSimulado.toDateString()}, mas mesAtualLocal() retornou ${mesInicial}`,
      );
    } finally {
      globalThis.Date = RealDate;
    }
  });
}

test("Prazo interno DU: 2 dias antes do fatal, recuando para dia útil", () => {
  assert.equal(calcularPrazoInternoDU("2026-12-10", "2026-11-01"), "2026-12-08");
  // 07/12 (segunda) − 2 dias cai no sábado 05/12 → recua para sexta 04/12.
  assert.equal(calcularPrazoInternoDU("2026-12-07", "2026-11-01"), "2026-12-04");
});

test("Prazo interno DU: sem folga desde a entrada, usa o próprio fatal", () => {
  assert.equal(calcularPrazoInternoDU("2026-12-10", "2026-12-09"), "2026-12-10");
});

test("Prazo interno DU: sem prazo fatal, retorna vazio", () => {
  assert.equal(calcularPrazoInternoDU("", "2026-11-01"), "");
});
