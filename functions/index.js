const admin = require("firebase-admin");
// A partir do firebase-functions v6, o pacote raiz passou a exportar a API
// v2 por padrão; `.region().https.onRequest(...)` (estilo 1ª geração usado
// aqui) precisa vir explicitamente do subpath /v1.
const functions = require("firebase-functions/v1");

admin.initializeApp();

const db = admin.firestore();
const auth = admin.auth();

const ADMIN_EMAILS = new Set(["miguelss3@yahoo.com.br"]);

// Eventos de segurança em formato estruturado (campo `securityEvent`), para
// filtrar no Cloud Logging e alimentar alertas. Nunca registra senha, token
// ou o corpo da requisição — só quem fez, de onde e o que tentou.
function logSeguranca(evento, req, detalhes = {}, severidade = "WARNING") {
  const encaminhado = String((req.headers && req.headers["x-forwarded-for"]) || "").split(",")[0].trim();
  const entrada = {
    securityEvent: evento,
    ip: encaminhado || req.ip || null,
    origin: (req.headers && req.headers.origin) || null,
    ...detalhes,
  };
  if (severidade === "INFO") functions.logger.info(`SECURITY_EVENT ${evento}`, entrada);
  else functions.logger.warn(`SECURITY_EVENT ${evento}`, entrada);
}

const ALLOWED_ORIGINS = new Set([
  "https://assjur-flow-12rm.web.app",
  "https://assjur-flow-12rm.firebaseapp.com",
  "https://assjurflow.app.br",
  "http://localhost:5173",
]);

function setCorsHeaders(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.has(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
  }
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Vary", "Origin");
}

// V4.0 — Criar/excluir contas era exclusivo do Admin Universal, pra evitar
// que uma conta de chefe comprometida se auto-promovesse. V4.8 — o Chefe
// Geral da AssJur (cargo permanente, setor == "Chefe AsseApAssJur") também
// pode criar/excluir contas agora, EXCETO a do próprio Admin Universal —
// essa proteção específica fica em deleteUserAccount, verificando o e-mail
// ALVO contra ADMIN_EMAILS antes de deletar.
function profileIndicatesAdmin(profile, email) {
  if (email && ADMIN_EMAILS.has(String(email).trim().toLowerCase())) {
    return true;
  }
  const setorNormalizado = String((profile && profile.setor) || "").trim().toUpperCase();
  return setorNormalizado === "CHEFE ASSEAPASSJUR";
}

async function loadCallerProfile(uid, email) {
  if (!uid) return null;

  const directDoc = await db.collection("usuarios").doc(uid).get();
  if (directDoc.exists) {
    return directDoc.data() || null;
  }

  const byUid = await db.collection("usuarios").where("uid", "==", uid).limit(1).get();
  if (!byUid.empty) {
    return byUid.docs[0].data() || null;
  }

  if (email) {
    const byEmail = await db.collection("usuarios").where("email", "==", email).limit(1).get();
    if (!byEmail.empty) {
      return byEmail.docs[0].data() || null;
    }
  }

  return null;
}

async function resolveTargetUser(data) {
  const uid = String(data && data.uid ? data.uid : "").trim();
  const email = String(data && data.email ? data.email : "").trim().toLowerCase();

  if (uid) {
    try {
      return { uid, userRecord: await auth.getUser(uid) };
    } catch (e) {
      const code = String(e && e.code ? e.code : "");
      const uidInvalidoOuAusente = code === "auth/user-not-found" || code === "auth/invalid-uid";

      // Compatibilidade com cadastros legados: alguns documentos usam ID diferente do UID do Auth.
      // Se o UID informado não existir no Authentication, tenta localizar pelo e-mail.
      if (uidInvalidoOuAusente && email) {
        try {
          const userRecord = await auth.getUserByEmail(email);
          return { uid: userRecord.uid, userRecord };
        } catch (emailErr) {
          const emailCode = String(emailErr && emailErr.code ? emailErr.code : "");
          if (emailCode === "auth/user-not-found") {
            throw new Error("user-not-found");
          }
          throw emailErr;
        }
      }

      if (uidInvalidoOuAusente) {
        throw new Error("user-not-found");
      }

      throw e;
    }
  }

  if (email) {
    try {
      const userRecord = await auth.getUserByEmail(email);
      return { uid: userRecord.uid, userRecord };
    } catch (e) {
      const code = String(e && e.code ? e.code : "");
      if (code === "auth/user-not-found") {
        throw new Error("user-not-found");
      }
      throw e;
    }
  }

  throw new Error("invalid-argument: UID ou email do usuário são obrigatórios.");
}

