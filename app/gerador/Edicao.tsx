'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Reordenavel } from '@/lib/relatorio';

/**
 * Modo edição do gerador (interruptor na barra):
 * - mostra o painel "Montar relatório";
 * - permite reordenar itens EMPATADOS (mesma Data Coleta e mesma Data do post, nos anexos; mesmo
 *   dia de post, na linha do tempo) com ↑ ↓, ⤒ (topo do grupo) e ⤓ (fim do grupo);
 * - GRAVA SOZINHO na coluna "prioridade" da planilha, ~1,5 s depois da última mudança (sem botão
 *   "Salvar": antes, ordens feitas na tela se perdiam quando o PDF era gerado sem salvar);
 * - ↺ em cada grupo volta aquele grupo à ordem automática; "Voltar tudo" pede confirmação.
 * A ordem editada vale para as duas listas: a prioridade é por linha da planilha.
 * Desligado, a tela fica igual ao PDF.
 */

type Status = { tipo: 'ocioso' } | { tipo: 'salvando' } | { tipo: 'salvo'; linhas: number[]; em: string } | { tipo: 'erro'; mensagem: string };

/** espera depois da última mudança antes de gravar (junta vários cliques numa gravação só) */
const ESPERA_MS = 1500;
export const AVISO_PERDA = 'Se este salvamento não for concluído, todas as alterações de ordem serão perdidas.';

interface Contexto {
  ligado: boolean;
  alternar: () => void;
  /** a planilha tem a coluna prioridade */
  temPrioridade: boolean;
  /** devolve os itens na ordem atual (com as mudanças ainda não gravadas) */
  ordenar: <T extends Reordenavel>(itens: T[]) => T[];
  /** move o item uma posição dentro do seu grupo de empate (na lista já ordenada) */
  mover: <T extends Reordenavel>(lista: T[], linha: number, direcao: -1 | 1) => void;
  /** leva o item para o topo ou o fim do seu grupo de empate */
  moverPara: <T extends Reordenavel>(lista: T[], linha: number, destino: 'topo' | 'fim') => void;
  /** volta o grupo do item à ordem automática (apaga a prioridade do grupo) */
  voltarGrupo: <T extends Reordenavel>(lista: T[], linha: number) => void;
  /** o grupo do item tem ordem manual */
  grupoManual: <T extends Reordenavel>(lista: T[], linha: number) => boolean;
  /** tamanho do grupo de empate do item na lista (1 = sem empate) */
  empatados: <T extends Reordenavel>(lista: T[], item: T) => number;
  /** mudanças ainda não gravadas na planilha (inclui as que estão sendo gravadas) */
  pendentes: number;
  /** itens e grupos com ordem manual no relatório (para a confirmação de "Voltar tudo") */
  manuais: { itens: number; grupos: number };
  /** grava agora o que estiver pendente; true = nada ficou sem gravar */
  garantirSalvo: () => Promise<boolean>;
  tentarDeNovo: () => void;
  voltarAutomatica: () => void;
  status: Status;
}

const Ctx = createContext<Contexto | null>(null);

const SEM_EDICAO: Contexto = {
  ligado: false, alternar: () => {}, temPrioridade: false, ordenar: i => i, mover: () => {}, moverPara: () => {},
  voltarGrupo: () => {}, grupoManual: () => false, empatados: () => 1, pendentes: 0, manuais: { itens: 0, grupos: 0 },
  garantirSalvo: async () => true, tentarDeNovo: () => {}, voltarAutomatica: () => {}, status: { tipo: 'ocioso' },
};
export const useEdicao = () => useContext(Ctx) ?? SEM_EDICAO;

/** blocos de itens vizinhos com o mesmo grupo (só agrupa quem tem grupo) */
function blocos<T extends Reordenavel>(lista: T[]): T[][] {
  const out: T[][] = [];
  lista.forEach(it => {
    const ult = out[out.length - 1];
    if (ult && it.grupo && ult[0].grupo === it.grupo) ult.push(it); else out.push([it]);
  });
  return out;
}
const blocoDe = <T extends Reordenavel>(lista: T[], linha: number) => blocos(lista).find(b => b.some(i => i.linha === linha));

