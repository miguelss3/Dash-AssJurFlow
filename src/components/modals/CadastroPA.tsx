import { useCallback, useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RichTextEditor } from "@/components/ui/RichTextEditor";
import { toast } from "sonner";
import type { Processo } from "@/types/processo";
import { collection, addDoc, updateDoc, doc, Timestamp, setDoc, getDoc, query, where, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/hooks/useAuth";
import { useComandoEfetivo } from "@/hooks/useComandoEfetivo";
import {
  calcularFaixasProrrogacaoPA,
  calcularPrazoFinalPA,
  dataCivilAtual,
  diasProrrogacaoPA,
  fimProrrogacaoPA,
  formatarData,
  inicioProrrogacaoPA,
  validarProrrogacoesPA,
} from "@/lib/prazo";
import { registrarErro } from "@/lib/errorLog";
import { BotaoGerarReferencia } from "@/components/modals/BotaoGerarReferencia";
import { SecaoFormulario, CLASSE_RODAPE_FORMULARIO } from "./SecaoFormulario";
import {
  DEFAULT_ASSUNTOS_PA_SINDICANCIA,
  normalizarAssuntosPA,
  type SiteSettings,
} from "@/types/siteSettings";

interface CadastroPAProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  processo?: Processo | null;
  onSuccess?: () => void;
  siteSettings?: SiteSettings;
}

type ProrrogacaoEditavel = {
  dias: number;
  doc: string;
  inicio: string;
  fim: string;
  em?: string;
  por?: string;
};

const TIPOS_PA = ["IPM", "Sindicância", "Conselho de Disciplina", "Conselho de Justificação", "Investigação Preliminar", "Requerimento Administrativo", "Outros"];
const POSTOS_CONSELHO = ["Cap", "Maj", "TC", "Cel"];
const POSTOS_ENCARREGADO = ["Sgt", "ST", "Ten", "Cap", "Maj", "TC", "Cel"];

const sanitizarPayload = (obj: unknown): unknown => {
  if (obj === undefined) return null;
  if (obj === null) return null;
  if (obj instanceof Date) return obj;
  if (Array.isArray(obj)) return obj.map(sanitizarPayload);
  if (typeof obj === "object") {
    const proto = Object.getPrototypeOf(obj);
    if (proto && proto !== Object.prototype) return obj;
    const result: Record<string, unknown> = {};
    for (const key in obj as Record<string, unknown>) {
      result[key] = sanitizarPayload((obj as Record<string, unknown>)[key]);
    }
    return result;
  }
  return obj;
};

const inferirSetorPorCampos = (...valores: Array<unknown>): "DU" | "PA" | "" => {
  const candidatos = valores
    .filter(Boolean)
    .map((valor) => String(valor).toUpperCase());

  if (candidatos.some((valor) => valor.includes("DU") || valor.includes("DEFESA DE USU"))) {
    return "DU";
  }
  if (candidatos.some((valor) => valor.includes("PA") || valor.includes("PROCESSOS ADMIN"))) {
    return "PA";
  }
  return "";
};

const toDataCivil = (valor: string): string => {
  const texto = (valor || "").trim();
  const prefixo = texto.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return prefixo || "";
};

// Campos listados no histórico quando o processo é editado.
const CAMPOS_HISTORICO_EDICAO: Array<{ campo: string; rotulo: string; tipo?: "data" | "semValor" }> = [
  { campo: "tipoPA", rotulo: "Tipo" },
  { campo: "numeroProcesso", rotulo: "Número" },
  { campo: "parte", rotulo: "Parte" },
  { campo: "assunto", rotulo: "Assunto" },
  { campo: "encarregado", rotulo: "Encarregado/Presidente" },
  { campo: "omPresidenteConselho", rotulo: "OM do Presidente" },
  { campo: "dataEntrada", rotulo: "Data de Entrada", tipo: "data" },
  { campo: "dataInicioPrazo", rotulo: "Início do Prazo", tipo: "data" },
  { campo: "prazoFatal", rotulo: "Prazo Fatal", tipo: "data" },
  // Texto rico/lista: só avisa que mudou, sem repetir o conteúdo no chat.
  { campo: "observacoes", rotulo: "Observações", tipo: "semValor" },
  { campo: "prorrogacoes", rotulo: "Prorrogações", tipo: "semValor" },
];

const descreverAlteracoesCadastroPA = (
  antes: Record<string, unknown>,
  depois: Record<string, unknown>,
): string[] => {
  const texto = (valor: unknown, tipo?: "data" | "semValor"): string => {
    if (tipo === "data") return valor ? formatarData(valor) : "—";
    if (tipo === "semValor") {
      if (Array.isArray(valor)) {
        return JSON.stringify(valor.map((p) => [p?.doc ?? "", p?.inicio ?? "", p?.fim ?? "", p?.dias ?? ""]));
      }
      return String(valor ?? "").trim();
    }
    return String(valor ?? "").trim() || "—";
  };

  return CAMPOS_HISTORICO_EDICAO
    .filter(({ campo }) => campo in depois)
    .flatMap(({ campo, rotulo, tipo }) => {
      const de = texto(antes[campo], tipo);
      const para = texto(depois[campo], tipo);
      if (de === para) return [];
      return tipo === "semValor" ? [`${rotulo} alteradas`] : [`${rotulo}: ${de} → ${para}`];
    });
};

