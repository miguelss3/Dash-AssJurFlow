// Verificação das correções F1–F15 e N1–N6 (lógica pura, sem Firebase).
// Rodar com: npx tsx --test src/lib/correcoes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  avisoPrazoAposFatal,
  descricaoAssinatura,
  etapaFluxoDU,
  formatarNumeroExterno,
  limparPrefixoDuplicado,
  normalizeSituacao,
  rotuloDocumento,
  LABEL_SITUACAO,
} from "../components/modals/AcoesDUModalNovo/shared.ts";
import { getBadgeSituacaoDUContextual } from "./utils.ts";
import { calcularPrazoInternoDU, montarPatchPrazoFatalDU, prazoInternoEhDoFluxo } from "./prazo.ts";
import {
  abrirReiteracao,
  contarReiteracoes,
  dataCurta,
  descartarReiteracaoPendente,
  listaReiteracoes,
  numeroJaEnviado,
  reconstruirReiteracoes,
  reiteracaoPendente,
  registrarEnvio,
  ultimaReiteracaoEnviada,
  ultimoEnvioHistorico,
} from "./reiteracoes.ts";
import { grupoEquipe, ordenarEquipe } from "./equipe.ts";
import { colunaPainelVisivel } from "./arquivamento.ts";
import {
  ehReferenciaGerada,
  gerarReferenciaDisponivel,
  montarReferencia,
  prefixoReferenciaDoDia,
} from "./referencia.ts";

// ---------------------------------------------------------------- F1
test("F1: aviso quando o prazo de resposta passa do fatal (15/12 × 20/12)", () => {
  assert.match(avisoPrazoAposFatal("2026-12-20", "2026-12-15"), /ultrapassa o prazo fatal.*15\/12\/2026/);
});
test("F1: sem aviso quando resposta <= fatal ou faltando um dos dois", () => {
  assert.equal(avisoPrazoAposFatal("2026-12-15", "2026-12-15"), null);
  assert.equal(avisoPrazoAposFatal("2026-12-10", "2026-12-15"), null);
  assert.equal(avisoPrazoAposFatal("", "2026-12-15"), null);
  assert.equal(avisoPrazoAposFatal("2026-12-20", undefined), null);
});

// ---------------------------------------------------------------- F3
test("F3: arrastar só pode retroceder (índice de etapa menor)", () => {
  assert.ok(etapaFluxoDU("MESA_ASSESSOR") < etapaFluxoDU("AGUARDANDO_ASSINATURA"), "avançar = bloqueado");
  assert.ok(etapaFluxoDU("CHEFIA_DILIGENCIA") < etapaFluxoDU("AGUARDANDO_RESPOSTA"));
  assert.ok(etapaFluxoDU("AGUARDANDO_RESPOSTA") > etapaFluxoDU("CHEFIA_DILIGENCIA"), "retroceder = permitido");
  assert.ok(etapaFluxoDU("AGUARDANDO_ASSINATURA") > etapaFluxoDU("enviado_admin"));
  assert.equal(etapaFluxoDU("enviado_admin"), etapaFluxoDU("CHEFIA_DILIGENCIA"));
  assert.equal(etapaFluxoDU("CHEFIA_DEFESA"), etapaFluxoDU("CHEFIA_DILIGENCIA"));
  assert.equal(etapaFluxoDU(undefined), 0);
});

// ---------------------------------------------------------------- F4
test("F4: prazo interno é sempre derivado do fatal (nunca diverge)", () => {
  // Fatais citados no relato: 10/12, 14/12 e 18/12 com entrada em 01/11.
  assert.equal(calcularPrazoInternoDU("2026-12-10", "2026-11-01"), "2026-12-08");
  assert.equal(calcularPrazoInternoDU("2026-12-14", "2026-11-01"), "2026-12-11"); // 12/12 é sábado → sexta
  assert.equal(calcularPrazoInternoDU("2026-12-18", "2026-11-01"), "2026-12-16");
  assert.equal(calcularPrazoInternoDU("", "2026-11-01"), "");
});

