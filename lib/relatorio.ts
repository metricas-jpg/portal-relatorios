import type { RelatorioDados, RegistroCentral } from './google-sheets';
import { ESCALA_STATUS, STATUS_ANTIGOS, nivelDaEscala } from './escalas';
import { numeroEdicao } from './edicoes';

/**
 * Transforma os dados crus da planilha no conteúdo do relatório:
 * todos os números, a linha do tempo, o gráfico e os anexos são calculados aqui.
 * Também devolve `avisos`: problemas de preenchimento que aparecem no painel amarelo do gerador.
 */

// ---------- redes ----------
export const REDES = [
  { chave: 'imp', nome: 'Imprensa', cor: 'var(--roxo)' },
  { chave: 'ins', nome: 'Instagram', cor: 'var(--turquesa)' },
  { chave: 'x', nome: 'X/Twitter', cor: 'var(--petroleo)' },
  { chave: 'fb', nome: 'Facebook', cor: 'var(--verde)' },
  { chave: 'li', nome: 'LinkedIn', cor: 'var(--lima)' },
  { chave: 'yt', nome: 'YouTube', cor: 'var(--laranja)' },
  { chave: 'tt', nome: 'TikTok', cor: 'var(--cinza-claro)' },
  // a paleta Sicoob acabou nas redes anteriores: Threads usa o cinza médio, distinto do cinza claro do TikTok
  { chave: 'th', nome: 'Threads', cor: 'var(--cinza-tom)' },
] as const;
export type Rede = (typeof REDES)[number]['chave'];
export const nomeRede = (r: Rede) => REDES.find(x => x.chave === r)!.nome;

/** início do dia (para comparar datas sem a hora); sem data = -Infinity */
const tsDia = (d: DataLida | null) => (d ? new Date(d.ano, d.mes - 1, d.dia).getTime() : -Infinity);

/** marca a divisória entre as novidades da edição e as edições anteriores (também usada no navegador) */
export function marcarDivisao(timeline: ItemTimeline[]) {
  timeline.forEach(t => { t.divisaoAbaixo = false; });
  const iVelho = timeline.findIndex(t => !t.novo);
  if (iVelho > 0 && timeline.slice(0, iVelho).some(t => t.novo && t.tom !== 'next')) timeline[iVelho - 1].divisaoAbaixo = true;
}

