/* =====================================================================
   QP1: o modelo híbrido do gêmeo erra menos que o modelo mecanístico
   sozinho? Compara, contra a "verdade" do simulador, as previsões de:
   - OD da água, 1 a 12 h à frente: híbrido (parâmetros P, R, k, kA
     reajustados com as últimas 24 h de leituras) x mecanístico
     (mesma equação com os parâmetros fixos de partida, PRIOR_OD);
   - temperatura da água, 1 a 12 h à frente: gêmeo (ciclo diário ajustado
     nas últimas 24 h + valor atual) x mecanístico (água relaxando para o
     ciclo horário normal do ar do INMET, constante de 10 h);
   - peso médio (e biomassa), 7 e 28 dias à frente: híbrido (Yi 1998 com
     α calibrado nas biometrias) x mecanístico (Yi com α = 1, literatura).
   Os dois lados recebem as mesmas entradas medidas (aerador, temperatura,
   OD, refeições); só muda a parte calibrada por dados.

   Uso (dentro de codigo/): node validacao/qp1.js  -> resultados/qp1.json
   ===================================================================== */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const raiz = path.join(__dirname, '..');
const code = fs.readFileSync(path.join(raiz, 'src/modelo.js'), 'utf8') + '\n' +
  fs.readFileSync(path.join(raiz, 'src/gemeo.js'), 'utf8') +
  '\n;globalThis.__x={Simulador,Gemeo,CENARIOS,DIA,H,MIN,preverOD,ajustarOD,PRIOR_OD,cicloTemp,mesDe,horaDe,ambienteEm,simularPeso,calibrarCrescimento};';
const ctx = { module: undefined, console, Date, Math, JSON }; vm.createContext(ctx);
vm.runInContext(code.replace(/if \(typeof module !== 'undefined'\)[^\n]*\n/g, ''), ctx);
const X = ctx.__x, { Simulador, Gemeo, CENARIOS, DIA, H, MIN } = X;
const ajustarHibrido = X.ajustarOD;
const usarMecanistico = (sim) => vm.runInContext(sim ? 'ajustarOD = () => ({ theta: PRIOR_OD.slice(), sigma: 0.3, amostras: 0 });' : 'ajustarOD = globalThis.__hib;', ctx);
ctx.__hib = ajustarHibrido;

function rodar(povoamento, seed, alfaReal, dias = 150) {
  const nome = `qp1_${povoamento}_${seed}`;
  const [a, m, d] = povoamento.split('-').map(Number);
  CENARIOS[nome] = { nome, detalhe: '', inicio: Date.UTC(a, m - 1, d) + 35 * DIA, N: 4000, W: 30 };
  const sim = new Simulador(nome, seed);
  sim.verdade.alfa = alfaReal;               // eficiência real do lote, que o gêmeo não conhece
  const g = new Gemeo((top, val) => sim.comando(top, val));
  g.sincronizar({ historico: sim.historico, diario: sim.diario, biometrias: sim.biometrias, refeicoes: sim.refeicoes, t: sim.t, cenario: nome, N: sim.v.N });
  sim.gemeoAtivo = true;
  const hist = [], verdW = [];
  const nb0 = sim.biometrias.length;
  let lt = sim.t, nb = sim.biometrias.length, nr = sim.refeicoes.length, nd = sim.diario.length;
  for (let k = 0; k < dias * 144; k++) {
    sim.avancar(10);
    const am = sim.historico.filter(x => x.t > lt); lt = sim.t;
    hist.push(...am); verdW.push({ t: sim.t, W: sim.v.W, N: sim.v.N });
    const dd = sim.diario.slice(nd); nd = sim.diario.length; const bi = sim.biometrias.slice(nb); nb = sim.biometrias.length; const rf = sim.refeicoes.slice(nr); nr = sim.refeicoes.length;
    g.receber({ t: sim.t, leituras: sim.leituras(), amostras: am, biometrias: bi, refeicoes: rf, diario: dd });
    if (sim.v.W >= 800) break;
  }
  return { sim, hist, verdW, biometrias: sim.biometrias.slice(nb0 > 2 ? nb0 - 2 : 0) };
}