// ---------------------------------------------------------------- F14
test("F14: card na Mesa do Chefe mostra 'Mesa do Chefe', não 'Mesa do Assessor'", () => {
  const b = getBadgeSituacaoDUContextual({ situacaoFluxo: "CHEFIA_DILIGENCIA", status: "Mesa do Chefe", responsavel: "Cap Fulano" });
  assert.equal(b, "Mesa do Chefe");
});
test("F14: sem assessor, o status é 'Aguardando Distribuição' (nunca 'Na Chefia')", () => {
  assert.equal(
    getBadgeSituacaoDUContextual({ situacaoFluxo: "CHEFIA_DILIGENCIA", status: "Na Chefia", responsavel: "" }),
    "Aguardando Distribuição",
  );
  assert.equal(
    getBadgeSituacaoDUContextual({ situacaoFluxo: undefined, status: "Aguardando Distribuição", responsavel: "" }),
    "Aguardando Distribuição",
  );
  assert.equal(
    getBadgeSituacaoDUContextual({ situacaoFluxo: undefined, status: "andamento", responsavel: "" }),
    "Aguardando Distribuição",
  );
});
test("F14: demais estados continuam corretos", () => {
  assert.equal(getBadgeSituacaoDUContextual({ situacaoFluxo: "MESA_ASSESSOR", status: "x", responsavel: "Cap Fulano" }), "Mesa do Assessor");
  assert.equal(getBadgeSituacaoDUContextual({ situacaoFluxo: "AGUARDANDO_RESPOSTA", status: "x", responsavel: "Cap Fulano" }), "Aguardando Resposta");
  assert.equal(getBadgeSituacaoDUContextual({ situacaoFluxo: "AGUARDANDO_ASSINATURA", status: "x", responsavel: "Cap Fulano" }), "Aguardando Assinatura");
  assert.equal(LABEL_SITUACAO.CHEFIA_DILIGENCIA, "Mesa do Chefe");
  assert.equal(normalizeSituacao("enviado_admin"), "CHEFIA_DILIGENCIA");
});

// ---------------------------------------------------------------- N5
test("N5: prefixo não duplica ('DIEx nº DIEx nº …')", () => {
  assert.equal(rotuloDocumento("DIEx", "TESTE-1/2026"), "DIEx nº TESTE-1/2026");
  assert.equal(rotuloDocumento("DIEx", "DIEx nº TESTE-1/2026"), "DIEx nº TESTE-1/2026");
  assert.equal(rotuloDocumento("DIEx", "DIEx 045/2026"), "DIEx 045/2026");
  assert.equal(rotuloDocumento("Ofício", "Ofício nº 9/2026"), "Ofício nº 9/2026");
  assert.equal(rotuloDocumento("Ofício", "oficio 9/2026"), "oficio 9/2026");
  assert.equal(
    formatarNumeroExterno({
      incluiDiexExterno: true, numeroDiexExterno: "DIEx nº TESTE-1/2026",
      incluiOficioExterno: true, numeroOficioExterno: "Ofício nº TESTE-OF-1/2026",
    }),
    "DIEx nº TESTE-1/2026 e Ofício nº TESTE-OF-1/2026",
  );
  assert.equal(
    formatarNumeroExterno({
      incluiDiexExterno: true, numeroDiexExterno: "TESTE-1/2026",
      incluiOficioExterno: false, numeroOficioExterno: "",
    }),
    "DIEx nº TESTE-1/2026",
  );
});

test("Registros já gravados com prefixo duplicado são exibidos limpos (caso 1057440)", () => {
  assert.equal(
    limparPrefixoDuplicado("Ofício nº Ofício nº 1654-Asse Ap As Jurd Cmdo/Cmdo 12ª RM"),
    "Ofício nº 1654-Asse Ap As Jurd Cmdo/Cmdo 12ª RM",
  );
  assert.equal(limparPrefixoDuplicado("DIEx nº DIEx nº 7/2026"), "DIEx nº 7/2026");
  assert.equal(limparPrefixoDuplicado("DIEx nº A e Ofício nº B"), "DIEx nº A e Ofício nº B", "combinado legítimo intacto");
  assert.equal(limparPrefixoDuplicado("DIEx-13947-Asse Ap As Jurd"), "DIEx-13947-Asse Ap As Jurd");
});