exports.deleteUserAccount = functions.region("us-central1").https.onRequest(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "method-not-allowed" });
    return;
  }

  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      logSeguranca("TOKEN_AUSENTE", req, { funcao: "deleteUserAccount" });
      res.status(401).json({ error: "unauthenticated", message: "Usuário não autenticado." });
      return;
    }

    let decodedToken;
    try {
      decodedToken = await auth.verifyIdToken(token);
    } catch (e) {
      console.error("verifyIdToken failed:", e.message);
      logSeguranca("TOKEN_INVALIDO", req, { funcao: "deleteUserAccount" });
      res.status(401).json({ error: "unauthenticated", message: "Token inválido." });
      return;
    }

    const callerUid = decodedToken.uid;
    const callerEmail = String(decodedToken.email || "").trim().toLowerCase();

    let callerProfile = null;
    try {
      callerProfile = await loadCallerProfile(callerUid, callerEmail);
    } catch (e) {
      console.error("loadCallerProfile failed:", e.message);
    }

    if (!profileIndicatesAdmin(callerProfile, callerEmail)) {
      console.log("permission-denied for:", callerEmail, "profile:", JSON.stringify(callerProfile));
      logSeguranca("ACESSO_NEGADO", req, { funcao: "deleteUserAccount", callerUid, callerEmail });
      res.status(403).json({ error: "permission-denied", message: "Somente perfis administrativos podem excluir usuários." });
      return;
    }

    // Suporte a body como Buffer (caso Content-Type não seja detectado)
    let data = req.body || {};
    if (Buffer.isBuffer(data)) {
      try { data = JSON.parse(data.toString()); } catch { data = {}; }
    }
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch { data = {}; }
    }

    let uid, userRecord;
    try {
      ({ uid, userRecord } = await resolveTargetUser(data));
    } catch (e) {
      console.error("resolveTargetUser failed:", e.message, "data:", JSON.stringify(data));
      if (String(e.message || "") === "user-not-found") {
        res.status(404).json({ error: "user-not-found", message: "Usuário não encontrado no Firebase Authentication." });
        return;
      }
      res.status(400).json({ error: "invalid-argument", message: e.message || "UID ou email inválidos." });
      return;
    }

    if (uid === callerUid) {
      res.status(400).json({ error: "failed-precondition", message: "Autoexclusão não é permitida." });
      return;
    }

    // V4.8 — A conta do Admin Universal é protegida: só ele mesmo pode
    // removê-la (nunca acontece na prática, já que `uid === callerUid`
    // acima bloquearia, mas cobre o e-mail também, por segurança).
    const emailAlvoCheck = String(userRecord.email || (data && data.email) || "").trim().toLowerCase();
    if (ADMIN_EMAILS.has(emailAlvoCheck) && !ADMIN_EMAILS.has(callerEmail)) {
      logSeguranca("CONTA_PROTEGIDA_TENTATIVA", req, { funcao: "deleteUserAccount", callerUid, callerEmail });
      res.status(403).json({ error: "permission-denied", message: "Esta conta é protegida e só pode ser removida pelo próprio Admin Universal." });
      return;
    }

    try {
      await auth.deleteUser(uid);
    } catch (e) {
      const code = String(e && e.code ? e.code : "");
      console.error("auth.deleteUser failed:", code, e.message);
      if (code === "auth/user-not-found") {
        res.status(404).json({ error: "user-not-found", message: "Usuário não encontrado no Authentication (pode já ter sido removido)." });
        return;
      }
      res.status(500).json({ error: "internal", message: "Erro ao deletar usuário do Authentication: " + e.message });
      return;
    }

    // Limpeza do Firestore — erros aqui não revertem a exclusão do Auth.
    try {
      const agoraISO = new Date().toISOString();
      const batch = db.batch();

      const perfilCanonicoRef = db.collection("usuarios").doc(uid);
      batch.set(perfilCanonicoRef, {
        ativo: false,
        authRemovido: true,
        authRemovidoEm: agoraISO,
        authRemovidoPorUid: callerUid,
        authRemovidoPorEmail: callerEmail,
        uid,
        email: String(userRecord.email || (data && data.email) || "").trim().toLowerCase() || null,
      }, { merge: true });

      const docsPorUid = await db.collection("usuarios").where("uid", "==", uid).get();
      docsPorUid.docs.forEach((docSnap) => {
        batch.set(docSnap.ref, {
          ativo: false,
          authRemovido: true,
          authRemovidoEm: agoraISO,
          authRemovidoPorUid: callerUid,
          authRemovidoPorEmail: callerEmail,
        }, { merge: true });
      });

      const emailAlvo = String(userRecord.email || (data && data.email) || "").trim().toLowerCase();
      if (emailAlvo) {
        const docsPorEmail = await db.collection("usuarios").where("email", "==", emailAlvo).get();
        docsPorEmail.docs.forEach((docSnap) => {
          batch.set(docSnap.ref, {
            ativo: false,
            authRemovido: true,
            authRemovidoEm: agoraISO,
            authRemovidoPorUid: callerUid,
            authRemovidoPorEmail: callerEmail,
          }, { merge: true });
        });
      }

      await batch.commit();
    } catch (firestoreErr) {
      console.error("Firestore cleanup error (auth já removido):", firestoreErr.message);
    }

    logSeguranca("USUARIO_EXCLUIDO", req, { funcao: "deleteUserAccount", callerUid, callerEmail, alvoUid: uid }, "INFO");
    res.json({ ok: true, uid });

  } catch (e) {
    console.error("deleteUserAccount unhandled error:", e.message, e.stack);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal", message: e.message || "Erro interno." });
    }
  }
});

