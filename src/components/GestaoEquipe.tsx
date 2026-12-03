import { Fragment, useState, useEffect, useRef } from "react";
import { collection, getDocs, updateDoc, doc, deleteField, setDoc } from "firebase/firestore";
import { updateEmail } from "firebase/auth";
import { db, auth } from "@/lib/firebase";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Card } from "./ui/card";
import { Pencil, Trash2, UserPlus, Crown, Lock, Archive, ArchiveRestore } from "lucide-react";
import { useAuth, isAdminUniversal, type AuthUser } from "@/hooks/useAuth";
import { nomeMilitarUsuario } from "@/lib/userProfiles";
import { grupoEquipe, ordenarEquipe } from "@/lib/equipe";
import { ArquivarAssessorDialog } from "./ArquivarAssessorDialog";
import type { Processo } from "@/types/processo";
import type { FeriasMilitar } from "@/hooks/useFeriasMilitares";

const PALETA_CORES = [
  "#b91c1c",
  "#c2410c",
  "#FFD400",
  "#4d7c0f",
  "#047857",
  "#0e7490",
  "#1d4ed8",
  "#a21caf",
  "#be185d",
  "#334155",
];

// Paleta(s) anterior(es). Usada para migrar automaticamente os assessores
// que já tinham escolhido uma cor antes dos ajustes de contraste — sem
// isso, quem já tinha cor definida continuaria vendo o tom antigo até
// reabrir e reselecionar manualmente. Inclui a paleta original (mais clara)
// e a intermediária (roxo/violeta muito parecido com o azul), ambas
// convergindo para a paleta atual.
const PALETA_CORES_ANTIGA: Record<string, string> = {
  "#ef4444": "#b91c1c",
  "#f97316": "#c2410c",
  "#eab308": "#FFD400",
  "#a16207": "#FFD400", // amarelo intermediário, escuro/amarronzado demais
  "#84cc16": "#4d7c0f",
  "#10b981": "#047857",
  "#06b6d4": "#0e7490",
  "#3b82f6": "#1d4ed8",
  "#8b5cf6": "#a21caf",
  "#6d28d9": "#a21caf", // roxo intermediário, muito parecido com o azul
  "#ec4899": "#be185d",
  "#64748b": "#334155",
};

interface Usuario extends AuthUser {
  id?: string;
  ativo?: boolean;
  arquivado?: boolean;
  arquivadoEm?: string;
  arquivadoPorNome?: string;
  motivoArquivamento?: string;
  dataCadastro?: string;
  atualizadoEm?: string;
  corCard?: string;
}

// V4.7 — Distingue o cargo permanente de "Chefe Geral da AssJur" (setor
// "Chefe AsseApAssJur", visão/gerência de DU+PA inteiras) de um "Chefe de
// Setor" comum (isChefe=true dentro de DU ou PA) — mesma normalização usada
// em isChefePerfil() no firestore.rules, pra não ficar ambíguo quem está no
// papel.
function ehChefeGeral(usuario: Pick<Usuario, "setor">): boolean {
  const setorNorm = String(usuario.setor || "").trim().toUpperCase();
  return setorNorm === "CHEFE ASSEAPASSJUR";
}

interface GestaoEquipeProps {
  /**
   * V4.3/V4.8 — Comando da AssJur: quem recebeu o comando DO DONO delegado
   * também pode gerenciar contas como se fosse o Admin Universal, inclusive
   * a conta do próprio dono (ver routes/index.tsx). Só esta identidade (ou
   * o dono de verdade) consegue mexer na conta protegida dele.
   */
  ehAdminUniversalEfetivo?: boolean;
  /**
   * V4.8 — Chefe Geral da AssJur (cargo permanente) ou quem está com o
   * comando DELE delegado: pode cadastrar, editar e excluir qualquer
   * integrante, EXCETO a conta do dono do site (protegida à parte).
   */
  podeGerenciarEquipe?: boolean;
  /** Processos e férias necessários para transferir a carga de quem é arquivado. */
  processos?: Processo[];
  ferias?: FeriasMilitar[];
  onRedistribuirProcesso?: (
    processoId: string,
    novoResponsavel: string,
    opcoes?: { mensagemHistorico?: string; silencioso?: boolean },
  ) => Promise<void>;
  /** Abre a aba Arquivo da Equipe já no integrante escolhido. */
  onAbrirArquivo?: (nomeMilitar: string) => void;
}

