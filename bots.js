/* Intriga Real — bots para treinar (usam só o que um jogador de verdade veria) */
(function (root) {
  'use strict';
  const I = root.Intriga || (typeof require !== 'undefined' ? require('./engine.js') : null);
  const { ROLES, ROLE_IDS, ACTIONS, copiesFor, MUST_REBEL } = I;

  const NAMES = ['Sir Bento', 'Lady Bia', 'Dom Caio', 'Frei Davi', 'Dona Eva', 'Barão Gil', 'Duquesa Iara', 'Conde Leo', 'Dama Nina'];
  const LEVELS = { facil: 'Fácil', medio: 'Médio', dificil: 'Difícil' };
  // ordem de preferência das cartas (as primeiras valem mais)
  const PREF = ['envenenadora', 'mercador', 'curandeiro', 'guarda', 'ladra', 'vidente', 'bobo'];

  const R = Math.random;
  const chance = p => R() < p;
  const pick = a => a[Math.floor(R() * a.length)];

  function Brain(level) { this.level = level; this.claims = {}; this.round = -1; }
  Brain.prototype.observe = function (G) {
    if (G.round !== this.round) { this.round = G.round; this.claims = {}; }
    const a = G.ask;
    if (a && a.claimer && a.role) (this.claims[a.claimer] = this.claims[a.claimer] || new Set()).add(a.role);
    // quem mostrou a carta trocou por outra: esquece o que ele disse
    const last = G.log.length ? G.log[G.log.length - 1] : '';
    const lastT = typeof last === 'string' ? last : last.t;
    if (/mostra .*! .* perdeu a dúvida/.test(lastT)) {
      const nm = lastT.replace(/^✅ /, '').split(' mostra ')[0];
      const p = G.players.find(x => x.name === nm); if (p) delete this.claims[p.id];
    }
  };

  // quantas cópias de um personagem ainda podem estar escondidas com os outros
  Brain.prototype.unknownCopies = function (G, me, role) {
    const total = copiesFor(G.players.length);
    let seen = me.cards.filter(r => r === role).length;
    G.players.forEach(p => { seen += p.lost.filter(r => r === role).length; });
    return Math.max(0, total - seen);
  };
  // chance aproximada de um jogador ter o personagem
  Brain.prototype.pHas = function (G, me, who, role) {
    const u = this.unknownCopies(G, me, role);
    if (u === 0) return 0;
    const pool = G.deck.length + G.players.filter(p => p !== me).reduce((s, p) => s + p.cards.length, 0);
    const q = Math.min(1, u / Math.max(1, pool));
    return 1 - Math.pow(1 - q, who.cards.length);
  };
  Brain.prototype.threat = p => p.cards.length * 10 + p.gold;
  Brain.prototype.leader = function (G, me) {
    const o = G.alivePlayers().filter(p => p !== me);
    if (this.level === 'facil') return pick(o);
    return o.sort((a, b) => this.threat(b) - this.threat(a))[0];
  };
  Brain.prototype.richest = function (G, me) {
    const o = G.alivePlayers().filter(p => p !== me);
    return o.sort((a, b) => b.gold - a.gold)[0];
  };

  Brain.prototype.chooseAction = function (G, me) {
    const L = this.level, has = r => me.cards.includes(r);
    const lead = this.leader(G, me);
    if (me.gold >= MUST_REBEL) return { action: 'rebeliao', target: lead.id };
    if (me.gold >= 7 && (L !== 'facil' || chance(.6))) return { action: 'rebeliao', target: lead.id };

    if (L === 'facil') {
      const opts = Object.keys(ACTIONS).filter(a => me.gold >= ACTIONS[a].custo && a !== 'rebeliao' && !(a === 'cura' && (me.cured || !me.lost.length || me.cards.length >= 2)));
      const a = chance(.4) ? pick(['trabalhar', 'comercio']) : pick(opts);
      return { action: a, target: ACTIONS[a].alvo ? (a === 'furto' ? this.richest(G, me).id : lead.id) : null };
    }

    const bluffP = L === 'dificil' ? .28 : .22;
    const canBluff = r => this.unknownCopies(G, me, r) > 0;
    const rich = this.richest(G, me);
    // honestas primeiro
    const tries = [];
    if (has('curandeiro') && me.lost.length && !me.cured && me.cards.length < 2 && me.gold >= 5) tries.push({ action: 'cura' });
    if (has('envenenadora') && me.gold >= 3) tries.push({ action: 'veneno', target: lead.id });
    if (has('mercador')) tries.push({ action: 'comercio' });
    if (has('ladra') && rich.gold >= 2) tries.push({ action: 'furto', target: rich.id });
    if (has('guarda') && me.gold >= 3 && lead.gold >= 5) tries.push({ action: 'prisao', target: lead.id });
    if (has('vidente')) tries.push({ action: 'visao', target: lead.id });
    if (has('bobo') && me.cards.some(r => PREF.indexOf(r) >= 5)) tries.push({ action: 'truque' });
    if (tries.length && !chance(bluffP * .5)) return tries[0];
    // blefe
    if (chance(bluffP)) {
      const bl = [];
      if (L === 'dificil') { // blefa com o que já disse ter, para parecer coerente
        const mine = this.claims[me.id] || new Set();
        if (mine.has('mercador') && canBluff('mercador')) return { action: 'comercio' };
        if (mine.has('envenenadora') && me.gold >= 3 && canBluff('envenenadora')) return { action: 'veneno', target: lead.id };
        if (mine.has('ladra') && rich.gold >= 2 && canBluff('ladra')) return { action: 'furto', target: rich.id };
      }
      if (canBluff('mercador')) bl.push({ action: 'comercio' }, { action: 'comercio' });
      if (canBluff('envenenadora') && me.gold >= 3) bl.push({ action: 'veneno', target: lead.id });
      if (canBluff('ladra') && rich.gold >= 2) bl.push({ action: 'furto', target: rich.id });
      if (bl.length) return pick(bl);
    }
    if (tries.length) return tries[0];
    return { action: 'trabalhar' };
  };

  Brain.prototype.respond = function (G, me) {
    const a = G.ask, L = this.level, P = G.pending;
    const iAmTarget = P && P.target === me.id;
    const lastCard = me.cards.length === 1;
    const deadly = P && (P.action === 'veneno' || P.action === 'rebeliao') && iAmTarget;

    if (G.phase === 'block') {
      const own = a.roles.find(r => me.cards.includes(r));
      if (own) return { kind: 'block', role: own };
      const role = a.roles[0];
      if (L !== 'facil' && this.unknownCopies(G, me, role) === 0) return { kind: 'pass' };
      let p = L === 'facil' ? .1 : L === 'medio' ? .25 : .35;
      if (deadly && lastCard) p = L === 'facil' ? .3 : L === 'medio' ? .6 : .75;
      if (P.action === 'visao') p *= .5;
      return chance(p) ? { kind: 'block', role } : { kind: 'pass' };
    }

    // duvidar?
    const claimer = G.get(a.claimer), role = a.role;
    const pHas = this.pHas(G, me, claimer, role);
    if (pHas === 0) return chance(L === 'facil' ? .5 : 1) ? { kind: 'challenge' } : { kind: 'pass' };
    if (L === 'facil') return chance(.08) ? { kind: 'challenge' } : { kind: 'pass' };
    let p = .06;
    const blockAgainstMe = G.phase === 'challengeBlock' && P.actor === me.id;
    if (iAmTarget || blockAgainstMe) p = pHas < .45 ? .45 : .15;
    if (deadly && lastCard && G.phase === 'challengeAction') {
      // vou perder de qualquer jeito: se não tenho como bloquear, duvidar é a última chance
      const blocker = ACTIONS[P.action].bloqueio[0];
      if (!blocker || !me.cards.includes(blocker)) p = pHas < .7 ? .7 : .35;
    }
    if (P && P.action === 'comercio' && claimer.gold >= 5) p = Math.max(p, pHas < .4 ? .35 : .1);
    if (lastCard && !deadly) p *= .4;
    if (L === 'dificil') {
      // memória: quem já disse ser mais personagens do que tem cartas está blefando em algum
      const said = this.claims[claimer.id] || new Set();
      const distinct = new Set([...said, role]).size;
      if (distinct > claimer.cards.length + (claimer.lost.length ? 0 : 0)) p = Math.max(p, iAmTarget || blockAgainstMe ? .75 : .4);
      else if (said.has(role)) p *= .5; // é coerente com o que já disse
    }
    return chance(Math.min(.95, p)) ? { kind: 'challenge' } : { kind: 'pass' };
  };

  Brain.prototype.loseIdx = function (G, me) {
    if (this.level === 'facil') return Math.floor(R() * me.cards.length);
    let worst = 0;
    me.cards.forEach((r, i) => { if (PREF.indexOf(r) > PREF.indexOf(me.cards[worst])) worst = i; });
    if (me.cards.length === 2 && me.cards[0] === me.cards[1]) worst = 0;
    return worst;
  };

  Brain.prototype.keep = function (G, me) {
    const ex = G.exchange, idx = ex.options.map((r, i) => i);
    if (this.level === 'facil') return idx.sort(() => R() - .5).slice(0, ex.keep);
    idx.sort((x, y) => PREF.indexOf(ex.options[x]) - PREF.indexOf(ex.options[y]));
    const out = [];
    for (const i of idx) { if (out.length < ex.keep && !out.some(j => ex.options[j] === ex.options[i])) out.push(i); }
    for (const i of idx) { if (out.length < ex.keep && !out.includes(i)) out.push(i); }
    return out;
  };

  // o que o bot faz agora (ou null)
  Brain.prototype.decide = function (G, id) {
    this.observe(G);
    const me = G.get(id); if (!me || !G.alive(me)) return null;
    if (G.phase === 'action' && G.current() === me) { const c = this.chooseAction(G, me); return { t: 'act', action: c.action, target: c.target }; }
    if (G.ask && G.ask.who.includes(id) && !G.ask.passed.includes(id)) { const r = this.respond(G, me); return { t: 'respond', kind: r.kind, role: r.role }; }
    if (G.phase === 'lose' && G.loser && G.loser.id === id) return { t: 'lose', idx: this.loseIdx(G, me) };
    if (G.phase === 'reveal' && G.reveal && G.reveal.id === id) return { t: 'reveal' };
    if (G.phase === 'exchange' && G.exchange && G.exchange.id === id) return { t: 'exchange', keep: this.keep(G, me) };
    return null;
  };

  const api = { Brain, NAMES, LEVELS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Bots = api;
})(typeof self !== 'undefined' ? self : this);