// V4.9 — Redefinir senha de um integrante. O Firebase Auth nunca guarda nem
// expõe a senha em texto puro (é hash irreversível) — não existe "mostrar a
// senha salva" em NENHUM sistema de autenticação feito corretamente. O que
// dá pra oferecer, e é o que resolve o problema real (repassar/alterar
// acesso), é REDEFINIR para uma senha nova escolhida aqui. Mesma regra de
// acesso das outras rotas administrativas: Admin Universal ou Chefe Geral
// da AssJur, nunca na conta protegida do próprio Admin Universal.
exports.resetarSenhaUsuario = functions.region("us-central1").https.onRequest(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "method-not-allowed" });
    return;
  }

  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      logSeguranca("TOKEN_AUSENTE", req, { funcao: "resetarSenhaUsuario" });
      res.status(401).json({ error: "unauthenticated", message: "Usuário não autenticado." });
      return;
    }

    let decodedToken;
    try {
      decodedToken = await auth.verifyIdToken(token);
    } catch (e) {
      console.error("verifyIdToken failed:", e.message);
      logSeguranca("TOKEN_INVALIDO", req, { funcao: "resetarSenhaUsuario" });
      res.status(401).json({ error: "unauthenticated", message: "Token inválido." });
      return;
    }

    const callerUid = decodedToken.uid;
    const callerEmail = String(decodedToken.email || "").trim().toLowerCase();

    let callerProfile = null;
    try {
      callerProfile = await loadCallerProfile(callerUid, callerEmail);
    } catch (e) {
      console.error("loadCallerProfile failed:", e.message);
    }

    if (!profileIndicatesAdmin(callerProfile, callerEmail)) {
      console.log("permission-denied for:", callerEmail, "profile:", JSON.stringify(callerProfile));
      logSeguranca("ACESSO_NEGADO", req, { funcao: "resetarSenhaUsuario", callerUid, callerEmail });
      res.status(403).json({ error: "permission-denied", message: "Somente perfis administrativos podem redefinir senhas." });
      return;
    }

    let data = req.body || {};
    if (Buffer.isBuffer(data)) {
      try { data = JSON.parse(data.toString()); } catch { data = {}; }
    }
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch { data = {}; }
    }

    const novaSenha = String(data && data.novaSenha ? data.novaSenha : "");
    if (!novaSenha || novaSenha.length < 6) {
      res.status(400).json({ error: "invalid-argument", message: "A nova senha deve ter no mínimo 6 caracteres." });
      return;
    }

    let uid, userRecord;
    try {
      ({ uid, userRecord } = await resolveTargetUser(data));
    } catch (e) {
      console.error("resolveTargetUser failed:", e.message, "data:", JSON.stringify(data));
      if (String(e.message || "") === "user-not-found") {
        res.status(404).json({ error: "user-not-found", message: "Usuário não encontrado no Firebase Authentication." });
        return;
      }
      res.status(400).json({ error: "invalid-argument", message: e.message || "UID ou email inválidos." });
      return;
    }

    // Conta protegida do Admin Universal: só ele mesmo redefine a própria senha.
    const emailAlvoCheck = String(userRecord.email || (data && data.email) || "").trim().toLowerCase();
    if (ADMIN_EMAILS.has(emailAlvoCheck) && !ADMIN_EMAILS.has(callerEmail)) {
      logSeguranca("CONTA_PROTEGIDA_TENTATIVA", req, { funcao: "resetarSenhaUsuario", callerUid, callerEmail });
      res.status(403).json({ error: "permission-denied", message: "Esta conta é protegida — só o próprio Admin Universal pode redefinir a senha dela." });
      return;
    }

    try {
      await auth.updateUser(uid, { password: novaSenha });
    } catch (e) {
      const code = String(e && e.code ? e.code : "");
      console.error("auth.updateUser (senha) failed:", code, e.message);
      if (code === "auth/invalid-password") {
        res.status(400).json({ error: "invalid-password", message: "Senha inválida (mínimo 6 caracteres)." });
        return;
      }
      res.status(500).json({ error: "internal", message: "Erro ao redefinir a senha: " + e.message });
      return;
    }

    logSeguranca("SENHA_REDEFINIDA", req, { funcao: "resetarSenhaUsuario", callerUid, callerEmail, alvoUid: uid }, "INFO");
    res.json({ ok: true, uid });
  } catch (e) {
    console.error("resetarSenhaUsuario unhandled error:", e.message, e.stack);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal", message: e.message || "Erro interno." });
    }
  }
});

