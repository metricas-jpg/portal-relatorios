'use client';

import { Fragment, useMemo, type CSSProperties } from 'react';
import Paginador, { type Bloco } from './Paginador';
import Anexo from './Anexo';
import { st, mv, lim, rico, vazio, tendencia, Rodape, CabecalhoInterno } from './comum';
import AjustePagina1 from './AjustePagina1';
import { useModulos } from './Modulos';
import { Setas, useEdicao } from './Edicao';
import { avisarRelatorio } from './avisos-cliente';
import { desdeDe, filtrarPrints, rotuloPrints } from '@/lib/modulos';
import { ESCALA_RISCO, ESCALA_STATUS, nivelDaEscala, type Nivel } from '@/lib/escalas';
import { REDES, marcarDivisao, type Relatorio as Dados, type ItemTimeline, type Tom } from '@/lib/relatorio';

/* ============================== página 1 ============================== */

/**
 * Régua de risco e de status sob o texto de cada card (escalas em lib/escalas.ts). O nível atual
 * fica destacado na cor do card.
 */
function Escala({ itens, atual, cor, top, left, nome }: { itens: Nivel[]; atual: string; cor: string; top: string; left: number; nome: string }) {
  const ativo = nivelDaEscala(atual, itens);
  return (
    <span className="t wrap z65 c-cinza lim escala" data-limite={`Escala de ${nome}`} style={st(top, left, lim(3, 229.3))}>
      {itens.map((n, i) => (
        <Fragment key={n.rotulo}>
          {i > 0 && '  ·  '}
          {/* rótulo nunca quebra no meio ("Em queda") */}
          <b style={{ color: n === ativo ? cor : 'var(--texto)' }}>{n.rotulo.replace(/ /g, '\u00a0')}:</b> {n.curto}
        </Fragment>
      ))}
    </span>
  );
}

/**
 * Como escrever as datas do eixo para TODAS caberem: primeiro deitadas (7,5pt e 7pt); depois
 * inclinadas cada vez mais (30°, 45°, 60°, 90°); por fim, de pé com fonte menor (até 5pt).
 * Largura de "DD/MM" ≈ 2,5em (Arimo); inclinadas, o que importa é a distância entre as linhas
 * paralelas (passo × seno do ângulo), que precisa ser maior que a altura da linha (≈ 1,1em).
 */
const OPCOES_ROTULO: [number, number][] = [[0, 7.5], [0, 7], [30, 7], [45, 7], [60, 7], [90, 7], [90, 6.5], [90, 6], [90, 5.5], [90, 5]];
export function rotuloDoEixo(passo: number): { angulo: number; fonte: number; cabe: boolean } {
  for (const [angulo, fonte] of OPCOES_ROTULO) {
    const cabe = angulo === 0 ? passo >= 2.5 * fonte + 3 : passo * Math.sin((angulo * Math.PI) / 180) >= 1.1 * fonte;
    if (cabe) return { angulo, fonte, cabe };
  }
  return { angulo: 90, fonte: 5, cabe: false };
}

