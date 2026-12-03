// Rodar com: npx tsx --test src/lib/documentos.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { dataCivil, listarDocumentos } from "./documentosProcesso.ts";

const base = { id: "1", numero: "N", cliente: "X", setor: "DU", tipo: "DU" };

test("DU: enviados com etiqueta, assinatura e data; recebidos do historico", () => {
  const p = {
    ...base,
    pedidoSubsidios: {
      numeroDiexHistorico: [
        { numero: "DIEx nº 10/2026", dataEnvio: "2026-11-02", rotulo: "Pedido original" },
        { numero: "DIEx nº 11/2026", dataEnvio: "2026-11-20T15:00:00.000Z", prazo: "2026-12-14", rotulo: "1ª reiteração" },
      ],
      reiteracoesLista: [{ ordem: 1, numero: "DIEx nº 11/2026", assinadoPor: "chem", dataEnvio: "2026-11-20", prazo: "2026-12-14" }],
      reiteracoes: 1,
      historicoRecebidos: [{ numero: "Ofício nº 5", dataRecebimento: "2026-11-10" }, { numero: "  ", dataRecebimento: "" }],
    },
  };
  const d = listarDocumentos(p);
  assert.equal(d.enviados.length, 2);
  assert.deepEqual(
    [d.enviados[0].rotulo, d.enviados[0].numero, d.enviados[0].data],
    ["Pedido original", "DIEx nº 10/2026", "2026-11-02"],
  );
  assert.equal(d.enviados[1].rotulo, "1ª reiteração");
  assert.equal(d.enviados[1].prazo, "2026-12-14");
  assert.match(d.enviados[1].detalhe, /Assinado por/);
  assert.deepEqual(d.recebidos, [{ numero: "Ofício nº 5", data: "2026-11-10" }]);
  assert.deepEqual(d.registrados, []);
});

test("DU antigo: sem etiquetas, so o primeiro e 'Pedido original'; recebido legado", () => {
  const p = {
    ...base,
    pedidoSubsidios: { numeroDiexHistorico: ["DIEx nº 1", "DIEx nº 2"], numeroRecebido: "Ofício legado" },
  };
  const d = listarDocumentos(p);
  assert.equal(d.enviados[0].rotulo, "Pedido original");
  assert.equal(d.enviados[1].rotulo, undefined);
  assert.equal(d.recebidos[0].numero, "Ofício legado");
});

test("DU sem documentos: listas vazias", () => {
  assert.deepEqual(listarDocumentos(base), { enviados: [], recebidos: [], registrados: [] });
});

test("PA: expedidos/recebidos do IP e registrados (prorrogacao, aditamento, documentos)", () => {
  const p = {
    id: "2", numero: "P", cliente: "Y", setor: "PA", tipo: "PA",
    documentosIP: [
      { tipo: "Expedido", descricao: "Ofício 1", data: "2026-10-01", registradoPor: "a" },
      { tipo: "Recebido", descricao: "Resposta 1", data: "2026-10-05", registradoPor: "a" },
    ],
    numeroDIExRemessa: "DIEx remessa 9",
    documentosRegistrados: [{ numero: "Portaria 3", data: "2026-09-01" }],
    prorrogacoes: [{ dias: 20, doc: "Doc Cmt", em: "2026-10-20" }],
    aditamentoNumero: "Aditamento 2", aditamentoData: "2026-11-01",
  };
  const d = listarDocumentos(p);
  assert.deepEqual(d.enviados.map((x) => x.numero), ["Ofício 1", "DIEx remessa 9"]);
  assert.deepEqual(d.recebidos.map((x) => x.numero), ["Resposta 1"]);
  assert.deepEqual(d.registrados.map((x) => x.numero), ["Portaria 3", "Doc Cmt", "Aditamento 2"]);
  assert.equal(d.registrados[1].detalhe, "+20 dias");
});

test("dataCivil: data pura, ISO e invalida", () => {
  assert.equal(dataCivil("2026-11-02"), "2026-11-02");
  assert.equal(dataCivil(""), "");
  assert.equal(dataCivil(undefined), "");
});
