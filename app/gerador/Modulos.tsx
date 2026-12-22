'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useEdicao } from './Edicao';
import {
  MODULOS, desdeDe, desligadosDe, filtrarPrints, filtroDeDesde, padrao, resolver,
  type DataGrafico, type DataTimeline, type EscolhasSalvas, type FiltroPrints, type ModuloId, type Origem, type Selecao,
} from '@/lib/modulos';

/**
 * Escolha dos módulos do relatório (linha do tempo, acionamentos, contexto, gatilhos, anexos)
 * e de qual data aparece na linha do tempo (post ou coleta; a ordem dos itens não muda) e de quais
 * edições entram os prints dos anexos ("desde a edição", para enxugar o PDF).
 * - Guardada por planilha e edição, compartilhada pela equipe (app/api/modulos). Sem o
 *   armazenamento configurado, fica só neste navegador.
 * - Muda a prévia na hora; nada do painel sai na impressão.
 */

type Status = 'carregando' | 'pronto' | 'salvando' | 'salvo' | 'erro';

interface Contexto {
  selecao: Selecao;
  ligado: (id: ModuloId) => boolean;
  alternar: (id: ModuloId) => void;
  restaurar: () => void;
  dataTimeline: DataTimeline;
  mudarDataTimeline: (d: DataTimeline) => void;
  /** data que agrupa o gráfico da página 1 (padrão: coleta) */
  dataGrafico: DataGrafico;
  mudarDataGrafico: (d: DataGrafico) => void;
  /** menções sem Data do post (no gráfico por post, entram pela Data Coleta) */
  semPostGrafico: number;
  contagem: Record<ModuloId, number>;
  /** itens da linha do tempo sem Data Coleta (mostram a data do post quando a opção é coleta) */
  semColeta: number;
  /** filtro de prints por edição */
  prints: FiltroPrints;
  mudarPrints: (f: FiltroPrints) => void;
  edicao: number;
  edicoesAte: number[];
  /** edição de cada anexo (null = sem data e sem edicao_numero) */
  edicoesAnexos: (number | null)[];
  origem: Origem;
  status: Status;
  compartilhado: boolean;
}

const Ctx = createContext<Contexto | null>(null);

/** módulos ligados; fora do provedor (ex.: testes), tudo ligado */
export function useModulos(): Pick<Contexto, 'ligado' | 'selecao' | 'dataTimeline' | 'dataGrafico' | 'prints' | 'edicao' | 'edicoesAte'> {
  const c = useContext(Ctx);
  return c ?? { ligado: () => true, selecao: Object.fromEntries(MODULOS.map(m => [m.id, true])) as Selecao, dataTimeline: 'post', dataGrafico: 'coleta', prints: 'todos', edicao: 1, edicoesAte: [1] };
}

const chaveLocal = (planilha: string) => `modulos:${planilha}`;
function lerLocal(planilha: string): EscolhasSalvas {
  try { return JSON.parse(localStorage.getItem(chaveLocal(planilha)) || '{}') as EscolhasSalvas; } catch { return {}; }
}
function gravarLocal(planilha: string, salvas: EscolhasSalvas) {
  try { localStorage.setItem(chaveLocal(planilha), JSON.stringify(salvas)); } catch { /* navegador sem armazenamento */ }
}