const acum = () => ({ se: 0, ae: 0, n: 0 });
const add = (a, e) => { a.se += e * e; a.ae += Math.abs(e); a.n++; };
const fecha = a => ({ RMSE: +(Math.sqrt(a.se / a.n)).toFixed(3), MAE: +(a.ae / a.n).toFixed(3), n: a.n });

function avaliar(r, E) {
  const { hist, verdW, sim } = r;
  // ---------- OD e temperatura da água, 12 h à frente ----------
  for (let i = 144 * 2; i + 72 < hist.length; i += 36) {      // origem a cada 6 h
    const h24 = hist.slice(i - 143, i + 1), ult = hist[i];
    const plano = (t) => { const j = i + Math.round((t - ult.t) / (10 * MIN)); return hist[Math.min(j, hist.length - 1)].aer; };
    usarMecanistico(false); const ph = X.preverOD(h24, 12, plano);
    usarMecanistico(true); const pm = X.preverOD(h24, 12, plano);
    usarMecanistico(false);
    let TwM = ult.Tw;
    for (let k = 0; k < ph.pts.length; k++) {
      const real = hist[i + k + 1]; if (!real) break;
      const t = ph.pts[k].t;
      TwM += (X.cicloTemp(X.mesDe(t), X.horaDe(t)) - TwM) * (10 / 60) / 10;
      const faixa = (k + 1) <= 36 ? 'ate6h' : 'de6a12h';
      add(E.OD.hib.tot, ph.pts[k].OD - real.OD); add(E.OD.mec.tot, pm.pts[k].OD - real.OD);
      add(E.OD.hib[faixa], ph.pts[k].OD - real.OD); add(E.OD.mec[faixa], pm.pts[k].OD - real.OD);
      add(E.Tw.hib.tot, ph.pts[k].Tw - real.Tw); add(E.Tw.mec.tot, TwM - real.Tw);
    }
  }
  // ---------- peso médio, 7 e 28 dias à frente ----------
  const amb = X.ambienteEm(hist, sim.diario);
  const bs = r.biometrias.filter(b => b.t >= hist[0].t);
  const Wem = t => { let lo = 0, hi = verdW.length - 1; while (lo < hi) { const md = (lo + hi) >> 1; if (verdW[md].t < t) lo = md + 1; else hi = md; } return verdW[lo]; };
  for (let i = 1; i < bs.length; i++) {
    const cal = X.calibrarCrescimento(bs.slice(Math.max(0, i - 5), i + 1), amb, sim.refeicoes, bs[i].N);
    E.alfas.push(cal.alfa);
    for (const dias of [7, 28]) {
      const t1 = bs[i].t + dias * DIA; if (t1 > verdW[verdW.length - 1].t) continue;
      const v = Wem(t1);
      const Wh = X.simularPeso(bs[i].W, bs[i].t, t1, amb, sim.refeicoes, bs[i].N, cal.alfa);
      const Wm = X.simularPeso(bs[i].W, bs[i].t, t1, amb, sim.refeicoes, bs[i].N, 1);
      add(E['W' + dias].hib, Wh - v.W); add(E['W' + dias].mec, Wm - v.W);
      add(E['B' + dias].hib, (Wh - v.W) * v.N / 1000); add(E['B' + dias].mec, (Wm - v.W) * v.N / 1000);
      E['rel' + dias].hib += Math.abs(Wh - v.W) / v.W; E['rel' + dias].mec += Math.abs(Wm - v.W) / v.W; E['rel' + dias].n++;
    }
  }
}