exports.criarUsuarioAdmin = functions.region("us-central1").https.onRequest(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "method-not-allowed" });
    return;
  }

  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!token) {
      logSeguranca("TOKEN_AUSENTE", req, { funcao: "criarUsuarioAdmin" });
      res.status(401).json({ error: "unauthenticated", message: "Usuário não autenticado." });
      return;
    }

    let decodedToken;
    try {
      decodedToken = await auth.verifyIdToken(token);
    } catch (e) {
      console.error("verifyIdToken failed:", e.message);
      logSeguranca("TOKEN_INVALIDO", req, { funcao: "criarUsuarioAdmin" });
      res.status(401).json({ error: "unauthenticated", message: "Token inválido." });
      return;
    }

    const callerUid = decodedToken.uid;
    const callerEmail = String(decodedToken.email || "").trim().toLowerCase();

    let callerProfile = null;
    try {
      callerProfile = await loadCallerProfile(callerUid, callerEmail);
    } catch (e) {
      console.error("loadCallerProfile failed:", e.message);
    }

    if (!profileIndicatesAdmin(callerProfile, callerEmail)) {
      console.log("permission-denied for:", callerEmail, "profile:", JSON.stringify(callerProfile));
      logSeguranca("ACESSO_NEGADO", req, { funcao: "criarUsuarioAdmin", callerUid, callerEmail });
      res.status(403).json({ error: "permission-denied", message: "Somente perfis administrativos podem criar usuários." });
      return;
    }

    let data = req.body || {};
    if (Buffer.isBuffer(data)) {
      try { data = JSON.parse(data.toString()); } catch { data = {}; }
    }
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch { data = {}; }
    }

    const email = String(data && data.email ? data.email : "").trim().toLowerCase();
    const senha = String(data && data.senha ? data.senha : "");
    const nomeExibicao = String(data && data.nomeExibicao ? data.nomeExibicao : "").trim();

    if (!email || !senha) {
      res.status(400).json({ error: "invalid-argument", message: "email e senha são obrigatórios." });
      return;
    }

    if (senha.length < 6) {
      res.status(400).json({ error: "invalid-argument", message: "A senha deve ter no mínimo 6 caracteres." });
      return;
    }

    let userRecord;
    try {
      userRecord = await auth.createUser({
        email,
        password: senha,
        displayName: nomeExibicao || undefined,
      });
    } catch (e) {
      const code = String(e && e.code ? e.code : "");
      console.error("auth.createUser failed:", code, e.message);
      if (code === "auth/email-already-exists") {
        res.status(409).json({ error: "email-already-exists", message: "Este email já está em uso." });
        return;
      }
      if (code === "auth/invalid-email") {
        res.status(400).json({ error: "invalid-email", message: "Email inválido." });
        return;
      }
      if (code === "auth/invalid-password") {
        res.status(400).json({ error: "invalid-password", message: "Senha inválida (mínimo 6 caracteres)." });
        return;
      }
      res.status(500).json({ error: "internal", message: "Erro ao criar usuário no Authentication: " + e.message });
      return;
    }

    logSeguranca("USUARIO_CRIADO", req, { funcao: "criarUsuarioAdmin", callerUid, callerEmail, alvoUid: userRecord.uid }, "INFO");
    res.status(200).json({ ok: true, uid: userRecord.uid });
  } catch (e) {
    console.error("criarUsuarioAdmin unhandled error:", e.message, e.stack);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal", message: e.message || "Erro interno." });
    }
  }
});

