/* =====================================================================
   QP2: as recomendações do gêmeo respeitam as faixas de referência?
   Sistema completo (ração e aeração do gêmeo) no viveiro principal; o
   viveiro "sombra" segue o manejo convencional no mesmo clima, como
   comparação. Conta, contra o estado real do simulador:
   - refeições dadas com OD > 3 mg/L (SENAR, 2019; Rotta et al., 2023);
   - refeições dadas com a água entre 16 e 32 °C (SENAR, 2019);
   - dias em que a ração do gêmeo não passou da tabela (SENAR, 2019);
   - tempo com OD >= 4 mg/L e >= 3 mg/L (Francis-Floyd, 2003; Boyd, 2018a).
   Uso (dentro de codigo/): node validacao/qp2.js -> resultados/qp2.json
   ===================================================================== */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const raiz = path.join(__dirname, '..');
const code = fs.readFileSync(path.join(raiz, 'src/modelo.js'), 'utf8') + '\n' +
  fs.readFileSync(path.join(raiz, 'src/gemeo.js'), 'utf8') +
  '\n;globalThis.__x={Simulador,Gemeo,CENARIOS,DIA,H,MIN,pctTabela};';
const ctx = { module: undefined, console, Date, Math, JSON }; vm.createContext(ctx);
vm.runInContext(code.replace(/if \(typeof module !== 'undefined'\)[^\n]*\n/g, ''), ctx);
const { Simulador, Gemeo, CENARIOS, DIA, pctTabela } = ctx.__x;

function rodar(povoamento, seed, dias = 220) {
  const nome = `qp2_${povoamento}_${seed}`;
  const [a, m, d] = povoamento.split('-').map(Number);
  CENARIOS[nome] = { nome, detalhe: '', inicio: Date.UTC(a, m - 1, d) + 35 * DIA, N: 4000, W: 30 };
  const sim = new Simulador(nome, seed);
  const c = { ref: 0, refOD: 0, refT: 0, dias: 0, diasTab: 0, amostras: 0, od4: 0, od3: 0, odMin: 99, s_od4: 0, s_od3: 0, s_odMin: 99 };
  const porDia = {};
  const cmd = sim.comando.bind(sim);
  const g = new Gemeo((top, val) => {
    if (top === 'comando/racao' && +val > 0) {
      c.ref++; if (sim.v.OD > 3) c.refOD++; if (sim.v.Tw >= 16 && sim.v.Tw <= 32) c.refT++;
      const dia = Math.floor(sim.t / DIA); porDia[dia] = porDia[dia] || { kg: 0, tab: sim.v.N * sim.v.W * pctTabela(sim.v.W) / 100 / 1000 };
      porDia[dia].kg += +val;
    }
    return cmd(top, val);
  });
  g.sincronizar({ historico: sim.historico, diario: sim.diario, biometrias: sim.biometrias, refeicoes: sim.refeicoes, t: sim.t, cenario: nome, N: sim.v.N });
  sim.gemeoAtivo = true;
  let lt = sim.t, nb = sim.biometrias.length, nr = sim.refeicoes.length, nd = sim.diario.length;
  for (let k = 0; k < dias * 144; k++) {
    sim.avancar(10);
    const am = sim.historico.filter(x => x.t > lt); lt = sim.t;
    const dd = sim.diario.slice(nd); nd = sim.diario.length; const bi = sim.biometrias.slice(nb); nb = sim.biometrias.length; const rf = sim.refeicoes.slice(nr); nr = sim.refeicoes.length;
    g.receber({ t: sim.t, leituras: sim.leituras(), amostras: am, biometrias: bi, refeicoes: rf, diario: dd });
    c.amostras++; if (sim.v.OD >= 4) c.od4++; if (sim.v.OD >= 3) c.od3++; c.odMin = Math.min(c.odMin, sim.v.OD);
    if (sim.s.OD >= 4) c.s_od4++; if (sim.s.OD >= 3) c.s_od3++; c.s_odMin = Math.min(c.s_odMin, sim.s.OD);
    if (sim.v.W >= 800) break;
  }
  for (const p of Object.values(porDia)) { c.dias++; if (p.kg <= p.tab * 1.05) c.diasTab++; }   // 5% de folga: o gêmeo usa o peso estimado
  return c;
}
const tot = {};
const DATAS = ['2027-03-01', '2027-06-01', '2027-09-01', '2027-12-01'], SEEDS = [7, 11, 23];
const porData = {};
for (const dt of DATAS) for (const s of SEEDS) {
  const c = rodar(dt, s);
  for (const k of Object.keys(c)) { if (k.endsWith('odMin')) { tot[k] = Math.min(tot[k] ?? 99, c[k]); } else tot[k] = (tot[k] || 0) + c[k]; }
  porData[dt] = porData[dt] || {}; for (const k of Object.keys(c)) { if (k.endsWith('odMin')) porData[dt][k] = Math.min(porData[dt][k] ?? 99, c[k]); else porData[dt][k] = (porData[dt][k] || 0) + c[k]; }
  console.log(dt, s, JSON.stringify(c));
}
const pct = (a, b) => +(100 * a / b).toFixed(1);
const resumo = c => ({ refeicoesComOD3: pct(c.refOD, c.ref), refeicoesTemp16a32: pct(c.refT, c.ref), diasDentroDaTabela: pct(c.diasTab, c.dias),
  gemeo: { tempoOD4: pct(c.od4, c.amostras), tempoOD3: pct(c.od3, c.amostras), odMin: +c.odMin.toFixed(2) },
  convencional: { tempoOD4: pct(c.s_od4, c.amostras), tempoOD3: pct(c.s_od3, c.amostras), odMin: +c.s_odMin.toFixed(2) }, refeicoes: c.ref, dias: c.dias });
const out = { geral: resumo(tot), porData: Object.fromEntries(Object.entries(porData).map(([k, v]) => [k, resumo(v)])) };
fs.writeFileSync(path.join(__dirname, 'resultados', 'qp2.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