// ---------------------------------------------------------------- Reiterações / N4
test("Reiterações: pedido + 2 reiterações (DIEx+Ofício) → 4 documentos em 3 linhas, etiquetadas", () => {
  let pedido = {};

  // Pedido original (Chefe assina, só DIEx).
  let envio = registrarEnvio(pedido, { numero: "DIEx 100/2026", assinadoPor: "chefe", dataEnvio: "2026-12-01", prazo: "2026-12-08", acao: "DILIGENCIA" });
  assert.equal(envio.rotulo, "Pedido original");
  pedido = { ...pedido, numeroDiexHistorico: envio.historico, reiteracoesLista: envio.lista };
  assert.equal(contarReiteracoes(pedido), 0);

  // 1ª reiteração aberta (devolução) → ainda sem documento.
  let aberta = abrirReiteracao(pedido, "2026-12-09T10:00:00Z");
  assert.equal(aberta.aberta, true);
  pedido = { ...pedido, reiteracoes: aberta.total, reiteracoesLista: aberta.lista };
  assert.equal(reiteracaoPendente(pedido).ordem, 1);
  assert.equal(ultimoEnvioHistorico(pedido).numero, "DIEx 100/2026");
  assert.equal(ultimoEnvioHistorico(pedido).prazo, "2026-12-08");

  // Comandante assina DIEx + Ofício → UMA linha combinada, vinculada à 1ª reiteração.
  const combinado = "DIEx nº TESTE-REIT-1/2026 e Ofício nº TESTE-REIT-OF-1/2026";
  envio = registrarEnvio(pedido, { numero: combinado, diex: "TESTE-REIT-1/2026", oficio: "TESTE-REIT-OF-1/2026", assinadoPor: "cmt", dataEnvio: "2026-12-10", prazo: "2026-12-14", acao: "DILIGENCIA" });
  assert.equal(envio.rotulo, "1ª reiteração");
  assert.equal(envio.ordem, 1);
  pedido = { ...pedido, numeroDiexHistorico: envio.historico, reiteracoesLista: envio.lista };
  assert.equal(reiteracaoPendente(pedido), null);
  assert.equal(ultimaReiteracaoEnviada(pedido).numero, combinado);
  assert.equal(ultimaReiteracaoEnviada(pedido).prazo, "2026-12-14");
  assert.equal(dataCurta(ultimaReiteracaoEnviada(pedido).prazo), "14/12");

  // 2ª reiteração.
  aberta = abrirReiteracao(pedido, "2026-12-15T10:00:00Z");
  pedido = { ...pedido, reiteracoes: aberta.total, reiteracoesLista: aberta.lista };
  assert.equal(reiteracaoPendente(pedido).ordem, 2);
  envio = registrarEnvio(pedido, { numero: "DIEx nº R2/2026", assinadoPor: "chefe", dataEnvio: "2026-12-16", prazo: "2026-12-22", acao: "DILIGENCIA" });
  pedido = { ...pedido, numeroDiexHistorico: envio.historico, reiteracoesLista: envio.lista };

  assert.equal(contarReiteracoes(pedido), 2, "contador = tamanho da lista");
  assert.equal(pedido.numeroDiexHistorico.length, 3, "sem linhas duplicadas (N4)");
  assert.deepEqual(
    pedido.numeroDiexHistorico.map((h) => h.rotulo),
    ["Pedido original", "1ª reiteração", "2ª reiteração"],
  );
  assert.ok(!pedido.numeroDiexHistorico.some((h) => h.numero === "TESTE-REIT-1/2026"), "documentos não aparecem soltos");
});