export function ModulosProvider({ planilha, edicao, contagem, semColeta = 0, semPostGrafico = 0, edicoesAte = [edicao], edicoesAnexos = [], children }: {
  planilha: string; edicao: number; contagem: Record<ModuloId, number>; semColeta?: number; semPostGrafico?: number;
  edicoesAte?: number[]; edicoesAnexos?: (number | null)[]; children: ReactNode;
}) {
  const [selecao, setSelecao] = useState<Selecao>(() => padrao(contagem));
  const [dataTimeline, setDataTimeline] = useState<DataTimeline>('post');
  const [origem, setOrigem] = useState<Origem>({ tipo: 'padrao' });
  const [status, setStatus] = useState<Status>('carregando');
  const [compartilhado, setCompartilhado] = useState(true);
  const salvasRef = useRef<EscolhasSalvas>({});
  const selecaoRef = useRef(selecao);
  useEffect(() => { selecaoRef.current = selecao; }, [selecao]);
  const dataRef = useRef(dataTimeline);
  useEffect(() => { dataRef.current = dataTimeline; }, [dataTimeline]);
  const [dataGrafico, setDataGrafico] = useState<DataGrafico>('coleta');
  const graficoRef = useRef(dataGrafico);
  useEffect(() => { graficoRef.current = dataGrafico; }, [dataGrafico]);
  const [prints, setPrints] = useState<FiltroPrints>('todos');
  const printsRef = useRef(prints);
  useEffect(() => { printsRef.current = prints; }, [prints]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // carrega a escolha salva (da equipe ou, sem armazenamento, deste navegador)
  useEffect(() => {
    let vivo = true;
    fetch(`/api/modulos?planilha=${encodeURIComponent(planilha)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : { compartilhado: false, salvas: {} }))
      .catch(() => ({ compartilhado: false, salvas: {} }))
      .then((d: { compartilhado: boolean; salvas: EscolhasSalvas }) => {
        if (!vivo) return;
        const salvas = d.compartilhado ? d.salvas : lerLocal(planilha);
        salvasRef.current = salvas;
        const res = resolver(salvas, edicao, contagem);
        setCompartilhado(d.compartilhado);
        setSelecao(res.selecao);
        setDataTimeline(res.dataTimeline);
        setDataGrafico(res.dataGrafico);
        setPrints(res.prints);
        setOrigem(res.origem);
        setStatus('pronto');
      });
    return () => { vivo = false; };
  }, [planilha, edicao, contagem]);

  // grava a escolha inteira (módulos, data da linha do tempo e prints), lida dos refs no momento de salvar
  const salvar = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setStatus('salvando');
    timer.current = setTimeout(async () => {
      const desligados = desligadosDe(selecaoRef.current);
      const data = dataRef.current, filtro = printsRef.current;
      const grafico = graficoRef.current;
      const local = { desligados, dataTimeline: data, dataGrafico: grafico, prints: filtro, por: 'você', em: new Date().toISOString() };
      if (!compartilhado) {
        salvasRef.current = { ...salvasRef.current, [edicao]: local };
        gravarLocal(planilha, salvasRef.current);
        setOrigem({ tipo: 'edicao', edicao, por: local.por, em: local.em });
        setStatus('salvo');
        return;
      }
      try {
        const res = await fetch('/api/modulos', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planilha, edicao, desligados, dataTimeline: data, dataGrafico: grafico, prints: filtro }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const { salva } = await res.json();
        salvasRef.current = { ...salvasRef.current, [edicao]: salva };
        setOrigem({ tipo: 'edicao', edicao, por: salva.por, em: salva.em });
        setStatus('salvo');
      } catch {
        setStatus('erro');
      }
    }, 500);
  }, [compartilhado, edicao, planilha]);

  const alternar = useCallback((id: ModuloId) => {
    const nova = { ...selecaoRef.current, [id]: !selecaoRef.current[id] };
    selecaoRef.current = nova;
    setSelecao(nova);
    salvar();
  }, [salvar]);

  const mudarDataTimeline = useCallback((d: DataTimeline) => {
    if (d === dataRef.current) return;
    dataRef.current = d;
    setDataTimeline(d);
    salvar();
  }, [salvar]);

  const mudarDataGrafico = useCallback((d: DataGrafico) => {
    if (d === graficoRef.current) return;
    graficoRef.current = d;
    setDataGrafico(d);
    salvar();
  }, [salvar]);

  const mudarPrints = useCallback((f: FiltroPrints) => {
    if (f === printsRef.current) return;
    printsRef.current = f;
    setPrints(f);
    salvar();
  }, [salvar]);

  const restaurar = useCallback(() => {
    const nova = padrao(contagem);
    selecaoRef.current = nova; dataRef.current = 'post'; graficoRef.current = 'coleta'; printsRef.current = 'todos';
    setSelecao(nova);
    setDataTimeline('post');
    setDataGrafico('coleta');
    setPrints('todos');
    salvar();
  }, [contagem, salvar]);

  const valor = useMemo<Contexto>(() => ({
    selecao, ligado: id => selecao[id], alternar, restaurar, dataTimeline, mudarDataTimeline, dataGrafico, mudarDataGrafico, semPostGrafico, contagem, semColeta,
    prints, mudarPrints, edicao, edicoesAte, edicoesAnexos, origem, status, compartilhado,
  }), [selecao, alternar, restaurar, dataTimeline, mudarDataTimeline, dataGrafico, mudarDataGrafico, semPostGrafico, contagem, semColeta, prints, mudarPrints, edicao, edicoesAte, edicoesAnexos, origem, status, compartilhado]);

  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

/* ============================== painel ============================== */

const quando = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};
const pessoa = (email: string) => (email.includes('@') ? email.split('@')[0] : email);

function textoOrigem(o: Origem, edicaoAtual: number) {
  if (o.tipo === 'padrao') return 'Padrão: tudo ligado, menos o que está sem dados; gráfico por dia de coleta; datas do post na linha do tempo; prints de todas as edições.';
  if (o.tipo === 'anterior') return `Herdado da edição ${o.edicao} (${pessoa(o.por)}, ${quando(o.em)}). Ao mudar, salva para a edição ${edicaoAtual}.`;
  return `Escolha da edição ${o.edicao}: ${pessoa(o.por)}, ${quando(o.em)}.`;
}

/** total de folhas do relatório, atualizado quando páginas entram ou saem */
function useTotalPaginas() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const doc = document.querySelector('.doc');
    if (!doc) return;
    const contar = () => setN(doc.querySelectorAll(':scope > section.page, :scope section.page').length);
    contar();
    const obs = new MutationObserver(contar);
    obs.observe(doc, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
  return n;
}

function Interruptor({ ligado, desativado, rotulo, onClick }: { ligado: boolean; desativado: boolean; rotulo: string; onClick: () => void }) {
  return (
    <button
      type="button" role="switch" aria-checked={ligado} aria-label={rotulo} onClick={onClick} disabled={desativado}
      className={`disabled:opacity-50 relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00AE9D] focus-visible:ring-offset-2 ${ligado ? 'bg-[#00AE9D]' : 'bg-slate-300'}`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${ligado ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

/** seletor "Post | Coleta" (datas da linha do tempo; dias do gráfico) */
function EscolhaPostColeta({ id, rotulo, valor, onMudar, opcoes, aviso, desativado }: {
  id: string; rotulo: string; valor: DataTimeline; onMudar: (v: DataTimeline) => void;
  opcoes: [DataTimeline, string][]; aviso?: string; desativado: boolean;
}) {
  return (
    <div className="basis-full mt-2">
      <div className="flex items-center justify-between gap-2">
        <span id={id} className="text-[11px] text-slate-500">{rotulo}</span>
        <div role="radiogroup" aria-labelledby={id} className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
          {opcoes.map(([v, rot]) => {
            const ativo = valor === v;
            return (
              <button
                key={v} type="button" role="radio" aria-checked={ativo} disabled={desativado}
                onClick={() => onMudar(v)}
                className={`px-2.5 py-0.5 text-[11px] font-semibold rounded transition disabled:opacity-50 ${ativo ? 'bg-[#003641] text-white shadow-sm' : 'text-slate-600 hover:text-[#003641]'}`}
              >
                {rot}
              </button>
            );
          })}
        </div>
      </div>
      {aviso && <p className="mt-1 text-[11px] leading-snug text-amber-700">{aviso}</p>}
    </div>
  );
}

/** "Datas exibidas: Post | Coleta" da linha do tempo (só muda a data exibida; a ordem continua a mesma) */
function EscolhaData({ c }: { c: Contexto }) {
  return (
    <EscolhaPostColeta
      id="rotulo-data-tl" rotulo="Datas exibidas" valor={c.dataTimeline} onMudar={c.mudarDataTimeline}
      opcoes={[['post', 'Post'], ['coleta', 'Coleta']]} desativado={c.status === 'carregando'}
      aviso={c.dataTimeline === 'coleta' && c.semColeta > 0
        ? `${c.semColeta} ${c.semColeta === 1 ? 'item sem Data Coleta mostra' : 'itens sem Data Coleta mostram'} a data do post.` : undefined}
    />
  );
}

/** "Gráfico por dia de: Coleta | Post" (página 1); sem a data escolhida, a menção entra pela outra */
function EscolhaGrafico({ c }: { c: Contexto }) {
  return (
    <EscolhaPostColeta
      id="rotulo-data-graf" rotulo="Gráfico por dia de" valor={c.dataGrafico} onMudar={c.mudarDataGrafico}
      opcoes={[['coleta', 'Coleta'], ['post', 'Post']]} desativado={c.status === 'carregando'}
      aviso={c.dataGrafico === 'post' && c.semPostGrafico > 0
        ? `${c.semPostGrafico} ${c.semPostGrafico === 1 ? 'menção sem Data do post entra' : 'menções sem Data do post entram'} pela Data Coleta.` : undefined}
    />
  );
}

/** "Prints: desde a edição [NN]" dos anexos: 1ª edição = todos; edição atual = só desta edição */
function EscolhaPrints({ c }: { c: Contexto }) {
  const desde = desdeDe(c.prints, c.edicao, c.edicoesAte);
  const dd = (n: number) => String(n).padStart(2, '0');
  const filtrando = desde > c.edicoesAte[0];
  const semEdicao = filtrando ? c.edicoesAnexos.filter(e => e == null).length : 0;
  return (
    <div className="basis-full mt-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="prints-desde" className="text-[11px] text-slate-500 whitespace-nowrap">Prints desde a edição</label>
        <select
          id="prints-desde" value={desde} disabled={c.status === 'carregando'}
          onChange={e => c.mudarPrints(filtroDeDesde(Number(e.target.value), c.edicao, c.edicoesAte))}
          className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-[#003641] disabled:opacity-50"
        >
          {c.edicoesAte.map((n, i) => (
            <option key={n} value={n}>
              {dd(n)}{i === 0 ? ' (todos)' : n === c.edicao ? ' (só esta)' : ''}
            </option>
          ))}
        </select>
      </div>
      {semEdicao > 0 && (
        <p className="mt-1 text-[11px] leading-snug text-amber-700">
          {semEdicao} {semEdicao === 1 ? 'publicação sem data e sem edicao_numero ficou' : 'publicações sem data e sem edicao_numero ficaram'} de fora.
        </p>
      )}
    </div>
  );
}

export function PainelModulos({ edicao }: { edicao: number }) {
  const c = useContext(Ctx);
  const total = useTotalPaginas();
  const { ligado } = useEdicao();
  // só aparece no modo edição
  if (!c || !ligado) return null;
  const ligados = MODULOS.filter(m => c.selecao[m.id]).length;
  const meta = (id: ModuloId) => {
    const n = c.contagem[id];
    if (!n) return 'sem dados';
    if (id === 'anexos') {
      const k = filtrarPrints(c.edicoesAnexos.map(e => ({ edicao: e })), c.prints, c.edicao, c.edicoesAte).length;
      return k === n ? `${n} ${n === 1 ? 'publicação' : 'publicações'}` : `${k} de ${n} publicações`;
    }
    if (id === 'contexto') return `${n} de 3 campos`;
    return `${n} ${n === 1 ? 'item' : 'itens'}`;
  };
  const statusTexto = c.status === 'carregando' ? 'Carregando escolha…'
    : c.status === 'salvando' ? 'Salvando…'
    : c.status === 'erro' ? 'Não foi possível salvar. Tente de novo.'
    : c.status === 'salvo' ? (c.compartilhado ? 'Salvo para toda a equipe.' : 'Salvo neste navegador.')
    : '';

  return (
    <aside
      aria-label="Montar relatório"
      className="print-hidden w-full max-w-[595pt] min-[1340px]:fixed min-[1340px]:left-5 min-[1340px]:top-5 min-[1340px]:w-60 min-[1340px]:max-w-none bg-white rounded-xl shadow-sm border border-slate-200 p-4 text-[#1E2B30] z-40"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wide text-[#003641]">Montar relatório</h2>
        <span className="text-xs text-slate-500" aria-live="polite">{total ? `${total} ${total === 1 ? 'página' : 'páginas'}` : ''}</span>
      </div>
      <p className="text-[11px] text-slate-500 mt-0.5">{ligados + 1} de {MODULOS.length + 1} partes</p>

      <ul className="mt-3 divide-y divide-slate-100">
        <li className="flex flex-wrap items-center justify-between gap-x-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Página 1</span>
            <span className="block text-[11px] text-slate-500">Resumo, indicadores e gráfico</span>
          </span>
          <span className="text-slate-400" title="A página 1 sempre faz parte do relatório">
            <svg aria-label="fixa" className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" strokeWidth="2" /><path d="M8 11V7a4 4 0 018 0v4" strokeWidth="2" strokeLinecap="round" /></svg>
          </span>
          <EscolhaGrafico c={c} />
        </li>
        {MODULOS.map(m => {
          const on = c.selecao[m.id];
          const vazio = !c.contagem[m.id];
          return (
            <li key={m.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2">
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-medium ${on ? '' : 'text-slate-400'}`}>{m.nome}</span>
                <span className={`block text-[11px] ${vazio ? 'text-amber-700' : 'text-slate-500'}`}>{meta(m.id)}</span>
              </span>
              <Interruptor ligado={on} desativado={c.status === 'carregando'} rotulo={m.nome} onClick={() => c.alternar(m.id)} />
              {m.id === 'timeline' && on && !vazio && <EscolhaData c={c} />}
              {m.id === 'anexos' && on && !vazio && c.edicoesAte.length > 1 && <EscolhaPrints c={c} />}
            </li>
          );
        })}
      </ul>

      <div className="mt-3 border-t border-slate-100 pt-3 space-y-1.5">
        <p className="text-[11px] leading-snug text-slate-500">{textoOrigem(c.origem, edicao)}</p>
        {!c.compartilhado && c.status !== 'carregando' && (
          <p className="text-[11px] leading-snug text-amber-700">A escolha fica só neste navegador: o armazenamento compartilhado ainda não foi configurado.</p>
        )}
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[11px] ${c.status === 'erro' ? 'text-red-700' : 'text-[#00AE9D]'}`} aria-live="polite">{statusTexto}</span>
          <button type="button" onClick={c.restaurar} disabled={c.status === 'carregando'} className="text-[11px] font-semibold text-[#003641] hover:underline whitespace-nowrap">Restaurar padrão</button>
        </div>
      </div>
    </aside>
  );
}
