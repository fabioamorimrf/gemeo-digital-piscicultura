/* Uma noite no viveiro: gêmeo (v) x manejo convencional (s), mesmo clima.
   Uso (dentro de codigo/): node validacao/noite.js <povoamento> <seed> <saida.json> */
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const raiz = path.join(__dirname, '..');
const code = fs.readFileSync(path.join(raiz, 'src/modelo.js'), 'utf8') + '\n' + fs.readFileSync(path.join(raiz, 'src/gemeo.js'), 'utf8') +
  '\n;globalThis.__x={Simulador,Gemeo,CENARIOS,DIA,H};';
const ctx = { module: undefined, console, Date, Math, JSON }; vm.createContext(ctx);
vm.runInContext(code.replace(/if \(typeof module !== 'undefined'\)[^\n]*\n/g, ''), ctx);
const { Simulador, Gemeo, CENARIOS, DIA } = ctx.__x;
const [pov = '2027-03-01', seed = 7, saida = 'noite.json'] = process.argv.slice(2);
const nome = 'noite'; const [a, m, d] = pov.split('-').map(Number);
CENARIOS[nome] = { nome, detalhe: '', inicio: Date.UTC(a, m - 1, d) + 35 * DIA, N: 4000, W: 30 };
const sim = new Simulador(nome, +seed); const cmd = sim.comando.bind(sim);
const g = new Gemeo((top, val) => cmd(top, val));
g.sincronizar({ historico: sim.historico, diario: sim.diario, biometrias: sim.biometrias, refeicoes: sim.refeicoes, t: sim.t, cenario: nome, N: sim.v.N });
sim.gemeoAtivo = true;
let lt = sim.t, nb = sim.biometrias.length, nr = sim.refeicoes.length, nd = sim.diario.length;
const pts = []; let sr = sim.s.ac.racao;
for (let k = 0; k < 200 * 144; k++) {
  sim.avancar(10);
  const am = sim.historico.filter(x => x.t > lt); lt = sim.t;
  const dd = sim.diario.slice(nd); nd = sim.diario.length; const bi = sim.biometrias.slice(nb); nb = sim.biometrias.length; const rf = sim.refeicoes.slice(nr); nr = sim.refeicoes.length;
  g.receber({ t: sim.t, leituras: sim.leituras(), amostras: am, biometrias: bi, refeicoes: rf, diario: dd });
  const sKg = sim.s.ac.racao - sr; sr = sim.s.ac.racao;
  pts.push({ t: sim.t, vOD: +sim.v.OD.toFixed(2), sOD: +sim.s.OD.toFixed(2), vA: sim.v.aerador ? 1 : 0, sA: sim.s.aerador ? 1 : 0, Tw: +sim.v.Tw.toFixed(1),
    vKg: rf.reduce((x, r) => x + r.kg, 0), sKg: +sKg.toFixed(1), W: +sim.v.W.toFixed(0) });
  if (sim.v.W >= 800) break;
}
fs.writeFileSync(saida, JSON.stringify(pts));
console.log('pontos', pts.length);