const isConselhoPA = (tipo: string) => tipo === "Conselho de Disciplina" || tipo === "Conselho de Justificação";
const usaPortariaPA = (tipo: string) => {
  const norm = tipo.toLowerCase();
  return norm.includes("ipm") || norm.includes("sindic") || norm.includes("conselho");
};
const aceitaDiligencia = (tipo: string) => {
  const norm = tipo.toLowerCase();
  return norm.includes("ipm") || norm.includes("sindic");
};
const formatarPortaria = (valor: string) => {
  const texto = valor.trim();
  if (!texto) return "";
  // Referência gerada pelo sistema ("Ref. 2026.03.12. 0007") não é portaria:
  // não ganha o prefixo "Portaria Nr".
  return /^(portaria|ref\.)/i.test(texto) ? texto : `Portaria Nr ${texto}`;
};

export function CadastroPA({ open, onOpenChange, processo, onSuccess, siteSettings }: CadastroPAProps) {
  const { user } = useAuth();
  const { ehAdminEfetivo: ehAdminOuChefe, ehObservador } = useComandoEfetivo();

  const assuntosPASindicancia = useMemo(
    () => normalizarAssuntosPA(siteSettings?.assuntosPASindicancia, DEFAULT_ASSUNTOS_PA_SINDICANCIA),
    [siteSettings?.assuntosPASindicancia],
  );

  const [numeroProcesso, setNumeroProcesso] = useState("");
  const [parte, setParte] = useState("");
  const [assunto, setAssunto] = useState("");
  const [dataEntrada, setDataEntrada] = useState(dataCivilAtual());
  const [observacoes, setObservacoes] = useState("");

  const [tipoPA, setTipoPA] = useState("");
  // V4.7: campo legado `fluxoIPM` removido. Todo PA novo nasce na fase
  // FAZENDO_PORTARIA do motor V4 (situacaoFluxoPA).
  const [postoEncarregado, setPostoEncarregado] = useState("");
  const [nomeEncarregado, setNomeEncarregado] = useState("");
  const [assuntoSindicancia, setAssuntoSindicancia] = useState("");
  const [especificidadesSindicancia, setEspecificidadesSindicancia] = useState("");
  const [omPresidenteConselho, setOmPresidenteConselho] = useState("");
  const [prorrogacoesEditaveis, setProrrogacoesEditaveis] = useState<ProrrogacaoEditavel[]>([]);
  const [dataInicioPrazoPA, setDataInicioPrazoPA] = useState("");

  const [loading, setLoading] = useState(false);

  const resetForm = () => {
    setNumeroProcesso("");
    setParte("");
    setAssunto("");
    setDataEntrada(dataCivilAtual());
    setObservacoes("");
    setTipoPA("");
    setPostoEncarregado("");
    setNomeEncarregado("");
    setAssuntoSindicancia("");
    setEspecificidadesSindicancia("");
    setOmPresidenteConselho("");
    setProrrogacoesEditaveis([]);
    setDataInicioPrazoPA("");
  };

  const preencherParaEdicao = (p: Processo) => {
    setNumeroProcesso(p.numero || "");
    setParte(p.cliente || "");
    setAssunto(p.tipoAcao || "");
    setDataEntrada(p.dataEntrada || dataCivilAtual());
    setObservacoes(p.observacoes || "");

    setTipoPA(p.tipoPA || "");
    const conselhoPA = p.tipoPA === "Conselho de Disciplina" || p.tipoPA === "Conselho de Justificação";

    if (p.encarregado) {
      const partes = p.encarregado.split(" ");
      if (partes.length > 1) {
        setPostoEncarregado(partes[0]);
        setNomeEncarregado(partes.slice(1).join(" "));
      } else {
        setNomeEncarregado(p.encarregado);
      }
    }

    if (conselhoPA) {
      if (p.presidenteConselhoPosto) setPostoEncarregado(p.presidenteConselhoPosto);
      if (p.presidenteConselhoNome) setNomeEncarregado(p.presidenteConselhoNome);
      setOmPresidenteConselho(p.omPresidenteConselho || "");
    }

    if (p.tipoPA === "Sindicância" && p.tipoAcao) {
      const partes = p.tipoAcao.split(" - ");
      if (partes.length > 1) {
        setAssuntoSindicancia(partes[0]);
        setEspecificidadesSindicancia(partes.slice(1).join(" - "));
      }
    }

    const faixasProrrogacao = calcularFaixasProrrogacaoPA({
      tipoPA: p.tipoPA,
      dataInicioPrazo: p.dataInicioPrazo,
      dataAssinatura: p.dataAssinatura,
      prorrogacoes: p.prorrogacoes,
    });

    const listaEditavel = faixasProrrogacao.map((faixa, index) => ({
      dias: faixa.dias,
      doc: p.prorrogacoes?.[index]?.doc || "",
      inicio: faixa.inicio,
      fim: faixa.fim,
      em: p.prorrogacoes?.[index]?.em,
      por: p.prorrogacoes?.[index]?.por,
    }));

    setProrrogacoesEditaveis(listaEditavel);
    setDataInicioPrazoPA(p.dataInicioPrazo || "");
  };

  useEffect(() => {
    if (!open) {
      setTimeout(resetForm, 300);
    } else if (processo) {
      preencherParaEdicao(processo);
    } else {
      resetForm();
    }
  }, [open, processo]);

  const recalcularProrrogacoesComBase = useCallback((inicioPrazoBase: string, itens: ProrrogacaoEditavel[]) => {
    const dataBase = toDataCivil(inicioPrazoBase);
    if (!dataBase || itens.length === 0) return itens;

    const faixas = calcularFaixasProrrogacaoPA({
      tipoPA,
      dataInicioPrazo: dataBase,
      dataAssinatura: processo?.dataAssinatura,
      prorrogacoes: itens.map((item) => ({
        dias: Math.max(0, Math.trunc(Number(item.dias) || 0)),
        inicio: toDataCivil(item.inicio) || undefined,
        fim: toDataCivil(item.fim) || undefined,
      })),
    });

    return itens.map((item, index) => ({
      ...item,
      dias: faixas[index]?.dias ?? item.dias,
      inicio: faixas[index]?.inicio ?? item.inicio,
      fim: faixas[index]?.fim ?? item.fim,
    }));
  }, [tipoPA, processo?.dataAssinatura]);

  useEffect(() => {
    if (!processo?.id) return;
    if (!toDataCivil(dataInicioPrazoPA)) return;
    setProrrogacoesEditaveis((atual) => recalcularProrrogacoesComBase(dataInicioPrazoPA, atual));
  }, [dataInicioPrazoPA, processo?.id, tipoPA, recalcularProrrogacoesComBase]);

  const atualizarProrrogacao = (index: number, campo: "doc" | "dias" | "inicio" | "fim", valor: string) => {
    setProrrogacoesEditaveis((atual) => {
      const copia = [...atual];
      const item = { ...copia[index] };

      if (campo === "doc") item.doc = valor;

      if (campo === "dias") {
        const dias = Math.max(0, Math.trunc(Number(valor) || 0));
        item.dias = dias;
        if (toDataCivil(item.inicio)) item.fim = fimProrrogacaoPA(item.inicio, dias) || item.fim;
      }

      if (campo === "inicio") {
        item.inicio = toDataCivil(valor);
        if (item.inicio) item.fim = fimProrrogacaoPA(item.inicio, item.dias || 0) || item.fim;
      }

      // Fim antes do início não zera os dias aqui: o salvamento recusa com
      // mensagem (validarProrrogacoesPA) em vez de gravar "+0 dias".
      if (campo === "fim") {
        item.fim = toDataCivil(valor);
        const dias = diasProrrogacaoPA(item.inicio, item.fim);
        if (dias !== undefined) item.dias = dias;
      }

      copia[index] = item;
      return copia;
    });
  };

  const adicionarProrrogacaoEditavel = () => {
    setProrrogacoesEditaveis((atual) => {
      const ultimaFim = atual.length > 0 ? toDataCivil(atual[atual.length - 1].fim) : "";
      const inicio = inicioProrrogacaoPA(ultimaFim) || "";
      return [
        ...atual,
        {
          dias: 20,
          doc: "",
          inicio,
          fim: fimProrrogacaoPA(inicio, 20) || "",
        },
      ];
    });
  };

  const removerProrrogacaoEditavel = (index: number) => {
    setProrrogacoesEditaveis((atual) => atual.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (ehObservador) {
      toast.error("Modo Observador: o comando está delegado. Você não pode cadastrar processos até revogar ou o período terminar.");
      return;
    }

    // Validação na mesma ordem em que os campos aparecem no formulário.
    if (!tipoPA) {
      toast.error("Selecione o tipo de procedimento do PA.");
      return;
    }
    if (!numeroProcesso.trim()) {
      toast.error("Informe o número do processo.");
      return;
    }
    if (!parte.trim()) {
      toast.error("Informe a parte.");
      return;
    }

    const isSindicanciaPA = tipoPA === "Sindicância";
    const isConselhoPASelecionado = isConselhoPA(tipoPA);

    // V9.z — Campo "Assunto *" tinha o asterisco mas não era validado: salvar
    // vazio gravava um assunto vazio, que useProcessos.ts então exibia com o
    // texto genérico "Sem assunto" em todo lugar (card, detalhes, buscas).
    if (!isSindicanciaPA && !assunto.trim()) {
      toast.error("Informe o assunto do processo.");
      return;
    }

    if (isSindicanciaPA && !assuntoSindicancia) {
      toast.error("Selecione o assunto da Sindicância.");
      return;
    }
    if (isSindicanciaPA && !especificidadesSindicancia.trim()) {
      toast.error("Preencha as especificidades do assunto da Sindicância.");
      return;
    }
    if (isConselhoPASelecionado && !postoEncarregado) {
      toast.error("Selecione o posto do Presidente do Conselho.");
      return;
    }
    if (isConselhoPASelecionado && !nomeEncarregado.trim()) {
      toast.error("Informe o nome do Presidente do Conselho.");
      return;
    }
    if (isConselhoPASelecionado && !omPresidenteConselho.trim()) {
      toast.error("Informe a OM do Presidente do Conselho.");
      return;
    }
    if (!dataEntrada) {
      toast.error("Informe a data de entrada.");
      return;
    }

    if (processo?.id && usaPortariaPA(tipoPA)) {
      const erroProrrogacoes = validarProrrogacoesPA({
        tipoPA,
        dataInicioPrazo: toDataCivil(dataInicioPrazoPA) || processo.dataInicioPrazo,
        dataAssinatura: processo.dataAssinatura,
        prorrogacoes: prorrogacoesEditaveis,
      });
      if (erroProrrogacoes) {
        toast.error(erroProrrogacoes);
        return;
      }
    }

    if (!processo?.id) {
      if (!user?.uid || !user?.email) {
        toast.error("Sessão inválida. Faça login novamente antes de cadastrar o processo.");
        return;
      }

      const perfilCanonicoRef = doc(db, "usuarios", user.uid);
      const perfilCanonicoSnap = await getDoc(perfilCanonicoRef);

      if (!perfilCanonicoSnap.exists()) {
        toast.error("Seu perfil no Firestore não está sincronizado com o UID de acesso. Abra Gestão de Equipe e salve o cadastro deste usuário novamente.");
        return;
      }

      const perfilCanonico = perfilCanonicoSnap.data();
      const setorPerfilCanonico = inferirSetorPorCampos(
        perfilCanonico.setor,
        perfilCanonico.role,
        perfilCanonico.secao,
        perfilCanonico.cargo,
      );

      if (!ehAdminOuChefe && setorPerfilCanonico && setorPerfilCanonico !== "PA") {
        toast.error("Seu perfil no Firestore não está vinculado ao setor PA.");
        return;
      }
    }

    setLoading(true);

    try {
      const agora = Timestamp.now();
      const agoraISO = new Date().toISOString();
      const nomeBaseAutor = user?.nomeGuerra || user?.nome || user?.email?.split("@")[0] || "Sistema";
      const autorCadastro = user?.posto ? `${user.posto} ${nomeBaseAutor}`.trim() : nomeBaseAutor;
      const autorIdCadastro = user?.uid || "sistema";
      const autorEmailCadastro = user?.email || null;

      // V9.z — Padronização: assunto e nome do encarregado/presidente sempre
      // em maiúsculas, igual ao resto do sistema (ex.: "Parte").
      const assuntoFinal = (isSindicanciaPA
        ? `${assuntoSindicancia.trim()}${especificidadesSindicancia.trim() ? ` - ${especificidadesSindicancia.trim()}` : ""}`
        : assunto.trim()
      ).toUpperCase();

      const primeiraPortariaFormatada = usaPortariaPA(tipoPA)
        ? formatarPortaria(numeroProcesso)
        : numeroProcesso;

      const nomeEncarregadoPadronizado = nomeEncarregado.trim().toUpperCase();
      const encarregadoPrimeiro = `${postoEncarregado} ${nomeEncarregadoPadronizado}`.trim() || null;
      const encarregadoPresidente = `${postoEncarregado} ${nomeEncarregadoPadronizado}`.trim() || null;
      const encarregadoFinal = isConselhoPASelecionado ? encarregadoPresidente : encarregadoPrimeiro;

      // Verificação de duplicidade PA: só é duplicidade se portaria, parte e
      // responsável (encarregado / presidente do conselho) coincidirem. Uma mesma
      // portaria pode originar mais de um processo (partes/responsáveis distintos),
      // então checar apenas o número da portaria travava edições legítimas
      // (ex.: trocar o posto do encarregado de um Conselho já cadastrado).
      if (primeiraPortariaFormatada.trim()) {
        const q = query(
          collection(db, "processos"),
          where("setor", "==", "PA"),
          where("numeroProcesso", "==", primeiraPortariaFormatada.trim())
        );
        const querySnapshot = await getDocs(q);

        const parteNormalizada = parte.trim().toLowerCase();
        const encarregadoNormalizado = (encarregadoFinal || "").trim().toLowerCase();

        let isDuplicate = false;
        // V9.z — Mesma portaria com parte/encarregado diferentes continua
        // permitida (motivo no comentário acima), mas não pode passar
        // batido sem nenhum aviso — fica fácil digitar o mesmo número por
        // engano achando que é um PA novo. Alerta, sem bloquear o cadastro.
        let existeMesmaPortariaOutroProcesso = false;
        querySnapshot.forEach((docSnap) => {
          if (processo?.id && docSnap.id === processo.id) return;

          const outro = docSnap.data() as Record<string, unknown>;
          const outraParte = String(outro.parte || "").trim().toLowerCase();
          const outroEncarregado = String(outro.encarregado || "").trim().toLowerCase();

          if (outraParte === parteNormalizada && outroEncarregado === encarregadoNormalizado) {
            isDuplicate = true;
          } else {
            existeMesmaPortariaOutroProcesso = true;
          }
        });

        if (!isDuplicate && existeMesmaPortariaOutroProcesso) {
          toast.warning(`Atenção: já existe outro processo cadastrado com a portaria ${primeiraPortariaFormatada.trim()} (parte/responsável diferentes). Confira se o número está correto.`);
        }

        if (isDuplicate) {
          toast.error(`Já existe um processo cadastrado com a portaria ${primeiraPortariaFormatada.trim()}, mesma parte e mesmo responsável.`);
          setLoading(false);
          return;
        }
      }

      // V4.7: payload sanitizado. Removidos campos legados (status, fluxoIPM,
      // emDiligencia, aguardandoAssinaturaCmt). O motor V4 (situacaoFluxoPA)
      // é injetado apenas na criação; updates não tocam no estado do fluxo.
      const dados: Record<string, unknown> = {
        numeroProcesso: primeiraPortariaFormatada.trim(),
        parte: parte.trim(),
        assunto: assuntoFinal,
        dataEntrada,
        observacoes: observacoes.trim() || null,
        setor: "PA",
        criadoEm: processo?.id ? undefined : agora,
        atualizadoEm: agora,
        userId: user!.uid,
        userEmail: user!.email,
        criadoPorNome: autorCadastro,
        criadoPorUid: autorIdCadastro,
        criadoPorEmail: autorEmailCadastro,

        tipoPA,
        encarregado: encarregadoFinal,
      };

      // V5.2 — payload inicial conforme o motor do tipoPA.
      //   • Investigação Preliminar / Requerimento Administrativo / Outros → motor IP (ping-pong).
      //   • Conselho de Disciplina/Justificação → motor Conselho.
      //   • Demais (IPM, Sindicância) → motor PA padrão.
      const tNorm = tipoPA.trim().toLowerCase();
      const ehRequerimentoAdministrativo = tNorm === "requerimento administrativo";
      const ehIPouOutros =
        tNorm === "investigação preliminar"
        || tNorm === "investigacao preliminar"
        || tNorm === "outros"
        || ehRequerimentoAdministrativo;

      if (!processo?.id) {
        if (ehIPouOutros) {
          dados.situacaoFluxoIP = "MESA_ASSESSOR";
        } else if (isConselhoPASelecionado) {
          dados.situacaoFluxoConselho = "FAZENDO_PORTARIA";
        } else {
          dados.situacaoFluxoPA = "FAZENDO_PORTARIA";
        }
        dados.finalizado = false;
      }

      // V9.x — Requerimento Administrativo tem prazo geral fixo (30 dias),
      // corrido desde a entrada — diferente de IP/Outros, que não têm prazo
      // automático. dataInicioPrazo é o que calcularPrazoFinalPA usa como
      // base do cálculo (ver obterRegraPrazoPA em lib/prazo.ts).
      if (ehRequerimentoAdministrativo) {
        const dataInicioPrazoRA = toDataCivil(dataEntrada);
        if (dataInicioPrazoRA) {
          dados.dataInicioPrazo = dataInicioPrazoRA;
        }
      }

      if (isSindicanciaPA) {
        dados.assuntoSindicancia = assuntoSindicancia.toUpperCase();
        dados.especificidadesAssunto = especificidadesSindicancia.trim().toUpperCase();
      }

      if (isConselhoPASelecionado) {
        dados.presidenteConselhoPosto = postoEncarregado;
        dados.presidenteConselhoNome = nomeEncarregadoPadronizado;
        dados.omPresidenteConselho = omPresidenteConselho.trim();
      }

      if (processo?.id && !ehIPouOutros) {
        const dataInicioPAEditada = toDataCivil(dataInicioPrazoPA) || toDataCivil(processo.dataInicioPrazo || "");
        if (dataInicioPAEditada) {
          dados.dataInicioPrazo = dataInicioPAEditada;
        }

        const prorrogacoesBase = prorrogacoesEditaveis.map((item) => ({
          dias: Math.max(0, Math.trunc(Number(item.dias) || 0)),
          doc: (item.doc || "").trim() || "Documento não informado",
          inicio: toDataCivil(item.inicio) || undefined,
          fim: toDataCivil(item.fim) || undefined,
          em: item.em || undefined,
          por: item.por || undefined,
        }));

        const faixasRecalculadas = dataInicioPAEditada
          ? calcularFaixasProrrogacaoPA({
              tipoPA,
              dataInicioPrazo: dataInicioPAEditada,
              dataAssinatura: processo.dataAssinatura,
              prorrogacoes: prorrogacoesBase,
            })
          : [];

        const prorrogacoesNormalizadas = prorrogacoesBase.map((item, index) => ({
          ...item,
          inicio: faixasRecalculadas[index]?.inicio || item.inicio,
          fim: faixasRecalculadas[index]?.fim || item.fim,
        }));

        dados.prorrogacoes = prorrogacoesNormalizadas;

        const prazoCalculado = calcularPrazoFinalPA({
          tipoPA,
          dataInicioPrazo: dataInicioPAEditada || processo.dataInicioPrazo,
          dataAssinatura: processo.dataAssinatura,
          prorrogacoes: prorrogacoesNormalizadas,
        });

        if (prazoCalculado) {
          dados.prazoFatal = prazoCalculado;
          dados.finalPrazo = prazoCalculado;
          // Override manual: como o cadastro recalcula explicitamente com base nas
          // prorrogações editadas, gravamos o override para impedir que o useProcessos
          // resete o valor a partir de tipoPA + diasIniciais.
          dados.prazoFatalOverride = prazoCalculado;
        }
      }

      if (processo?.id) {
        const processoRef = doc(db, "processos", processo.id);
        // O histórico diz o que mudou (antes → depois), comparando com o
        // documento como está gravado agora.
        const snapAntes = await getDoc(processoRef);
        const alteracoes = descreverAlteracoesCadastroPA(
          (snapAntes.exists() ? snapAntes.data() : {}) as Record<string, unknown>,
          dados,
        );
        const msgAtualizacao = alteracoes.length > 0
          ? `Dados do processo atualizados — ${alteracoes.join(" | ")}.`
          : "Processo salvo sem alteração nos dados.";

        const {
          criadoEm: _,
          userId: _uid,
          userEmail: _email,
          criadoPorUid: _cpUid,
          criadoPorEmail: _cpEmail,
          ...dadosUpdate
        } = dados;

        const payloadUpdate = sanitizarPayload({
          ...dadosUpdate,
          atualizadoEm: agora,
          atualizadoPorNome: autorCadastro,
          descricao: msgAtualizacao,
        });

        await updateDoc(processoRef, payloadUpdate as Record<string, unknown>);

        const historicoCol = collection(db, "processos", processo.id, "historico");
        await addDoc(historicoCol, {
          autor: autorCadastro,
          autorId: autorIdCadastro,
          texto: msgAtualizacao,
          timestamp: agoraISO,
        });

        const mensagensRef = doc(db, "mensagens", processo.id);
        const mensagensSnap = await getDoc(mensagensRef);
        const historicoExistente = mensagensSnap.exists() ? (mensagensSnap.data()?.historico || []) : [];
        await setDoc(mensagensRef, {
          historico: [
            ...historicoExistente,
            {
              id: crypto.randomUUID(),
              autor: autorCadastro,
              autorId: autorIdCadastro,
              texto: msgAtualizacao,
              timestamp: agoraISO,
            },
          ],
        });

        toast.success("Processo atualizado com sucesso!");
      } else {
        const msgCadastro = `Processo Cadastrado por ${autorCadastro}.`;
        dados.descricao = msgCadastro;
        dados.ativo = true;

        const processoRef = await addDoc(collection(db, "processos"), sanitizarPayload(dados) as Record<string, unknown>);

        const historicoCol = collection(db, "processos", processoRef.id, "historico");
        await addDoc(historicoCol, {
          autor: autorCadastro,
          autorId: autorIdCadastro,
          texto: msgCadastro,
          timestamp: agoraISO,
        });

        await setDoc(doc(db, "mensagens", processoRef.id), {
          historico: [
            {
              id: crypto.randomUUID(),
              autor: autorCadastro,
              autorId: autorIdCadastro,
              texto: msgCadastro,
              timestamp: agoraISO,
            },
          ],
        });

        // Investigação Preliminar/Outros não têm coluna fixa de tipo — se
        // fossem auto-distribuídos para quem cadastrou, virariam uma coluna
        // nova com o nome do cadastrante em vez de cair em "Aguardando
        // Distribuição" (mesmo comportamento do DU). Sindicância/IPM/Conselho
        // têm coluna própria e continuam sendo distribuídos normalmente.
        if (user && !ehIPouOutros) {
          await addDoc(collection(db, "distribuicoes"), {
            processoId: processoRef.id,
            assessorId: user.uid,
            assessorNome: autorCadastro,
            prazo: "",
            prioridade: "Normal",
            dataDistribuicao: agoraISO,
          });
        }

        toast.success(
          ehIPouOutros
            ? "PA Cadastrado e enviado para Aguardando Distribuição!"
            : "PA Cadastrado e distribuído para a sua mesa!",
        );
      }

      onOpenChange(false);
      onSuccess?.();
    } catch (error: unknown) {
      const err = error as { code?: string; message?: string };
      registrarErro("CadastroPA.handleSubmit", error, { processoId: processo?.id });
      if (err?.code === "permission-denied") {
        toast.error("Sem permissão para criar processo. Verifique se o perfil deste usuário está salvo em /usuarios/{uid} com o setor correto.");
      } else {
        toast.error(`Erro ao salvar: ${err?.message || "Erro desconhecido"}`);
      }
    } finally {
      setLoading(false);
    }
  };

  // V5.3: bloco UI dependente de `fluxoIPM` removido (campo legado).
  const mostrarEncarregado = aceitaDiligencia(tipoPA);
  const mostrarPresidenteConselho = isConselhoPA(tipoPA);
  const mostrarAssuntoSindicancia = tipoPA === "Sindicância";
  // Investigação Preliminar/Outros não têm portaria nem prazo regulamentar —
  // seguem o motor IP (ping-pong), então o painel de prazo/prorrogações não
  // se aplica a eles (evita calcular um prazo fatal que não existe na prática).
  const mostrarPrazoEProrrogacoes = usaPortariaPA(tipoPA);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-5xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>{processo ? "Editar Processo PA" : "Cadastrar Processo PA"}</DialogTitle>
          <DialogDescription>
            {processo ? "Atualize as informações do processo PA." : "Preencha os dados para cadastrar um novo processo PA."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <SecaoFormulario titulo="Procedimento" className="border-purple-200 bg-purple-50">
            <div className="space-y-2">
              <Label htmlFor="tipoPA" className="uppercase text-xs font-bold text-purple-900">Tipo de Procedimento (PA) *</Label>
              <Select value={tipoPA} onValueChange={setTipoPA}>
                <SelectTrigger id="tipoPA">
                  <SelectValue placeholder="Selecione..." />
                </SelectTrigger>
                <SelectContent>
                  {TIPOS_PA.map((tipo) => (
                    <SelectItem key={tipo} value={tipo}>{tipo}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </SecaoFormulario>

          {/* V4.7: bloco "Fluxo de Sindicância" removido (campo legado fluxoIPM). */}

          <SecaoFormulario titulo="Identificação">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label htmlFor="numeroProcesso" className="uppercase text-xs font-semibold">Número da Portaria / Ano *</Label>
                  <BotaoGerarReferencia setor="PA" onGerar={setNumeroProcesso} valorAtual={numeroProcesso} disabled={loading} />
                </div>
                <Input id="numeroProcesso" value={numeroProcesso} onChange={(e) => setNumeroProcesso(e.target.value)} placeholder="Ex: Portaria Nr 12/2026" />
              </div>

              <div className="space-y-2">
                <Label htmlFor="parte" className="uppercase text-xs font-semibold">Parte / Interessado *</Label>
                <Input id="parte" value={parte} onChange={(e) => setParte(e.target.value.toUpperCase())} placeholder="Nome" className="uppercase" />
              </div>
            </div>

            {mostrarAssuntoSindicancia ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="assuntoSindicancia">Assunto da Sindicância *</Label>
                  <Select value={assuntoSindicancia} onValueChange={setAssuntoSindicancia}>
                    <SelectTrigger id="assuntoSindicancia">
                      <SelectValue placeholder="Selecione..." />
                    </SelectTrigger>
                    <SelectContent>
                      {assuntosPASindicancia.map((ass) => (
                        <SelectItem key={ass} value={ass}>{ass}</SelectItem>
                      ))}
                      {!!assuntoSindicancia && !assuntosPASindicancia.includes(assuntoSindicancia) && (
                        <SelectItem value={assuntoSindicancia}>{assuntoSindicancia}</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="especificidades">Especificidades *</Label>
                  <Textarea id="especificidades" value={especificidadesSindicancia} onChange={(e) => setEspecificidadesSindicancia(e.target.value)} rows={3} />
                </div>
              </>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="assunto">Assunto *</Label>
                <Input id="assunto" value={assunto} onChange={(e) => setAssunto(e.target.value)} placeholder="Descreva o assunto do processo" />
              </div>
            )}
          </SecaoFormulario>

          {mostrarEncarregado && (
            <SecaoFormulario titulo="Encarregado">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="postoEncarregado">Posto *</Label>
                  <Select value={postoEncarregado} onValueChange={setPostoEncarregado}>
                    <SelectTrigger id="postoEncarregado"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                    <SelectContent>
                      {POSTOS_ENCARREGADO.map((posto) => (
                        <SelectItem key={posto} value={posto}>{posto}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="nomeEncarregado">Nome *</Label>
                  <Input id="nomeEncarregado" value={nomeEncarregado} onChange={(e) => setNomeEncarregado(e.target.value)} />
                </div>
              </div>
            </SecaoFormulario>
          )}

          {mostrarPresidenteConselho && (
            <SecaoFormulario titulo="Presidente do Conselho">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="postoPresidenteConselho">Posto *</Label>
                  <Select value={postoEncarregado} onValueChange={setPostoEncarregado}>
                    <SelectTrigger id="postoPresidenteConselho"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                    <SelectContent>
                      {POSTOS_CONSELHO.map((posto) => (
                        <SelectItem key={posto} value={posto}>{posto}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="nomePresidenteConselho">Nome *</Label>
                  <Input id="nomePresidenteConselho" value={nomeEncarregado} onChange={(e) => setNomeEncarregado(e.target.value)} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="omPresidenteConselho">OM do Presidente *</Label>
                  <Input id="omPresidenteConselho" value={omPresidenteConselho} onChange={(e) => setOmPresidenteConselho(e.target.value)} />
                </div>
              </div>
            </SecaoFormulario>
          )}

          <SecaoFormulario titulo="Datas e prazos">
            <div className="space-y-2">
              <Label htmlFor="dataEntrada" className="uppercase text-xs font-semibold">Data de Entrada *</Label>
              <Input id="dataEntrada" type="date" value={dataEntrada} onChange={(e) => setDataEntrada(e.target.value)} className="sm:max-w-[50%]" />
            </div>

            {processo?.id && mostrarPrazoEProrrogacoes && (
              <div className="space-y-2">
                <Label htmlFor="dataInicioPrazoPA" className="text-sm font-semibold text-sky-900">Data inicial da contagem do prazo</Label>
                <Input id="dataInicioPrazoPA" type="date" value={dataInicioPrazoPA} onChange={(e) => setDataInicioPrazoPA(e.target.value)} className="sm:max-w-[50%]" />
              </div>
            )}
          </SecaoFormulario>

          {processo?.id && mostrarPrazoEProrrogacoes && (
            <SecaoFormulario titulo="Prorrogações (editar início e fim)" className="border-amber-200 bg-amber-50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {/* V9.31 — IPM só tem direito a 1 prorrogação regulamentar (a
                    do Cmt, com publicação, 20 dias) — uma 2ª só é possível
                    via diligências complementares (fluxo/portaria à parte),
                    não por aqui. */}
                {tipoPA === "IPM" && prorrogacoesEditaveis.length >= 1 ? (
                  <span className="text-[11px] text-amber-800 italic">
                    IPM só tem direito a 1 prorrogação (Cmt). Diligências complementares seguem à parte.
                  </span>
                ) : (
                  <Button type="button" variant="outline" className="border-amber-300 text-amber-800" onClick={adicionarProrrogacaoEditavel}>+ Nova prorrogação</Button>
                )}
              </div>

              {prorrogacoesEditaveis.length === 0 ? (
                <p className="text-xs text-amber-800">Sem prorrogações registradas.</p>
              ) : (
                <div className="space-y-3">
                  {prorrogacoesEditaveis.map((item, index) => (
                    <div key={`prorrogacao-edit-${index}`} className="rounded-md border border-amber-200 bg-white p-3 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Documento</Label>
                          <Input value={item.doc} onChange={(e) => atualizarProrrogacao(index, "doc", e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Dias</Label>
                          <Input type="number" min={0} value={item.dias} onChange={(e) => atualizarProrrogacao(index, "dias", e.target.value)} />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Início da prorrogação</Label>
                          <Input type="date" value={item.inicio} onChange={(e) => atualizarProrrogacao(index, "inicio", e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Fim da prorrogação</Label>
                          <Input type="date" value={item.fim} onChange={(e) => atualizarProrrogacao(index, "fim", e.target.value)} />
                        </div>
                        <div className="flex items-end">
                          <Button type="button" variant="outline" className="w-full border-red-300 text-red-700" onClick={() => removerProrrogacaoEditavel(index)}>Remover</Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SecaoFormulario>
          )}

          <SecaoFormulario titulo="Observações">
            <div className="space-y-2">
              <Label className="uppercase text-xs font-semibold">Observações / Informações Iniciais</Label>
              <RichTextEditor
                value={observacoes}
                onChange={setObservacoes}
                minRows={3}
              />
            </div>
          </SecaoFormulario>

          <DialogFooter className={CLASSE_RODAPE_FORMULARIO}>
            <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => onOpenChange(false)} disabled={loading}>Cancelar</Button>
            <Button type="submit" className="w-full sm:w-auto" disabled={loading}>{loading ? "Salvando..." : (processo ? "Atualizar" : "Salvar Processo")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