test("Reiterações: devolução automática + marcação do assessor não contam duas vezes", () => {
  const robo = abrirReiteracao({}, "2026-12-09T10:00:00Z");
  const pedido = { reiteracoes: robo.total, reiteracoesLista: robo.lista };
  const assessor = abrirReiteracao(pedido, "2026-12-09T11:00:00Z");
  assert.equal(assessor.aberta, false);
  assert.equal(assessor.total, 1);
  assert.equal(assessor.lista.length, 1);
});

test("Reiterações: processo antigo (só contador) mantém o total e a nova reiteração é a 3ª", () => {
  const legado = { reiteracoes: 2, numeroDiexHistorico: ["DIEx a", "DIEx b", "DIEx c"] };
  assert.equal(contarReiteracoes(legado), 2);
  assert.equal(listaReiteracoes(legado).length, 0);
  const aberta = abrirReiteracao(legado, "2026-12-20T00:00:00Z");
  assert.equal(aberta.total, 3);
  assert.equal(aberta.lista[0].ordem, 3);
});

test("Resposta definitiva recebe etiqueta própria e não vira reiteração", () => {
  const aberta = abrirReiteracao({}, "2026-12-09T10:00:00Z");
  const pedido = { reiteracoes: 1, reiteracoesLista: aberta.lista };
  const r = registrarEnvio(pedido, { numero: "Ofício 7/2026", dataEnvio: "2026-12-11", acao: "DEFESA" });
  assert.equal(r.rotulo, "Resposta definitiva");
  assert.equal(r.ordem, null);
});

test("Envio com número repetido não duplica a linha do histórico", () => {
  const primeiro = registrarEnvio({}, { numero: "DIEx 1/2026", dataEnvio: "2026-12-01", acao: "DILIGENCIA" });
  const segundo = registrarEnvio({ numeroDiexHistorico: primeiro.historico }, { numero: "DIEx 1/2026", dataEnvio: "2026-12-02", acao: "DILIGENCIA" });
  assert.equal(segundo.historico.length, 1);
});

// ---------------------------------------------------------------- Ordem da equipe
test("Equipe: chefias primeiro (Chefe Geral, depois chefes de setor), depois assessores DU e PA", () => {
  const lista = [
    { nomeGuerra: "Ana", setor: "PA", isChefe: false },
    { nomeGuerra: "Zeca", setor: "DU", isChefe: false },
    { nomeGuerra: "Marlon", setor: "PA", isChefe: true },
    { nomeGuerra: "Bia", setor: "DU", isChefe: false },
    { nomeGuerra: "Waszak", setor: "Chefe AsseApAssJur", isChefe: true },
    { nomeGuerra: "Miguel", setor: "Chefe AsseApAssJur", cargo: "Admin Universal" },
    { nomeGuerra: "Carlos", setor: "DU", isChefe: "Sim" },
  ];
  assert.deepEqual(
    ordenarEquipe(lista).map((u) => u.nomeGuerra),
    ["Miguel", "Waszak", "Carlos", "Marlon", "Bia", "Zeca", "Ana"],
  );
  assert.deepEqual(
    ordenarEquipe(lista).map((u) => grupoEquipe(u).rotulo),
    ["Chefias", "Chefias", "Chefias", "Chefias", "Assessores DU", "Assessores DU", "Assessores PA"],
  );
  assert.equal(grupoEquipe({ setor: "" }).rotulo, "Outros");
  assert.equal(lista[0].nomeGuerra, "Ana", "não altera a lista original");
});