function Grafico({ r }: { r: Dados }) {
  // por dia de coleta (padrão) ou de post, conforme o painel "Montar relatório"
  const { dataGrafico } = useModulos();
  const dias = dataGrafico === 'post' ? r.graficoPost : r.grafico;
  // Geometria do original (pt). A barra mais alta nunca passa de --altmax (121,2pt, menos o que a
  // página elástica tirar), seja o maior dia 6 ou 600.
  const X0 = 43, X1 = 552.4, BASE = 741.2, LARG_MAX = 25.3;
  if (!dias.length) {
    return <span className="t z8 i c-cinza c" style={st(690, 32.4, { width: '530.6pt' })}>Nenhuma menção ao Sicoob com data registrada.</span>;
  }
  const passo = (X1 - X0) / dias.length;
  const larg = Math.min(LARG_MAX, passo * 0.646);
  const maior = Math.max(...dias.map(d => d.total));
  const rot = rotuloDoEixo(passo);
  if (!rot.cabe) avisarRelatorio(`Página 1 · gráfico com ${dias.length} dias: mesmo de pé e com fonte mínima, algumas datas do eixo podem se encostar.`);
  const mostrarValor = passo >= 11;
  const caixa = (l: number, t: number | string, w: number, h: number | string, bg: string, key: string) =>
    <div key={key} style={{ position: 'absolute', left: `${l}pt`, top: typeof t === 'number' ? `${t}pt` : t, width: `${w}pt`, height: typeof h === 'number' ? `${h}pt` : h, background: bg }} />;
  // altura de 1 menção: no máximo 17,3pt (como no modelo) e encolhe para a maior barra caber
  const unid = (n: number) => `calc(${n} * var(--unid))`;

  return (
    <div className="grafico" style={{ left: 0, top: 0, width: '100%', height: '100%', '--unid': `min(17.3pt, calc(var(--altmax) / ${maior}))` } as CSSProperties}>
      {caixa(X0, BASE - 0.5, X1 - X0, 0.99, 'var(--linha)', 'eixo')}
      {dias.map((_, i) => caixa(X0 + passo * i - 0.5, BASE, 0.99, 4.3, 'var(--linha)', `m${i}`))}
      {caixa(X1 - 0.5, BASE, 0.99, 4.3, 'var(--linha)', 'mfim')}
      {dias.map((d, i) => {
        const x = X0 + passo * i + (passo - larg) / 2;
        let acum = 0;
        const barras = REDES.map(rede => {
          const n = d.porRede[rede.chave];
          if (!n) return null;
          acum += n;
          return caixa(x, `calc(${BASE}pt - ${unid(acum)})`, larg, unid(n), rede.cor, `${i}-${rede.chave}`);
        });
        const cx = x + larg / 2;
        return (
          <div key={`d${i}`}>
            {barras}
            {mostrarValor && <span className="t c z8 c-texto" style={st(`calc(${BASE - 4.3}pt - ${unid(d.total)})`, cx - 30, { width: '60pt' })}>{d.total}</span>}
            {rot.angulo === 0
              ? <span className="t c c-cinza" style={st(755, cx - 30, { width: '60pt', '--fs': `${rot.fonte}pt` } as CSSProperties)}>{d.rotulo}</span>
              // inclinada: o fim do texto fica preso no tracinho do eixo e o texto gira em torno dele
              : <span className="rot-eixo c-cinza" style={{ left: `${cx - 40}pt`, top: `${BASE + 4.3 + 1.5 - rot.fonte * 0.6}pt`, fontSize: `${rot.fonte}pt`, transform: `rotate(-${rot.angulo}deg)` }}>{d.rotulo}</span>}
          </div>
        );
      })}
    </div>
  );
}