// ---------------------------------------------------------------------------
// Arquivamento de integrantes. Em vez de excluir, o perfil fica guardado
// (`arquivado: true`, `ativo: false`) com todo o histórico, a conta de acesso
// é desativada e os processos ativos precisam ter sido transferidos antes.
// Só o Chefe Geral e o dono arquivam/reativam; só o dono mexe em outro Chefe
// Geral. Nenhum dado é apagado.
// ---------------------------------------------------------------------------
function nomeMilitarDoPerfil(perfil) {
  const p = perfil || {};
  const base = p.nomeGuerra || p.nome || (p.email ? String(p.email).split("@")[0] : "") || "Usuário";
  return p.posto ? `${p.posto} ${base}`.trim() : base;
}

function ehPerfilChefeGeral(perfil) {
  return String((perfil && perfil.setor) || "").trim().toUpperCase() === "CHEFE ASSEAPASSJUR";
}

function processoJaEncerrado(p) {
  const status = String(p.status || "").trim().toLowerCase();
  return p.finalizado === true || p.ativo === false || status === "concluido" || status === "concluído";
}

function dataCivilManaus() {
  return new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
}

// Autentica o chamador e confirma que é chefia (dono ou Chefe Geral). Responde
// ao cliente e devolve null quando algo falha.
async function autenticarChefiaParaArquivo(req, res, funcao) {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return null;
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "method-not-allowed" });
    return null;
  }

  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) {
    logSeguranca("TOKEN_AUSENTE", req, { funcao });
    res.status(401).json({ error: "unauthenticated", message: "Usuário não autenticado." });
    return null;
  }

  let decodedToken;
  try {
    decodedToken = await auth.verifyIdToken(token);
  } catch (e) {
    logSeguranca("TOKEN_INVALIDO", req, { funcao });
    res.status(401).json({ error: "unauthenticated", message: "Token inválido." });
    return null;
  }

  const callerUid = decodedToken.uid;
  const callerEmail = String(decodedToken.email || "").trim().toLowerCase();
  let callerProfile = null;
  try {
    callerProfile = await loadCallerProfile(callerUid, callerEmail);
  } catch (e) {
    console.error("loadCallerProfile failed:", e.message);
  }

  const ehDono = ADMIN_EMAILS.has(callerEmail);
  if (!profileIndicatesAdmin(callerProfile, callerEmail) || (callerProfile && callerProfile.arquivado === true)) {
    logSeguranca("ACESSO_NEGADO", req, { funcao, callerUid, callerEmail });
    res.status(403).json({ error: "permission-denied", message: "Somente o Chefe Geral ou o dono do site podem arquivar e reativar integrantes." });
    return null;
  }

  let data = req.body || {};
  if (Buffer.isBuffer(data)) {
    try { data = JSON.parse(data.toString()); } catch { data = {}; }
  }
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { data = {}; }
  }

  return { callerUid, callerEmail, callerProfile, ehDono, data };
}

