/**
 * Apaga o processo de teste deixado pelo roteiro DU de 04/12/2026:
 *   9999999-99.2026.4.01.3200 (parte TESTE CLAUDE 03, Reforma, origem SAPIENS, finalizado).
 *
 * Por padrão só MOSTRA o que seria apagado (dry-run). Passe --confirm para apagar de fato.
 *
 * Como usar:
 *   1. Gere uma service account key: Firebase Console > Configurações do
 *      projeto > Contas de serviço > Gerar nova chave privada (arquivo .json).
 *   2. Rode (ajustando o caminho da chave):
 *
 *      cd functions
 *      GOOGLE_APPLICATION_CREDENTIALS="C:/caminho/para/serviceAccountKey.json" \
 *        node "C:/Users/Luiz/AppData/Local/Temp/claude/s/430994823680/scratchpad/apagar-processo-teste.js"
 *
 *      (no PowerShell: $env:GOOGLE_APPLICATION_CREDENTIALS="C:\caminho\..."; node "...")
 *
 *   3. Confira a saída do dry-run. Se for o processo certo, rode de novo com --confirm:
 *
 *      node "...\apagar-processo-teste.js" --confirm
 *
 * Roda a partir de functions/ porque é onde o firebase-admin já está
 * instalado (functions/node_modules) — rodar de outro diretório vai falhar
 * o require() abaixo a menos que você instale firebase-admin lá também.
 */

const admin = require("firebase-admin");

const NUMERO_PROCESSO = "9999999-99.2026.4.01.3200";
const CONFIRMAR = process.argv.includes("--confirm");

admin.initializeApp();
const db = admin.firestore();

async function main() {
  const processosRef = db.collection("processos");

  // O número pode estar em `numeroProcesso` (campo canônico) ou no legado `numero`.
  const [porNumeroProcesso, porNumero] = await Promise.all([
    processosRef.where("numeroProcesso", "==", NUMERO_PROCESSO).get(),
    processosRef.where("numero", "==", NUMERO_PROCESSO).get(),
  ]);

  const encontrados = new Map();
  [...porNumeroProcesso.docs, ...porNumero.docs].forEach((doc) => encontrados.set(doc.id, doc));

  if (encontrados.size === 0) {
    console.log(`Nenhum processo encontrado com número ${NUMERO_PROCESSO}.`);
    return;
  }

  console.log(`Encontrado(s) ${encontrados.size} documento(s) com número ${NUMERO_PROCESSO}:\n`);
  for (const doc of encontrados.values()) {
    const d = doc.data();
    console.log(`- id: ${doc.id}`);
    console.log(`  parte: ${d.parte || d.cliente}`);
    console.log(`  responsavel: "${d.responsavel || ""}" (vazio = órfão)`);
    console.log(`  status: ${d.status} | finalizado: ${d.finalizado}`);
    console.log(`  setor: ${d.setor} | tipoAcao/assunto: ${d.assunto || d.tipoAcao}`);
    console.log("");
  }

  if (!CONFIRMAR) {
    console.log("Dry-run: nada foi apagado. Rode de novo com --confirm para apagar os documentos acima.");
    return;
  }

  // Exclusão atômica (igual ao `remover()` do app): processo + distribuições ligadas a ele.
  const batch = db.batch();
  for (const doc of encontrados.values()) {
    const distribSnap = await db.collection("distribuicoes").where("processoId", "==", doc.id).get();
    distribSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc.ref);
  }
  await batch.commit();
  console.log(`Apagado(s) ${encontrados.size} documento(s) (e suas distribuições, se houver).`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Erro:", err);
    process.exit(1);
  });