export const normalizar = (s: string) =>
  (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();

/**
 * A coluna "Canal/Veiculo" traz a rede social (Instagram, X/Twitter...) ou o nome do veículo
 * de imprensa (ES Hoje, Folha Vitória...). Vazio ou "-" = evento sem publicação.
 */
export function redeDoCanal(canal: string): Rede | null {
  const n = normalizar(canal).toLowerCase();
  if (!n || n === '-') return null;
  if (n.includes('instagram')) return 'ins';
  if (n.includes('twitter') || n === 'x' || n.startsWith('x/') || n.startsWith('x ')) return 'x';
  if (n.includes('facebook')) return 'fb';
  if (n.includes('linkedin')) return 'li';
  if (n.includes('youtube')) return 'yt';
  if (n.includes('tiktok') || n.includes('tik tok')) return 'tt';
  if (n.includes('threads')) return 'th';
  return 'imp';
}

/** rede pelo endereço da publicação (instagram.com, x.com...); outro site = Imprensa */
export function redeDoLink(link: string): Rede | null {
  const m = (link || '').trim().toLowerCase().match(/^https?:\/\/([^/?#]+)/);
  if (!m) return null;
  const h = m[1].replace(/^www\./, '');
  if (/(^|\.)instagram\.com$/.test(h)) return 'ins';
  if (/(^|\.)(x|twitter)\.com$/.test(h)) return 'x';
  if (/(^|\.)(facebook\.com|fb\.com|fb\.watch)$/.test(h)) return 'fb';
  if (/(^|\.)linkedin\.com$/.test(h)) return 'li';
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return 'yt';
  if (/(^|\.)tiktok\.com$/.test(h)) return 'tt';
  if (/(^|\.)threads\.(net|com)$/.test(h)) return 'th';
  return 'imp';
}

/**
 * Rede de um registro, considerando o "Tipo de Registro":
 * - "Evento ..." (Evento Jurídico, Evento Factual): não é publicação, não entra nos números,
 *   mesmo que a coluna Canal/Veiculo esteja preenchida (continua podendo ir para a linha do tempo);
 * - demais tipos: a rede vem do Canal/Veiculo; se ele estiver vazio, é deduzida pelo link da matéria.
 */
export function redeDoRegistro(tipo: string, canal: string, link = ''): { rede: Rede | null; deduzida: boolean } {
  if (normalizar(tipo).startsWith('EVENTO')) return { rede: null, deduzida: false };
  const pelaColuna = redeDoCanal(canal);
  if (pelaColuna) return { rede: pelaColuna, deduzida: false };
  const peloLink = redeDoLink(link);
  return { rede: peloLink, deduzida: !!peloLink };
}

/**
 * titulo_orgao: vazio ou igual ao nome padrão (em qualquer caixa/espaçamento) sai com a quebra
 * padrão, antes do "e Experiência do Cooperado"; outro texto vale como está, inclusive com a
 * quebra de linha digitada na célula (Alt+Enter).
 */
export const ORGAO_PADRAO = 'Superintendência de Negócios Digitais, Marketing\ne Experiência do Cooperado';
export function orgaoComQuebra(valor: string | undefined): string {
  const v = (valor || '').trim();
  const chave = (t: string) => normalizar(t).replace(/\s+/g, ' ');
  return !v || chave(v) === chave(ORGAO_PADRAO) ? ORGAO_PADRAO : v;
}

// ---------- datas ----------
export interface DataLida { ts: number; dia: number; mes: number; ano: number; temHora: boolean }

/**
 * Lê "DD/MM", "DD/MM/AAAA", "DD/MM/AAAA, 09h", "06/10, 18h" ou faixas como "09 a 13/08"
 * (usa a última data da faixa). Sem ano, usa o ano da edição; se a data cair depois
 * do mês da edição, considera o ano anterior (virada de dezembro para janeiro).
 */
export function lerData(texto: string, ref?: DataLida | null): DataLida | null {
  if (!texto) return null;
  const datas = [...texto.matchAll(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/g)];
  if (!datas.length) return null;
  const m = datas[datas.length - 1];
  const dia = +m[1], mes = +m[2];
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
  let ano: number;
  if (m[3]) ano = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  else if (ref) {
    // aceita até 1 mês à frente da edição (ex.: próximo marco); mais que isso é do ano anterior
    const dif = mes - ref.mes;
    ano = dif > 1 ? ref.ano - 1 : dif < -10 ? ref.ano + 1 : ref.ano;
  } else ano = new Date().getFullYear();
  const h = texto.slice((m.index || 0) + m[0].length).match(/(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i);
  const hora = h ? Math.min(23, +h[1]) : 0, min = h && h[2] ? +h[2] : 0;
  return { ts: new Date(ano, mes - 1, dia, hora, min).getTime(), dia, mes, ano, temHora: !!h };
}
/**
 * Datas com hora vindas da planilha com validação de data ("18/10/2026 09", "18/10/2026 09:30",
 * "18/10/2026 09:00:00") viram o formato do relatório: "18/10/2026, 09h" / "18/10/2026, 09h30".
 * Datas sem hora ficam como estão; textos que não são data também.
 */
export function formatarDataHora(valor: string): string {
  const t = (valor || '').trim();
  const m = t.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)(?:[\s,]+(\d{1,2})(?:\s*[:h]\s*(\d{2}))?(?::\d{2})?\s*h?)?$/i);
  if (!m) return t;
  const [, data, hora, min] = m;
  if (hora === undefined) return data;
  return `${data}, ${hora.padStart(2, '0')}h${min && min !== '00' ? min : ''}`;
}

const ddmm = (d: DataLida) => `${String(d.dia).padStart(2, '0')}/${String(d.mes).padStart(2, '0')}`;
const chaveDia = (d: DataLida) => d.ano * 10000 + d.mes * 100 + d.dia;

// ---------- tipos do relatório ----------
export type Tom = 'neg' | 'neu' | 'pos' | 'acl' | 'ctx' | 'next';
/**
 * Identidade de um item que pode ser reordenado no modo edição: a linha da planilha (com id e
 * título, conferidos antes de gravar), o grupo de empate e a prioridade lida da planilha.
 */
export interface Reordenavel { linha: number; idPrint: string; fato: string; grupo: string; prioridade: number | null }
export interface ItemTimeline extends Reordenavel {
  /** data do post, como aparece na linha do tempo (dd/mm, ou o texto da planilha) */
  data: string;
  /** Data Coleta, no mesmo formato (vazio = sem data de coleta); usada quando o gerador mostra as datas de coleta */
  dataColeta: string;
  texto: string; tom: Tom; complemento?: string; novo?: boolean; divisaoAbaixo?: boolean;
}
export interface DiaGrafico { rotulo: string; porRede: Record<Rede, number>; total: number }
export interface Clipping extends Reordenavel {
  idUnico: string; rede: Rede; veiculo: string; titulo: string; dataPost: string; dataColeta: string;
  link: string; autoria: string; tonalidade: string; tom: Tom; trecho: string; printUrl: string;
  /** publicação da edição escolhida (só marcada a partir da 2ª edição) */
  nova: boolean;
  /** posicao_citacao da planilha (vazio = o site procura "Sicoob" no print) */
  posicaoCitacao: string;
  /** edição da publicação (edicao_numero ou pela data); null = sem data e sem edicao_numero */
  edicao: number | null;
}
export interface Acionamento { data: string; veiculo: string; jornalista: string; pauta: string; atendido: string; emAberto: boolean }

export interface Relatorio {
  orgao: string; titulo: string; unidade: string;
  /** linha de datas da página 1: 1º inicio_monitoramento do caso e ultima_atualizacao + hora_atualizacao da edição */
  inicio: string; edicao: string; atualizadoEm: string;
  /** número da edição escolhida e as edições até ela (para o filtro de prints por edição) */
  edicaoNumero: number; edicoesAte: number[];
  /** ultima_atualizacao de Configuracoes_Gerais: data da edição (cabeçalho interno e nome do PDF) */
  ultimaAtualizacao: string;
  risco: { nivel: string; cor: string; tendencia: string; texto: string };
  status: { nivel: string; tendencia: string; texto: string };
  novas: { qtd: number; detalhe: string };
  gerais: { qtd: number; desde: string };
  acumulado: { qtd: number; desde: string; porRede: Record<Rede, number> };
  acionamentos: { linhas: Acionamento[]; novos: number; abertos: number };
  tituloMudou: string; mudou: string; tituloSignifica: string; significa: string; protagonismo: string;
  /** gráfico por dia de COLETA (padrão; sem Data Coleta, usa a do post) */
  grafico: DiaGrafico[];
  /** o mesmo gráfico por dia de POST (sem Data do post, usa a de coleta) */
  graficoPost: DiaGrafico[];
  /** menções sem Data do post (no gráfico por post, entram pela Data Coleta) */
  semPostGrafico: number;
  timeline: ItemTimeline[];
  analise: { revisao: string; manchete: string; papel: string; centro: string; gatilhos: string[] };
  leitura: string;
  clippings: Clipping[];
  avisos: string[];
  /** a planilha tem a coluna prioridade (reordenação de empates disponível) */
  temPrioridade: boolean;
}

const zeroRedes = () => Object.fromEntries(REDES.map(r => [r.chave, 0])) as Record<Rede, number>;

function tomDaTonalidade(t: string): Tom | null {
  const n = normalizar(t);
  if (n.startsWith('NEGAT')) return 'neg';
  if (n.startsWith('NEUTR')) return 'neu';
  if (n.startsWith('POSIT')) return 'pos';
  return null;
}

/** "linhas 2–8, 10, 12–13" */
function faixas(linhas: number[]) {
  const ls = [...new Set(linhas)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    let j = i;
    while (j + 1 < ls.length && ls[j + 1] === ls[j] + 1) j++;
    out.push(j > i ? `${ls[i]}–${ls[j]}` : `${ls[i]}`);
    i = j;
  }
  return `${ls.length > 1 ? 'linhas' : 'linha'} ${out.join(', ')}`;
}

export function montarRelatorio(dados: RelatorioDados): Relatorio {
  const { registros = [], acionamentos = [], edicoes = [] } = dados;
  // datas de Configuracoes_Gerais no formato do relatório (a validação da planilha não traz o "h")
  const geral: Record<string, string> = { ...(dados.geral || {}) };
  (['inicio_monitoramento', 'ultima_atualizacao'] as const).forEach(k => { if (geral[k]) geral[k] = formatarDataHora(geral[k]); });
  const avisos: string[] = [];
  if (geral.erro_api) avisos.push(`Erro de conexão com a planilha: ${geral.erro_api}`);
  avisos.push(...(dados.avisosLeitura || []));
  // avisos repetidos por linha viram uma linha só: "... (linhas 2–8, 10)"
  const agrupados = new Map<string, number[]>();
  const avisar = (aba: string, msg: string, linha: number) => {
    const k = `${aba}|${msg}`;
    agrupados.set(k, [...(agrupados.get(k) || []), linha]);
  };

  // Campos que o relatório usa e que não existem (ou estão vazios) na aba Configuracoes_Gerais
  const esperados: [string, string][] = [
    ['titulo_crise', 'título do caso'], ['subtitulo_unidade', 'unidade'], ['edicao_numero', 'número da edição'],
    ['risco_tendencia', 'tendência do risco'], ['status_tendencia', 'tendência do status'],
  ];
  if (!geral.erro_api) {
    const faltando = esperados.filter(([k]) => !(geral[k] || '').trim()).map(([k, d]) => `${k} (${d})`);
    if (faltando.length) avisos.push(`Configuracoes_Gerais: campos vazios ou ausentes, que aparecem como [__] ou ficam ocultos: ${faltando.join(', ')}.`);
  }

  const ultima = geral.ultima_atualizacao || '';
  const refUltima = lerData(ultima);
  const inicioMon = geral.inicio_monitoramento || '';

  // ---------- edições ----------
  // cada edição vai da atualização (data + hora) da edição anterior até a sua; um registro sem
  // edicao_numero pertence à primeira edição que fecha depois dele. Data sem hora é comparada pelo dia
  // (conta na primeira edição que fecha naquele dia ou depois); edição sem hora fecha no fim do dia.
  const limites = edicoes
    .map(e => ({ numero: e.numero, fim: lerData(e.ultimaAtualizacao, refUltima) }))
    .filter(e => e.fim)
    .map(e => {
      const f = e.fim!;
      return { numero: e.numero, dia: chaveDia(f), ts: f.temHora ? f.ts : new Date(f.ano, f.mes - 1, f.dia, 23, 59, 59, 999).getTime() };
    });
  const N = dados.edicao ?? edicoes[edicoes.length - 1]?.numero ?? 1;
  const primeira = !edicoes.some(e => e.numero < N);
  const ultimaEdicao = edicoes[edicoes.length - 1]?.numero ?? N;
  const edicaoAberta = !!edicoes.length && !(edicoes[edicoes.length - 1].ultimaAtualizacao || '').trim();
  const edicaoDe = (explicita: string, data: DataLida | null, aba: string, linha: number): number | null => {
    const n = numeroEdicao(explicita);
    if (n != null) {
      if (edicoes.length && !edicoes.some(e => e.numero === n)) avisar(aba, `edicao_numero ${n} não existe em Configuracoes_Gerais`, linha);
      return n;
    }
    if (!data) return null;
    if (!limites.length) return N;
    const k = chaveDia(data);
    const e = data.temHora ? limites.find(x => data.ts <= x.ts) : limites.find(x => k <= x.dia);
    if (e) {
      if (!data.temHora && limites.filter(x => x.dia === k).length > 1) {
        avisar(aba, 'data sem hora num dia em que fecha mais de uma edição; contei na primeira delas (preencha a hora ou o edicao_numero)', linha);
      }
      return e.numero;
    }
    // última edição ainda aberta (sem ultima_atualizacao): é o lugar natural do que veio depois
    if (!edicaoAberta) avisar(aba, 'data posterior à última atualização da última edição; conta na última edição até a próxima ser criada', linha);
    return ultimaEdicao;
  };
  // até a edição escolhida (acumulado) e só da edição escolhida (novidades)
  const ate = (ed: number | null) => ed == null || ed <= N;
  const daEdicao = (ed: number | null) => primeira ? ate(ed) : ed === N;

  // ---------- registros ----------
  type Reg = RegistroCentral & { rede: Rede | null; dPost: DataLida | null; dColeta: DataLida | null; dRef: DataLida | null; ed: number | null };
  const todos: Reg[] = registros.map((r, i) => {
    const linha = r.linha || i + 2;
    const dPost = lerData(r.dataPost, refUltima);
    const dColeta = lerData(r.dataColeta, refUltima);
    const { rede, deduzida } = redeDoRegistro(r.tipo, r.plataforma, r.linkMateria);
    if (deduzida) avisar('Registro_Central', 'sem Canal/Veículo; a rede foi deduzida pelo link da matéria', linha);
    if (!rede && !normalizar(r.tipo).startsWith('EVENTO') && /IMPRENSA|MATERIA|REDE|MENCAO|POST/.test(normalizar(r.tipo)))
      avisar('Registro_Central', 'publicação sem Canal/Veículo nem link; ficou fora dos números', linha);
    const dRef = dColeta || dPost;
    return { ...r, linha, rede, dPost, dColeta, dRef, ed: edicaoDe(r.edicao, dRef, 'Registro_Central', linha) };
  });
  const regs = todos.filter(r => ate(r.ed));

  // ---------- linha de datas da página 1: vem de Configuracoes_Gerais (edição escolhida) ----------
  // início = inicio_monitoramento (só a data); última atualização = ultima_atualizacao + hora_atualizacao
  // (já juntas na leitura da planilha). As datas do Registro_Central não entram aqui.
  // o início é o do caso: a primeira data preenchida em inicio_monitoramento (edição mais antiga),
  // igual em todas as edições
  const primeiroInicio = [...edicoes].sort((x, y) => x.numero - y.numero)
    .map(e => (e.dados.inicio_monitoramento || '').trim()).find(Boolean) || inicioMon;
  const inicio = (formatarDataHora(primeiroInicio).split(',')[0] || '').trim().split(/\s+/)[0] || '';
  const atualizadoEm = ultima;
  if (ultima && !(geral.hora_atualizacao || '').trim() && !/,\s*\d{2}h/.test(ultima)) {
    avisos.push('Configuracoes_Gerais: hora_atualizacao vazia nesta edição; a última atualização aparece sem hora e o nome do PDF fica sem turno.');
  }
  // "desde" dos cards de menções: primeira Data Coleta do monitoramento (todas as edições); sem ela, o início
  const maisAntiga = todos.filter(r => r.dColeta).sort((a, b) => a.dColeta!.ts - b.dColeta!.ts)[0];
  const refDesde = maisAntiga?.dColeta || lerData(inicioMon, refUltima);
  const desde = refDesde ? ddmm(refDesde) : inicio;
  const publicacoes = regs.filter(r => r.rede);
  const doSicoob = publicacoes.filter(r => r.envolveSicoob);
  const vol = (r: RegistroCentral) => r.volume || 1;

  const porRede = zeroRedes();
  doSicoob.forEach(r => { porRede[r.rede!] += vol(r); });
  const acumulado = doSicoob.reduce((a, r) => a + vol(r), 0);
  // menções gerais ao tema: só as publicações que NÃO envolvem o Sicoob (as que envolvem estão no acumulado)
  const gerais = publicacoes.filter(r => !r.envolveSicoob).reduce((a, r) => a + vol(r), 0);
  // canais que parecem rede social mas não estão entre as redes do relatório caem em Imprensa
  const suspeitos = [...new Set(publicacoes.filter(r => r.rede === 'imp' && /kwai|telegram|whats|reddit|pinterest|bluesky|rede|social/i.test(r.plataforma)).map(r => r.plataforma.trim()))];
  if (suspeitos.length) avisos.push(`Canais contados como Imprensa no gráfico: ${suspeitos.join(', ')}. O relatório só separa ${REDES.filter(x => x.chave !== 'imp').map(x => x.nome).join(', ').replace(/, ([^,]*)$/, ' e $1')}.`);

  publicacoes.filter(r => !r.dRef).forEach(r => avisar('Registro_Central', 'sem Data Coleta nem Data do post válidas (DD/MM); a publicação fica fora do gráfico', r.linha));

  // ---------- novas menções: as da edição escolhida ----------
  const novasLista = doSicoob.filter(r => daEdicao(r.ed));
  const novas = novasLista.reduce((a, r) => a + vol(r), 0);
  const maisRecente = [...doSicoob].filter(r => r.dPost).sort((a, b) => b.dPost!.ts - a.dPost!.ts)[0];
  const nomeVeiculo = (r: Reg) => r.rede === 'imp' ? (r.plataforma && r.plataforma !== '-' ? r.plataforma : r.autoria || 'Imprensa') : nomeRede(r.rede!);
  const detalheNovas = geral.novas_mencoes_detalhe ||
    (maisRecente ? `Última: ${ddmm(maisRecente.dPost!)} (${nomeVeiculo(maisRecente)})` : 'nesta edição');

  // ---------- gráfico: por dia de COLETA (padrão) ou de POST (escolha do painel "Montar relatório");
  // sem a data escolhida, usa a outra ----------
  const montarGrafico = (dataDe: (r: Reg) => DataLida | null) => {
    const dias = new Map<number, DiaGrafico>();
    doSicoob.forEach(r => {
      const dt = dataDe(r);
      if (!dt) return;
      const k = chaveDia(dt);
      if (!dias.has(k)) dias.set(k, { rotulo: ddmm(dt), porRede: zeroRedes(), total: 0 });
      const d = dias.get(k)!; d.porRede[r.rede!] += vol(r); d.total += vol(r);
    });
    return [...dias.entries()].sort((a, b) => a[0] - b[0]).map(([, d]) => d);
  };
  const grafico = montarGrafico(r => r.dColeta || r.dPost);
  const graficoPost = montarGrafico(r => r.dPost || r.dColeta);
  const semPostGrafico = doSicoob.filter(r => !r.dPost && r.dColeta).length;
  const maxDias = Math.max(grafico.length, graficoPost.length);
  if (maxDias > 21) avisos.push(`O gráfico tem até ${maxDias} dias com menções; para não sobrepor, parte das datas do eixo fica oculta${maxDias > 46 ? ' e os números acima das barras também' : ''}.`);

  // ---------- linha do tempo (acumulada até a edição escolhida) ----------
  const itens = regs.filter(r => r.mostrarTimeline).map((r, ordem) => {
    const texto = r.textoTimeline || r.fato || '';
    let tom: Tom; let complemento: string | undefined;
    const t = tomDaTonalidade(r.tonalidade);
    if (r.proximoMarco) {
      tom = 'next';
      complemento = r.dPost ? ddmm(r.dPost) : (r.dataPost || 'Data a confirmar');
    } else if (!r.envolveSicoob) {
      tom = 'ctx';
      if (t) avisar('Registro_Central', `tonalidade ${normalizar(r.tonalidade)} com "Envolve Sicoob? = NÃO"; na linha do tempo aparece como contexto (sem menção ao Sicoob)`, r.linha);
    } else if (t) {
      tom = t;
    } else {
      tom = 'acl';
      avisar('Registro_Central', 'envolve o Sicoob, mas a tonalidade não é NEGATIVA, NEUTRA ou POSITIVA; aparece como [A CLASSIFICAR]', r.linha);
    }
    if (!texto) avisar('Registro_Central', 'marcado para a linha do tempo, mas sem Texto Timeline nem Fato', r.linha);
    // data completa (19/10/2026) aparece como dd/mm, igual ao modelo; faixas e textos ficam como estão
    const comoAparece = (lida: DataLida | null, texto: string) =>
      lida && /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test((texto || '').trim()) ? ddmm(lida) : (texto || '').trim();
    const data = comoAparece(r.dPost, r.dataPost);
    const dataColeta = comoAparece(r.dColeta, r.dataColeta);
    const novo = r.proximoMarco || daEdicao(r.ed);
    // empate = mesmo dia de post (e mesma condição de próximo marco)
    const grupo = r.dPost ? `${r.proximoMarco ? 'P' : 'T'}|${chaveDia(r.dPost)}` : '';
    const item: ItemTimeline = { data, dataColeta, texto, tom, complemento, novo, linha: r.linha, idPrint: r.idPrint, fato: r.fato, grupo, prioridade: r.prioridade };
    return { item, ts: r.dPost?.ts, dia: r.dPost ? tsDia(r.dPost) : null, proximo: r.proximoMarco, ordem };
  });
  // Próximo marco primeiro; depois do dia mais recente para o mais antigo (itens sem data no fim);
  // no mesmo dia: prioridade, hora do post e ordem da planilha
  const prio = (p: number | null) => p ?? Infinity;
  itens.sort((a, b) =>
    (+b.proximo - +a.proximo) ||
    ((a.dia == null ? 1 : 0) - (b.dia == null ? 1 : 0)) ||
    ((b.dia ?? 0) - (a.dia ?? 0)) ||
    (prio(a.item.prioridade) - prio(b.item.prioridade)) ||
    ((b.ts ?? 0) - (a.ts ?? 0)) || (a.ordem - b.ordem));
  const timeline = itens.map(i => i.item);
  // divisória entre as novidades desta edição e as edições anteriores
  if (!primeira) marcarDivisao(timeline);

  // ---------- acionamentos: todos até a edição escolhida (atendidos ou não), como a linha do tempo ----------
  // Atendido_ou_nao = SIM fecha o acionamento; NÃO ou vazio = em aberto (textos do modelo antigo também valem)
  const sim = (v: string) => ['SIM', 'S', 'TRUE', 'VERDADEIRO'].includes(normalizar(v));
  const atendido = (v: string) => sim(v) || /^(fechad|encerrad|respondid|conclu|finaliz|atendid)/i.test(normalizar(v).toLowerCase());
  const rotuloAtendido = (v: string) => sim(v) ? 'Sim' : ['NAO', 'N', 'FALSE', 'FALSO'].includes(normalizar(v)) ? 'Não' : v.trim() || '—';
  const linhasAc: Acionamento[] = [];
  let novosAc = 0;
  acionamentos.forEach((a, i) => {
    const linha = a.linha || i + 2;
    const faltam = (['data', 'veiculo', 'pauta'] as const).filter(k => !(a[k] || '').trim());
    if (faltam.length) { avisar('Acionamentos_Imprensa', `falta ${faltam.join(', ')}; a linha ficou fora do relatório`, linha); return; }
    const ed = edicaoDe(a.edicao, lerData(a.data, refUltima), 'Acionamentos_Imprensa', linha);
    if (!ate(ed)) return;
    const novo = daEdicao(ed);
    const fechado = atendido(a.atendido);
    if (!a.atendido.trim()) avisar('Acionamentos_Imprensa', 'Atendido_ou_nao vazio; contado como em aberto', linha);
    if (novo) novosAc++;
    // data completa (20/10/2026) vira dd/mm, como na linha do tempo, para caber na coluna
    const d = lerData(a.data, refUltima);
    linhasAc.push({
      data: d && /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(a.data.trim()) ? ddmm(d) : a.data,
      veiculo: a.veiculo, jornalista: a.jornalista, pauta: a.pauta, atendido: rotuloAtendido(a.atendido), emAberto: !fechado,
    });
  });
  const abertos = linhasAc.filter(a => a.emAberto).length;

  // ---------- anexos: todos os marcados, desta edição e das anteriores ----------
  // ordem: Data Coleta mais recente primeiro; no mesmo dia de coleta, Data do post mais recente
  // primeiro; empate: prioridade (1 primeiro; definida no modo edição ou na planilha), depois
  // id_do_print maior primeiro (se as duas linhas tiverem número) ou, sem ele, a linha mais embaixo
  // na planilha primeiro. Sem data vai para o fim.
  const numId = (id: string) => (/^\s*\d+\s*$/.test(id || '') ? Number(id) : null);
  const desempate = (a: { r: Reg; ordem: number }, b: { r: Reg; ordem: number }) => {
    const ia = numId(a.r.idPrint), ib = numId(b.r.idPrint);
    if (ia != null && ib != null && ia !== ib) return ib - ia;
    return b.ordem - a.ordem;
  };
  const ordenados = regs.filter(r => r.gerarClipping)
    .map((r, ordem) => ({ r, ordem }))
    .sort((a, b) =>
      tsDia(b.r.dColeta) - tsDia(a.r.dColeta)
      || tsDia(b.r.dPost) - tsDia(a.r.dPost)
      || ((a.r.prioridade ?? Infinity) - (b.r.prioridade ?? Infinity) || 0)
      || desempate(a, b))
    .map(x => x.r);
  const clippings: Clipping[] = ordenados.map((r, i) => {
    if (!r.fato) avisar('Registro_Central', 'anexo sem "Fato / Titulo da Materia" (o título do anexo fica vazio)', r.linha);
    if (!r.trecho) avisar('Registro_Central', 'anexo sem "Trecho sobre o Sicoob"', r.linha);
    if (!r.printUrl) avisar('Registro_Central', 'anexo sem link na coluna do print', r.linha);
    else if (!/[-\w]{25,}/.test(r.printUrl)) avisar('Registro_Central', 'a coluna do print não tem um link do Drive', r.linha);
    if (!r.rede) avisar('Registro_Central', 'anexo sem Canal/Veículo nem link; foi tratado como Imprensa', r.linha);
    return {
      idUnico: `clip_${i}`, rede: r.rede || 'imp', veiculo: r.plataforma && r.plataforma !== '-' ? r.plataforma : '',
      titulo: r.fato, dataPost: r.dPost ? `${ddmm(r.dPost)}/${r.dPost.ano}` : r.dataPost, dataColeta: r.dataColeta,
      link: r.linkMateria, autoria: r.autoria, tonalidade: r.tonalidade, tom: tomDaTonalidade(r.tonalidade) || 'acl',
      trecho: r.trecho, printUrl: r.printUrl, nova: !primeira && daEdicao(r.ed), posicaoCitacao: r.posicaoCitacao || '', edicao: r.ed,
      linha: r.linha, idPrint: r.idPrint, fato: r.fato, prioridade: r.prioridade,
      // empate = mesmo dia de coleta e mesmo dia de post
      grupo: r.dColeta || r.dPost ? `${r.dColeta ? chaveDia(r.dColeta) : '-'}|${r.dPost ? chaveDia(r.dPost) : '-'}` : '',
    };
  });

  agrupados.forEach((linhas, k) => {
    const [aba, msg] = k.split('|');
    avisos.push(`${aba} (${faixas(linhas)}): ${msg}.`);
  });

  // ---------- risco (cores definidas pela equipe) ----------
  // status fora da escala (ou da escala antiga): aviso, para a régua do card destacar o nível certo
  const statusCrise = (geral.status_crise || '').trim();
  if (statusCrise && !nivelDaEscala(statusCrise, ESCALA_STATUS)) {
    const nomes = ESCALA_STATUS.map(n => n.rotulo.toUpperCase()).join(', ');
    avisos.push(STATUS_ANTIGOS.includes(normalizar(statusCrise))
      ? `Configuracoes_Gerais: status_crise "${statusCrise}" é da escala antiga; use ${nomes}.`
      : `Configuracoes_Gerais: status_crise "${statusCrise}" não está na escala (${nomes}); nenhum nível fica destacado no card.`);
  }
  const nivelRisco = (geral.nivel_risco || 'BAIXO').toUpperCase();
  const nr = normalizar(nivelRisco);
  const corRisco = nr === 'ALTO' ? '#003641' : nr === 'MEDIO' ? '#c9d200' : '#7db61c';

  return {
    orgao: orgaoComQuebra(geral.titulo_orgao),
    titulo: geral.titulo_crise || '', unidade: geral.subtitulo_unidade || '',
    inicio, edicao: geral.edicao_numero || '',
    edicaoNumero: N,
    edicoesAte: [...new Set([...edicoes.map(e => e.numero).filter(n => n <= N), N])].sort((x, y) => x - y),
    atualizadoEm, ultimaAtualizacao: ultima,
    risco: { nivel: nivelRisco, cor: corRisco, tendencia: geral.risco_tendencia || '', texto: geral.risco_texto || '' },
    status: { nivel: geral.status_crise || '', tendencia: geral.status_tendencia || '', texto: geral.status_texto || '' },
    novas: { qtd: novas, detalhe: detalheNovas },
    gerais: { qtd: gerais, desde },
    acumulado: { qtd: acumulado, desde, porRede },
    acionamentos: { linhas: linhasAc, novos: novosAc, abertos },
    tituloMudou: geral.titulo_o_que_mudou || 'O QUE MUDOU', mudou: geral.o_que_mudou || '',
    tituloSignifica: geral.titulo_o_que_significa || 'O QUE SIGNIFICA PARA O SICOOB', significa: geral.o_que_significa || '',
    protagonismo: geral.protagonismo || '',
    grafico, graficoPost, semPostGrafico, timeline, temPrioridade: !!dados.temPrioridade,
    analise: {
      revisao: geral.analise_revisao_data || '', manchete: geral.analise_caso || '',
      papel: geral.papel_sicoob || '', centro: geral.centro_pauta || '',
      gatilhos: (geral.gatilhos_escalada || '').split('\n').map(g => g.trim()).filter(Boolean),
    },
    leitura: geral.leitura_acionamentos || '',
    clippings, avisos,
  };
}

/**
 * Nome do arquivo PDF, no padrão da pasta do portal:
 * "DD.MM.AAAA_TURNO_Título_Unidade" (ex.: "21.10.2026_TARDE_Apex_Sicoob-ES").
 * Na 1ª edição o turno é substituído por ABERTURA. Data e turno vêm da última atualização da edição (manhã até 11h59, tarde até 17h59, noite depois);
 * sem hora, o turno fica de fora. Espaços viram hífen e caracteres proibidos em nome de arquivo saem.
 */
export function nomeArquivo(r: Pick<Relatorio, 'ultimaAtualizacao' | 'titulo' | 'unidade' | 'edicao'>, nomeReserva = ''): string {
  const parte = (s: string) => (s || '').replace(/[\\/:*?"<>|]+/g, ' ').trim().replace(/\s+/g, '-');
  const d = lerData(r.ultimaAtualizacao);
  const data = d ? `${String(d.dia).padStart(2, '0')}.${String(d.mes).padStart(2, '0')}.${d.ano}` : '';
  const hora = d?.temHora ? new Date(d.ts).getHours() : null;
  // 1ª edição = ABERTURA (como na pasta do portal); as seguintes, o turno da atualização
  const turno = numeroEdicao(r.edicao) === 1 ? 'ABERTURA'
    : hora == null ? '' : hora < 12 ? 'MANHÃ' : hora < 18 ? 'TARDE' : 'NOITE';
  return [data, turno, parte(r.titulo || nomeReserva), parte(r.unidade)].filter(Boolean).join('_') || 'Relatorio-de-monitoramento';
}