// ---------------------------------------------------------------- Referência gerada (DU/PA)
test("Referência: formato Ref. AAAA.DD.MM.NNNN (3/dez/2026 → Ref. 2026.03.12.0007)", () => {
  const data = new Date(2026, 11, 3);
  assert.equal(prefixoReferenciaDoDia(data), "Ref. 2026.03.12.");
  assert.equal(montarReferencia(7, data), "Ref. 2026.03.12.0007");
  assert.equal(montarReferencia(6509, data), "Ref. 2026.03.12.6509");
  assert.equal(montarReferencia(9999, new Date(2026, 0, 31)), "Ref. 2026.31.01.9999");
  assert.equal(ehReferenciaGerada("Ref. 2026.03.12.0007"), true);
  assert.equal(ehReferenciaGerada("Ref. 2026.03.12. 6509"), true, "formato antigo (com espaço) continua reconhecido");
  assert.equal(ehReferenciaGerada("Portaria Nr 12/2026"), false);
  assert.equal(ehReferenciaGerada("Ref. 2026.03.12.7"), false);
});

test("Referência: gerarReferenciaDisponivel pula as já existentes e desiste ao esgotar", async () => {
  const data = new Date(2026, 11, 3);
  const ocupadas = new Set(["Ref. 2026.03.12.0001", "Ref. 2026.03.12.0002"]);
  const sorteios = [1, 2, 3];
  const ref = await gerarReferenciaDisponivel(async (r) => ocupadas.has(r), { data, sortear: () => sorteios.shift() });
  assert.equal(ref, "Ref. 2026.03.12.0003");
  const nenhuma = await gerarReferenciaDisponivel(async () => true, { data, sortear: () => 1, tentativas: 3 });
  assert.equal(nenhuma, null);
});

test("Referência: o sorteio padrão fica em 0001–9999", async () => {
  for (let i = 0; i < 200; i++) {
    const ref = await gerarReferenciaDisponivel(async () => false);
    assert.match(ref, /^Ref\. \d{4}\.\d{2}\.\d{2}\.(?!0000)\d{4}$/);
  }
});

// ---------------------------------------------------------------- Etiquetas manuais (card 1038397)
test("Etiquetas manuais reconstroem a lista de reiterações (processo antigo)", () => {
  const pedido = { reiteracoes: 2 }; // só contador legado
  const lista = reconstruirReiteracoes(pedido, [
    { numero: "Diex 3018", dataEnvio: "2026-07-06", rotulo: "Pedido original" },
    { numero: "Ofício 1062", dataEnvio: "2026-08-11" },
    { numero: "Diex 5202", dataEnvio: "2026-11-23", rotulo: "1ª reiteração" },
    { numero: "Diex 5372", dataEnvio: "2026-12-03", prazo: "2026-12-07", rotulo: "2ª reiteração" },
  ]);
  assert.deepEqual(lista.map((r) => [r.ordem, r.numero]), [[1, "Diex 5202"], [2, "Diex 5372"]]);
  assert.equal(ultimaReiteracaoEnviada({ reiteracoesLista: lista }).prazo, "2026-12-07");
  assert.equal(contarReiteracoes({ ...pedido, reiteracoesLista: lista }), 2);
});

test("Etiquetas manuais preservam signatário e reiteração aberta sem documento", () => {
  const pedido = { reiteracoesLista: [{ ordem: 1, numero: "A", assinadoPor: "cmt" }, { ordem: 2, iniciadaEm: "x" }] };
  const lista = reconstruirReiteracoes(pedido, [{ numero: "A", dataEnvio: "2026-12-01", rotulo: "1ª reiteração" }]);
  assert.equal(lista[0].assinadoPor, "cmt");
  assert.equal(lista[1].ordem, 2);
  assert.equal(lista[1].numero, undefined);
});

// ---------------------------------------------------------------- Revisão (achados 2, 6, 7, 8, 10)
test("Revisão #2: Resposta Definitiva com reiteração pendente descarta a pendente e corrige o total", () => {
  const aberta = abrirReiteracao({ numeroDiexHistorico: ["DIEx 1/2026"] }, "2026-12-05T00:00:00Z");
  const pedido = { numeroDiexHistorico: ["DIEx 1/2026"], reiteracoes: aberta.total, reiteracoesLista: aberta.lista };
  const r = registrarEnvio(pedido, { numero: "Ofício 7/2026", dataEnvio: "2026-12-11", acao: "DEFESA" });
  assert.equal(r.lista.length, 0, "a pendente não fica presa");
  assert.equal(r.total, 0, "contador não infla");
  assert.equal(reiteracaoPendente({ ...pedido, reiteracoesLista: r.lista }), null);
  assert.equal(r.rotulo, "Resposta definitiva");
});