function Pagina1({ r }: { r: Dados }) {
  const { dataGrafico } = useModulos();
  const pr = r.acumulado.porRede;
  // legenda do card "acumuladas": 2 colunas × 4 linhas (Imprensa, Instagram, X, Facebook | LinkedIn, YouTube, TikTok, Threads)
  const legenda = REDES.map((rede, i) => ({
    ...rede, n: pr[rede.chave], l: i < 4 ? 321.7 : 383.5, b: 363.1 + 12 * (i % 4),
  }));
  // legenda do gráfico: uma linha com as 8 redes, de 32,4 pt a ~563 pt (quadrado + nome a 11,5 pt)
  const legGrafico = REDES.map((_, i) => [32.4 + i * 66.2, 43.9 + i * 66.2] as const);
  const nAc = r.acionamentos.novos;
  const comAcionamentos = useModulos().ligado('acionamentos');
  // sem risco_texto e sem status_texto, a escala sobe para o lugar do texto e os cards encolhem
  const semTexto = !r.risco.texto.trim() && !r.status.texto.trim();
  const SOBE = semTexto ? 22.7 : 0, escala = 26 - SOBE;
  // deslocamentos da página elástica (ver gerador.css e AjustePagina1)
  const H1 = '--dh1', H2 = '--dh2', H3 = '--dh3', C1 = '--dc1', C2 = '--dc2', K1 = '--dk1', K2 = '--dk2', T = '--dt', SEP = '--dsep', G = '--dg';
  const card = (left: number, top: number, w: number, h: number, vTop: string, vAlt: string, extra?: CSSProperties) =>
    <div className="card" style={{ left: `${left}pt`, top: mv(top, vTop), width: `${w}pt`, height: mv(h, vAlt, '-'), ...extra }} />;

  return (
    <section className="page" id="p1" data-escala={escala} style={{ '--escala': `${escala}pt` } as CSSProperties}>
      <AjustePagina1 />
      <div className="bg" style={{ height: mv(205.2, '--rbg', '-') }} />
      <span className="t z10 c-branco lim" data-limite="Área responsável (titulo_orgao)" style={st(mv(31.6, H1), 32.4, { ...lim(2, 370), textTransform: 'uppercase' })}>{r.orgao}</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="logo" src="/logo-sicoob.svg" alt="Sicoob" style={{ left: '447.85pt', top: mv(25.88, H1), width: '115.17pt', height: '29.99pt' }} />

      <span className="t z95 b c-lima" style={st(mv(70.4, H1), 32.4)}>RELATÓRIO DE MONITORAMENTO DE CRISE</span>
      <span className="t z24 b c-branco lim1" data-limite="Título do caso (titulo_crise)" style={st(mv(117.2, H2), 32.4, { width: '530.6pt' })}>{vazio(r.titulo, '[Título do caso]')}</span>
      <span className="t z15 b c-lima lim1" data-limite="Unidade (subtitulo_unidade)" style={st(mv(147.8, H2), 32.4, { width: '530.6pt' })}>{vazio(r.unidade, '[Unidade]')}</span>
      <span className="t z85 c-branco lim1" data-limite="Linha de datas do cabeçalho" style={st(mv(182.7, H3), 32.4, { width: '530.6pt' })}>
        {`Início do monitoramento: ${vazio(r.inicio)}  ·  Edição nº ${vazio(r.edicao)}  ·  Última atualização: ${vazio(r.atualizadoEm)}`}
      </span>

      {/* risco e status */}
      {card(32.4, 219.6, 258.1, 95, C1, '--rcr')}
      <span className="t z75 b sp c-cinza" style={st(mv(238.6, C1), 46.8)}>RISCO PARA A INSTITUIÇÃO</span>
      <div className="div-escala" style={{ left: '46.8pt', top: mv(306.2 - SOBE, C2) }} />
      <Escala nome="risco" itens={ESCALA_RISCO} atual={r.risco.nivel} cor={r.risco.cor} top={mv(316.1 - SOBE, C2)} left={46.8} />
      <span className="t z75 b c-cinza r" style={st(mv(238.6, C1), undefined, { right: 'calc(var(--W) - 276.1pt)' })}>{tendencia(r.risco.tendencia)}</span>
      <span className="t z26 b lim1" data-limite="Nível de risco" style={st(mv(273.5, C2), 46.8, { color: r.risco.cor, width: '229.3pt' })}>{r.risco.nivel}</span>
      <span className="t wrap z8 c-cinza lim" data-limite="Texto do risco (risco_texto)" style={st(mv(290.9, C2), 46.8, lim(2, 229.3))}>{r.risco.texto}</span>

      {card(304.9, 219.6, 258.1, 95, C1, '--rcr')}
      <span className="t z75 b sp c-cinza" style={st(mv(238.6, C1), 319.3)}>STATUS DA CRISE</span>
      <div className="div-escala" style={{ left: '319.3pt', top: mv(306.2 - SOBE, C2) }} />
      <Escala nome="status" itens={ESCALA_STATUS} atual={r.status.nivel} cor="var(--roxo)" top={mv(316.1 - SOBE, C2)} left={319.3} />
      <span className="t z75 b c-cinza r" style={st(mv(238.6, C1), undefined, { right: 'calc(var(--W) - 548.7pt)' })}>{tendencia(r.status.tendencia)}</span>
      <span className="t z19 b c-roxo lim1" data-limite="Status da crise" style={st(mv(270.7, C2), 319.3, { width: '229.3pt' })}>{vazio(r.status.nivel.toUpperCase(), '[STATUS]')}</span>
      <span className="t wrap z8 c-cinza lim" data-limite="Texto do status (status_texto)" style={st(mv(290.9, C2), 319.3, lim(2, 229.3))}>{r.status.texto}</span>

      {/* indicadores */}
      {card(32.4, 327.6, 99.6, 86.4, K1, '--rck', { background: 'var(--petroleo)' })}
      <span className="t z7 b c-branco" style={st(mv(343.2, K1), 43.2)}>{'NOVAS MENÇÕES\nAO SICOOB'}</span>
      <span className="t z26 b c-branco" style={st(mv(387.7, K2), 43.2)}>{r.novas.qtd}</span>
      {/* "Última: 19/10 (Veículo)": se não couber numa linha, o veículo desce para a 2ª linha (AjustePagina1) */}
      {(() => {
        const i = r.novas.detalhe.indexOf(' (');
        const [a, b] = i > 0 ? [r.novas.detalhe.slice(0, i), r.novas.detalhe.slice(i + 1)] : [r.novas.detalhe, ''];
        return (
          <span className="t z7 c-lima det" data-encaixe="Detalhe de novas menções" style={st(mv(401.5, K2), 43.2, { width: '78pt' })}>
            {a}{b && <> <span className="det-b">{b}</span></>}
          </span>
        );
      })()}

      {card(142.8, 327.6, 99.6, 86.4, K1, '--rck')}
      <span className="t z7 b c-cinza" style={st(mv(343.2, K1), 153.6)}>{'MENÇÕES GERAIS\nAO TEMA'}</span>
      <span className="t z26 b c-pet" style={st(mv(387.7, K2), 153.6)}>{r.gerais.qtd}</span>
      <span className="t z7 c-cinza" style={st(mv(401.5, K2), 153.6)}>desde {r.gerais.desde}</span>

      {/* sem o módulo de acionamentos, o card de acumuladas ocupa o espaço do card de acionamentos */}
      {card(253.3, 327.6, comAcionamentos ? 199.3 : 309.7, 86.4, K1, '--rck')}
      <span className="t z7 b c-cinza" style={st(mv(343.2, K1), 264.1)}>MENÇÕES AO SICOOB ACUMULADAS</span>
      <span className="t z26 b c-pet" style={st(mv(387.7, K2), 264.1)}>{r.acumulado.qtd}</span>
      <span className="t z7 c-cinza" style={st(mv(401.5, K2), 264.1)}>desde {r.acumulado.desde}</span>
      {legenda.map(x => (
        <Fragment key={x.chave}>
          <div className="sq" style={{ left: `${x.l}pt`, top: mv(x.b - 6.5, K2), background: x.cor }} />
          <span className="t z7 c-texto" style={st(mv(x.b, K2), x.l + 10.8)}>{x.nome}  <b>{x.n}</b></span>
        </Fragment>
      ))}

      {comAcionamentos && <>
        {card(463.4, 327.6, 99.6, 86.4, K1, '--rck')}
        <span className="t z7 b c-cinza" style={st(mv(343.2, K1), 474.2)}>{'ACIONAMENTOS\nDE IMPRENSA'}</span>
        <span className="t z26 b c-pet" style={st(mv(387.7, K2), 474.2)}>{nAc}</span>
        <span className="t z7 c-cinza" style={st(mv(401.5, K2), 474.2)}>{r.acionamentos.linhas.length ? `novos · ${r.acionamentos.abertos} em aberto` : 'no período'}</span>
      </>}

      {/* o que mudou (tamanho controlado pelo AjustePagina1) */}
      <div className="col-esq" style={{ top: mv(432.45, T) }}>
        <div className="tit lim" data-limite="Título “O que mudou”" style={{ '--linhas': 3 } as CSSProperties}>{r.tituloMudou}</div>
      </div>
      <span className="t wrap z9 lh119 c-texto lim" data-elastico="O que mudou" data-ideal="4" style={st(mv(442.1, T), 162, lim(4, 404))}>{rico(r.mudou)}</span>

      <div style={{ left: '32.4pt', top: mv(492.83, SEP), width: '530.6pt', height: '.74pt', background: 'var(--linha)' }} />

      {/* o que significa: o título quebra linha dentro de 96pt e o protagonismo desce junto */}
      <div className="col-esq" style={{ top: mv(499.35, SEP) }}>
        <div className="tit lim" data-limite="Título “O que significa”" style={{ '--linhas': 3 } as CSSProperties}>{r.tituloSignifica}</div>
        {r.protagonismo && <div className="prot lim" data-limite="Protagonismo" style={{ '--linhas': 2 } as CSSProperties}>Protagonismo: {r.protagonismo.toLowerCase()}</div>}
      </div>
      <span className="t wrap z9 lh119 c-texto lim" data-elastico="O que significa para o Sicoob" data-ideal="5" style={st(mv(509, SEP), 162, lim(5, 404))}>{rico(r.significa)}</span>

      {/* gráfico */}
      <span className="t z75 b sp c-pet" style={st(mv(579.9, G), 32.4)}>MENÇÕES AO SICOOB POR DIA DE {dataGrafico === 'post' ? 'POSTAGEM' : 'COLETA'}, POR REDE</span>
      <span className="t z7 i c-cinza r" style={st(mv(579.4, G), undefined, { right: 'calc(var(--W) - 563pt)' })}>O total acumulado ({r.acumulado.qtd}) fica no indicador acima, fora do gráfico</span>
      {legGrafico.map(([q, t], i) => (
        <Fragment key={i}>
          <div style={{ left: `${q}pt`, top: mv(594, G), width: '7.9pt', height: '7.9pt', background: REDES[i].cor }} />
          <span className="t z75 c-texto" style={st(mv(600.9, G), t)}>{REDES[i].nome}</span>
        </Fragment>
      ))}
      <Grafico r={r} />

      <span className="t wrap z7 c-cinza" style={st(783.1, 32.4, { width: '531pt' })}><b>Legenda.</b>  Risco define a frequência de monitoramento.  Protagonismo: Protagonista · Parte envolvida · Citação incidental · Sem menção.</span>
      <Rodape />
    </section>
  );
}

