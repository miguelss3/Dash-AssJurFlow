// Rodar com: npx tsx --test src/lib/reiteracoes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { abrirReiteracao, contarReiteracoes, registrarEnvio } from "./reiteracoes.ts";

test("Envio original recebe a etiqueta 'Pedido original'", () => {
  const r = registrarEnvio({}, { numero: "DIEx 1/2026", dataEnvio: "2026-12-01", acao: "DILIGENCIA" });
  assert.equal(r.rotulo, "Pedido original");
  assert.equal(r.historico.length, 1);
});

test("Reiteração: o documento vincula-se à reiteração aberta, numa linha só", () => {
  const aberta = abrirReiteracao({ numeroDiexHistorico: ["DIEx 1/2026"] }, "2026-12-05T00:00:00Z");
  const pedido = { numeroDiexHistorico: ["DIEx 1/2026"], reiteracoesLista: aberta.lista, reiteracoes: aberta.total };
  const r = registrarEnvio(pedido, {
    numero: "DIEx nº A e Ofício nº B",
    assinadoPor: "cmt",
    dataEnvio: "2026-12-07",
    prazo: "2026-12-14",
  });
  assert.equal(r.rotulo, "1ª reiteração");
  assert.equal(r.lista[0].numero, "DIEx nº A e Ofício nº B");
  assert.equal(r.historico.length, 2);
  assert.equal(contarReiteracoes({ ...pedido, reiteracoesLista: r.lista }), 1);
});

test("Reiteração já aberta não é contada duas vezes", () => {
  const a = abrirReiteracao({}, "2026-12-05T00:00:00Z");
  const b = abrirReiteracao({ reiteracoesLista: a.lista, reiteracoes: a.total }, "2026-12-06T00:00:00Z");
  assert.equal(b.aberta, false);
  assert.equal(b.total, 1);
});
