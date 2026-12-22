import type { Relatorio } from './relatorio';

/**
 * Módulos do relatório que podem ser ligados e desligados no gerador. A página 1 é fixa.
 * A escolha (e a data mostrada na linha do tempo: post ou coleta) é guardada por planilha e por edição (ver app/api/modulos): uma edição sem escolha
 * própria herda a da edição anterior mais próxima; sem nenhuma, vale o padrão.
 */
export const MODULOS = [
  { id: 'timeline', nome: 'Linha do tempo', onde: 'Página 2' },
  { id: 'acionamentos', nome: 'Acionamentos de imprensa', onde: 'Página 2 e card da página 1' },
  { id: 'contexto', nome: 'Contexto do caso', onde: 'Análise, papel do Sicoob e centro da pauta' },
  { id: 'gatilhos', nome: 'Gatilhos de escalada', onde: 'Página 3' },
  { id: 'anexos', nome: 'Anexos', onde: 'Páginas de clipping' },
] as const;

export type ModuloId = (typeof MODULOS)[number]['id'];
export type Selecao = Record<ModuloId, boolean>;
/** que data aparece ao lado de cada item da linha do tempo (a ordem não muda) */
export type DataTimeline = 'post' | 'coleta';
export const ehDataTimeline = (v: unknown): v is DataTimeline => v === 'post' || v === 'coleta';
/** por qual data o gráfico da página 1 agrupa as menções (padrão: coleta, como sempre foi) */
export type DataGrafico = DataTimeline;

/**
 * Quais prints entram nos anexos (para enxugar o PDF). Guarda a intenção, não só o número:
 * 'todos' = todas as edições até a escolhida; 'atual' = só a edição escolhida (na edição seguinte,
 * continua "só a atual"); número X = da edição X até a escolhida (fica fixo).
 */
export type FiltroPrints = 'todos' | 'atual' | number;
export const ehFiltroPrints = (v: unknown): v is FiltroPrints =>
  v === 'todos' || v === 'atual' || (typeof v === 'number' && Number.isInteger(v) && v >= 1);

/** primeira edição cujos prints entram (para o seletor "desde a edição") */
export function desdeDe(filtro: FiltroPrints, atual: number, edicoes: number[]): number {
  const primeira = edicoes[0] ?? atual;
  if (filtro === 'todos') return primeira;
  if (filtro === 'atual') return atual;
  return Math.min(Math.max(filtro, primeira), atual);
}
/** escolha no seletor → o que se guarda */
export function filtroDeDesde(desde: number, atual: number, edicoes: number[]): FiltroPrints {
  if (desde <= (edicoes[0] ?? atual)) return 'todos';
  if (desde >= atual) return 'atual';
  return desde;
}
/**
 * Prints que entram no relatório. Com uma edição só (ou "todos"), entram todos. Com filtro, ficam de fora
 * as publicações sem edição (sem data e sem edicao_numero), e o painel avisa quantas são.
 */
export function filtrarPrints<T extends { edicao: number | null }>(lista: T[], filtro: FiltroPrints, atual: number, edicoes: number[]): T[] {
  const desde = desdeDe(filtro, atual, edicoes);
  if (edicoes.length < 2 || desde <= (edicoes[0] ?? atual)) return lista;
  return lista.filter(c => c.edicao != null && c.edicao >= desde && c.edicao <= atual);
}
/** "da edição 03" / "das edições 03 a 05" (vazio = sem filtro) */
export function rotuloPrints(filtro: FiltroPrints, atual: number, edicoes: number[]): string {
  const desde = desdeDe(filtro, atual, edicoes);
  if (edicoes.length < 2 || desde <= (edicoes[0] ?? atual)) return '';
  const dd = (n: number) => String(n).padStart(2, '0');
  return desde >= atual ? `da edição ${dd(atual)}` : `das edições ${dd(desde)} a ${dd(atual)}`;
}