/* ============================== página 2 ============================== */

const TAG: Partial<Record<Tom, [string, string]>> = {
  neg: ['NEGATIVA', 'c-verm'], neu: ['NEUTRA', 'c-neutra'], pos: ['POSITIVA', 'c-verde'], acl: ['[A CLASSIFICAR]', 'c-cinza'],
};

/** controles do modo edição num item empatado da linha do tempo (não saem no PDF) */
function ControleTimeline({ lista, item }: { lista: ItemTimeline[]; item: ItemTimeline }) {
  const ed = useEdicao();
  if (!ed.ligado || !ed.temPrioridade || ed.empatados(lista, item) < 2) return null;
  const grupo = lista.filter(i => i.grupo === item.grupo);
  const k = grupo.indexOf(item);
  return (
    <span className="tl-mover print-hidden">
      <Setas
        rotulo={item.texto.slice(0, 40)} podeSubir={k > 0} podeDescer={k < grupo.length - 1}
        onMover={d => ed.mover(lista, item.linha, d)} onPara={d => ed.moverPara(lista, item.linha, d)}
        onVoltar={k === 0 && ed.grupoManual(lista, item.linha) ? () => ed.voltarGrupo(lista, item.linha) : undefined}
      />
    </span>
  );
}

function LinhaTimeline({ item, lista }: { item: ItemTimeline; lista: ItemTimeline[] }) {
  // data exibida: do post ou da coleta (escolha do painel "Montar relatório"); sem coleta, fica a do post
  const { dataTimeline } = useModulos();
  const data = dataTimeline === 'coleta' && item.dataColeta ? item.dataColeta : item.data;
  const ponto = item.tom === 'next' ? 'next' : item.tom === 'ctx' ? 'p' : `g ${item.tom}`;
  const tag = TAG[item.tom];
  const ed = useEdicao();
  const movel = ed.ligado && ed.temPrioridade && ed.empatados(lista, item) > 1;
  return (
    <>
      <div className={`tl-row ${item.tom}${movel ? ' tl-movel' : ''}`}>
        <ControleTimeline lista={lista} item={item} />
        <span className="data">{item.tom === 'next' ? 'Próximo' : data}</span>
        <i className={`ponto ${ponto}`} />
        <div className="txt">{rico(item.texto)}{item.complemento && <> <b>[{item.complemento}]</b></>}</div>
        {tag && <span className={`tag ${tag[1]}`}>{tag[0]}</span>}
      </div>
      {/* fim das novidades desta edição: daqui para baixo, edições anteriores */}
      {item.divisaoAbaixo && <div className="tl-divisao"><span>▲ Nesta edição&nbsp;&nbsp;·&nbsp;&nbsp;▼ Edições anteriores</span></div>}
    </>
  );
}