// Todos os documentos de perfil que apontam para a mesma pessoa (legado:
// ID diferente do UID) para marcar de uma vez.
async function perfisDoUsuario(uid, email) {
  const refs = new Map();
  refs.set(`usuarios/${uid}`, db.collection("usuarios").doc(uid));
  const porUid = await db.collection("usuarios").where("uid", "==", uid).get();
  porUid.docs.forEach((d) => refs.set(d.ref.path, d.ref));
  if (email) {
    const porEmail = await db.collection("usuarios").where("email", "==", email).get();
    porEmail.docs.forEach((d) => refs.set(d.ref.path, d.ref));
  }
  return [...refs.values()];
}

exports.arquivarUsuario = functions.region("us-central1").https.onRequest(async (req, res) => {
  try {
    const ctx = await autenticarChefiaParaArquivo(req, res, "arquivarUsuario");
    if (!ctx) return;
    const { callerUid, callerEmail, callerProfile, ehDono, data } = ctx;

    let uid, userRecord;
    try {
      ({ uid, userRecord } = await resolveTargetUser(data));
    } catch (e) {
      if (String(e.message || "") === "user-not-found") {
        res.status(404).json({ error: "user-not-found", message: "Usuário não encontrado no Firebase Authentication." });
        return;
      }
      res.status(400).json({ error: "invalid-argument", message: e.message || "UID ou email inválidos." });
      return;
    }

    if (uid === callerUid) {
      res.status(400).json({ error: "failed-precondition", message: "Você não pode arquivar a própria conta." });
      return;
    }

    const emailAlvo = String(userRecord.email || data.email || "").trim().toLowerCase();
    if (ADMIN_EMAILS.has(emailAlvo)) {
      logSeguranca("CONTA_PROTEGIDA_TENTATIVA", req, { funcao: "arquivarUsuario", callerUid, callerEmail });
      res.status(403).json({ error: "permission-denied", message: "A conta do dono do site não pode ser arquivada." });
      return;
    }

    const perfilAlvo = await loadCallerProfile(uid, emailAlvo);
    if (!perfilAlvo) {
      res.status(404).json({ error: "profile-not-found", message: "Perfil do integrante não encontrado." });
      return;
    }
    if (ehPerfilChefeGeral(perfilAlvo) && !ehDono) {
      logSeguranca("CONTA_PROTEGIDA_TENTATIVA", req, { funcao: "arquivarUsuario", callerUid, callerEmail, alvoUid: uid });
      res.status(403).json({ error: "permission-denied", message: "Somente o dono do site pode arquivar um Chefe Geral." });
      return;
    }

    // Nenhum processo ativo pode ficar para trás: sem isso ele ficaria preso
    // a uma conta que ninguém mais acessa.
    const nomeMilitar = nomeMilitarDoPerfil(perfilAlvo);
    const doAlvo = await db.collection("processos").where("responsavel", "==", nomeMilitar).get();
    const pendentes = doAlvo.docs.filter((d) => !processoJaEncerrado(d.data()));
    if (pendentes.length > 0) {
      res.status(409).json({
        error: "failed-precondition",
        message: `Ainda há ${pendentes.length} processo(s) ativo(s) com ${nomeMilitar}. Transfira-os antes de arquivar.`,
        pendentes: pendentes.length,
      });
      return;
    }

    const motivo = String(data.motivo || "").trim().slice(0, 300);
    const agoraISO = new Date().toISOString();
    const arquivadoPorNome = nomeMilitarDoPerfil(callerProfile) || callerEmail;

    try {
      await auth.updateUser(uid, { disabled: true });
      await auth.revokeRefreshTokens(uid);
    } catch (e) {
      console.error("auth.updateUser (disabled) failed:", e.code, e.message);
      res.status(500).json({ error: "internal", message: "Erro ao desativar a conta de acesso: " + e.message });
      return;
    }

    const marca = {
      arquivado: true,
      ativo: false,
      arquivadoEm: agoraISO,
      arquivadoPorUid: callerUid,
      arquivadoPorEmail: callerEmail,
      arquivadoPorNome,
      motivoArquivamento: motivo || null,
      nomeNoArquivo: nomeMilitar,
      atualizadoEm: agoraISO,
    };
    const perfis = await perfisDoUsuario(uid, emailAlvo);
    const batch = db.batch();
    perfis.forEach((ref) => batch.set(ref, { ...marca, uid }, { merge: true }));

    // As férias dele deixam de existir: o Robô Vigia devolveria à caixa
    // original, agora arquivada, os processos que ficaram com o substituto.
    const hoje = dataCivilManaus();
    const feriasSnap = await db.collection("feriasMilitares").where("userId", "==", uid).get();
    feriasSnap.docs.forEach((d) => {
      const f = d.data() || {};
      const temPendentes = Array.isArray(f.processosRedistribuidos) && f.processosRedistribuidos.length > 0;
      if (String(f.dataRetorno || "") >= hoje || temPendentes) batch.delete(d.ref);
    });

    await batch.commit();

    logSeguranca("USUARIO_ARQUIVADO", req, { funcao: "arquivarUsuario", callerUid, callerEmail, alvoUid: uid }, "INFO");
    res.json({ ok: true, uid, nome: nomeMilitar });
  } catch (e) {
    console.error("arquivarUsuario unhandled error:", e.message, e.stack);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal", message: e.message || "Erro interno." });
    }
  }
});