test("Revisão #2: finalizar sem documento também descarta a reiteração aberta", () => {
  const aberta = abrirReiteracao({}, "2026-12-05T00:00:00Z");
  const d = descartarReiteracaoPendente({ reiteracoes: aberta.total, reiteracoesLista: aberta.lista });
  assert.deepEqual([d.lista.length, d.total, d.descartada], [0, 0, true]);
  const nada = descartarReiteracaoPendente({ reiteracoes: 2 });
  assert.deepEqual([nada.total, nada.descartada], [2, false], "sem pendente nada muda");
});

test("Revisão #6: Resposta Definitiva não herda o prazo residual de uma diligência anterior", () => {
  const r = registrarEnvio({}, { numero: "Ofício 7/2026", dataEnvio: "2026-12-11", prazo: "2026-12-20", acao: "DEFESA" });
  assert.equal(r.historico[0].prazo, undefined);
});

test("Revisão #7: número repetido numa reiteração ainda gera a linha correspondente", () => {
  const base = { numeroDiexHistorico: [{ numero: "DIEx 1/2026", dataEnvio: "2026-12-01" }] };
  const aberta = abrirReiteracao(base, "2026-12-05T00:00:00Z");
  const r = registrarEnvio({ ...base, reiteracoes: 1, reiteracoesLista: aberta.lista }, { numero: "DIEx 1/2026", dataEnvio: "2026-12-07", prazo: "2026-12-14", acao: "DILIGENCIA" });
  assert.equal(r.historico.length, 2);
  assert.equal(r.historico[1].rotulo, "1ª reiteração");
  assert.equal(numeroJaEnviado(base, " diex 1/2026 "), true);
  assert.equal(numeroJaEnviado(base, "DIEx 2/2026"), false);
});

test("Revisão #8: dataCurta usa o parser de data civil (ISO com hora, inválida, vazia)", () => {
  assert.equal(dataCurta("2026-12-14"), "14/12");
  assert.equal(dataCurta("2026-12-14T10:30:00.000Z".slice(0, 10)), "14/12");
  assert.equal(dataCurta("lixo"), "");
  assert.equal(dataCurta(""), "");
  assert.equal(dataCurta(undefined), "");
});

test("Revisão #10: setter único do prazo fatal DU (fatal + espelhos + interno)", () => {
  assert.deepEqual(montarPatchPrazoFatalDU("2026-12-18", "2026-11-01"), {
    prazoFatalDU: "2026-12-18", prazoFatal: "2026-12-18", finalPrazo: "2026-12-18", prazoInternoDU: "2026-12-16",
  });
  assert.deepEqual(montarPatchPrazoFatalDU("", "2026-11-01"), {
    prazoFatalDU: null, prazoFatal: null, finalPrazo: null, prazoInternoDU: null,
  });
});

// ---------------------------------------------------------------- Teste DU 04/12/2026, item 2.1
test("2.1: sem Prazo Fatal, a data do fluxo não é rotulada como Prazo Interno", () => {
  // Caso do relato: processo sem prazoFatal, com pedidoSubsidios.prazoResposta
  // = 2026-12-11, e processo.prazo herdando esse mesmo valor via fallback.
  assert.equal(
    prazoInternoEhDoFluxo(
      { prazoFatal: undefined, prazo: "2026-12-11" },
      { dataPrazo: "2026-12-11", prazoResposta: "2026-12-11" },
    ),
    true,
  );
  // Com Prazo Fatal, o prazo interno é calculado de outra forma e não deve
  // ser confundido com a data do fluxo, mesmo que coincidam.
  assert.equal(
    prazoInternoEhDoFluxo(
      { prazoFatal: "2026-12-18", prazo: "2026-12-11" },
      { dataPrazo: "2026-12-11", prazoResposta: "2026-12-11" },
    ),
    false,
  );
  // Prazo Interno genuinamente diferente da data do fluxo: é mesmo "Interno".
  assert.equal(
    prazoInternoEhDoFluxo(
      { prazoFatal: undefined, prazo: "2026-12-05" },
      { dataPrazo: "2026-12-11", prazoResposta: "2026-12-11" },
    ),
    false,
  );
  // Sem nenhum prazo, nada a rotular.
  assert.equal(prazoInternoEhDoFluxo({ prazoFatal: undefined, prazo: undefined }, null), false);
});