function legendaTimeline() {
  const pontos: [number, string | null, boolean][] = [[63.4, 'var(--vermelho)', false], [119.5, 'var(--neutra)', false], [175.7, 'var(--verde-escuro)', false], [249.18, null, true], [407.58, 'var(--roxo)', true]];
  const textos: [number, string][] = [[75.6, 'negativa'], [131.7, 'neutra'], [187.9, 'positiva'], [262.1, 'Sem menção ao Sicoob (contexto)'], [420.5, 'Próximo marco']];
  return (
    <div className="tl-leg">
      <b style={{ left: 0 }}>Cita o Sicoob:</b>
      {pontos.map(([l, c, o], i) => (
        <i key={i} className={`ponto${o ? ' o' : ''}`} style={{ left: `${l}pt`, ...(o ? (c ? { borderColor: c } : {}) : { background: c! }) }} />
      ))}
      {textos.map(([l, t]) => <span key={t} style={{ left: `${l}pt` }}>{t}</span>)}
    </div>
  );
}

function Pagina2({ r, linha, timeline, acionamentos, itensTimeline }: { r: Dados; linha: string; timeline: boolean; acionamentos: boolean; itensTimeline: ItemTimeline[] }) {
  const S1 = 'Linha do tempo das menções', S2 = 'Acionamentos de imprensa';
  const blocosTimeline: Bloco[] = [
    { id: 'h-tl', no: <div className="h2">{S1}</div>, manterComProximo: true, secao: S1, inicioSecao: true },
    { id: 'leg', no: legendaTimeline(), manterComProximo: true, secao: S1 },
    ...(itensTimeline.length
      ? itensTimeline.map((item, i) => ({ id: `tl${i}`, no: <LinhaTimeline item={item} lista={itensTimeline} />, grupo: 'tl' as const, secao: S1 }))
      : [{ id: 'tl-vazio', no: <p className="nota">Nenhum item marcado com “Mostrar Timeline? = SIM”.</p>, secao: S1 }]),
  ];
  const blocosAcionamentos: Bloco[] = [
    { id: 'h-ac', no: <div className={`h2${timeline ? ' secao2' : ''}`}>{S2}</div>, manterComProximo: true, secao: S2, inicioSecao: true },
    ...(r.acionamentos.linhas.length
      ? r.acionamentos.linhas.map((a, i) => ({
          id: `ac${i}`, grupo: 'tab' as const, secao: S2,
          no: <tr><td>{a.data}</td><td>{a.veiculo}</td><td>{a.jornalista}</td><td>{a.pauta}</td><td>{a.atendido}</td></tr>,
        }))
      : [{ id: 'ac-vazio', no: <p className="nota">Nenhum acionamento no período.</p>, secao: S2 }]),
    ...(r.leitura ? [{ id: 'leitura', secao: S2, no: <div className="leitura"><b>LEITURA</b><span>{rico(r.leitura)}</span></div> }] : []),
  ];
  const blocos = [...(timeline ? blocosTimeline : []), ...(acionamentos ? blocosAcionamentos : [])];
  const titulo = timeline && acionamentos ? 'EVOLUÇÃO · ACIONAMENTOS' : timeline ? 'EVOLUÇÃO' : 'ACIONAMENTOS DE IMPRENSA';
  return (
    <Paginador
      nome={timeline && acionamentos ? 'Evolução e acionamentos' : timeline ? 'Linha do tempo' : 'Acionamentos de imprensa'}
      moldura={<><CabecalhoInterno titulo={titulo} linha={linha} /><Rodape /></>}
      blocos={blocos}
      tabela={{
        colgroup: <colgroup><col style={{ width: '44.6pt' }} /><col style={{ width: '100.8pt' }} /><col style={{ width: '100.8pt' }} /><col style={{ width: '223.4pt' }} /><col /></colgroup>,
        cabecalho: <tr><th>Data</th><th>Veículo</th><th>Jornalista</th><th>Pauta</th><th>Atendido?</th></tr>,
      }}
    />
  );
}