exports.reativarUsuario = functions.region("us-central1").https.onRequest(async (req, res) => {
  try {
    const ctx = await autenticarChefiaParaArquivo(req, res, "reativarUsuario");
    if (!ctx) return;
    const { callerUid, callerEmail, ehDono, data } = ctx;

    let uid, userRecord;
    try {
      ({ uid, userRecord } = await resolveTargetUser(data));
    } catch (e) {
      if (String(e.message || "") === "user-not-found") {
        res.status(404).json({ error: "user-not-found", message: "Usuário não encontrado no Firebase Authentication." });
        return;
      }
      res.status(400).json({ error: "invalid-argument", message: e.message || "UID ou email inválidos." });
      return;
    }

    const emailAlvo = String(userRecord.email || data.email || "").trim().toLowerCase();
    const perfilAlvo = await loadCallerProfile(uid, emailAlvo);
    if (!perfilAlvo || perfilAlvo.arquivado !== true) {
      res.status(409).json({ error: "failed-precondition", message: "Este integrante não está arquivado." });
      return;
    }
    if (ehPerfilChefeGeral(perfilAlvo) && !ehDono) {
      res.status(403).json({ error: "permission-denied", message: "Somente o dono do site pode reativar um Chefe Geral." });
      return;
    }

    await auth.updateUser(uid, { disabled: false });

    const agoraISO = new Date().toISOString();
    const perfis = await perfisDoUsuario(uid, emailAlvo);
    const batch = db.batch();
    perfis.forEach((ref) => batch.set(ref, {
      arquivado: false,
      ativo: true,
      reativadoEm: agoraISO,
      reativadoPorUid: callerUid,
      reativadoPorEmail: callerEmail,
      atualizadoEm: agoraISO,
      uid,
    }, { merge: true }));
    await batch.commit();

    logSeguranca("USUARIO_REATIVADO", req, { funcao: "reativarUsuario", callerUid, callerEmail, alvoUid: uid }, "INFO");
    res.json({ ok: true, uid });
  } catch (e) {
    console.error("reativarUsuario unhandled error:", e.message, e.stack);
    if (!res.headersSent) {
      res.status(500).json({ error: "internal", message: e.message || "Erro interno." });
    }
  }
});
