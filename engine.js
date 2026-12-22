/* Intriga Real — motor do jogo (roda só no celular de quem criou a sala) */
(function (root) {
  'use strict';

  const ROLES = {
    mercador:     { nome: 'Mercador',     icone: '🪙', cor: '#e0a526', acao: 'comercio',  bloqueia: [] },
    ladra:        { nome: 'Ladra',        icone: '🗡️', cor: '#8a5cff', acao: 'furto',     bloqueia: [] },
    guarda:       { nome: 'Guarda',       icone: '🛡️', cor: '#1f6bff', acao: 'prisao',    bloqueia: ['furto'] },
    envenenadora: { nome: 'Envenenadora', icone: '🧪', cor: '#2fbf71', acao: 'veneno',    bloqueia: [] },
    curandeiro:   { nome: 'Curandeiro',   icone: '🌿', cor: '#3fd0c9', acao: 'cura',      bloqueia: ['veneno'] },
    vidente:      { nome: 'Vidente',      icone: '🔮', cor: '#d14fd6', acao: 'visao',     bloqueia: ['prisao'] },
    bobo:         { nome: 'Bobo da Corte',icone: '🃏', cor: '#e8263d', acao: 'truque',    bloqueia: ['visao'] },
  };
  const ROLE_IDS = Object.keys(ROLES);

  // custo, quem precisa ser (role), se tem alvo, quem pode bloquear
  const ACTIONS = {
    trabalhar: { nome: 'Trabalhar',  custo: 0, role: null,           alvo: false, bloqueio: [], desc: '+1 ouro. Ninguém impede.' },
    rebeliao:  { nome: 'Rebelião',   custo: 7, role: null,           alvo: true,  bloqueio: [], desc: 'Pague 7: o alvo perde uma carta. Ninguém impede.' },
    comercio:  { nome: 'Comércio',   custo: 0, role: 'mercador',     alvo: false, bloqueio: [], desc: '+3 ouro.' },
    furto:     { nome: 'Furto',      custo: 0, role: 'ladra',        alvo: true,  bloqueio: ['guarda'], desc: 'Tire até 2 ouros de alguém.' },
    prisao:    { nome: 'Prisão',     custo: 3, role: 'guarda',       alvo: true,  bloqueio: ['vidente'], desc: 'Pague 3: o alvo perde a próxima vez.' },
    veneno:    { nome: 'Veneno',     custo: 3, role: 'envenenadora', alvo: true,  bloqueio: ['curandeiro'], desc: 'Pague 3: o alvo perde uma carta.' },
    cura:      { nome: 'Cura',       custo: 5, role: 'curandeiro',   alvo: false, bloqueio: [], desc: 'Pague 5: recupere uma carta perdida (1 vez por partida).' },
    visao:     { nome: 'Visão',      custo: 0, role: 'vidente',      alvo: true,  bloqueio: ['bobo'], desc: '+1 ouro e espie uma carta escondida do alvo.' },
    truque:    { nome: 'Truque',     custo: 0, role: 'bobo',         alvo: false, bloqueio: [], desc: 'Compre 2 cartas do baralho e devolva 2.' },
  };

  const RESPONSE_MS = 30000;
  // tempos em segundos (0 = sem limite); o anfitrião ajusta antes da partida
  const DEFAULT_CFG = { acao: 0, duvida: 30, bloqueio: 30, perder: 60, troca: 60 };
  const TIME_KEYS = {
    acao: 'Escolher a ação na sua vez',
    duvida: 'Duvidar ("Duvido!")',
    bloqueio: 'Bloquear (quando é o alvo)',
    perder: 'Escolher a carta que vai perder',
    troca: 'Escolher cartas no Truque',
  };
  const TIME_OPTS = [10, 15, 20, 30, 45, 60, 90, 120, 180, 0];
  const MUST_REBEL = 10;       // com 10+ ouros, a Rebelião é obrigatória
  const MAX_PLAYERS = 10;

  function copiesFor(n) { return n <= 4 ? 2 : n <= 7 ? 3 : 4; }

  function shuffle(a, rnd) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  class Game {
    constructor(opts) {
      opts = opts || {};
      this.rnd = opts.rnd || Math.random;
      this.now = opts.now || (() => Date.now());
      this.players = [];      // {id,name,cards:[role],lost:[role],gold,jailed,cured,connected}
      this.phase = 'lobby';
      this.log = [];
      this.priv = {};         // id -> [mensagens privadas]
      this.seq = 0;           // muda a cada alteração
      this.round = 0;
      this.cfg = Object.assign({}, DEFAULT_CFG);
      this.mode = 'mesa';     // 'mesa' (presencial, app de apoio) ou 'digital'
      this.ann = [];          // anúncios para todos (cartas mostradas etc.)
    }

    // ---------- lobby ----------
    addPlayer(id, name) {
      let p = this.players.find(x => x.id === id);
      if (p) { p.name = name || p.name; p.connected = true; this.bump(); return { ok: true }; }
      if (this.phase !== 'lobby') return { ok: false, erro: 'A partida já começou.' };
      if (this.players.length >= MAX_PLAYERS) return { ok: false, erro: 'Sala cheia (máximo 10).' };
      this.players.push({ id, name: name || 'Jogador', cards: [], lost: [], gold: 0, jailed: false, cured: false, connected: true });
      this.bump();
      return { ok: true };
    }
    removePlayer(id) {
      if (this.phase === 'lobby') { this.players = this.players.filter(p => p.id !== id); this.bump(); return; }
      const p = this.get(id); if (!p) return;
      p.connected = false;
      this.bump();
    }
    setCfg(k, val) {
      val = +val;
      if (this.phase !== 'lobby' && this.phase !== 'over') return;
      if (!(k in DEFAULT_CFG) || !TIME_OPTS.includes(val)) return;
      this.cfg[k] = val; this.bump();
    }
    dl(k) { const s = (this.cfg || DEFAULT_CFG)[k]; return s ? this.now() + s * 1000 : null; }
    movePlayer(id, d) {
      if (this.phase !== 'lobby') return;
      const i = this.players.findIndex(p => p.id === id), j = i + d;
      if (i < 0 || j < 0 || j >= this.players.length) return;
      [this.players[i], this.players[j]] = [this.players[j], this.players[i]]; this.bump();
    }
    shuffleOrder() { if (this.phase === 'lobby') { shuffle(this.players, this.rnd); this.bump(); } }
    setMode(m) { if (this.phase === 'lobby' && (m === 'mesa' || m === 'digital' || m === 'video')) { this.mode = m; this.bump(); } }
    setConnected(id, c) { const p = this.get(id); if (p) { p.connected = c; this.bump(); } }

    start() {
      const n = this.players.length;
      if (n < 2) return { ok: false, erro: 'Precisa de pelo menos 2 jogadores.' };
      this.deck = [];
      ROLE_IDS.forEach(r => { for (let i = 0; i < copiesFor(n); i++) this.deck.push(r); });
      shuffle(this.deck, this.rnd);
      // a ordem de jogo é a da lista da sala (o anfitrião arruma como estão sentados ou sorteia)
      this.players.forEach(p => {
        p.cards = [this.deck.pop(), this.deck.pop()]; p.lost = []; p.gold = 2;
        p.jailed = false; p.cured = false; p.mustLose = 0; p.mex = null;
      });
      if (n === 2) this.players[0].gold = 1; // quem começa no duelo leva 1 a menos
      this.log = []; this.priv = {}; this.ann = []; this.winner = null; this.round++;
      this.turn = 0;
      this.say(`⚔️ A partida começou com ${n} jogadores. ${this.players[0].name} começa.`);
      this.beginTurn();
      return { ok: true };
    }

    // ---------- utilidades ----------
    bump() { this.seq++; }
    get(id) { return this.players.find(p => p.id === id); }
    alive(p) { return p && p.cards.length > 0; }
    alivePlayers() { return this.players.filter(p => this.alive(p)); }
    // priv: {id: texto} = versão do registro que só essa pessoa vê no histórico
    say(t, priv) { this.log.push(priv ? { t, p: priv } : t); if (this.log.length > 80) this.log.shift(); }
    tell(id, t) { (this.priv[id] = this.priv[id] || []).push({ t, k: ++this.seq }); }
    current() { return this.players[this.turn]; }
    rn(r) { return ROLES[r].nome; }

    beginTurn() {
      this.pending = null; this.ask = null; this.loseQ = []; this.exchange = null; this.reveal = null;
      if (this.checkWin()) return;
      let guard = 0;
      while (guard++ < 50) {
        const p = this.current();
        if (!this.alive(p)) { this.turn = (this.turn + 1) % this.players.length; continue; }
        if (p.jailed) {
          p.jailed = false;
          this.say(`⛓️ ${p.name} está preso e perde a vez.`);
          this.turn = (this.turn + 1) % this.players.length;
          continue;
        }
        break;
      }
      this.phase = 'action'; // os dois modos usam o mesmo fluxo (na Mesa a ação é anunciada em voz alta antes)
      this.deadline = this.phase === 'action' ? this.dl('acao') : null;
      this.turnStarted = this.now();
      this.bump();
    }

    endTurn() {
      if (this.checkWin()) return;
      this.turn = (this.turn + 1) % this.players.length;
      this.beginTurn();
    }

    checkWin() {
      const a = this.alivePlayers();
      if (this.phase !== 'lobby' && a.length <= 1) {
        this.phase = 'over'; this.winner = a[0] ? a[0].id : null;
        this.pending = null; this.ask = null; this.deadline = null;
        if (a[0]) this.say(`👑 ${a[0].name} conquistou o trono!`);
        this.bump();
        return true;
      }
      return false;
    }

    // ---------- ações ----------
    act(id, action, targetId) {
      if (this.phase !== 'action') return this.err('Agora não é hora de agir.');
      const p = this.current();
      if (!p || p.id !== id) return this.err('Não é a sua vez.');
      const A = ACTIONS[action];
      if (!A) return this.err('Ação desconhecida.');
      if (p.gold >= MUST_REBEL && action !== 'rebeliao') return this.err('Com 10 ouros ou mais você é obrigado a fazer a Rebelião.');
      if (p.gold < A.custo) return this.err(`Precisa de ${A.custo} ouros.`);
      let t = null;
      if (A.alvo) {
        t = this.get(targetId);
        if (!t || t === p || !this.alive(t)) return this.err('Escolha um alvo válido.');
        if (action === 'visao' && t.cards.length === 0) return this.err('Alvo sem cartas.');
      }
      if (action === 'cura') {
        if (p.cured) return this.err('Você já usou a Cura nesta partida.');
        if (p.lost.length === 0 || p.cards.length >= 2) return this.err('Você não tem carta perdida para recuperar.');
      }
      p.gold -= A.custo;
      this.pending = { actor: p.id, action, target: t ? t.id : null };
      const quem = A.role ? ` dizendo ser ${this.rn(A.role)}` : '';
      this.say(`${this.ico(action)} ${p.name} usa ${A.nome}${t ? ' em ' + t.name : ''}${quem}.`);
      if (A.role) this.openChallenge('acao', p.id, A.role);
      else this.afterActionChallenge();
      return { ok: true };
    }

    ico(a) { const A = ACTIONS[a]; return A.role ? ROLES[A.role].icone : (a === 'rebeliao' ? '🔥' : '⚒️'); }
    err(e) { return { ok: false, erro: e }; }

    // janela em que todos podem duvidar
    openChallenge(kind, claimer, role) {
      const who = this.alivePlayers().filter(p => p.id !== claimer).map(p => p.id);
      this.ask = { kind, claimer, role, who, passed: [], n: (this.askN = (this.askN || 0) + 1) };
      this.phase = kind === 'acao' ? 'challengeAction' : 'challengeBlock';
      this.deadline = this.dl('duvida');
      this.bump();
    }

    afterActionChallenge() {
      const P = this.pending, A = ACTIONS[P.action];
      const actor = this.get(P.actor);
      if (!this.alive(actor)) return this.endTurn();
      const t = P.target ? this.get(P.target) : null;
      if (A.bloqueio.length && t && this.alive(t)) {
        this.ask = { kind: 'bloqueio', who: [t.id], passed: [], roles: A.bloqueio, n: (this.askN = (this.askN || 0) + 1) };
        this.phase = 'block';
        this.deadline = this.dl('bloqueio');
        this.bump();
        return;
      }
      this.resolve();
    }

    respond(id, kind, role) {
      const ph = this.phase;
      if (!['challengeAction', 'challengeBlock', 'block'].includes(ph)) return this.err('Nada para responder agora.');
      const a = this.ask;
      if (!a.who.includes(id) || a.passed.includes(id)) return this.err('Você não pode responder agora.');
      const me = this.get(id);
      if (kind === 'pass') {
        a.passed.push(id);
        this.bump();
        if (a.passed.length >= a.who.length) this.allPassed();
        return { ok: true };
      }
      if (kind === 'challenge' && (ph === 'challengeAction' || ph === 'challengeBlock')) {
        this.say(`❗ ${me.name} duvida de ${this.get(a.claimer).name}!`);
        this.resolveChallenge(a.claimer, a.role, id, ph === 'challengeAction' ? 'acao' : 'bloqueio');
        return { ok: true };
      }
      if (kind === 'block' && ph === 'block') {
        if (!a.roles.includes(role)) return this.err('Esse personagem não bloqueia isso.');
        this.pending.blocker = id; this.pending.blockRole = role;
        this.say(`✋ ${me.name} bloqueia dizendo ser ${this.rn(role)}.`);
        this.openChallenge('bloqueio', id, role);
        return { ok: true };
      }
      return this.err('Resposta inválida.');
    }

    allPassed() {
      const ph = this.phase;
      this.ask = null; this.deadline = null;
      if (ph === 'challengeAction') this.afterActionChallenge();
      else if (ph === 'block') this.resolve();
      else if (ph === 'challengeBlock') {
        const P = this.pending;
        this.say(`🚫 ${ACTIONS[P.action].nome} foi bloqueado.`);
        this.endTurn();
      }
    }

    resolveChallenge(claimerId, role, challengerId, kind) {
      const c = this.get(claimerId), x = this.get(challengerId);
      this.ask = null; this.deadline = null;
      const idx = c.cards.indexOf(role);
      if (idx >= 0) {
        // era verdade: mostra a carta, devolve ao baralho e compra outra
        this.say(`✅ ${c.name} mostra ${ROLES[role].icone} ${this.rn(role)}! ${x.name} perdeu a dúvida.`);
        this.announce(`✅ ${c.name} tinha ${ROLES[role].icone} ${this.rn(role)}! ${x.name} errou.`);
        c.cards.splice(idx, 1);
        this.deck.push(role); shuffle(this.deck, this.rnd);
        c.cards.push(this.deck.pop());
        this.tell(c.id, `Você trocou ${this.rn(role)} por uma carta nova do baralho.`);
        this.loseCard(x.id, kind === 'acao' ? 'afterActionChallenge' : 'blockStands', 'perdeu a dúvida');
      } else {
        this.say(`❌ ${c.name} estava blefando!`);
        this.announce(`❌ ${c.name} estava blefando!`);
        this.loseCard(c.id, kind === 'acao' ? 'actionFails' : 'blockFails', 'foi pego blefando');
      }
    }

    // ---------- perder carta ----------
    loseCard(id, then, why) {
      const p = this.get(id);
      this.loseQ = this.loseQ || [];
      this.thenStep = then;
      if (!this.alive(p)) return this.continueStep();
      if (p.cards.length === 1) return this.doLose(p, 0, why);
      this.phase = 'lose';
      this.loser = { id, why };
      this.deadline = this.dl('perder'); this.loseStarted = this.now();
      this.bump();
    }

    chooseLose(id, idx) {
      if (this.phase !== 'lose' || !this.loser || this.loser.id !== id) return this.err('Agora não.');
      const p = this.get(id);
      if (!(idx >= 0 && idx < p.cards.length)) return this.err('Carta inválida.');
      this.doLose(p, idx, this.loser.why);
      return { ok: true };
    }

    doLose(p, idx, why) {
      const r = p.cards.splice(idx, 1)[0];
      p.lost.push(r);
      this.loser = null;
      this.say(`💀 ${p.name} ${why ? why + ' e ' : ''}perde ${ROLES[r].icone} ${this.rn(r)}.`);
      if (!this.alive(p)) { this.say(`☠️ ${p.name} foi eliminado.`); p.jailed = false; }
      this.bump();
      this.continueStep();
    }

    continueStep() {
      const s = this.thenStep; this.thenStep = null;
      if (this.checkWin()) return;
      switch (s) {
        case 'afterActionChallenge': return this.afterActionChallenge();
        case 'actionFails': this.say(`🚫 A ação de ${this.get(this.pending.actor).name} falhou.`); return this.endTurn();
        case 'blockStands': this.say(`🚫 ${ACTIONS[this.pending.action].nome} foi bloqueado.`); return this.endTurn();
        case 'blockFails': return this.resolve();
        default: return this.endTurn();
      }
    }

    // ---------- resolver a ação ----------
    resolve() {
      const P = this.pending, p = this.get(P.actor), t = P.target ? this.get(P.target) : null;
      this.ask = null; this.deadline = null;
      if (!this.alive(p)) return this.endTurn();
      switch (P.action) {
        case 'trabalhar': p.gold += 1; this.say(`⚒️ ${p.name} ganha 1 ouro.`); break;
        case 'comercio': p.gold += 3; this.say(`🪙 ${p.name} ganha 3 ouros.`); break;
        case 'furto': {
          if (!this.alive(t)) break;
          const n = Math.min(2, t.gold); t.gold -= n; p.gold += n;
          this.say(`🗡️ ${p.name} furta ${n} ouro${n === 1 ? '' : 's'} de ${t.name}.`); break;
        }
        case 'prisao':
          if (!this.alive(t)) break;
          t.jailed = true; this.say(`⛓️ ${t.name} vai para a masmorra e perde a próxima vez.`); break;
        case 'visao': {
          p.gold += 1;
          if (!this.alive(t)) break;
          const r = t.cards[Math.floor(this.rnd() * t.cards.length)];
          this.say(`🔮 ${p.name} ganha 1 ouro e espia uma carta de ${t.name}.`,
            { [p.id]: `🔮 ${p.name} ganha 1 ouro e espia uma carta de ${t.name}: ${ROLES[r].icone} ${this.rn(r)} (só você vê isto).` });
          this.tell(t.id, `🔮 ${p.name} espiou sua carta ${ROLES[r].icone} ${this.rn(r)}.`);
          // a partida espera quem usou a Visão confirmar que viu a carta
          this.reveal = { id: p.id, target: t.id, role: r };
          this.phase = 'reveal'; this.deadline = this.dl('troca'); this.revealStarted = this.now();
          this.bump();
          return;
        }
        case 'cura': {
          if (p.cards.length >= 2 || !p.lost.length || !this.deck.length) break;
          p.cards.push(this.deck.pop()); p.cured = true;
          this.say(`🌿 ${p.name} se cura e recupera uma carta!`); break;
        }
        case 'truque': {
          const drawn = [];
          for (let i = 0; i < 2 && this.deck.length; i++) drawn.push(this.deck.pop());
          this.exchange = { id: p.id, options: p.cards.concat(drawn), keep: p.cards.length };
          this.phase = 'exchange'; this.deadline = this.dl('troca');
          this.bump();
          return;
        }
        case 'rebeliao':
        case 'veneno':
          if (!this.alive(t)) break;
          return this.loseCard(t.id, 'end', P.action === 'veneno' ? 'foi envenenado' : 'sofreu a rebelião');
      }
      this.bump();
      this.endTurn();
    }

    confirmReveal(id) {
      if (this.phase !== 'reveal' || !this.reveal || this.reveal.id !== id) return this.err('Agora não.');
      this.reveal = null;
      this.endTurn();
      return { ok: true };
    }

    chooseExchange(id, keepIdx) {
      const ex = this.exchange;
      if (this.phase !== 'exchange' || !ex || ex.id !== id) return this.err('Agora não.');
      keepIdx = Array.from(new Set(keepIdx || [])).filter(i => i >= 0 && i < ex.options.length);
      if (keepIdx.length !== ex.keep) return this.err(`Escolha ${ex.keep} carta${ex.keep > 1 ? 's' : ''}.`);
      const p = this.get(id);
      p.cards = keepIdx.map(i => ex.options[i]);
      ex.options.forEach((r, i) => { if (!keepIdx.includes(i)) this.deck.push(r); });
      shuffle(this.deck, this.rnd);
      this.exchange = null;
      this.say(`🃏 ${p.name} embaralhou suas cartas com o baralho.`);
      this.endTurn();
      return { ok: true };
    }

    // ---------- tempo ----------
    tick() {
      const now = this.now();
      if (this.phase === 'mesa') return;
      if (this.phase === 'reveal' && this.reveal) {
        const rp = this.get(this.reveal.id);
        if (rp && !rp.connected && now - this.revealStarted > 20000) return this.confirmReveal(rp.id);
      }
      if (this.phase === 'lose' && this.loser) {
        const lp = this.get(this.loser.id);
        if (lp && !lp.connected && now - this.loseStarted > 20000) return this.chooseLose(lp.id, 0);
      }
      if (this.phase === 'action') {
        const p = this.current();
        if (p && ((!p.connected && now - this.turnStarted > 20000) || (this.deadline && now >= this.deadline))) this.autoAct(p);
        return;
      }
      if (!this.deadline || now < this.deadline) return;
      if (this.ask) {
        const ph = this.phase;
        this.ask.who.slice().forEach(id => {
          if (this.phase === ph && this.ask && !this.ask.passed.includes(id)) this.respond(id, 'pass');
        });
      } else if (this.phase === 'lose' && this.loser) {
        this.chooseLose(this.loser.id, 0);
      } else if (this.phase === 'reveal' && this.reveal) {
        this.confirmReveal(this.reveal.id);
      } else if (this.phase === 'exchange' && this.exchange) {
        const k = []; for (let i = 0; i < this.exchange.keep; i++) k.push(i);
        this.chooseExchange(this.exchange.id, k);
      }
    }

    autoAct(p) {
      if (p.gold >= MUST_REBEL) {
        const others = this.alivePlayers().filter(x => x !== p);
        return this.act(p.id, 'rebeliao', others[Math.floor(this.rnd() * others.length)].id);
      }
      this.act(p.id, 'trabalhar');
    }

    // ---------- MODO MESA: tudo é falado na mesa, o app só guarda cartas e ouro ----------
    announce(t) { this.ann.push({ t, k: ++this.seq }); if (this.ann.length > 20) this.ann.shift(); }
    nextTurn() { this.turn = (this.turn + 1) % this.players.length; this.beginTurn(); }

    mesa(id, m) {
      if (this.phase !== 'mesa') return this.err('A partida não está em andamento.');
      const p = this.get(id); if (!p) return this.err('?');
      const t = m.target ? this.get(m.target) : null;
      const n = Math.floor(+m.n || 0);
      if (p.mex && (m.op === 'lose' || m.op === 'prove')) return this.err('Termine o Truque primeiro.');
      switch (m.op) {
        case 'action': {
          const A = ACTIONS[m.action]; if (!A) return this.err('?');
          if (this.current() !== p) return this.err('Não é a sua vez.');
          if (!this.alive(p)) return this.err('Você está fora.');
          if (p.gold >= MUST_REBEL && m.action !== 'rebeliao') return this.err('Com 10 ouros ou mais, só a Rebelião.');
          if (p.gold < A.custo) return this.err(`Precisa de ${A.custo} ouros.`);
          if (A.alvo && (!t || t === p || !this.alive(t))) return this.err('Escolha um alvo válido.');
          if (m.action === 'cura' && (p.cured || !p.lost.length || p.cards.length >= 2)) return this.err('Você não pode se curar agora.');
          p.gold -= A.custo;
          switch (m.action) {
            case 'trabalhar': p.gold += 1; this.say(`⚒️ ${p.name} trabalhou: +1 ouro.`); break;
            case 'comercio': p.gold += 3; this.say(`🪙 ${p.name} fez Comércio: +3 ouros.`); break;
            case 'furto': { const k = Math.min(2, t.gold); t.gold -= k; p.gold += k; this.say(`🗡️ ${p.name} furtou ${k} de ${t.name}.`); break; }
            case 'prisao': t.jailed = true; this.say(`⛓️ ${p.name} prendeu ${t.name} (pagou 3). ${t.name} perde a próxima vez.`); break;
            case 'veneno': t.mustLose = (t.mustLose || 0) + 1; this.say(`🧪 ${p.name} envenenou ${t.name} (pagou 3). ${t.name} perde uma carta.`); break;
            case 'rebeliao': t.mustLose = (t.mustLose || 0) + 1; this.say(`🔥 ${p.name} fez Rebelião contra ${t.name} (pagou 7). ${t.name} perde uma carta.`); break;
            case 'cura': if (this.deck.length) { p.cards.push(this.deck.pop()); p.cured = true; } this.say(`🌿 ${p.name} se curou (pagou 5) e recuperou uma carta.`); break;
            case 'visao': {
              p.gold += 1;
              const r = t.cards[Math.floor(this.rnd() * t.cards.length)];
              this.say(`🔮 ${p.name} usou Visão em ${t.name}: +1 ouro e espiou uma carta.`);
              this.tell(p.id, `🔮 ${t.name} tem ${ROLES[r].icone} ${this.rn(r)}.`);
              this.tell(t.id, `🔮 ${p.name} espiou sua carta ${ROLES[r].icone} ${this.rn(r)}.`);
              break;
            }
            case 'truque': {
              const drawn = []; for (let i = 0; i < 2 && this.deck.length; i++) drawn.push(this.deck.pop());
              p.mex = p.cards.concat(drawn); p.mexKeep = p.cards.length;
              this.say(`🃏 ${p.name} fez o Truque e está trocando cartas com o baralho.`); break;
            }
          }
          this.bump(); this.checkWin() || this.nextTurn();
          return { ok: true };
        }
        case 'pass':
          if (this.current() !== p) return this.err('Não é a sua vez.');
          this.say(`⏭️ ${p.name} passou a vez.`); this.nextTurn(); return { ok: true };
        case 'pay':
          if (n < 1 || n > p.gold) return this.err('Ouro insuficiente.');
          p.gold -= n; this.say(`💸 ${p.name} pagou ${n} ao banco.`); this.bump(); return { ok: true };
        case 'gain':
          if (n < 1 || n > 3) return this.err('?');
          p.gold += n; this.say(`🪙 ${p.name} pegou ${n} do banco.`); this.bump(); return { ok: true };
        case 'give':
          if (!t || t === p || n < 1 || n > p.gold) return this.err('Não dá.');
          p.gold -= n; t.gold += n; this.say(`🤝 ${p.name} deu ${n} ouro${n > 1 ? 's' : ''} para ${t.name}.`); this.bump(); return { ok: true };
        case 'prove': {
          const i = +m.idx, r = p.cards[i]; if (!r) return this.err('Carta inválida.');
          this.say(`✅ ${p.name} mostrou ${ROLES[r].icone} ${this.rn(r)} e trocou por outra do baralho.`);
          this.announce(`✅ ${p.name} provou: ${ROLES[r].icone} ${this.rn(r)}!`);
          p.cards.splice(i, 1); this.deck.push(r); shuffle(this.deck, this.rnd); p.cards.push(this.deck.pop());
          this.bump(); return { ok: true };
        }
        case 'lose': {
          const i = +m.idx, r = p.cards[i]; if (!r) return this.err('Carta inválida.');
          p.cards.splice(i, 1); p.lost.push(r);
          if (p.mustLose > 0) p.mustLose--;
          if (!p.cards.length) { p.mustLose = 0; p.mex = null; }
          this.say(`💀 ${p.name} perdeu ${ROLES[r].icone} ${this.rn(r)}.${p.cards.length ? '' : ' Está fora!'}`);
          this.announce(`💀 ${p.name} perdeu ${ROLES[r].icone} ${this.rn(r)}`);
          this.bump();
          if (!this.checkWin() && this.current() === p && !this.alive(p)) this.nextTurn();
          return { ok: true };
        }
        case 'exchange': {
          if (!p.mex) return this.err('Nada para trocar.');
          const keep = Array.from(new Set(m.keep || [])).filter(i => i >= 0 && i < p.mex.length);
          if (keep.length !== p.mexKeep) return this.err(`Escolha ${p.mexKeep}.`);
          p.mex.forEach((r, i) => { if (!keep.includes(i)) this.deck.push(r); });
          p.cards = keep.map(i => p.mex[i]); p.mex = null; shuffle(this.deck, this.rnd);
          this.bump(); return { ok: true };
        }
      }
      return this.err('?');
    }

    // ---------- o que cada jogador enxerga ----------
    view(id) {
      const me = this.get(id);
      const v = {
        seq: this.seq, cfg: Object.assign({}, this.cfg || DEFAULT_CFG), phase: this.phase, round: this.round, mode: this.mode, ann: this.ann.slice(-8),
        players: this.players.map((p, i) => ({
          id: p.id, name: p.name, gold: p.gold, hidden: p.cards.length, lost: p.lost.slice(),
          jailed: p.jailed, cured: p.cured, connected: p.connected, mustLose: p.mustLose || 0, turn: this.phase !== 'lobby' && i === this.turn,
        })),
        me: me ? { id, cards: me.cards.slice(), mex: me.mex ? me.mex.slice() : null } : null,
        log: this.log.slice(-40).map(e => typeof e === 'string' ? e : ((e.p && e.p[id]) || e.t)),
        priv: (this.priv[id] || []).slice(-10),
        deadline: this.deadline, winner: this.winner || null,
        deck: this.deck ? this.deck.length : 0,
      };
      if (this.pending) v.pending = Object.assign({}, this.pending);
      if (this.ask) v.ask = { kind: this.ask.kind, claimer: this.ask.claimer, role: this.ask.role, roles: this.ask.roles, who: this.ask.who, passed: this.ask.passed, n: this.ask.n };
      if (this.loser) v.loser = { id: this.loser.id };
      if (this.reveal) v.reveal = this.reveal.id === id ? { mine: true, target: this.reveal.target, role: this.reveal.role } : { id: this.reveal.id, target: this.reveal.target };
      if (this.exchange) v.exchange = this.exchange.id === id ? { options: this.exchange.options.slice(), keep: this.exchange.keep, mine: true } : { id: this.exchange.id };
      return v;
    }

    handle(id, msg) {
      switch (msg.t) {
        case 'm': return this.mesa(id, msg);
        case 'act': return this.act(id, msg.action, msg.target);
        case 'respond': return this.respond(id, msg.kind, msg.role);
        case 'lose': return this.chooseLose(id, msg.idx);
        case 'reveal': return this.confirmReveal(id);
        case 'exchange': return this.chooseExchange(id, msg.keep);
        default: return this.err('?');
      }
    }
  }

  const api = { Game, ROLES, ROLE_IDS, ACTIONS, copiesFor, MUST_REBEL, MAX_PLAYERS, RESPONSE_MS, DEFAULT_CFG, TIME_KEYS, TIME_OPTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Intriga = api;
})(typeof self !== 'undefined' ? self : this);