export function EdicaoProvider({ planilha, temPrioridade, itens, children }: {
  planilha: string; temPrioridade: boolean;
  /** todos os itens reordenáveis do relatório (anexos e linha do tempo), para saber a prioridade lida */
  itens: Reordenavel[];
  children: ReactNode;
}) {
  const [ligado, setLigado] = useState(false);
  // prioridades alteradas nesta tela e ainda não gravadas (linha → prioridade; null = apagar)
  const [mudancas, setMudancas] = useState<Map<number, number | null>>(new Map());
  // prioridades já gravadas nesta sessão (a página não recarrega depois de gravar)
  const [gravadas, setGravadas] = useState<Map<number, number | null>>(new Map());
  const [status, setStatus] = useState<Status>({ tipo: 'ocioso' });
  const [emVoo, setEmVoo] = useState(false);

  const porLinha = useMemo(() => {
    const m = new Map<number, Reordenavel>();
    itens.forEach(i => { if (!m.has(i.linha)) m.set(i.linha, i); });
    return m;
  }, [itens]);

  // refs com o estado mais recente, para a gravação (que roda fora do ciclo de render)
  const mudRef = useRef(mudancas);
  const gravRef = useRef(gravadas);
  const porLinhaRef = useRef(porLinha);
  useEffect(() => { mudRef.current = mudancas; }, [mudancas]);
  useEffect(() => { gravRef.current = gravadas; }, [gravadas]);
  useEffect(() => { porLinhaRef.current = porLinha; }, [porLinha]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voo = useRef<Promise<boolean> | null>(null);

  const atual = useCallback((linha: number, it?: Reordenavel) => {
    if (gravRef.current.has(linha)) return gravRef.current.get(linha) ?? null;
    return (it ?? porLinhaRef.current.get(linha))?.prioridade ?? null;
  }, []);

  const prio = useCallback((it: Reordenavel) => {
    if (mudancas.has(it.linha)) return mudancas.get(it.linha) ?? null;
    if (gravadas.has(it.linha)) return gravadas.get(it.linha) ?? null;
    return it.prioridade;
  }, [mudancas, gravadas]);

  // só conta o que de fato difere do que está na planilha
  const alteradas = useMemo(() => [...mudancas].filter(([linha, p]) => porLinha.has(linha) && atual(linha) !== p),
    [mudancas, porLinha, atual]);

  /** uma gravação: manda o que está pendente; mudanças feitas durante o envio ficam para a próxima */
  const gravarUmaVez = useCallback(async (): Promise<boolean> => {
    const lote = [...mudRef.current].filter(([linha, p]) => porLinhaRef.current.has(linha) && atual(linha) !== p);
    if (!lote.length) { mudRef.current = new Map(); setMudancas(mudRef.current); return true; }
    setStatus({ tipo: 'salvando' });
    try {
      const res = await fetch('/api/prioridade', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planilha,
          itens: lote.map(([linha, prioridade]) => {
            const it = porLinhaRef.current.get(linha)!;
            return { linha, prioridade, idPrint: it.idPrint, fato: it.fato };
          }),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `O servidor respondeu ${res.status}`);
      const g = new Map(gravRef.current); lote.forEach(([l, p]) => g.set(l, p));
      gravRef.current = g; setGravadas(g);
      // tira das pendentes só o que foi gravado com o mesmo valor (o que mudou durante o envio fica)
      const m = new Map(mudRef.current); lote.forEach(([l, p]) => { if (m.get(l) === p) m.delete(l); });
      mudRef.current = m; setMudancas(m);
      setStatus({ tipo: 'salvo', linhas: d.gravadas || lote.map(([l]) => l), em: new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) });
      return true;
    } catch (e) {
      setStatus({ tipo: 'erro', mensagem: (e as Error).message });
      return false;
    }
  }, [planilha, atual]);

  /** grava até não sobrar nada pendente (ou até dar erro); uma gravação por vez */
  const gravarRef = useRef<() => Promise<boolean>>(async () => true);
  const gravar = useCallback((): Promise<boolean> => {
    if (voo.current) return voo.current.then(ok => (ok ? gravarRef.current() : false));
    setEmVoo(true);
    const p = (async () => {
      let ok = await gravarUmaVez();
      // mudanças feitas enquanto gravava: mais uma rodada
      while (ok && [...mudRef.current].some(([l, v]) => porLinhaRef.current.has(l) && atual(l) !== v)) {
        await new Promise(r => setTimeout(r, 50));
        ok = await gravarUmaVez();
      }
      return ok;
    })();
    voo.current = p;
    p.finally(() => { voo.current = null; setEmVoo(false); });
    return p;
  }, [gravarUmaVez, atual]);
  useEffect(() => { gravarRef.current = gravar; }, [gravar]);

  const agendar = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; void gravar(); }, ESPERA_MS);
  }, [gravar]);

  const garantirSalvo = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    return gravar();
  }, [gravar]);

  const aplicar = useCallback((novas: [number, number | null][]) => {
    if (!novas.length) return;
    const n = new Map(mudRef.current); novas.forEach(([l, p]) => n.set(l, p));
    mudRef.current = n; setMudancas(n);
    setStatus(s => (s.tipo === 'erro' ? s : { tipo: 'ocioso' }));
    agendar();
  }, [agendar]);

  const ordenar = useCallback(<T extends Reordenavel>(lista: T[]): T[] => {
    if (!mudancas.size && !gravadas.size) return lista;
    return blocos(lista).flatMap(b => b.length < 2 ? b : b
      .map((it, pos) => ({ it, pos }))
      .sort((a, c) => ((prio(a.it) ?? Infinity) - (prio(c.it) ?? Infinity) || 0) || a.pos - c.pos)
      .map(x => x.it));
  }, [mudancas, gravadas, prio]);

  const empatados = useCallback(<T extends Reordenavel>(lista: T[], item: T) => {
    if (!item.grupo) return 1;
    return lista.filter(i => i.grupo === item.grupo).length;
  }, []);

  /** grava a nova ordem do bloco como 1, 2, 3… */
  /**
   * Grupo de empate COMPLETO do item, na ordem atual — inclusive os itens que o filtro "prints desde a
   * edição" esconde (duas edições fechadas no mesmo dia podem dividir um grupo).
   */
  const grupoCompleto = useCallback(<T extends Reordenavel>(item: T): Reordenavel[] => {
    if (!item.grupo) return [item];
    const vistos = new Set<number>();
    const todos = itens.filter(i => i.grupo === item.grupo && !vistos.has(i.linha) && vistos.add(i.linha));
    return ordenar(todos);
  }, [itens, ordenar]);

  /**
   * Grava a nova ordem do bloco visível como 1, 2, 3… no grupo INTEIRO: os itens escondidos pelo filtro
   * ficam nas mesmas posições, e os visíveis ocupam, na nova ordem, as posições que já eram deles. Assim,
   * quando as outras edições voltam a aparecer, nenhuma prioridade se repete e a ordem continua a mesma.
   */
  const numerar = useCallback(<T extends Reordenavel>(nova: T[]) => {
    if (!nova.length) return;
    const todos = grupoCompleto(nova[0]);
    const doBloco = new Set(nova.map(i => i.linha));
    let k = 0;
    const final = todos.every(i => !doBloco.has(i.linha)) ? nova : todos.map(i => (doBloco.has(i.linha) ? nova[k++] : i));
    aplicar(final.map((it, n) => [it.linha, n + 1]));
  }, [aplicar, grupoCompleto]);

  const mover = useCallback(<T extends Reordenavel>(lista: T[], linha: number, direcao: -1 | 1) => {
    const bloco = blocoDe(lista, linha);
    if (!bloco || bloco.length < 2) return;
    const i = bloco.findIndex(x => x.linha === linha), j = i + direcao;
    if (j < 0 || j >= bloco.length) return;
    const nova = [...bloco];
    [nova[i], nova[j]] = [nova[j], nova[i]];
    numerar(nova);
  }, [numerar]);

  const moverPara = useCallback(<T extends Reordenavel>(lista: T[], linha: number, destino: 'topo' | 'fim') => {
    const bloco = blocoDe(lista, linha);
    if (!bloco || bloco.length < 2) return;
    const it = bloco.find(x => x.linha === linha)!;
    const resto = bloco.filter(x => x.linha !== linha);
    numerar(destino === 'topo' ? [it, ...resto] : [...resto, it]);
  }, [numerar]);

  const grupoManual = useCallback(<T extends Reordenavel>(lista: T[], linha: number) => {
    const b = blocoDe(lista, linha);
    return !!b && grupoCompleto(b[0]).some(it => prio(it) != null);
  }, [prio, grupoCompleto]);

  // volta o grupo inteiro (também os itens escondidos pelo filtro de edições) à ordem automática
  const voltarGrupo = useCallback(<T extends Reordenavel>(lista: T[], linha: number) => {
    const b = blocoDe(lista, linha);
    if (!b) return;
    aplicar(grupoCompleto(b[0]).filter(it => prio(it) != null).map(it => [it.linha, null]));
  }, [aplicar, prio, grupoCompleto]);

  const manuais = useMemo(() => {
    const comOrdem = itens.filter(it => prio(it) != null);
    return { itens: new Set(comOrdem.map(i => i.linha)).size, grupos: new Set(comOrdem.map(i => i.grupo || `l${i.linha}`)).size };
  }, [itens, prio]);

  // "Voltar tudo à ordem automática": apaga a prioridade de todos os itens que têm uma
  const voltarAutomatica = useCallback(() => {
    const novas: [number, number | null][] = [];
    porLinha.forEach((it, linha) => { if (prio(it) != null) novas.push([linha, null]); });
    aplicar(novas);
  }, [porLinha, prio, aplicar]);

  const pendentes = alteradas.length;

  // sair ou recarregar a página com ordem ainda não gravada: o navegador pede confirmação
  // (os navegadores mostram o próprio texto; o aviso completo fica no selo de status da tela)
  useEffect(() => {
    if (!pendentes && !emVoo) return;
    const aviso = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = AVISO_PERDA; return AVISO_PERDA; };
    window.addEventListener('beforeunload', aviso);
    return () => window.removeEventListener('beforeunload', aviso);
  }, [pendentes, emVoo]);

  const valor = useMemo<Contexto>(() => ({
    ligado, alternar: () => setLigado(l => !l), temPrioridade, ordenar, mover, moverPara, voltarGrupo, grupoManual, empatados,
    pendentes, manuais, garantirSalvo, tentarDeNovo: () => { void gravar(); }, voltarAutomatica, status,
  }), [ligado, temPrioridade, ordenar, mover, moverPara, voltarGrupo, grupoManual, empatados, pendentes, manuais, garantirSalvo, gravar, voltarAutomatica, status]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

/* ============================== controles ============================== */

/** interruptor "Modo edição" (barra do gerador) */
export function InterruptorEdicao() {
  const e = useEdicao();
  return (
    <button
      type="button" role="switch" aria-checked={e.ligado} onClick={e.alternar}
      className="shrink-0 inline-flex items-center gap-2 text-xs font-semibold text-white/90 hover:text-white"
      title="Mostra os controles de edição (não saem no PDF)"
    >
      <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${e.ligado ? 'bg-[#00AE9D]' : 'bg-white/25'}`}>
        <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${e.ligado ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
      </span>
      Modo edição
      {e.pendentes > 0 && <span className="rounded-full bg-[#C9D200] text-[#003641] px-1.5 text-[10px] font-bold">{e.pendentes}</span>}
    </button>
  );
}

/** faixa abaixo da barra: explica o modo e oferece "Voltar tudo à ordem automática" */
export function FaixaEdicao({ grupos }: { grupos: number }) {
  const e = useEdicao();
  if (!e.ligado) return null;
  const voltarTudo = () => {
    const { itens, grupos: g } = e.manuais;
    if (!itens) return;
    if (!window.confirm(`Isto apaga a ordem manual de ${itens} ${itens === 1 ? 'item' : 'itens'} em ${g} ${g === 1 ? 'grupo' : 'grupos'}, em todas as edições deste relatório, e volta tudo à ordem automática. Continuar?`)) return;
    e.voltarAutomatica();
  };
  return (
    <div className="print-hidden w-full max-w-[595pt] rounded-xl border border-[#B5E6E0] bg-[#E3F6F4] text-[#00695F] px-4 py-3 text-xs flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="min-w-0 flex-1">
        <b className="text-[#003641]">Modo edição.</b>{' '}
        {!e.temPrioridade
          ? <>Para reordenar empates nesta planilha, crie a coluna <b>prioridade</b> no Registro_Central e recarregue a página.</>
          : grupos
            ? <>Use ↑ ↓ ⤒ ⤓ para reordenar itens com a mesma data ({grupos} {grupos === 1 ? 'grupo empatado' : 'grupos empatados'}). A ordem é gravada na planilha sozinha; ↺ volta um grupo à ordem automática.</>
            : <>Nenhum item empatado neste relatório.</>}
      </span>
      {e.temPrioridade && e.manuais.itens > 0 && (
        <button type="button" onClick={voltarTudo} className="font-semibold text-[#003641] hover:underline">Voltar tudo à ordem automática</button>
      )}
    </div>
  );
}

/** selo fixo no canto da tela com o estado da gravação (visível em qualquer ponto da rolagem) */
export function StatusGravacao() {
  const e = useEdicao();
  const st = e.status;
  const pendente = e.pendentes > 0 || st.tipo === 'salvando';
  if (!e.temPrioridade || (!e.ligado && !pendente && st.tipo !== 'erro')) return null;
  if (st.tipo === 'ocioso' && !pendente) return null;
  const erro = st.tipo === 'erro';
  return (
    <div
      role="status" aria-live="polite"
      className={`print-hidden fixed bottom-5 right-5 z-50 max-w-xs rounded-xl border px-4 py-3 text-xs shadow-lg ${erro ? 'border-red-300 bg-red-50 text-red-800' : pendente ? 'border-[#E5E7A0] bg-[#FBFCE8] text-[#5A5F00]' : 'border-[#B5E6E0] bg-white text-[#00695F]'}`}
    >
      {erro ? (
        <>
          <b className="block">A ordem não foi salva na planilha.</b>
          <span className="block mt-0.5">{st.mensagem}</span>
          <span className="block mt-1">{AVISO_PERDA}</span>
          <button type="button" onClick={e.tentarDeNovo} className="mt-2 rounded-md bg-red-700 px-2.5 py-1 font-bold text-white hover:bg-red-800">Tentar de novo</button>
        </>
      ) : pendente ? (
        <>
          <b className="block">Salvando a ordem na planilha…</b>
          <span className="block mt-0.5">{AVISO_PERDA}</span>
        </>
      ) : st.tipo === 'salvo' ? (
        <b>✓ Ordem salva na planilha às {st.em}.</b>
      ) : null}
    </div>
  );
}

/** botões ⤒ ↑ ↓ ⤓ e ↺ (não saem no PDF) */
export function Setas({ podeSubir, podeDescer, onMover, onPara, onVoltar, rotulo }: {
  podeSubir: boolean; podeDescer: boolean; rotulo: string;
  onMover: (d: -1 | 1) => void;
  onPara?: (destino: 'topo' | 'fim') => void;
  /** volta o grupo à ordem automática (só aparece se o grupo tem ordem manual) */
  onVoltar?: () => void;
}) {
  const cls = 'w-[18pt] h-[16pt] grid place-items-center rounded-md border border-[#B5E6E0] bg-white text-[#00695F] font-bold hover:bg-[#E3F6F4] disabled:opacity-30';
  return (
    <span className="print-hidden inline-flex gap-1">
      {onPara && <button type="button" className={cls} disabled={!podeSubir} onClick={() => onPara('topo')} aria-label={`Levar ao topo do grupo: ${rotulo}`} title="Topo do grupo">⤒</button>}
      <button type="button" className={cls} disabled={!podeSubir} onClick={() => onMover(-1)} aria-label={`Subir ${rotulo}`}>↑</button>
      <button type="button" className={cls} disabled={!podeDescer} onClick={() => onMover(1)} aria-label={`Descer ${rotulo}`}>↓</button>
      {onPara && <button type="button" className={cls} disabled={!podeDescer} onClick={() => onPara('fim')} aria-label={`Levar ao fim do grupo: ${rotulo}`} title="Fim do grupo">⤓</button>}
      {onVoltar && (
        <button
          type="button" className={cls} onClick={() => { if (window.confirm('Voltar este grupo à ordem automática?')) onVoltar(); }}
          aria-label="Voltar este grupo à ordem automática" title="Voltar este grupo à ordem automática"
        >↺</button>
      )}
    </span>
  );
}