/* ============================== página 3 ============================== */

function Pagina3({ r, linha, contexto, gatilhos }: { r: Dados; linha: string; contexto: boolean; gatilhos: boolean }) {
  const a = r.analise;
  const S1 = 'Análise do caso', S2 = 'Gatilhos de escalada';
  const blocosContexto: Bloco[] = [
    { id: 'h', no: <div className="h2">{S1}</div>, manterComProximo: true, secao: S1, inicioSecao: true },
    { id: 'ref', no: <p className="ref">{`Texto de referência: escrito na abertura do caso e revisado só quando o papel do Sicoob mudar.  ${a.revisao.trim() ? `  Última revisão: ${a.revisao.trim()}.` : ''}`}</p>, secao: S1 },
    { id: 'man', no: <p className="manchete">{rico(vazio(a.manchete, '[Mensagem principal sobre a posição do Sicoob no caso]'))}</p>, secao: S1 },
    {
      id: 'cards', secao: S1, no: (
        <div className="cards2">
          <div><div className="rot">Papel do Sicoob</div><p>{rico(a.papel)}</p></div>
          <div><div className="rot">Quem está no centro da pauta</div><p>{rico(a.centro)}</p></div>
        </div>
      ),
    },
  ];
  const blocosGatilhos: Bloco[] = [
    { id: 'h-gat', no: <div className="rot pet">{S2}</div>, manterComProximo: true, secao: S2, inicioSecao: true },
    ...(a.gatilhos.length
      ? a.gatilhos.map((g, i) => ({ id: `g${i}`, grupo: 'ul' as const, secao: S2, no: <>{rico(g)}</> }))
      : [{ id: 'g-vazio', secao: S2, no: <p className="nota">Nenhum gatilho cadastrado.</p> }]),
  ];
  const blocos = [...(contexto ? blocosContexto : []), ...(gatilhos ? blocosGatilhos : [])];
  return (
    <Paginador
      nome="Contexto do caso"
      moldura={<><CabecalhoInterno titulo={contexto ? 'CONTEXTO DO CASO' : 'GATILHOS DE ESCALADA'} linha={linha} /><Rodape /></>}
      blocos={blocos}
    />
  );
}