const novoE = () => ({ OD: { hib: { tot: acum(), ate6h: acum(), de6a12h: acum() }, mec: { tot: acum(), ate6h: acum(), de6a12h: acum() } },
  Tw: { hib: { tot: acum() }, mec: { tot: acum() } }, W7: { hib: acum(), mec: acum() }, W28: { hib: acum(), mec: acum() },
  B7: { hib: acum(), mec: acum() }, B28: { hib: acum(), mec: acum() }, rel7: { hib: 0, mec: 0, n: 0 }, rel28: { hib: 0, mec: 0, n: 0 }, alfas: [] });
const fechaE = E => ({
  OD: { hibrido: { total: fecha(E.OD.hib.tot), ate6h: fecha(E.OD.hib.ate6h), de6a12h: fecha(E.OD.hib.de6a12h) }, mecanistico: { total: fecha(E.OD.mec.tot), ate6h: fecha(E.OD.mec.ate6h), de6a12h: fecha(E.OD.mec.de6a12h) } },
  Tw: { gemeo: fecha(E.Tw.hib.tot), mecanistico: fecha(E.Tw.mec.tot) },
  peso7d: { hibrido: fecha(E.W7.hib), mecanistico: fecha(E.W7.mec), erroRelHib: +(E.rel7.hib / E.rel7.n * 100).toFixed(2), erroRelMec: +(E.rel7.mec / E.rel7.n * 100).toFixed(2) },
  peso28d: { hibrido: fecha(E.W28.hib), mecanistico: fecha(E.W28.mec), erroRelHib: +(E.rel28.hib / E.rel28.n * 100).toFixed(2), erroRelMec: +(E.rel28.mec / E.rel28.n * 100).toFixed(2) },
  biomassa7d: { hibrido: fecha(E.B7.hib), mecanistico: fecha(E.B7.mec) },
  biomassa28d: { hibrido: fecha(E.B28.hib), mecanistico: fecha(E.B28.mec) },
  alfaMedio: E.alfas.length ? +(E.alfas.reduce((s, x) => s + x, 0) / E.alfas.length).toFixed(3) : null
});

if (require.main === module) {
  const DATAS = (process.env.DATAS || '2027-03-01,2027-06-01,2027-09-01,2027-12-01').split(',');
  const SEEDS = (process.env.SEEDS || '7,11,23').split(',').map(Number);
  const ALFAS = (process.env.ALFAS || '0.92,1.08,1.2').split(',').map(Number);
  const geral = novoE(), porData = {}, porAlfa = {};
  for (const dt of DATAS) for (const s of SEEDS) for (const al of ALFAS) {
    const t0 = Date.now(), r = rodar(dt, s, al);
    const E = novoE(); evaluateAll(r, [E, geral, (porData[dt] = porData[dt] || novoE()), (porAlfa[al] = porAlfa[al] || novoE())]);
    const f = fechaE(E);
    console.log(dt, s, al, `OD ${f.OD.hibrido.total.RMSE}/${f.OD.mecanistico.total.RMSE}`, `Tw ${f.Tw.gemeo.RMSE}/${f.Tw.mecanistico.RMSE}`, `W28 ${f.peso28d.hibrido.RMSE}/${f.peso28d.mecanistico.RMSE}`, `alfa ${f.alfaMedio}`, ((Date.now() - t0) / 1000).toFixed(0) + 's');
  }
  const out = { geral: fechaE(geral), porData: Object.fromEntries(Object.entries(porData).map(([k, v]) => [k, fechaE(v)])), porAlfa: Object.fromEntries(Object.entries(porAlfa).map(([k, v]) => [k, fechaE(v)])), DATAS, SEEDS, ALFAS };
  fs.mkdirSync(path.join(__dirname, 'resultados'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, 'resultados', process.env.SAIDA || 'qp1.json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.geral, null, 1));
}
function somar(dst, src) {
  for (const k of Object.keys(src)) {
    if (Array.isArray(src[k])) dst[k].push(...src[k]);
    else if (typeof src[k] === 'object') somar(dst[k], src[k]);
    else dst[k] += src[k];
  }
}
function evaluateAll(r, Es) { avaliar(r, Es[0]); for (const E of Es.slice(1)) somar(E, Es[0]); }
