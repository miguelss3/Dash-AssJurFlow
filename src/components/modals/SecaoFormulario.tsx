import type { ReactNode } from "react";

interface SecaoFormularioProps {
  titulo: string;
  children: ReactNode;
  className?: string;
}

// Bloco com título para separar os grupos de campos dos formulários de cadastro.
export function SecaoFormulario({ titulo, children, className = "" }: SecaoFormularioProps) {
  return (
    <section className={`space-y-4 rounded-xl border border-border bg-card p-4 ${className}`}>
      <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{titulo}</h4>
      {children}
    </section>
  );
}

// Rodapé do formulário: botões lado a lado no computador; no celular ficam
// empilhados, em largura total, e acompanham a rolagem.
export const CLASSE_RODAPE_FORMULARIO =
  "sticky bottom-0 z-10 -mx-4 gap-2 border-t bg-background px-4 py-3 sm:mx-0 sm:border-0 sm:px-0 sm:py-0 sm:static";