/* ============================== documento ============================== */

/** barra acima de um anexo empatado, no modo edição (não sai no PDF) */
function ControleAnexo({ lista, clip, n }: { lista: Dados['clippings']; clip: Dados['clippings'][number]; n: number }) {
  const ed = useEdicao();
  if (!ed.ligado || !ed.temPrioridade || ed.empatados(lista, clip) < 2) return null;
  const grupo = lista.filter(i => i.grupo === clip.grupo);
  const k = grupo.indexOf(clip);
  return (
    <div className="print-hidden w-full max-w-[595pt] -mb-3 flex items-center gap-3 rounded-t-xl border border-b-0 border-dashed border-[#00AE9D] bg-[#F2FBFA] px-4 py-2 text-xs text-[#00695F]">
      <span className="font-bold text-[#003641]">⇅ Publicação {n}</span>
      <span className="min-w-0 truncate">empatada com {grupo.length - 1} {grupo.length === 2 ? 'publicação' : 'publicações'} (coleta {clip.dataColeta.split(/[\s,]/)[0]} · post {clip.dataPost})</span>
      <span className="ml-auto">
        <Setas
          rotulo={clip.titulo.slice(0, 40)} podeSubir={k > 0} podeDescer={k < grupo.length - 1}
          onMover={d => ed.mover(lista, clip.linha, d)} onPara={d => ed.moverPara(lista, clip.linha, d)}
          onVoltar={k === 0 && ed.grupoManual(lista, clip.linha) ? () => ed.voltarGrupo(lista, clip.linha) : undefined}
        />
      </span>
    </div>
  );
}

