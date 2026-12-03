import { CalendarIcon } from "lucide-react";
import {
  AcaoPrincipal,
  AssinaturaDestino,
  AVISO_PRAZO_NAO_UTIL_CLASS,
  DOC_INPUT_CLASS,
  DOC_LABEL_CLASS,
  LABEL_ACAO,
  LABEL_ASSINATURA_DESTINO,
  avisoPrazoNaoUtil,
  avisoPrazoAposFatal,
  docContainerClass,
  docRadioClass,
} from "./shared";
import { CamposDocumento } from "./CamposDocumento";
import { CabecalhoReiteracao, type ReiteracaoEmCurso } from "./CabecalhoReiteracao";

interface MesaChefiaProps {
  reiteracao?: ReiteracaoEmCurso | null;
  prazoFatal?: string;
  assinaturaDestino: AssinaturaDestino;
  acaoPrincipal: AcaoPrincipal;
  numeroDocumentoDU: string;
  setNumeroDocumentoDU: (v: string) => void;
  possuiPrazoDU: boolean;
  setPossuiPrazoDU: (v: boolean) => void;
  dataPrazo: string;
  setDataPrazo: (v: string) => void;
  incluiDiexExterno: boolean;
  setIncluiDiexExterno: (v: boolean) => void;
  incluiOficioExterno: boolean;
  setIncluiOficioExterno: (v: boolean) => void;
  numeroDiexExterno: string;
  setNumeroDiexExterno: (v: string) => void;
  numeroOficioExterno: string;
  setNumeroOficioExterno: (v: string) => void;
}

// V2.7 — Mesa da Chefia: apenas formulário. O botão universal "Despachar /
// Encaminhar" no rodapé do orquestrador roteia entre Assinar (chefe) e
// Aprovar/SPED (chem/cmt) com base no signatário selecionado.
export function MesaChefia({
  reiteracao,
  prazoFatal,
  assinaturaDestino,
  acaoPrincipal,
  numeroDocumentoDU,
  setNumeroDocumentoDU,
  possuiPrazoDU,
  setPossuiPrazoDU,
  dataPrazo,
  setDataPrazo,
  incluiDiexExterno,
  setIncluiDiexExterno,
  incluiOficioExterno,
  setIncluiOficioExterno,
  numeroDiexExterno,
  setNumeroDiexExterno,
  numeroOficioExterno,
  setNumeroOficioExterno,
}: MesaChefiaProps) {
  const ehAssinaturaChefe = assinaturaDestino === "chefe";
  const rotuloAutoridade = LABEL_ASSINATURA_DESTINO[assinaturaDestino];

  return (
    <div className="space-y-5 animate-in fade-in">
      <article className={docContainerClass(assinaturaDestino)}>
        <header className="border-b-2 border-slate-300 pb-3">
          <p className={DOC_LABEL_CLASS}>Signatário (Autoridade)</p>
          <p className="text-base font-bold text-slate-900">{rotuloAutoridade}</p>
          <p className="text-[11px] text-slate-600 mt-0.5">
            Objeto: {LABEL_ACAO[acaoPrincipal]}
          </p>
        </header>

        <CabecalhoReiteracao reiteracao={reiteracao} />

        {ehAssinaturaChefe ? (
          <>
            <CamposDocumento
              assinaturaDestino={assinaturaDestino}
              numeroDocumentoDU={numeroDocumentoDU}
              setNumeroDocumentoDU={setNumeroDocumentoDU}
              incluiDiexExterno={incluiDiexExterno}
              setIncluiDiexExterno={setIncluiDiexExterno}
              incluiOficioExterno={incluiOficioExterno}
              setIncluiOficioExterno={setIncluiOficioExterno}
              numeroDiexExterno={numeroDiexExterno}
              setNumeroDiexExterno={setNumeroDiexExterno}
              numeroOficioExterno={numeroOficioExterno}
              setNumeroOficioExterno={setNumeroOficioExterno}
            />

            {/* V3.11 — Resposta Definitiva assinada pelo Chefe não aguarda
                 resposta de ninguém: assinar já encerra o processo (ver
                 handleDespachoUniversal). "Existe prazo?" só faz sentido
                 pra Pedido de Subsídios, que de fato espera um retorno. */}
            {acaoPrincipal === "DEFESA" ? (
              <p className="text-[12px] text-emerald-800 bg-emerald-50 border border-emerald-200 p-3 rounded-md">
                Resposta Definitiva: ao confirmar o número do documento e assinar, o
                processo é <strong>finalizado automaticamente</strong>, permanecendo no
                histórico do assessor responsável.
              </p>
            ) : (
              <>
                <section>
                  <p className={DOC_LABEL_CLASS}>Existe Prazo para Resposta?</p>
                  <div className="grid grid-cols-2 gap-2">
                    {[true, false].map((v) => (
                      <label key={String(v)} className={docRadioClass(possuiPrazoDU === v)}>
                        <input
                          type="radio"
                          name="possui-prazo-chefia"
                          aria-label={v ? "Sim" : "Não"}
                          checked={possuiPrazoDU === v}
                          onChange={() => setPossuiPrazoDU(v)}
                          className="hidden"
                        />
                        {v ? "Sim" : "Não"}
                      </label>
                    ))}
                  </div>
                </section>

                {possuiPrazoDU && (
                  <section>
                    <label className={`${DOC_LABEL_CLASS} flex items-center gap-1`}>
                      <CalendarIcon className="w-3 h-3" /> Prazo para Resposta
                    </label>
                    <input
                      type="date"
                      aria-label="Prazo para resposta do DIEx"
                      value={dataPrazo}
                      onChange={(e) => setDataPrazo(e.target.value)}
                      className={DOC_INPUT_CLASS}
                    />
                    {avisoPrazoNaoUtil(dataPrazo) && (
                      <p className={AVISO_PRAZO_NAO_UTIL_CLASS}>{avisoPrazoNaoUtil(dataPrazo)}</p>
                    )}
                    {avisoPrazoAposFatal(dataPrazo, prazoFatal) && (
                      <p className={AVISO_PRAZO_NAO_UTIL_CLASS}>{avisoPrazoAposFatal(dataPrazo, prazoFatal)}</p>
                    )}
                  </section>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <CamposDocumento
              assinaturaDestino={assinaturaDestino}
              numeroDocumentoDU={numeroDocumentoDU}
              setNumeroDocumentoDU={setNumeroDocumentoDU}
              incluiDiexExterno={incluiDiexExterno}
              setIncluiDiexExterno={setIncluiDiexExterno}
              incluiOficioExterno={incluiOficioExterno}
              setIncluiOficioExterno={setIncluiOficioExterno}
              numeroDiexExterno={numeroDiexExterno}
              setNumeroDiexExterno={setNumeroDiexExterno}
              numeroOficioExterno={numeroOficioExterno}
              setNumeroOficioExterno={setNumeroOficioExterno}
              opcional
            />
            <p className="text-[12px] text-slate-700 bg-white/60 border border-emerald-200 p-3 rounded-md">
              Encaminhe via SPED para assinatura do <strong>{rotuloAutoridade}</strong>. Os números
              definitivos podem ser confirmados no SPED.
            </p>
          </>
        )}
      </article>
    </div>
  );
}
