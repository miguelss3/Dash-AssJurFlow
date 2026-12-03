import { useEffect, useState, useCallback } from "react";
import { 
  signInWithEmailAndPassword, 
  signOut, 
  onAuthStateChanged,
  type User as FirebaseUser 
} from "firebase/auth";
import { auth, db } from "@/lib/firebase";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  updateDoc,
  where,
  type DocumentReference,
} from "firebase/firestore";

export interface AuthUser {
  posto: string;
  nome: string;
  role: string;
  secao: string;
  email?: string;
  uid?: string;
  nomeGuerra?: string;
  setor?: string;
  cargo?: string;
  isChefe?: boolean;
  telefone?: string;
  isAdminUniversal?: boolean;
}

const STORAGE_KEY = "assjur:auth";

function toUpperTrim(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function parseBooleanLike(value: unknown): boolean {
  if (value === true) return true;
  const normalized = toUpperTrim(value);
  return normalized === "SIM" || normalized === "TRUE" || normalized === "1";
}

function perfilIndicaChefia(data: {
  isChefe?: unknown;
  role?: unknown;
  cargo?: unknown;
  setor?: unknown;
}): boolean {
  if (parseBooleanLike(data.isChefe)) return true;

  const role = toUpperTrim(data.role);
  const cargo = toUpperTrim(data.cargo);
  const setor = toUpperTrim(data.setor);

  return (
    role.includes("CHEFE")
    || cargo.includes("CHEFE")
    || cargo === "ADMIN UNIVERSAL"
    || setor === "CHEFE ASSEAPASSJUR"
  );
}

function mapAuthUserFromFirestore(data: Record<string, any>, fbUser: FirebaseUser): AuthUser {
  const nomeExtraido = fbUser.email ? fbUser.email.split("@")[0] : "Usuário";
  return {
    posto: data.posto || "",
    nome: data.nome || fbUser.displayName || nomeExtraido,
    role: data.role || "ASSESSOR",
    secao: data.secao || data.setor || "AssJur",
    email: fbUser.email || undefined,
    uid: fbUser.uid,
    nomeGuerra: data.nomeGuerra,
    setor: data.setor,
    cargo: data.cargo,
    isChefe: perfilIndicaChefia(data),
    telefone: data.telefone,
    isAdminUniversal: data.isAdminUniversal === true,
  };
}

// O campo `isAdminUniversal` do perfil é só um ESPELHO gravável (qualquer
// chefe consegue, por qualquer falha de regra ou dado antigo, ficar com ele
// verdadeiro) — nunca pode ser a fonte da verdade de quem é o dono do site.
// A fonte da verdade é o servidor: `logsErro` só pode ser lido pelo Admin
// Universal (ou por quem recebeu o comando DELE), conforme firestore.rules.
// Ler um documento dali e ver se o servidor permite confirma a identidade
// sem expor o e-mail do dono no código do navegador.
//   true  → o servidor confirmou;  false → o servidor negou;
//   null  → não deu para confirmar (rede/offline): mantém o que veio do perfil.
async function confirmarAdminUniversalNoServidor(): Promise<boolean | null> {
  try {
    await getDoc(doc(db, "logsErro", "sonda"));
    return true;
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    return code === "permission-denied" ? false : null;
  }
}

// Alinha o espelho `isAdminUniversal` (no perfil e na sessão) com o que o
// servidor confirmou: promove só quem o servidor confirmou e REBAIXA quem não
// foi confirmado (ex.: um Chefe Geral que ficou com o campo verdadeiro).
async function sincronizarFlagAdminUniversal(
  docRef: DocumentReference,
  dados: Record<string, any>,
): Promise<void> {
  const confirmado = await confirmarAdminUniversalNoServidor();
  if (confirmado === null) return;
  const valorSalvo = dados.isAdminUniversal === true;
  dados.isAdminUniversal = confirmado;
  if (valorSalvo === confirmado) return;
  try {
    await updateDoc(docRef, { isAdminUniversal: confirmado });
  } catch {
    // A regra pode recusar (ex.: perfil comum não grava no próprio doc). Tudo
    // bem: a sessão já usa o valor confirmado pelo servidor.
  }
}

async function carregarPerfilPrivado(fbUser: FirebaseUser): Promise<AuthUser | null> {
  try {
    const docRefDireto = doc(db, "usuarios", fbUser.uid);
    const docDireto = await getDoc(docRefDireto);
    if (docDireto.exists()) {
      const dados = docDireto.data() as Record<string, any>;
      await sincronizarFlagAdminUniversal(docRefDireto, dados);
      return mapAuthUserFromFirestore(dados, fbUser);
    }

    const usuariosRef = collection(db, "usuarios");
    const qUid = query(usuariosRef, where("uid", "==", fbUser.uid));
    const snapshotUid = await getDocs(qUid);
    if (!snapshotUid.empty) {
      const docSnap = snapshotUid.docs[0];
      const dados = docSnap.data() as Record<string, any>;
      await sincronizarFlagAdminUniversal(docSnap.ref, dados);
      return mapAuthUserFromFirestore(dados, fbUser);
    }

    if (fbUser.email) {
      const qEmail = query(usuariosRef, where("email", "==", fbUser.email));
      const snapshotEmail = await getDocs(qEmail);
      if (!snapshotEmail.empty) {
        const docSnap = snapshotEmail.docs[0];
        const dados = docSnap.data() as Record<string, any>;
        await sincronizarFlagAdminUniversal(docSnap.ref, dados);
        return mapAuthUserFromFirestore(dados, fbUser);
      }
    }
  } catch (error) {
    console.warn("⚠️ Falha ao buscar perfil privado do usuário:", error);
  }

  return null;
}

/**
 * Verifica se o usuário é administrador (pode ver TODOS os processos)
 * Segue a mesma lógica do sistema antigo AssJurFlow
 */
export function isAdmin(user: AuthUser | null): boolean {
  if (!user) return false;

  // Admin Universal: identificado pelo campo isAdminUniversal do próprio
  // perfil (ver sincronizarFlagAdminUniversal/isAdminUniversal() abaixo) — não
  // por comparação de e-mail aqui no cliente.
  if (user.isAdminUniversal === true) {
    return true;
  }

  // Verifica se é Chefe Geral (como no sistema antigo)
  const setorNorm = toUpperTrim(user.setor);
  const cargoNorm = toUpperTrim(user.cargo);
  if (setorNorm === "CHEFE ASSEAPASSJUR" || cargoNorm === "ADMIN UNIVERSAL") {
    return true;
  }
  
  // Qualquer perfil marcado/identificado como chefe recebe visão ampla.
  if (perfilIndicaChefia(user)) {
    return true;
  }
  
  return false;
}

/**
 * Verifica se o usuário é o Admin Universal (dono do site) — distinto de
 * `isAdmin`, que também inclui chefes. Gerenciamento de contas (criar/excluir
 * usuários, atribuir função de Admin) e Ajustes do Site são exclusivos do
 * Admin Universal; chefes têm a mesma visão operacional, mas não essas duas
 * funcionalidades. A identidade real (e-mail fixo) só existe no servidor
 * (firestore.rules/functions) — aqui só lemos o espelho `isAdminUniversal`
 * do perfil, que o próprio Firestore só deixa alguém gravar como true se
 * essa checagem do servidor já tiver passado (ver sincronizarFlagAdminUniversal).
 */
export function isAdminUniversal(user: AuthUser | null): boolean {
  return !!user && user.isAdminUniversal === true;
}

// sessionStorage (não localStorage): o cache do perfil expira junto com a sessão
// do navegador, alinhado à persistência do Firebase Auth (browserSessionPersistence
// em src/lib/firebase.ts). Evita que dados pessoais (nome, e-mail, telefone, cargo)
// fiquem retidos indefinidamente em disco.
function readStored(): AuthUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

/**
 * Auth integrado com Firebase Authentication
 */
export function useAuth() {
  const [user, setUser] = useState<AuthUser | null>(() => readStored());
  const [ready, setReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);

  useEffect(() => {
    // Monitora mudanças no estado de autenticação do Firebase
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      
      if (fbUser) {
        // Sempre busca o perfil atualizado do Firestore para não usar cache desatualizado.
        // O estado inicial já foi populado pelo readStored() no useState, então a UI
        // não trava enquanto a consulta ao Firestore acontece em segundo plano.
        let userData: AuthUser | null = await carregarPerfilPrivado(fbUser);

        if (userData) {
          // Perfil encontrado no Firestore — dados sempre frescos
          if (isAdmin(userData)) {
            userData.role = userData.cargo || userData.setor || "CHEFE ASSEAPASSJUR";
          }
        } else {
          // Firestore não retornou dados: usa cache local como fallback (ex: modo offline)
          const storedUser = readStored();
          if (storedUser) {
            userData = { ...storedUser, email: fbUser.email || undefined, uid: fbUser.uid };
            if (isAdmin(userData)) {
              userData.role = userData.cargo || userData.setor || "CHEFE ASSEAPASSJUR";
            }
            console.warn("⚠️ Firestore indisponível, usando perfil em cache.");
          } else {
            // Último recurso: dados mínimos do Firebase Auth
            const nomeExtraido = fbUser.email ? fbUser.email.split("@")[0] : "Usuário";
            userData = {
              posto: "",
              nome: fbUser.displayName || nomeExtraido,
              role: "ASSESSOR",
              secao: "AssJur",
              email: fbUser.email || undefined,
              uid: fbUser.uid,
            };
            console.warn("⚠️ Usuário sem perfil no Firestore/cache, usando dados mínimos:", userData);
          }
        }

        // Se é admin universal por email, garante role correto
        if (isAdmin(userData) && !userData.role) {
          userData.role = "ADMIN UNIVERSAL";
        }

        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(userData));
        setUser(userData);
      } else {
        setUser(null);
      }
      
      setReady(true);
    });

    return () => unsubscribe();
  }, []);

  const login = useCallback(async (email: string, senha: string) => {
    // Autentica no Firebase — qualquer falha (senha errada, usuário inexistente, etc.)
    // é propagada para a tela de login exibir a mensagem correta ao usuário.
    const userCredential = await signInWithEmailAndPassword(auth, email, senha);
    const fbUser = userCredential.user;

    // Busca dados do perfil no Firestore
    let userData: AuthUser | null = await carregarPerfilPrivado(fbUser);

    // Autenticado mas sem perfil no Firestore: usa dados mínimos do Firebase Auth
    if (!userData) {
      console.warn("⚠️ Usuário autenticado mas sem perfil na coleção usuarios. Usando dados mínimos.");
      const nomeUsuario = fbUser.displayName || (fbUser.email ? fbUser.email.split("@")[0] : "Usuário");
      userData = {
        posto: "",
        nome: nomeUsuario,
        role: "ASSESSOR",
        secao: "AssJur",
        email: fbUser.email || email,
        uid: fbUser.uid,
      };
    }

    if (isAdmin(userData)) {
      userData.role = userData.cargo || userData.setor || "ADMIN UNIVERSAL";
    }

    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(userData));
    setUser(userData);
  }, []);

  const logout = useCallback(async () => {
    try {
      await signOut(auth);
      window.sessionStorage.removeItem(STORAGE_KEY);
      // V4.6 — limpa avisos "dar ciência" (ex.: processos vencidos além da
      // tolerância) para que reapareçam no próximo login, mesmo sem fechar
      // o navegador — ver AlertaProcessosVencidos.tsx.
      try {
        Object.keys(window.sessionStorage)
          .filter((chave) => chave.startsWith("assjur:aviso:"))
          .forEach((chave) => window.sessionStorage.removeItem(chave));
      } catch {
        /* sem sessionStorage disponível — nada a limpar */
      }
      setUser(null);
    } catch (error: any) {
      console.error("❌ Erro no logout:", error);
      throw error;
    }
  }, []);

  return { 
    user, 
    ready, 
    login, 
    logout, 
    isAuthenticated: !!firebaseUser && !!user,
    firebaseUser 
  };
}