// ---------------------------------------------------------------- Teste DU 04/12/2026, item 1.3
test("1.3: assessor arquivado só mantém coluna com itens finalizados some; item ativo ainda aparece", () => {
  const opcoes = {
    nomesFixos: new Set(["MESA DO CHEFE", "📥 Aguardando Distribuicao"]),
    nomesAssessores: new Set(["Ten Ativo"]),
    nomesArquivados: new Set(["Ten TesteClaude"]),
  };
  // Arquivado só com finalizados: a coluna some do Painel.
  assert.equal(
    colunaPainelVisivel("Ten TesteClaude", { itensAtivos: 0, itensPortariaAssinada: 0, itensAtrasados: 0, itensConcluidos: 2 }, opcoes),
    false,
  );
  // Arquivado com item ainda ativo (não deveria, mas por segurança continua visível).
  assert.equal(
    colunaPainelVisivel("Ten TesteClaude", { itensAtivos: 1, itensPortariaAssinada: 0, itensAtrasados: 0, itensConcluidos: 0 }, opcoes),
    true,
  );
  // Assessor ativo sempre aparece, mesmo sem nenhum processo ainda.
  assert.equal(
    colunaPainelVisivel("Ten Ativo", { itensAtivos: 0, itensPortariaAssinada: 0, itensAtrasados: 0, itensConcluidos: 0 }, opcoes),
    true,
  );
  // Coluna fixa sempre aparece.
  assert.equal(
    colunaPainelVisivel("MESA DO CHEFE", { itensAtivos: 0, itensPortariaAssinada: 0, itensAtrasados: 0, itensConcluidos: 0 }, opcoes),
    true,
  );
  // Nome desconhecido (nem fixo, nem assessor, nem arquivado) só aparece com item.
  assert.equal(
    colunaPainelVisivel("Nome Qualquer", { itensAtivos: 0, itensPortariaAssinada: 0, itensAtrasados: 0, itensConcluidos: 1 }, opcoes),
    true,
  );
  assert.equal(
    colunaPainelVisivel("Nome Qualquer", { itensAtivos: 0, itensPortariaAssinada: 0, itensAtrasados: 0, itensConcluidos: 0 }, opcoes),
    false,
  );
});

// ---------------------------------------------------------------- Chat (item 3)
test("Chat: mensagem de assinatura de reiteração e de pedido comum", () => {
  assert.equal(
    descricaoAssinatura({
      numero: "DIEx nº TESTE-REIT-1/2026 e Ofício nº TESTE-REIT-OF-1/2026",
      autoridade: "Comandante",
      ordemReiteracao: 1,
      prazoISO: "2026-12-14",
    }),
    "1ª reiteração assinada por Comandante: DIEx nº TESTE-REIT-1/2026 e Ofício nº TESTE-REIT-OF-1/2026. Prazo até 14/12/2026.",
  );
  assert.equal(
    descricaoAssinatura({ numero: "DIEx nº 5/2026", autoridade: "CHEM", prazoISO: "2026-12-14" }),
    "Documento DIEx nº 5/2026 assinado por CHEM. Prazo até 14/12/2026.",
  );
  assert.equal(
    descricaoAssinatura({ numero: "DIEx nº 5/2026", autoridade: "CHEM" }),
    "Documento DIEx nº 5/2026 assinado por CHEM. Sem prazo.",
  );
});
