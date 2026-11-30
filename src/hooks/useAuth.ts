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

// V9.y — Primeiro login após o deploy que introduziu esse campo: se o perfil
// ainda não tem `isAdminUniversal`, tenta gravá-lo. A regra do Firestore só
// deixa essa escrita passar para a conta que já é o Admin Universal de
// verdade (checagem fixa no servidor, nunca exposta ao navegador) — para
// qualquer outra conta a tentativa é rejeitada e simplesmente ignorada aqui.
// Depois da primeira vez bem-sucedida, o campo já vem pronto do Firestore e
// esse bloco nem roda de novo.
async function garantirFlagAdminUniversal(
  docRef: DocumentReference,
  dados: Record<string, any>,
): Promise<void> {
  if (dados.isAdminUniversal === true) return;
  try {
    await updateDoc(docRef, { isAdminUniversal: true });
    dados.isAdminUniversal = true;
  } catch {
    // Não é o Admin Universal — rejeitado pela regra do Firestore, como esperado.
  }
}

async function carregarPerfilPrivado(fbUser: FirebaseUser): Promise<AuthUser | null> {
  try {
    const docRefDireto = doc(db, "usuarios", fbUser.uid);
    const docDireto = await getDoc(docRefDireto);
    if (docDireto.exists()) {
      const dados = docDireto.data() as Record<string, any>;
      await garantirFlagAdminUniversal(docRefDireto, dados);
      return mapAuthUserFromFirestore(dados, fbUser);
    }

    const usuariosRef = collection(db, "usuarios");
    const qUid = query(usuariosRef, where("uid", "==", fbUser.uid));
    const snapshotUid = await getDocs(qUid);
    if (!snapshotUid.empty) {
      const docSnap = snapshotUid.docs[0];
      const dados = docSnap.data() as Record<string, any>;
      await garantirFlagAdminUniversal(docSnap.ref, dados);
      return mapAuthUserFromFirestore(dados, fbUser);
    }

    if (fbUser.email) {
      const qEmail = query(usuariosRef, where("email", "==", fbUser.email));
      const snapshotEmail = await getDocs(qEmail);
      if (!snapshotEmail.empty) {
        const docSnap = snapshotEmail.docs[0];
        const dados = docSnap.data() as Record<string, any>;
        await garantirFlagAdminUniversal(docSnap.ref, dados);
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
  // perfil (ver garantirFlagAdminUniversal/isAdminUniversal() abaixo) — não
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
 * essa checagem do servidor já tiver passado (ver garantirFlagAdminUniversal).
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