/** escolha salva de uma edição (escolhas antigas não têm dataTimeline nem prints: valem 'post' e 'todos') */
export interface EscolhaSalva { desligados: ModuloId[]; dataTimeline?: DataTimeline; dataGrafico?: DataGrafico; prints?: FiltroPrints; por: string; em: string }
export type EscolhasSalvas = Record<string, EscolhaSalva>;

export const IDS = MODULOS.map(m => m.id) as ModuloId[];
export const ehModulo = (v: unknown): v is ModuloId => typeof v === 'string' && (IDS as string[]).includes(v);

export const selecaoDe = (desligados: ModuloId[]): Selecao =>
  Object.fromEntries(IDS.map(id => [id, !desligados.includes(id)])) as Selecao;
export const desligadosDe = (s: Selecao): ModuloId[] => IDS.filter(id => !s[id]);

/** quantos itens cada módulo tem nesta edição (0 = "sem dados") */
export function contagens(r: Relatorio): Record<ModuloId, number> {
  const a = r.analise;
  return {
    timeline: r.timeline.length,
    acionamentos: r.acionamentos.linhas.length,
    contexto: [a.manchete, a.papel, a.centro].filter(t => (t || '').trim()).length,
    gatilhos: a.gatilhos.length,
    anexos: r.clippings.length,
  };
}

/** padrão: tudo ligado, menos o que não tem dados nesta edição */
export const padrao = (cont: Record<ModuloId, number>): Selecao =>
  Object.fromEntries(IDS.map(id => [id, cont[id] > 0])) as Selecao;

export type Origem =
  | { tipo: 'edicao'; edicao: number; por: string; em: string }
  | { tipo: 'anterior'; edicao: number; por: string; em: string }
  | { tipo: 'padrao' };

export interface Resolvida { selecao: Selecao; dataTimeline: DataTimeline; dataGrafico: DataGrafico; prints: FiltroPrints; origem: Origem }
export function resolver(salvas: EscolhasSalvas, edicao: number, cont: Record<ModuloId, number>): Resolvida {
  const dataDe = (e: EscolhaSalva) => (ehDataTimeline(e.dataTimeline) ? e.dataTimeline : 'post');
  const graficoDe = (e: EscolhaSalva): DataGrafico => (ehDataTimeline(e.dataGrafico) ? e.dataGrafico : 'coleta');
  const printsDe = (e: EscolhaSalva) => (ehFiltroPrints(e.prints) ? e.prints : 'todos');
  const propria = salvas[String(edicao)];
  if (propria) return { selecao: selecaoDe(propria.desligados), dataTimeline: dataDe(propria), dataGrafico: graficoDe(propria), prints: printsDe(propria), origem: { tipo: 'edicao', edicao, por: propria.por, em: propria.em } };
  const anterior = Object.keys(salvas).map(Number).filter(n => n < edicao).sort((x, y) => y - x)[0];
  if (anterior != null) {
    const s = salvas[String(anterior)];
    return { selecao: selecaoDe(s.desligados), dataTimeline: dataDe(s), dataGrafico: graficoDe(s), prints: printsDe(s), origem: { tipo: 'anterior', edicao: anterior, por: s.por, em: s.em } };
  }
  return { selecao: padrao(cont), dataTimeline: 'post', dataGrafico: 'coleta', prints: 'todos', origem: { tipo: 'padrao' } };
}

/** a que módulo um aviso do painel amarelo se refere (null = geral, sempre aparece) */
export function moduloDoAviso(aviso: string): ModuloId | null {
  if (/^Acionamentos_Imprensa/i.test(aviso)) return 'acionamentos';
  if (/^Anexo \d|anexo sem link|posicao_citacao|coluna do print/i.test(aviso)) return 'anexos';
  if (/linha do tempo|Mostrar Timeline|pr[oó]ximo marco/i.test(aviso)) return 'timeline';
  if (/^Contexto do caso:/i.test(aviso)) return 'contexto';
  return null;
}