export function GestaoEquipe({
  ehAdminUniversalEfetivo,
  podeGerenciarEquipe,
  processos = [],
  ferias = [],
  onRedistribuirProcesso,
  onAbrirArquivo,
}: GestaoEquipeProps = {}) {
  const { user: usuarioLogado, ready } = useAuth();
  // V4.8 — "pode gerenciar a equipe" (cadastrar/editar/excluir) agora
  // também vale pro Chefe Geral da AssJur, não só o dono do site — mas só o
  // dono (ou quem está com o comando DELE delegado) pode mexer na conta
  // protegida dele (ver podeMexerNaContaDoDono abaixo).
  const souAdminUniversal = isAdminUniversal(usuarioLogado) || !!ehAdminUniversalEfetivo || !!podeGerenciarEquipe;
  const podeMexerNaContaDoDono = isAdminUniversal(usuarioLogado) || !!ehAdminUniversalEfetivo;
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [arquivados, setArquivados] = useState<Usuario[]>([]);
  const [arquivando, setArquivando] = useState<Usuario | null>(null);
  const [reativandoId, setReativandoId] = useState<string | null>(null);
  const [editando, setEditando] = useState<Usuario | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erroCarregarUsuarios, setErroCarregarUsuarios] = useState<string | null>(null);
  
  const [formData, setFormData] = useState({
    posto: "",
    setor: "DU",
    nome: "",
    nomeGuerra: "",
    telefone: "",
    email: "",
    senha: "",
    isChefe: "Não",
    corCard: "",
  });

  // A conta do dono do site (Admin Universal) só aparece para ele (ou para
  // quem está com o comando DELE delegado): um Chefe Geral, nível abaixo, não
  // enxerga nem lista essa conta. Filtro no render (e não na carga) para
  // reagir quando o perfil de quem está logado termina de carregar.
  const ehContaAdminUniversal = (u: Usuario) =>
    isAdminUniversal(u) || String(u.cargo || "").trim().toUpperCase() === "ADMIN UNIVERSAL";
  const ehContaDeQuemEstaLogado = (u: Usuario) =>
    (!!usuarioLogado?.uid && (u.uid === usuarioLogado.uid || u.id === usuarioLogado.uid))
    || (!!usuarioLogado?.email && String(u.email || "").trim().toLowerCase() === String(usuarioLogado.email).trim().toLowerCase());
  const usuariosVisiveis = podeMexerNaContaDoDono
    ? usuarios
    : usuarios.filter((u) => ehContaDeQuemEstaLogado(u) || !ehContaAdminUniversal(u));
  const usuariosOrdenados = ordenarEquipe(usuariosVisiveis);

  useEffect(() => {
    carregarUsuarios();
  }, []);

  // Limpeza do espelho `isAdminUniversal`: só existe UM Admin Universal (o
  // dono). Quando quem está logado foi CONFIRMADO pelo servidor como o dono
  // (ver useAuth), qualquer outro perfil que esteja com o campo verdadeiro
  // (ex.: um Chefe Geral recém-criado) é rebaixado. Roda uma vez por perfil.
  const limpezaAdminFeita = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!ready || !isAdminUniversal(usuarioLogado) || !usuarioLogado) return;
    const meuUid = String(usuarioLogado.uid || "");
    const meuEmail = String(usuarioLogado.email || "").trim().toLowerCase();
    const ehMinhaConta = (u: Usuario) =>
      (!!meuUid && (u.uid === meuUid || u.id === meuUid))
      || (!!meuEmail && String(u.email || "").trim().toLowerCase() === meuEmail);

    const indevidos = usuarios.filter(
      (u) => u.isAdminUniversal === true && !ehMinhaConta(u) && !limpezaAdminFeita.current.has(u.id || ""),
    );
    if (indevidos.length === 0) return;
    indevidos.forEach((u) => limpezaAdminFeita.current.add(u.id || ""));
    void Promise.all(
      indevidos.map((u) => updateDoc(doc(db, "usuarios", u.id as string), { isAdminUniversal: false }).catch(() => undefined)),
    ).then(() => {
      setUsuarios((atual) => atual.map((u) => (indevidos.some((i) => i.id === u.id) ? { ...u, isAdminUniversal: false } : u)));
    });
  }, [ready, usuarioLogado, usuarios]);

  async function carregarUsuarios() {
    try {
      setErroCarregarUsuarios(null);
      const snapshot = await getDocs(collection(db, "usuarios"));
      const lista = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })) as Usuario[];

      // Migra silenciosamente quem ainda está com uma cor da paleta antiga
      // (mais clara) para o tom mais forte equivalente, preservando a cor
      // de cada assessor.
      const paraMigrar = lista.filter((u) => u.corCard && PALETA_CORES_ANTIGA[u.corCard]);
      if (paraMigrar.length > 0) {
        await Promise.all(
          paraMigrar.map(async (u) => {
            const corNova = PALETA_CORES_ANTIGA[u.corCard as string];
            u.corCard = corNova;
            if (!u.id) return;
            try {
              await updateDoc(doc(db, "usuarios", u.id), { corCard: corNova });
            } catch (err) {
              console.error(`Erro ao migrar cor do usuário ${u.id}:`, err);
            }
          }),
        );
      }

      setUsuarios(lista.filter((u) => u.ativo !== false && u.arquivado !== true));
      // Um mesmo integrante pode ter documentos de perfil duplicados (legado):
      // mostra uma só vez, pelo UID.
      const vistos = new Set<string>();
      setArquivados(
        lista.filter((u) => {
          if (u.arquivado !== true) return false;
          const chave = String(u.uid || u.id || "");
          if (vistos.has(chave)) return false;
          vistos.add(chave);
          return true;
        }),
      );
    } catch (error) {
      console.error("Erro ao carregar usuários:", error);
      setErroCarregarUsuarios("Acesso restrito ao Administrador.");
      toast.error("Erro de permissão: Acesso recusado pelo servidor.");
    }
  }

  function resetarForm() {
    setFormData({
      posto: "",
      setor: "DU",
      nome: "",
      nomeGuerra: "",
      telefone: "",
      email: "",
      senha: "",
      isChefe: "Não",
      corCard: "",
    });
    setEditando(null);
  }

  function editarUsuario(usuario: Usuario) {
    if (isAdminUniversal(usuario) && !podeMexerNaContaDoDono) {
      toast.error("Esta conta é protegida — só o Admin Universal pode editá-la.");
      return;
    }
    setEditando(usuario);
    setFormData({
      posto: usuario.posto || "",
      setor: usuario.setor || "DU",
      nome: usuario.nome || "",
      nomeGuerra: usuario.nomeGuerra || "", // CORREÇÃO: Removido a propriedade fantasma 'text'
      telefone: usuario.telefone || "",
      email: usuario.email || "",
      senha: "",
      isChefe: usuario.isChefe ? "Sim" : "Não",
      corCard: usuario.corCard || "",
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSalvando(true);

    try {
      const agoraISO = new Date().toISOString();
      // O Chefe Geral é chefe pelo setor (não há pergunta "É Chefe?" para ele);
      // chefe de setor só existe em DU/PA. Não sobrescreve o cargo "Admin
      // Universal" de uma conta que já o tenha.
      const chefeGeralSelecionado = ehChefeGeral({ setor: formData.setor });
      const chefeDeSetor = !chefeGeralSelecionado && formData.isChefe === "Sim";
      const ehChefeFinal = chefeGeralSelecionado || chefeDeSetor;
      const mantemCargoAdmin = String(editando?.cargo || "").trim().toUpperCase() === "ADMIN UNIVERSAL";
      const rotuloCargo = chefeGeralSelecionado ? "Chefe Geral" : `Chefe ${formData.setor}`;
      const dadosUsuario: Partial<Usuario> = {
        posto: formData.posto,
        setor: formData.setor,
        nome: formData.nome,
        nomeGuerra: formData.nomeGuerra,
        telefone: formData.telefone,
        email: formData.email.trim().toLowerCase(),
        isChefe: ehChefeFinal,
        role: ehChefeFinal ? rotuloCargo : "ASSESSOR",
        ...(mantemCargoAdmin
          ? {}
          : { cargo: ehChefeFinal ? rotuloCargo : (deleteField() as unknown as string) }),
        secao: formData.setor,
        ativo: true,
        atualizadoEm: agoraISO,
        corCard: formData.corCard || (deleteField() as unknown as string),
      };

      if (editando?.id) {
        const emailAnterior = String(editando.email || "").trim().toLowerCase();
        const emailNovo = formData.email.trim().toLowerCase();
        const mudouEmail = !!emailNovo && emailNovo !== emailAnterior;

        if (mudouEmail) {
          const uidEditado = editando.uid;
          const uidLogado = auth.currentUser?.uid || usuarioLogado?.uid;
          const emailLogado = String(auth.currentUser?.email || usuarioLogado?.email || "").trim().toLowerCase();
          const ehProprioPerfil = (
            !!uidEditado
            && !!uidLogado
            && uidEditado === uidLogado
          ) || (
            !!emailAnterior
            && !!emailLogado
            && emailAnterior === emailLogado
          );

          if (!ehProprioPerfil) {
            alert("Alteração de e-mail de outro usuário não é permitida por aqui.");
            setSalvando(false);
            return;
          }

          if (auth.currentUser) {
            try {
              await updateEmail(auth.currentUser, emailNovo);
            } catch (authError: unknown) {
              const err = authError as { code?: string };
              if (err.code === "auth/requires-recent-login") {
                alert("Para alterar seu e-mail de acesso, faça login novamente.");
              } else {
                alert("Não foi possível atualizar o e-mail de acesso.");
              }
              setSalvando(false);
              return;
            }
          }
        }

        const uidCanonico = String(editando.uid || editando.id || "").trim();
        if (!uidCanonico) {
          alert("Usuário sem UID válido.");
          setSalvando(false);
          return;
        }

        const dadosCanonicos: Partial<Usuario> = {
          ...dadosUsuario,
          uid: uidCanonico,
          dataCadastro: editando.dataCadastro || agoraISO,
        };

        await setDoc(doc(db, "usuarios", uidCanonico), dadosCanonicos, { merge: true });

        if (editando.id !== uidCanonico) {
          await updateDoc(doc(db, "usuarios", editando.id), {
            ativo: false,
            atualizadoEm: agoraISO,
            migradoParaUid: uidCanonico,
          });
        }

        // V4.9 — Campo de senha na edição é opcional: só redefine se foi
        // preenchido. O Firebase nunca guarda a senha em texto puro pra
        // "mostrar" — isso aqui redefine pra uma nova, que é o que resolve
        // repassar/alterar o acesso de alguém.
        if (formData.senha) {
          if (formData.senha.length < 6) {
            alert("A nova senha deve ter no mínimo 6 caracteres.");
            setSalvando(false);
            return;
          }
          try {
            const tokenSenha = await auth.currentUser?.getIdToken();
            if (!tokenSenha) throw new Error("unauthenticated");
            const respostaSenha = await fetch("/api/resetarSenhaUsuario", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${tokenSenha}`,
              },
              body: JSON.stringify({ uid: uidCanonico, novaSenha: formData.senha }),
            });
            const payloadSenha = await respostaSenha.json().catch(() => ({}));
            if (!respostaSenha.ok || !payloadSenha.ok) {
              alert(payloadSenha.message || "Não foi possível redefinir a senha.");
              setSalvando(false);
              return;
            }
          } catch {
            alert("Não foi possível redefinir a senha.");
            setSalvando(false);
            return;
          }
        }
      } else {
        if (!formData.senha || formData.senha.length < 6) {
          alert("Senha deve ter no mínimo 6 caracteres");
          setSalvando(false);
          return;
        }

        try {
          const tokenAdmin = await auth.currentUser?.getIdToken();
          if (!tokenAdmin) {
            alert("Sessão expirada. Faça login novamente.");
            setSalvando(false);
            return;
          }

          const nomeExibicao = String(dadosUsuario.nome || "").trim() || formData.email;

          const response = await fetch("/api/criarUsuarioAdmin", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${tokenAdmin}`,
            },
            body: JSON.stringify({
              email: formData.email,
              senha: formData.senha,
              nomeExibicao,
            }),
          });

          const payload = await response.json().catch(() => ({}));

          if (!response.ok || !payload.ok || !payload.uid) {
            alert("Erro ao criar conta de usuário. Verifique os dados.");
            setSalvando(false);
            return;
          }

          dadosUsuario.uid = payload.uid;
          dadosUsuario.dataCadastro = agoraISO;

          await setDoc(doc(db, "usuarios", payload.uid), dadosUsuario, { merge: true });
        } catch (authError: unknown) {
          alert("Erro ao criar conta de usuário.");
          setSalvando(false);
          return;
        }
      }

      await carregarUsuarios();
      resetarForm();
    } catch (error) {
      alert("Erro ao salvar usuário.");
    } finally {
      setSalvando(false);
    }
  }

  async function removerUsuario(usuario: Usuario) {
    if (!usuario.id) return;
    if (isAdminUniversal(usuario) && !podeMexerNaContaDoDono) {
      toast.error("Esta conta é protegida — só o Admin Universal pode excluí-la.");
      return;
    }
    const uidUsuario = String(usuario.uid || usuario.id || "").trim();
    const uidLogado = String(auth.currentUser?.uid || usuarioLogado?.uid || "").trim();

    if (uidUsuario && uidLogado && uidUsuario === uidLogado) {
      toast.error("Autoexclusão não é permitida por esta tela.");
      return;
    }

    const confirmado = window.confirm(`Confirmar remoção de ${usuario.nome}?`);
    if (!confirmado) return;

    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("unauthenticated");

      const response = await fetch("/api/deleteUserAccount", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify({ uid: uidUsuario || undefined, email: usuario.email || undefined }),
      });

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        console.error("deleteUserAccount error:", response.status, errorBody);
        throw new Error(errorBody.message || `Erro ${response.status} ao remover`);
      }

      await carregarUsuarios();
      toast.success(`${usuario.nome} removido.`);
    } catch {
      try {
        await updateDoc(doc(db, "usuarios", usuario.id), {
          ativo: false,
          excluidoEm: new Date().toISOString(),
          excluidoPorUid: uidLogado || null,
        });
        await carregarUsuarios();
        toast.warning(`${usuario.nome} foi desativado.`);
      } catch {
        toast.error("Erro ao remover usuário.");
      }
    }
  }

  // Só o Chefe Geral e o dono arquivam; a conta do dono e a própria conta
  // nunca; outro Chefe Geral só pelo dono. A trava real está na função
  // `arquivarUsuario` — aqui é só para não mostrar um botão que será recusado.
  function podeArquivar(alvo: Usuario): boolean {
    if (!souAdminUniversal || !onRedistribuirProcesso) return false;
    if (ehContaAdminUniversal(alvo) || ehContaDeQuemEstaLogado(alvo)) return false;
    if (ehChefeGeral(alvo) && !podeMexerNaContaDoDono) return false;
    return true;
  }

  async function reativarUsuario(alvo: Usuario) {
    const id = String(alvo.uid || alvo.id || "");
    if (!id) return;
    const nome = nomeMilitarUsuario(alvo);
    if (!window.confirm(`Reativar ${nome}? O acesso dele ao sistema volta a funcionar. Os processos que foram repassados continuam com os novos assessores.`)) return;

    setReativandoId(id);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error("Sessão expirada. Faça login novamente.");
      const resposta = await fetch("/api/reativarUsuario", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ uid: alvo.uid || alvo.id, email: alvo.email }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok || !corpo.ok) throw new Error(corpo.message || `Erro ${resposta.status} ao reativar.`);
      await carregarUsuarios();
      toast.success(`${nome} reativado.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível reativar.");
    } finally {
      setReativandoId(null);
    }
  }

  return (
    <div className={`max-w-7xl mx-auto grid grid-cols-1 gap-8 ${souAdminUniversal ? "xl:grid-cols-3" : ""}`}>
      {/* FORMULÁRIO — exclusivo do Admin Universal */}
      {souAdminUniversal && (
      <Card className="xl:col-span-1 p-6 shadow-lg h-fit xl:sticky xl:top-6">
        <div className="mb-4">
          <h3 className="font-extrabold text-lg text-foreground">
            {editando ? "Editar Integrante" : "Novo Integrante"}
          </h3>
          <p className="text-xs text-muted-foreground mt-1">
            Gestão de acessos da equipe AssJur.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">Posto / Grad</label>
              <select required value={formData.posto} onChange={(e) => setFormData({ ...formData, posto: e.target.value })} className="w-full border border-input rounded-xl p-2.5 text-sm outline-none bg-background">
                <option value="" disabled>---</option>
                <option value="Sgt">Sgt</option>
                <option value="Ten">Ten</option>
                <option value="Cap">Cap</option>
                <option value="Maj">Maj</option>
                <option value="TC">TC</option>
                <option value="Cel">Cel</option>
                <option value="Civil">Civil</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">Setor</label>
              <select value={formData.setor} onChange={(e) => setFormData({ ...formData, setor: e.target.value })} className="w-full border border-input rounded-xl p-2.5 text-sm outline-none bg-background">
                {/* V9.w — Só o dono (Admin Universal) pode designar um novo
                    Chefe Geral — a trava de verdade é a regra do Firestore;
                    isso aqui só evita o clique frustrado de quem não pode. */}
                <option
                  value="Chefe AsseApAssJur"
                  disabled={!ehAdminUniversalEfetivo && formData.setor !== "Chefe AsseApAssJur"}
                >
                  Chefe AsseApAssJur
                </option>
                <option value="DU">DU</option>
                <option value="PA">PA</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">Nome Completo</label>
            <Input required value={formData.nome} onChange={(e) => setFormData({ ...formData, nome: e.target.value })} placeholder="Ex: Miguel Silva Santos" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">Nome de Guerra</label>
              <Input required value={formData.nomeGuerra} onChange={(e) => setFormData({ ...formData, nomeGuerra: e.target.value })} placeholder="Ex: Miguel" />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">Telefone</label>
              {/* CORREÇÃO: Removida a propriedade fantasma 'telephone' do payload do setFormData */}
              <Input type="tel" value={formData.telefone} onChange={(e) => setFormData({ ...formData, telefone: e.target.value })} placeholder="(92) 99999-9999" />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">E-mail de Acesso</label>
            <Input type="email" required value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} placeholder="usuario@dominio.mil.br" />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">
              {editando ? "Nova Senha (opcional)" : "Senha Inicial"}
            </label>
            <Input
              type="password"
              autoComplete="new-password"
              minLength={6}
              value={formData.senha}
              onChange={(e) => setFormData({ ...formData, senha: e.target.value })}
              placeholder={editando ? "Deixe em branco para manter a atual" : "Mínimo de 6 caracteres"}
              required={!editando}
            />
            {editando && (
              <p className="mt-1 text-[10px] text-muted-foreground">
                Por segurança, o sistema nunca mostra a senha já salva — preencha aqui só se quiser definir uma nova.
              </p>
            )}
          </div>

          {/* "É Chefe?" só faz sentido para DU/PA (Chefe de Setor). O Chefe
              Geral da AssJur já é chefe pelo próprio setor. */}
          {(formData.setor === "DU" || formData.setor === "PA") && (
            <div>
              <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-1">É Chefe?</label>
              <select value={formData.isChefe} onChange={(e) => setFormData({ ...formData, isChefe: e.target.value })} className="w-full border border-input rounded-xl p-2.5 text-sm outline-none bg-background">
                <option value="Não">Não</option>
                <option value="Sim">Sim</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold text-muted-foreground uppercase mb-2">Cor de Destaque do Card</label>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setFormData({ ...formData, corCard: "" })} className={`h-8 rounded-lg px-2 text-[11px] font-semibold border transition-colors ${!formData.corCard ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground"}`}>Padrão</button>
              {PALETA_CORES.map((cor) => (
                <button key={cor} type="button" onClick={() => setFormData({ ...formData, corCard: cor })} className={`h-8 w-8 rounded-full border-2 transition-transform ${formData.corCard === cor ? "border-slate-900 scale-110" : "border-white"}`} style={{ backgroundColor: cor }} />
              ))}
            </div>
          </div>

          <Button type="submit" disabled={salvando} className="w-full">
            {salvando ? "Salvando..." : editando ? "Atualizar" : "Cadastrar"}
          </Button>
          {editando && <Button type="button" variant="outline" onClick={resetarForm} className="w-full">Cancelar</Button>}
        </form>
      </Card>
      )}

      {/* LISTAGEM BLINDADA CONTRA QUEDAS */}
      <div className={souAdminUniversal ? "xl:col-span-2 space-y-4" : "space-y-4"}>
        <div className="mb-4">
          <h3 className="font-bold text-lg text-foreground">Integrantes Cadastrados ({usuariosVisiveis.length})</h3>
          <p className="text-xs text-muted-foreground mt-1">Membros com permissões ativas no sistema.</p>
        </div>

        {erroCarregarUsuarios ? (
          <Card className="p-12 text-center border-2 border-dashed border-destructive/30 bg-destructive/5">
            <p className="text-sm text-destructive font-bold">{erroCarregarUsuarios}</p>
            <p className="text-xs text-muted-foreground mt-2">Apenas chefias autorizadas ou administradores possuem credenciais de consulta a este painel.</p>
          </Card>
        ) : usuariosVisiveis.length === 0 ? (
          <Card className="p-12 text-center border-2 border-dashed">
            <p className="text-sm text-muted-foreground">Nenhum usuário cadastrado ainda ou buscando dados...</p>
          </Card>
        ) : (
          <div className="space-y-3">
            {usuariosOrdenados.map((usuario, indice) => {
              const ehContaDoDono = isAdminUniversal(usuario);
              const contaProtegida = ehContaDoDono && !podeMexerNaContaDoDono;
              const rotuloGrupo = grupoEquipe(usuario).rotulo;
              const inicioDeGrupo = indice === 0 || grupoEquipe(usuariosOrdenados[indice - 1]).rotulo !== rotuloGrupo;
              return (
              <Fragment key={usuario.id}>
              {inicioDeGrupo && (
                <h4 className="pt-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {rotuloGrupo} ({usuariosOrdenados.filter((u) => grupoEquipe(u).rotulo === rotuloGrupo).length})
                </h4>
              )}
              <Card className="p-5 shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-2">
                      {ehChefeGeral(usuario) ? (
                        <span className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider bg-indigo-100 text-indigo-700 border border-indigo-300">
                          <Crown className="h-3 w-3" /> Chefe Geral da AssJur
                        </span>
                      ) : (
                        <span className={`inline-flex items-center rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider ${usuario.setor === "DU" ? "bg-blue-50 text-blue-700 border border-blue-200" : "bg-purple-50 text-purple-700 border border-purple-200"}`}>{usuario.setor}</span>
                      )}
                      {ehContaDoDono && (
                        <span className="inline-flex items-center rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider bg-yellow-100 text-yellow-800 border border-yellow-400">ADMIN</span>
                      )}
                      {usuario.isChefe && !ehChefeGeral(usuario) && (
                        <span className="inline-flex items-center rounded-full px-3 py-1 text-[10px] font-bold uppercase bg-amber-100 text-amber-700 border border-amber-300">Chefe de Setor</span>
                      )}
                      {/* RESTAURAÇÃO: Renderiza novamente a bolinha com a cor do assessor */}
                      {usuario.corCard && (
                        <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider border border-slate-300 bg-slate-50 text-slate-700">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: usuario.corCard }} />
                          Cor Card
                        </span>
                      )}
                    </div>
                    <p className="font-extrabold text-lg text-foreground">
                      {(() => {
                        try {
                          return nomeMilitarUsuario(usuario) || usuario.nome || "Integrante";
                        } catch {
                          return usuario.nome || "Integrante";
                        }
                      })()}
                    </p>
                    <p className="text-sm text-muted-foreground mt-1">{usuario.email}</p>
                  </div>
                  {souAdminUniversal && (
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => editarUsuario(usuario)}
                        disabled={contaProtegida}
                        title={contaProtegida ? "Conta protegida — só o Admin Universal pode editá-la" : undefined}
                      >
                        {contaProtegida ? <Lock className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
                      </Button>
                      {podeArquivar(usuario) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setArquivando(usuario)}
                          title="Arquivar: guarda o cadastro e transfere os processos ativos"
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => removerUsuario(usuario)}
                        disabled={contaProtegida}
                        title={contaProtegida ? "Conta protegida — só o Admin Universal pode excluí-la" : undefined}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              </Card>
              </Fragment>
              );
            })}
          </div>
        )}

        {arquivados.length > 0 && (
          <section className="pt-6 space-y-3">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Arquivados ({arquivados.length})
            </h4>
            {arquivados.map((u) => {
              const nome = nomeMilitarUsuario(u);
              const idU = String(u.uid || u.id || "");
              return (
                <Card key={idU} className="p-4 bg-muted/40 border-dashed">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-bold text-foreground">{nome}</p>
                      <p className="text-xs text-muted-foreground">
                        {u.setor}
                        {u.arquivadoEm ? ` · arquivado em ${new Date(u.arquivadoEm).toLocaleDateString("pt-BR")}` : ""}
                        {u.arquivadoPorNome ? ` por ${u.arquivadoPorNome}` : ""}
                      </p>
                      {u.motivoArquivamento && (
                        <p className="mt-1 text-xs text-muted-foreground">Motivo: {u.motivoArquivamento}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {onAbrirArquivo && (
                        <Button size="sm" variant="outline" onClick={() => onAbrirArquivo(nome)}>
                          Ver arquivo
                        </Button>
                      )}
                      {souAdminUniversal && (!ehChefeGeral(u) || podeMexerNaContaDoDono) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={reativandoId === idU}
                          onClick={() => reativarUsuario(u)}
                          title="Reativar o acesso deste integrante"
                        >
                          <ArchiveRestore className="h-3.5 w-3.5 mr-1" /> Reativar
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </section>
        )}
      </div>

      {arquivando && onRedistribuirProcesso && (
        <ArquivarAssessorDialog
          open
          onOpenChange={(aberto) => {
            if (!aberto) setArquivando(null);
          }}
          alvo={arquivando}
          equipe={usuarios}
          processos={processos}
          ferias={ferias}
          onRedistribuirProcesso={onRedistribuirProcesso}
          onArquivado={() => {
            setArquivando(null);
            void carregarUsuarios();
          }}
        />
      )}
    </div>
  );
}

export default GestaoEquipe;