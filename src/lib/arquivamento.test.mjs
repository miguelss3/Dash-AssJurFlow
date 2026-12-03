// Rodar com: npx tsx --test src/lib/arquivamento.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  acrescentarParticipantes,
  colunaDoArquivo,
  destinosElegiveis,
  distribuirEntreDestinos,
  ehProcessoEncerrado,
  processosAtivosDoAssessor,
  processosDoArquivado,
} from "./arquivamento.ts";

const contar = (atribuicoes) => {
  const m = {};
  atribuicoes.forEach((a) => { m[a.destino] = (m[a.destino] || 0) + 1; });
  return m;
};

test("divide por igual entre destinos com a mesma carga", () => {
  const ids = ["1", "2", "3", "4", "5", "6"];
  const r = distribuirEntreDestinos(ids, [
    { nome: "Ten A", cargaAtual: 0 },
    { nome: "Ten B", cargaAtual: 0 },
    { nome: "Ten C", cargaAtual: 0 },
  ]);
  assert.deepEqual(contar(r), { "Ten A": 2, "Ten B": 2, "Ten C": 2 });
  assert.equal(r.length, 6);
});

test("quem já está sobrecarregado recebe menos (ou nada)", () => {
  const r = distribuirEntreDestinos(["1", "2", "3", "4"], [
    { nome: "Ten A", cargaAtual: 10 },
    { nome: "Ten B", cargaAtual: 0 },
  ]);
  assert.deepEqual(contar(r), { "Ten B": 4 });
});

test("sem destinos não distribui nada", () => {
  assert.deepEqual(distribuirEntreDestinos(["1"], []), []);
});

test("um único destino recebe todos, na ordem original", () => {
  const r = distribuirEntreDestinos(["1", "2"], [{ nome: "Ten A", cargaAtual: 3 }]);
  assert.deepEqual(r, [
    { processoId: "1", destino: "Ten A" },
    { processoId: "2", destino: "Ten A" },
  ]);
});

test("participantes: acrescenta sem duplicar nem aceitar vazios", () => {
  assert.deepEqual(acrescentarParticipantes(undefined, "Ten A", " Ten B ", "", undefined), ["Ten A", "Ten B"]);
  assert.deepEqual(acrescentarParticipantes(["Ten A"], "Ten A", "Cap C"), ["Ten A", "Cap C"]);
});

test("processo encerrado: finalizado, ativo=false ou status concluído", () => {
  assert.equal(ehProcessoEncerrado({ finalizado: true }), true);
  assert.equal(ehProcessoEncerrado({ ativo: false }), true);
  assert.equal(ehProcessoEncerrado({ status: "Concluído" }), true);
  assert.equal(ehProcessoEncerrado({ status: "Mesa do Assessor", ativo: true }), false);
});

test("só os processos ativos do assessor entram na transferência", () => {
  const ps = [
    { id: "1", responsavel: "Ten A", status: "Mesa do Assessor" },
    { id: "2", responsavel: "Ten A", status: "concluido", ativo: false },
    { id: "3", responsavel: "Ten B", status: "Mesa do Assessor" },
    { id: "4", responsavel: "", status: "novo" },
  ];
  assert.deepEqual(processosAtivosDoAssessor(ps, "Ten A").map((p) => p.id), ["1"]);
  assert.deepEqual(processosAtivosDoAssessor(ps, ""), []);
});

test("destinos elegíveis: mesma seção, ativos, sem arquivados, férias nem o próprio", () => {
  const nomeDe = (u) => `${u.posto} ${u.nomeGuerra}`;
  const equipe = [
    { uid: "o", setor: "DU", posto: "Ten", nomeGuerra: "Origem" },
    { uid: "a", setor: "DU", posto: "Ten", nomeGuerra: "A" },
    { uid: "b", setor: "DU", posto: "Cap", nomeGuerra: "B", arquivado: true },
    { uid: "c", setor: "DU", posto: "Cap", nomeGuerra: "C", ativo: false },
    { uid: "d", setor: "PA", posto: "Cap", nomeGuerra: "D" },
    { uid: "e", setor: "DU", posto: "Maj", nomeGuerra: "E" },
    { uid: "f", setor: "Chefe AsseApAssJur", posto: "Cel", nomeGuerra: "F" },
  ];
  const r = destinosElegiveis(equipe, { uid: "o", setor: "DU" }, new Set(["Maj E"]), nomeDe);
  assert.deepEqual(r.map((u) => u.uid), ["a"]);
});

test("origem fora de DU/PA não tem destinos", () => {
  assert.deepEqual(destinosElegiveis([{ uid: "x", setor: "DU" }], { uid: "o", setor: "Chefe AsseApAssJur" }, new Set(), () => "x"), []);
});

test("arquivo: classifica em concluídos, repassados e ainda com ele", () => {
  const nome = "Ten A";
  const ps = [
    { id: "1", responsavel: "Ten A", status: "concluido" },
    { id: "2", responsavel: "Cap B", status: "concluido", participantes: ["Ten A", "Cap B"] },
    { id: "3", responsavel: "Cap B", status: "Mesa do Assessor", participantes: ["Ten A", "Cap B"] },
    { id: "4", responsavel: "Ten A", status: "Mesa do Assessor" },
    { id: "5", responsavel: "Cap B", status: "Mesa do Assessor" },
  ];
  const meus = processosDoArquivado(ps, nome);
  assert.deepEqual(meus.map((p) => p.id), ["1", "2", "3", "4"]);
  assert.deepEqual(meus.map((p) => colunaDoArquivo(p, nome)), [
    "concluidos",
    "repassadosConcluidos",
    "repassadosAtivos",
    "comEle",
  ]);
});

test("arquivo: processo não aparece duas vezes", () => {
  const ps = [{ id: "1", responsavel: "Ten A", participantes: ["Ten A"] }];
  assert.equal(processosDoArquivado(ps, "Ten A").length, 1);
});