export default function Relatorio({ r, planilha }: { r: Dados; planilha: string }) {
  const { selecao: m, dataTimeline, prints, edicao, edicoesAte } = useModulos();
  const ed = useEdicao();
  // prints das edições escolhidas no painel ("desde a edição"), na ordem do modo edição
  // (mudanças ainda não salvas ou já gravadas nesta sessão). Só desta edição: o selo "Nova" sai.
  const rotuloFiltro = rotuloPrints(prints, edicao, edicoesAte);
  const soAtual = rotuloFiltro !== '' && desdeDe(prints, edicao, edicoesAte) >= edicao;
  const clippings = ed.ordenar(filtrarPrints(r.clippings, prints, edicao, edicoesAte))
    .map(c => (soAtual && c.nova ? { ...c, nova: false } : c));
  const timeline = useMemo(() => {
    const t = ed.ordenar(r.timeline).map(i => ({ ...i }));
    if (r.timeline.some(i => i.divisaoAbaixo)) marcarDivisao(t);
    return t;
  }, [ed, r.timeline]);
  const linha = `${vazio(r.titulo, '[Título]')} · ${vazio(r.unidade, '[Unidade]')} · EDIÇÃO DE ${vazio(r.ultimaAtualizacao)}`.toUpperCase();
  return (
    <>
      <Pagina1 r={r} />
      {/* a chave remonta o Paginador quando os módulos mudam (a paginação é refeita do zero) */}
      {(m.timeline || m.acionamentos) && (
        <Pagina2 key={`p2-${m.timeline}-${m.acionamentos}-${dataTimeline}`} r={r} linha={linha} timeline={m.timeline} acionamentos={m.acionamentos} itensTimeline={timeline} />
      )}
      {(m.contexto || m.gatilhos) && (
        <Pagina3 key={`p3-${m.contexto}-${m.gatilhos}`} r={r} linha={linha} contexto={m.contexto} gatilhos={m.gatilhos} />
      )}
      {m.anexos && clippings.map((c, i) => (
        <Fragment key={c.idUnico}>
          <ControleAnexo lista={clippings} clip={c} n={i + 1} />
          <Anexo clip={c} indice={i} total={clippings.length} filtro={rotuloFiltro} linha={linha} protagonismo={r.protagonismo} planilha={planilha} />
        </Fragment>
      ))}
    </>
  );
}
