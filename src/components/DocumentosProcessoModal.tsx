import { ArrowDownLeft, ArrowUpRight, FileText } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatarData } from "@/lib/prazo";
import { listarDocumentos, type DocumentoLinha } from "@/lib/documentosProcesso";
import type { Processo } from "@/types/processo";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  processo: Processo;
}

function Linha({ doc, textoData }: { doc: DocumentoLinha; textoData: string }) {
  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      {doc.rotulo && (
        <p className="mb-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-600">{doc.rotulo}</p>
      )}
      <p className="break-words text-sm font-semibold text-slate-800">{doc.numero}</p>
      {doc.detalhe && <p className="text-[11px] text-slate-500">{doc.detalhe}</p>}
      <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-slate-600">
        {doc.data && (
          <span>
            {textoData} <strong>{formatarData(doc.data)}</strong>
          </span>
        )}
        {doc.prazo && (
          <span>
            Prazo <strong>{formatarData(doc.prazo)}</strong>
          </span>
        )}
        {!doc.data && !doc.prazo && <span className="italic text-slate-400">Sem data registrada</span>}
      </p>
    </li>
  );
}

function Secao({
  titulo,
  icone,
  vazio,
  itens,
  textoData,
}: {
  titulo: string;
  icone: React.ReactNode;
  vazio: string;
  itens: DocumentoLinha[];
  textoData: string;
}) {
  return (
    <section aria-label={titulo} className="space-y-2">
      <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500">
        {icone} {titulo} ({itens.length})
      </h4>
      {itens.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-xs italic text-slate-400">{vazio}</p>
      ) : (
        <ul className="space-y-2">
          {itens.map((d, i) => (
            <Linha key={`${d.numero}-${i}`} doc={d} textoData={textoData} />
          ))}
        </ul>
      )}
    </section>
  );
}

// Só os documentos do processo (enviados e recebidos), para consulta rápida
// no celular — sem as demais informações do cartão.
export function DocumentosProcessoModal({ open, onOpenChange, processo }: Props) {
  const docs = listarDocumentos(processo);
  const ehPA = String(processo.setor || processo.tipo || "").trim().toUpperCase() === "PA";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="block w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-y-auto overscroll-contain p-4 sm:p-6">
        <DialogHeader className="mb-4">
          <DialogTitle className="flex items-center gap-2">
            <span className={`rounded px-2 py-0.5 text-xs font-bold ${ehPA ? "bg-purple-100 text-purple-700" : "bg-sky-100 text-sky-700"}`}>
              {ehPA ? "PA" : "DU"}
            </span>
            <span className="break-all font-mono text-sm">{processo.numero}</span>
          </DialogTitle>
          <DialogDescription className="break-words">
            Documentos · {processo.cliente}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <Secao
            titulo="Enviados"
            icone={<ArrowUpRight className="h-4 w-4 text-sky-500" />}
            vazio="Nenhum documento enviado."
            itens={docs.enviados}
            textoData="Enviado em"
          />
          <Secao
            titulo="Recebidos"
            icone={<ArrowDownLeft className="h-4 w-4 text-sky-500" />}
            vazio="Nenhum documento recebido."
            itens={docs.recebidos}
            textoData="Recebido em"
          />
          {docs.registrados.length > 0 && (
            <Secao
              titulo="Outros documentos"
              icone={<FileText className="h-4 w-4 text-sky-500" />}
              vazio=""
              itens={docs.registrados}
              textoData="Registrado em"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
