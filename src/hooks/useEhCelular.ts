import { useEffect, useState } from "react";

// Mesmo corte do breakpoint `sm` do Tailwind (640px): abaixo dele o layout é de celular.
const CONSULTA = "(max-width: 639px)";

function lerAgora(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(CONSULTA).matches;
}

export function useEhCelular(): boolean {
  const [celular, setCelular] = useState<boolean>(lerAgora);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const lista = window.matchMedia(CONSULTA);
    const atualizar = () => setCelular(lista.matches);
    atualizar();
    lista.addEventListener?.("change", atualizar);
    return () => lista.removeEventListener?.("change", atualizar);
  }, []);

  return celular;
}
