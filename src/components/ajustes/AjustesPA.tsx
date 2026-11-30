import React, { useState } from "react";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { ChevronDown, Settings2, Plus, CaseUpper } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { DndContext, DragOverlay, closestCenter } from "@dnd-kit/core";
import { SortableAssuntoRow, AssuntoDragPreview } from "./SortableItem";
import type { SiteSettings, PAInProgressColumnSetting, ColumnTabSetting } from "@/types/siteSettings";
import { collection, doc, getDocs, query, where, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { toast } from "sonner";

interface AjustesPAProps {
  form: SiteSettings;
  openPA: boolean;
  setOpenPA: (open: boolean) => void;
  openPAAssuntos: boolean;
  setOpenPAAssuntos: (open: boolean) => void;
  openPAPrazos: boolean;
  setOpenPAPrazos: (open: boolean) => void;
  openPAAbas: boolean;
  setOpenPAAbas: (open: boolean) => void;
  openPAFluxo: boolean;
  setOpenPAFluxo: (open: boolean) => void;
  modoPAAvancado: boolean;
  setModoPAAvancado: React.Dispatch<React.SetStateAction<boolean>>;
  selectedPAPreviewColumnId: string;
  setSelectedPAPreviewColumnId: (id: any) => void;
  selectedPAPreviewTabId: string;
  setSelectedPAPreviewTabId: (id: any) => void;
  assuntoPAIds: string[];
  novoAssuntoPA: string;
  setNovoAssuntoPA: (val: string) => void;
  addAssuntoPA: () => void;
  updateAssuntoPA: (index: number, value: string) => void;
  removeAssuntoPA: (index: number) => void;
  updateField: (field: any, val: any) => void;
  paPreviewColumns: PAInProgressColumnSetting[];
  paPreviewTabs: ColumnTabSetting[];
  paFlowVisual: { padrao: any[]; conselho: any[] };
  handlePAFlowDragEnd: (track: any, event: any) => void;
  selectedFlowActionIndex: number | null;
  setSelectedFlowActionIndex: (index: number | null) => void;
  selectedFlowAction: any;
  selectedFlowEditorRef: React.RefObject<HTMLDivElement | null>;
  dragAssuntoPAId: string | null;
  dragAssuntoPALabel: string;
  handleDragStartPA: (event: any) => void;
  handleDragCancelPA: () => void;
  handleDragEndPA: (event: any) => void;
  DndContext: any;
  SortableContext: any;
  DragOverlay: any;
  sensors: any;
  closestCenter: any;
  verticalListSortingStrategy: any;
  SortableAssuntoRow: any;
  AssuntoDragPreview: any;
  SortableFlowActionCard: any;
}

export default function AjustesPA(props: AjustesPAProps) {
  const {
    form, openPA, setOpenPA, openPAAssuntos, setOpenPAAssuntos, openPAPrazos, setOpenPAPrazos,
    assuntoPAIds, novoAssuntoPA, setNovoAssuntoPA, addAssuntoPA, updateAssuntoPA, removeAssuntoPA,
    updateField, sensors, closestCenter, verticalListSortingStrategy, SortableAssuntoRow, AssuntoDragPreview,
    handleDragStartPA, handleDragCancelPA, handleDragEndPA, dragAssuntoPAId, dragAssuntoPALabel
  } = props;

  const [padronizando, setPadronizando] = useState(false);

  // V9.z — Migração única: uppercase em encarregado/assunto de TODOS os PA já
  // cadastrados, para alinhar com o que o Cadastro passa a salvar sozinho daqui
  // pra frente. Roda no navegador, com a sessão já autenticada do admin — mesma
  // ideia do "Backup Local" (AjustesSite), só que escrevendo em vez de exportar.
  const handlePadronizarMaiusculas = async () => {
    if (!window.confirm(
      "Isso vai colocar em maiúsculas o Encarregado e o Assunto de TODOS os processos de PA já "
      + "cadastrados (inclusive Presidente do Conselho). Não dá pra desfazer em massa depois. Continuar?",
    )) {
      return;
    }
    setPadronizando(true);
    try {
      const snap = await getDocs(query(collection(db, "processos"), where("setor", "==", "PA")));
      const CAMPOS_TEXTO = ["encarregado", "assunto", "assuntoSindicancia", "especificidadesAssunto", "presidenteConselhoNome"] as const;

      const pendentes: { id: string; patch: Record<string, string> }[] = [];
      snap.forEach((docSnap) => {
        const dados = docSnap.data() as Record<string, unknown>;
        const patch: Record<string, string> = {};
        for (const campo of CAMPOS_TEXTO) {
          const valor = dados[campo];
          if (typeof valor === "string" && valor.trim() && valor !== valor.toUpperCase()) {
            patch[campo] = valor.toUpperCase();
          }
        }
        if (Object.keys(patch).length > 0) {
          pendentes.push({ id: docSnap.id, patch });
        }
      });

      if (pendentes.length === 0) {
        toast.success("Nenhum processo de PA precisava de ajuste — já estava tudo padronizado.");
        return;
      }

      // Lotes de 450 (limite do Firestore é 500 operações por batch).
      for (let i = 0; i < pendentes.length; i += 450) {
        const lote = pendentes.slice(i, i + 450);
        const batch = writeBatch(db);
        lote.forEach(({ id, patch }) => {
          batch.update(doc(db, "processos", id), patch);
        });
        await batch.commit();
      }

      toast.success(`${pendentes.length} processo(s) de PA padronizado(s) em maiúsculas.`);
    } catch (error) {
      console.error("Erro ao padronizar maiúsculas dos processos PA:", error);
      toast.error("Não foi possível padronizar os processos. Veja o console para detalhes.");
    } finally {
      setPadronizando(false);
    }
  };

  return (
    <Collapsible open={openPA} onOpenChange={setOpenPA}>
      <div className="rounded-2xl border border-border bg-background/40 p-4">
        <CollapsibleTrigger className="flex w-full items-center justify-between text-left">
          <div>
            <h4 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-slate-700">
              <Settings2 className="h-4 w-4 text-purple-600" /> Setor Processos Administrativos
            </h4>
            <p className="mt-1 text-xs text-muted-foreground">Prazos e Assuntos de PA.</p>
          </div>
          <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${openPA ? "rotate-180" : ""}`} />
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-4 space-y-4">

          {/* V9.z — Migração única: padroniza em maiúsculas o que já está
              cadastrado. Daqui pra frente o próprio Cadastro já salva assim. */}
          <div className="rounded-xl border border-border bg-muted/20 p-3 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-700">Padronizar Maiúsculas</p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Coloca em maiúsculas o Encarregado e o Assunto de todos os PA já cadastrados (uma vez só).
              </p>
            </div>
            <Button type="button" size="sm" variant="outline" disabled={padronizando} onClick={() => void handlePadronizarMaiusculas()}>
              <CaseUpper className="h-3.5 w-3.5 mr-1.5" /> {padronizando ? "Padronizando..." : "Padronizar Agora"}
            </Button>
          </div>

          {/* SEÇÃO ASSUNTOS */}
          <Collapsible open={openPAAssuntos} onOpenChange={setOpenPAAssuntos}>
            <section className="space-y-4">
              <CollapsibleTrigger className="flex w-full items-center justify-between text-left">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">Assuntos PA</h4>
                <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${openPAAssuntos ? "rotate-180" : ""}`} />
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2 space-y-3">
                <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={handleDragStartPA} onDragCancel={handleDragCancelPA} onDragEnd={handleDragEndPA}>
                  <SortableContext items={assuntoPAIds} strategy={verticalListSortingStrategy}>
                    <div className="space-y-2">
                      {form.assuntosPASindicancia.map((assunto, index) => (
                        <SortableAssuntoRow key={assuntoPAIds[index] || index} id={assuntoPAIds[index]} value={assunto} placeholder="Digite o assunto" onChange={(val: string) => updateAssuntoPA(index, val)} onDelete={() => removeAssuntoPA(index)} />
                      ))}
                    </div>
                  </SortableContext>
                  <DragOverlay>{dragAssuntoPAId ? <AssuntoDragPreview label={dragAssuntoPALabel} /> : null}</DragOverlay>
                </DndContext>
                <div className="flex gap-2">
                  <Input value={novoAssuntoPA} onChange={(e) => setNovoAssuntoPA(e.target.value)} placeholder="Novo assunto PA" />
                  <Button type="button" variant="secondary" onClick={addAssuntoPA}>
                    <Plus className="mr-2 h-4 w-4" /> Adicionar
                  </Button>
                </div>
              </CollapsibleContent>
            </section>
          </Collapsible>

          {/* SEÇÃO PRAZOS */}
          <Collapsible open={openPAPrazos} onOpenChange={setOpenPAPrazos}>
            <section className="space-y-4 border-t border-border pt-5">
              <CollapsibleTrigger className="flex w-full items-center justify-between text-left">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">Prazos Processuais de PA</h4>
                <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${openPAPrazos ? "rotate-180" : ""}`} />
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <p className="text-xs text-muted-foreground mb-3">
                  "Tolerância" é a folga após o prazo final vencer antes do processo virar "vencido crítico" nas
                  telas e no alerta da chefia — não move nem altera nada no processo automaticamente, só reforça o aviso visual.
                </p>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4 md:col-span-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-purple-700">IPM</p>
                    <div className="grid gap-4 md:grid-cols-4 mt-3">
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Prazo Inicial (dias)</Label>
                        <Input type="number" min={1} value={form.prazoIPMInicialDias} onChange={(e) => updateField("prazoIPMInicialDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Prorrogação (dias)</Label>
                        <Input type="number" min={1} value={form.prazoIPMProrrogacaoDias} onChange={(e) => updateField("prazoIPMProrrogacaoDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Diligência Complementar (dias)</Label>
                        <Input type="number" min={1} value={form.prazoIPMDiligenciaComplementarDias} onChange={(e) => updateField("prazoIPMDiligenciaComplementarDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Tolerância (dias)</Label>
                        <Input type="number" min={0} value={form.prazoToleranciaIPMDias} onChange={(e) => updateField("prazoToleranciaIPMDias", Math.max(0, e.target.valueAsNumber || 0))} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4 md:col-span-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-purple-700">Sindicância</p>
                    <div className="grid gap-4 md:grid-cols-4 mt-3">
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Prazo Inicial (dias)</Label>
                        <Input type="number" min={1} value={form.prazoSindicanciaInicialDias} onChange={(e) => updateField("prazoSindicanciaInicialDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Prorrogação (dias)</Label>
                        <Input type="number" min={1} value={form.prazoSindicanciaProrrogacaoDias} onChange={(e) => updateField("prazoSindicanciaProrrogacaoDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Diligência Complementar (dias)</Label>
                        <Input type="number" min={1} value={form.prazoSindicanciaDiligenciaComplementarDias} onChange={(e) => updateField("prazoSindicanciaDiligenciaComplementarDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label className="min-h-[2.25rem] flex items-end">Tolerância (dias)</Label>
                        <Input type="number" min={0} value={form.prazoToleranciaSindicanciaDias} onChange={(e) => updateField("prazoToleranciaSindicanciaDias", Math.max(0, e.target.valueAsNumber || 0))} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4 md:col-span-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-purple-700">Conselho</p>
                    <div className="grid gap-4 md:grid-cols-3 mt-3">
                      <div>
                        <Label>Prazo Inicial (dias)</Label>
                        <Input type="number" min={1} value={form.prazoConselhoInicialDias} onChange={(e) => updateField("prazoConselhoInicialDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label>Prorrogação (dias)</Label>
                        <Input type="number" min={1} value={form.prazoConselhoProrrogacaoDias} onChange={(e) => updateField("prazoConselhoProrrogacaoDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label>Tolerância (dias)</Label>
                        <Input type="number" min={0} value={form.prazoToleranciaConselhoDias} onChange={(e) => updateField("prazoToleranciaConselhoDias", Math.max(0, e.target.valueAsNumber || 0))} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 rounded-2xl border border-border bg-muted/20 p-4 md:col-span-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-purple-700">Solução / Parecer</p>
                    <p className="text-[11px] text-muted-foreground">
                      Comuns a IPM, Sindicância e Conselho — não variam por tipo.
                    </p>
                    <div className="grid gap-4 md:grid-cols-2 mt-3">
                      <div>
                        <Label>Prazo para Solução (dias)</Label>
                        <Input type="number" min={1} value={form.prazoSolucaoDias} onChange={(e) => updateField("prazoSolucaoDias", e.target.valueAsNumber || 0)} />
                      </div>
                      <div>
                        <Label>Prazo para Assinatura da Solução (dias)</Label>
                        <Input type="number" min={1} value={form.prazoAssinaturaSolucaoDias} onChange={(e) => updateField("prazoAssinaturaSolucaoDias", e.target.valueAsNumber || 0)} />
                      </div>
                    </div>
                  </div>
                </div>
              </CollapsibleContent>
            </section>
          </Collapsible>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}