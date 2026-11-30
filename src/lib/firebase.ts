import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getFirestore } from "firebase/firestore";
import { getAuth, setPersistence, browserSessionPersistence } from "firebase/auth";
import { getFunctions } from "firebase/functions";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID as string,
};

// Inicializa o Firebase
const app = initializeApp(firebaseConfig);

// App Check: atesta que as chamadas ao Firestore/Functions vêm de uma
// instância legítima deste app (não de uma cópia do bundle rodando em outro
// domínio). Só ativa se a chave do reCAPTCHA Enterprise (Fraud Defense)
// estiver configurada — sem ela, a app continua funcionando normalmente, só
// sem essa camada extra. Setup necessário (uma vez): Google Cloud Console →
// Fraud Defense → Chaves → criar chave (tipo Site, sem desafio de caixa de
// seleção) → copiar a Site Key para VITE_RECAPTCHA_SITE_KEY no .env. Em
// localhost, o App Check bloqueia por padrão — gere um debug token com
// `npx firebase appcheck:debugtokens:create` e defina
// `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` no console do navegador
// durante o desenvolvimento.
const recaptchaSiteKey = import.meta.env.VITE_RECAPTCHA_SITE_KEY as string | undefined;
if (recaptchaSiteKey) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

// Inicializa e exporta os serviços para uso em todo o sistema
export const db = getFirestore(app);
export const auth = getAuth(app);
export const functions = getFunctions(app, "us-central1");

// Sessão restrita à aba/janela do navegador: a persistência padrão do Firebase
// (browserLocalPersistence) mantém o refresh token no IndexedDB indefinidamente,
// até logout explícito — uma janela grande de exposição em caso de XSS.
// Trocando para browserSessionPersistence, o token expira ao fechar o navegador,
// sem exigir novo login a cada recarregamento da página durante o expediente.
void setPersistence(auth, browserSessionPersistence);

export default app;