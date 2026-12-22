/* Intriga Real — telas e controle */
(function () {
  'use strict';
  const { Game, ROLES, ACTIONS, MUST_REBEL, MAX_PLAYERS } = Intriga;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = window.localStorage;
  const qs = new URLSearchParams(location.search);

  let token = LS.getItem('ir_token');
  if (!token) { token = 't' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); LS.setItem('ir_token', token); }
  if (qs.get('local')) token = 't' + Math.random().toString(36).slice(2, 10); // testes: cada aba é um jogador

  const S = { avState: {}, peers: {}, code: null, isHost: false, G: null, host: null, client: null, view: null, offset: 0, hostId: null, lastSeq: -1, connOk: false };
  let mloseSnooze = null, lastAnnK = 0, peekT = null;
  let sheetKind = null, sheetKey = null, lastPrivK = 0, lastRoundSeen = -1, wasMyTurn = false, lastAskKey = null, pendingTarget = null;

  // ---------- som e vibração ----------
  let actx;
  function beep(f, d, type) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type || 'triangle'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(.15, actx.currentTime); g.gain.exponentialRampToValueAtTime(.001, actx.currentTime + (d || .18));
      o.start(); o.stop(actx.currentTime + (d || .18));
    } catch (e) {}
  }
  const buzz = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };
  function alertMe() { beep(660, .12); setTimeout(() => beep(880, .18), 130); buzz([80, 60, 80]); }

  // ---------- telas ----------
  // só volta ao topo quando muda de tela de verdade (atualizações da mesma tela mantêm a rolagem)
  function show(id) {
    const el = document.getElementById(id);
    if (el && el.classList.contains('on')) return;
    document.querySelectorAll('.scr').forEach(s => s.classList.toggle('on', s.id === id)); window.scrollTo(0, 0);
  }
  function toast(t, ms) {
    const d = document.createElement('div'); d.className = 'toast'; d.innerHTML = t;
    document.body.appendChild(d); setTimeout(() => d.remove(), ms || 3500);
  }
  function openSheet(kind, html, key) {
    sheetKind = kind; sheetKey = key || null; $('#sheetBg').classList.remove('center');
    // nas janelas da partida, sempre tem um atalho para as regras
    const timed = kind === 'auto-ask' || kind === 'auto-lose' || kind === 'auto-ex' || kind === 'auto-reveal';
    if (kind.startsWith('auto') || kind === 'user-target' || kind === 'user-confirm') html = `<div class="row" style="margin:-.3rem 0 ${timed ? '.2rem' : '-.6rem'}">${timed ? CLOCK + '<span class="clockLbl2 grow"></span>' : '<span class="grow"></span>'}<button class="iconbtn b-ghost" data-rules>❓ Como jogar</button></div>` + html;
    $('#sheet').innerHTML = html; $('#sheetBg').classList.add('on'); tickTimer();
  }
  function closeSheet() { $('#sheetBg').classList.remove('center'); sheetKind = null; sheetKey = null; $('#sheetBg').classList.remove('on'); $('#sheet').innerHTML = ''; }
  $('#sheetBg').addEventListener('click', e => { if (e.target.id === 'sheetBg' && sheetKind && sheetKind.startsWith('user')) closeSheet(); });

  function roleCard(r, extra, attrs) {
    const R = ROLES[r], A = ACTIONS[R.acao];
    const bl = R.bloqueia.length ? ' · Bloqueia ' + R.bloqueia.map(a => ACTIONS[a].nome).join(', ') : '';
    return `<div class="rc ${extra || ''}" ${attrs || ''} style="background:linear-gradient(160deg,${R.cor}cc,${R.cor}33 70%,#0b0b12)">
      <div class="ic">${R.icone}</div><div class="rn">${R.nome}</div><div class="ab">${A.nome}: ${A.desc}${bl}</div></div>`;
  }

  // ---------- regras ----------
  function rulesHtml() {
    const roles = Object.keys(ROLES).map(k => {
      const R = ROLES[k], A = ACTIONS[R.acao];
      const bl = R.bloqueia.length ? `<br><span class="dim">Bloqueia: ${R.bloqueia.map(a => ACTIONS[a].nome).join(', ')}</span>` : '';
      return `<div class="rrow"><div class="ic">${R.icone}</div><div><b>${R.nome}</b> — <b>${A.nome}</b>${A.custo ? ` (custa ${A.custo})` : ''}: ${A.desc}${bl}</div></div>`;
    }).join('');
    return `<div class="rules"><div class="row" style="position:sticky;top:-1.1rem;background:var(--bg2);padding:.3rem 0;z-index:2"><h2 class="grow" style="text-align:left;margin:0">📜 Como jogar</h2><button class="iconbtn b-ghost" data-close>✕</button></div>
    <p>Você é um nobre tramando pelo trono. Cada jogador recebe <b>2 cartas escondidas</b> (suas vidas) e <b>2 ouros</b>. Perdeu as duas cartas, está fora. <b>O último com cartas vence.</b></p>
    <h3>Personagens</h3>
    <p>Qualquer um pode usar a ação de qualquer personagem, <b>tendo a carta ou não</b>. É aí que entra o blefe!</p>
    <div class="rtab">${roles}</div>
    <h3>🗣️ Modo Mesa (juntos)</h3>
    <ul><li>Na sua vez, <b>anuncie a ação em voz alta</b> ("Furto no Zé!") e depois toque nela no app.</li>
    <li>Aí aparece no celular de todo mundo a opção de <b>Duvidar</b>, e o alvo pode <b>Bloquear</b>. Pode falar e provocar à vontade, mas quem decide é o botão.</li>
    <li>O app resolve tudo: quem tinha a carta, quem perde carta, o ouro. O resultado aparece na tela de todos.</li>
    <li>Suas cartas começam viradas: use o botão 👁️ Mostrar/Esconder cartas. Elas ficam do jeito que você deixar.</li></ul>
    <h3>🎥 Modo Chamada</h3>
    <p>Igual ao Online, com voz e vídeo de todo mundo. Toque em <b>🎥 Entrar com câmera</b> ou <b>🎤 Só voz</b>; dá para ligar e desligar câmera e microfone a qualquer momento. Melhor com até 6 pessoas e boa internet.</p>
    <h3>Na sua vez, faça UMA ação</h3>
    <div class="rtab">
      <div class="rrow"><div class="ic">⚒️</div><div><b>Trabalhar</b>: +1 ouro. Ninguém pode duvidar nem bloquear.</div></div>
      <div class="rrow"><div class="ic">🔥</div><div><b>Rebelião</b> (custa 7): o alvo perde uma carta. Ninguém impede. Com <b>10 ouros ou mais</b> você é obrigado a fazer a Rebelião.</div></div>
    </div>
    <h3>Duvidar ❗</h3>
    <p>Quando alguém diz ser um personagem (para agir ou bloquear), qualquer jogador pode <b>duvidar</b>:</p>
    <ul><li>Se a pessoa <b>tinha</b> a carta, ela mostra, troca por outra do baralho, e <b>quem duvidou perde uma carta</b>.</li>
    <li>Se era <b>blefe</b>, quem blefou perde uma carta e a ação (ou o bloqueio) não acontece.</li></ul>
    <h3>Bloquear ✋</h3>
    <p>Só o alvo da ação pode bloquear, dizendo ser o personagem certo. O bloqueio também pode ser duvidado. Ouro pago numa ação bloqueada não volta.</p>
    <ul><li>🛡️ Guarda bloqueia o <b>Furto</b></li><li>🌿 Curandeiro bloqueia o <b>Veneno</b></li><li>🔮 Vidente bloqueia a <b>Prisão</b></li><li>🃏 Bobo da Corte bloqueia a <b>Visão</b></li></ul>
    <h3>📱 O que tem na tela</h3>
    <ul><li><b>Letras azuis</b> no topo: o código da sala.</li>
    <li><b>🂠 e um número</b> ao lado do código: quantas cartas ainda estão no baralho do meio da mesa (muda com o Truque, a Cura e quando alguém prova que tinha a carta).</li>
    <li><b>● online</b>: sua conexão com a sala está funcionando. Se ficar vermelho, o app está reconectando.</li>
    <li>Em cada jogador: <b>🪙</b> é o ouro, os <b>retângulos azuis</b> são as cartas escondidas e os <b>ícones riscados</b> são as cartas que ele já perdeu.</li>
    <li><b>⛓️ preso</b>: perde a próxima vez. <b>📴</b>: a pessoa caiu da sala. <b>☠️ fora</b>: foi eliminada. <b>🔇</b>: microfone desligado (modo Chamada).</li>
    <li>A <b>borda azul</b> mostra de quem é a vez, e o <b>relógio</b> mostra quanto tempo falta (∞ = sem limite).</li></ul>
    <h3>Detalhes</h3>
    <ul><li>No modo Online, quem cria a sala escolhe os tempos de cada resposta. Se o tempo acabar: quem não duvidou ou bloqueou deixa passar; quem não escolheu a ação faz Trabalhar.</li>
    <li>Preso (⛓️) perde só a próxima vez.</li>
    <li>A Cura só pode ser usada 1 vez por partida por cada jogador.</li>
    <li>No duelo de 2 jogadores, quem começa tem 1 ouro em vez de 2.</li>
    <li>O baralho tem 2 cópias de cada personagem (até 4 jogadores), 3 cópias (5 a 7) ou 4 cópias (8 a 10).</li>
    <li>Quem cria a sala precisa manter o app aberto: o jogo roda no celular dele.</li></ul>
    </div><div class="btns"><button class="b-blue" data-close>Entendi</button></div>`;
  }
  // as regras abrem numa camada própria, por cima de tudo, sem atrapalhar a partida
  function openRules() {
    const bg = $('#rulesBg');
    $('#rulesBox').innerHTML = rulesHtml().replaceAll('data-close', 'data-rclose');
    bg.classList.add('on'); $('#rulesBox').scrollTop = 0;
  }
  $('#rulesBg').addEventListener('click', e => { if (e.target.id === 'rulesBg' || e.target.closest('[data-rclose]')) $('#rulesBg').classList.remove('on'); });
  ['#btnRules1', '#btnRules2', '#btnRules3'].forEach(b => $(b).onclick = openRules);
  $('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); if (e.target.closest('[data-rules]')) openRules(); });

  // ---------- início ----------
  $('#nameIn').value = LS.getItem('ir_name') || '';
  if (qs.get('sala')) $('#codeIn').value = qs.get('sala').toUpperCase().slice(0, 4);
  function myName() {
    const n = $('#nameIn').value.trim().slice(0, 14);
    if (!n) { toast('Digite seu nome primeiro 🙂'); $('#nameIn').focus(); return null; }
    LS.setItem('ir_name', n); return n;
  }
  function newCode() { const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; let c = ''; for (let i = 0; i < 4; i++) c += L[Math.floor(Math.random() * L.length)]; return c; }

  let trainLevel = 'medio';
  document.querySelectorAll('[data-lv]').forEach(b => b.onclick = () => { trainLevel = b.dataset.lv; document.querySelectorAll('[data-lv]').forEach(x => x.classList.toggle('b-blue', x === b)); });
  $('#btnTut').onclick = () => { const n = $('#nameIn').value.trim(); if (n) LS.setItem('ir_name', n); startOffline({ tutorial: true, bots: 2, level: 'facil' }); };
  $('#btnBots').onclick = () => { const n = $('#nameIn').value.trim(); if (n) LS.setItem('ir_name', n); startOffline({ bots: +$('#botCount').value, level: trainLevel }); };
  $('#btnCreate').onclick = () => { const n = myName(); if (n) startHost(newCode(), n); };
  $('#btnJoin').onclick = () => {
    const n = myName(); if (!n) return;
    const c = $('#codeIn').value.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(c)) return toast('O código tem 4 letras.');
    startClient(c, n);
  };
  $('#codeIn').addEventListener('input', e => e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, ''));

  // voltar para uma sala depois de fechar o app
  (function resume() {
    try {
      const s = JSON.parse(LS.getItem('ir_session') || 'null');
      if (!s || Date.now() - s.t > 3 * 3600e3 || qs.get('local')) return;
      const box = $('#resumeBox'); box.style.display = '';
      box.innerHTML = `<div class="dim small">Você estava na sala <b>${esc(s.code)}</b>${s.host ? ' (você criou)' : ''}</div><button class="b-blue" id="btnResume">↩️ Voltar para a sala ${esc(s.code)}</button>`;
      $('#btnResume').onclick = () => { const n = LS.getItem('ir_name') || 'Jogador'; s.host ? startHost(s.code, n, true) : startClient(s.code, n); };
    } catch (e) {}
  })();

  function saveSession() { if (S.offline) return; if (!qs.get('local')) LS.setItem('ir_session', JSON.stringify({ code: S.code, host: S.isHost, t: Date.now() })); }
  function leave() {
    if (S.host) S.host.destroy(); if (S.client) S.client.destroy();
    if (!S.offline) { LS.removeItem('ir_session'); if (S.isHost) LS.removeItem('ir_game'); }
    location.href = location.pathname + (qs.get('local') ? '?local=1' : '');
  }
  $('#btnLeave1').onclick = leave;

  // ---------- ANFITRIÃO ----------
  function startHost(code, name, resuming) {
    S.code = code; S.isHost = true; S.hostId = token;
    S.G = new Game();
    if (resuming) {
      try {
        const saved = JSON.parse(LS.getItem('ir_game') || 'null');
        if (saved && saved.code === code) { Object.assign(S.G, saved.g); S.G.players.forEach(p => { if (p.id !== token) p.connected = false; }); }
      } catch (e) {}
    }
    S.G.addPlayer(token, name);
    saveSession();
    setConn(false, 'abrindo sala…');
    show('lobby'); renderLobby(S.G.view(token));
    S.host = new Net.Host(code, () => { setConn(true); S.connOk = true; }, e => {
      setConn(false, 'sem internet');
      toast('Problema de conexão: ' + esc(e.type || e.message || e), 5000);
    });
    S.host.onMessage = hostReceive;
    S.host.onLeave = pid => { S.G.removePlayer(pid); broadcast(); };
    setInterval(() => { S.G.tick(); broadcast(); }, 500);
    broadcast(true);
  }

  // ---------- TREINO: partida no próprio celular contra bots (sem internet) ----------
  function startOffline(opts) {
    const name = (LS.getItem('ir_name') || $('#nameIn').value.trim() || 'Você').slice(0, 14);
    S.offline = true; S.tutorial = !!opts.tutorial; S.isHost = true; S.code = opts.tutorial ? 'TUTORIAL' : 'TREINO'; S.hostId = token;
    S.G = new Game(); S.G.setMode('digital');
    S.G.cfg = Object.assign({}, Intriga.DEFAULT_CFG, { acao: 0, duvida: opts.tutorial ? 0 : 30, bloqueio: opts.tutorial ? 0 : 30, perder: 0, troca: 0 });
    S.G.addPlayer(token, name);
    S.brains = {};
    const names = Bots.NAMES.slice().sort(() => Math.random() - .5);
    for (let i = 0; i < opts.bots; i++) { const id = 'bot' + i; S.G.addPlayer(id, '🤖 ' + names[i]); S.brains[id] = new Bots.Brain(opts.level); }
    if (!S.tutorial) S.G.shuffleOrder();
    S.G.start();
    $('#gCode').classList.add('offline');
    setConn(true);
    document.body.classList.toggle('tut', S.tutorial);
    setInterval(() => { S.G.tick(); broadcast(); }, 500);
    setInterval(botTick, 250);
    broadcast(true);
    if (S.tutorial) tutorialIntro();
  }
  let botBusy = false;
  function botTick() {
    if (botBusy || !S.offline) return;
    const G = S.G;
    Object.values(S.brains).forEach(b => b.observe(G));
    const id = Object.keys(S.brains).find(id => S.brains[id].decide(G, id));
    if (!id) return;
    botBusy = true;
    const slow = S.tutorial ? 1.6 : 1;
    const wait = (G.phase === 'action' ? 900 + Math.random() * 900 : 600 + Math.random() * 1100) * slow;
    setTimeout(() => {
      botBusy = false;
      const m = S.brains[id] && S.brains[id].decide(G, id);
      if (!m) return;
      const r = G.handle(id, m);
      if (!r || !r.ok) { if (m.t === 'act') G.handle(id, { t: 'act', action: 'trabalhar' }); else if (m.t === 'respond') G.handle(id, { t: 'respond', kind: 'pass' }); }
      broadcast();
    }, wait);
  }

  // ---------- TUTORIAL ----------
  function tutorialIntro() {
    const slides = [
      ['🏰 Bem-vindo à corte!', 'Eu sou o <b>Mestre Aldo</b> e vou te ensinar jogando. Você está numa mesa com 2 bots.<br><br>🎯 <b>Objetivo:</b> ser o último com cartas. Cada um começa com <b>2 cartas escondidas</b> (suas vidas) e <b>2 ouros</b>.'],
      ['🃏 Suas cartas', 'Cada carta é um personagem com um poder. Mas atenção: <b>qualquer um pode dizer que tem qualquer personagem</b>! Na sua vez você escolhe uma ação, e pode ser verdade… ou blefe. 😏'],
      ['❗ Duvido!', 'Quando alguém diz ser um personagem, você pode <b>duvidar</b>. Se ele estava blefando, perde uma carta. Se ele tinha a carta, <b>quem duvidou</b> perde uma carta.<br><br>Vou te dar dicas a cada jogada, olhando as cartas que você tirou. No tutorial não tem cronômetro: vá com calma!'],
    ];
    let i = 0;
    const draw = () => {
      openSheet('user-intro', `<h2>${slides[i][0]}</h2><p style="line-height:1.45">${slides[i][1]}</p>
        <div class="dim small" style="text-align:center">${i + 1} de ${slides.length}</div>
        <div class="btns"><button class="b-blue" id="tutNext">${i < slides.length - 1 ? 'Próximo →' : 'Começar a partida ⚔️'}</button></div>`);
      $('#tutNext').onclick = () => { if (++i < slides.length) draw(); else closeSheet(); };
    };
    draw();
  }
  const rname = r => `${ROLES[r].icone} <b>${ROLES[r].nome}</b>`;
  function coachTip(v) {
    const meP = v.players.find(p => p.id === token); if (!meP) return '';
    const cards = v.me.cards, has = r => cards.includes(r);
    const P = v.pending, a = v.ask;
    const others = v.players.filter(p => p.id !== token && p.hidden > 0);
    if (v.phase === 'over') return v.winner === token ? '🎉 <b>Parabéns, você venceu!</b> Agora você já sabe jogar. Volte ao início e jogue contra os bots no nível Médio ou Difícil!' : '😅 Dessa vez não deu. Toque em <b>Jogar de novo</b> e tente outra vez: blefar e duvidar na hora certa é o segredo!';
    if (!meP.hidden) return '☠️ Você foi eliminado. Observe como os bots terminam a partida e depois tente de novo!';
    if (v.phase === 'lose' && v.loser.id === token) return `💀 Você precisa entregar uma carta. Dica: fique com a que mais te ajuda. Hoje você tem ${cards.map(rname).join(' e ')}.`;
    if (v.phase === 'reveal' && v.reveal && v.reveal.mine) return `🔮 <b>Visão:</b> agora você sabe uma carta de ${esc(pn(v, v.reveal.target))}! Lembre dela: se ele disser ser outro personagem depois, pode ser blefe. Toque em confirmar para seguir.`;
    if (v.phase === 'exchange' && v.exchange.mine) return '🃏 <b>Truque:</b> você puxou 2 cartas do baralho. Escolha as que quer manter, as outras voltam pro baralho. Ninguém vê o que você escolheu!';
    if (a && a.who.includes(token) && !a.passed.includes(token)) {
      if (v.phase === 'block') {
        const r = a.roles[0];
        return `🎯 <b>Você é o alvo</b> de ${ACTIONS[P.action].nome}! Você pode bloquear dizendo ser ${rname(r)}. ` + (has(r) ? 'E você tem essa carta, então bloqueie sem medo!' : 'Você <b>não</b> tem essa carta: bloquear seria blefe. Se duvidarem, você perde uma carta. Se a ação for fraca, pode só deixar passar.');
      }
      const role = a.role, total = Intriga.copiesFor(v.players.length);
      const mine = cards.filter(r => r === role).length;
      const lost = v.players.reduce((s, p) => s + p.lost.filter(r => r === role).length, 0);
      const left = total - mine - lost;
      const who = v.players.find(p => p.id === a.claimer).name;
      if (left <= 0) return `🔍 ${esc(who)} diz ser ${rname(role)}, mas existem só ${total} no jogo: ${mine} estão na sua mão e ${lost} já foram perdidas. <b>Com certeza é blefe: toque em Duvido!</b>`;
      const base = `🤔 ${esc(who)} diz ser ${rname(role)}. Existem ${total} no jogo${mine ? `, você tem ${mine}` : ''}${lost ? `, ${lost} já foram perdidas` : ''}. `;
      if (v.phase === 'challengeBlock') return base + 'Se ele estiver blefando e você duvidar, o bloqueio cai e sua ação acontece. Se ele tiver a carta, você perde uma carta.';
      return base + 'Se acha que é blefe, toque em <b>Duvido!</b> Se errar, você perde uma carta. Na dúvida, deixe passar.';
    }
    if (v.phase === 'action' && meP.turn) {
      const intro = `⚔️ <b>Sua vez!</b> Suas cartas: ${cards.map(rname).join(' e ')}. `;
      if (meP.gold >= 10) return intro + 'Com 10 ouros ou mais, a <b>🔥 Rebelião</b> é obrigatória.';
      if (meP.gold >= 7) return intro + 'Você tem 7 ouros: faça uma <b>🔥 Rebelião</b>! Ela tira uma carta de alguém e ninguém pode impedir.';
      if (has('curandeiro') && meP.lost.length && !meP.cured && meP.gold >= 5) return intro + 'Você perdeu uma carta e tem o Curandeiro: use a <b>🌿 Cura</b> para recuperar uma!';
      if (has('envenenadora') && meP.gold >= 3) return intro + 'Você tem a Envenenadora: o <b>🧪 Veneno</b> (3 ouros) tira uma carta de alguém. Só o Curandeiro bloqueia.';
      if (has('mercador')) return intro + 'Você tem o Mercador: use <b>🪙 Comércio</b> e ganhe 3 ouros. Se alguém duvidar, ele é que perde uma carta!';
      if (has('ladra') && others.some(p => p.gold >= 2)) return intro + 'Você tem a Ladra: o <b>🗡️ Furto</b> tira 2 ouros de alguém. Cuidado, a Guarda bloqueia.';
      if (has('vidente')) return intro + 'Você tem a Vidente: a <b>🔮 Visão</b> dá +1 ouro e você espia uma carta de alguém. Informação é poder!';
      if (has('bobo')) return intro + 'Você tem o Bobo: o <b>🃏 Truque</b> troca suas cartas com o baralho, se não gostou delas.';
      return intro + 'Nenhuma das suas cartas dá ouro rápido. Você pode <b>⚒️ Trabalhar</b> (+1, seguro) ou <b>blefar</b>: usar Comércio mesmo sem o Mercador. Se ninguém duvidar, você ganha 3!';
    }
    if (a && P && P.actor === token && v.phase === 'challengeAction') return '⏳ Agora os bots decidem se duvidam de você…';
    if (v.phase === 'block' && P && P.actor === token) return '⏳ O alvo está decidindo se bloqueia…';
    const cur = v.players.find(p => p.turn);
    return `👀 Vez de ${esc(cur ? cur.name : '')}. Preste atenção no que cada um diz ser: isso ajuda a pegar blefes depois!`;
  }
  function renderCoach(v) {
    const box = $('#coach');
    if (!S.tutorial) { box.style.display = 'none'; return; }
    box.style.display = '';
    const t = coachTip(v);
    if (box.dataset.t !== t) { box.dataset.t = t; $('#coachTxt').innerHTML = t; box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); }
  }

  function hostReceive(pid, msg, reply) {
    if (!msg || !pid) return;
    const G = S.G;
    if (msg.t === 'join') {
      if (msg.av) S.avState[pid] = msg.av;
      const r = G.addPlayer(pid, String(msg.name || 'Jogador').slice(0, 14));
      if (!r.ok) { reply({ t: 'err', erro: r.erro, fatal: true }); return; }
      S.lastSeq = -1; broadcast();
      return;
    }
    const pl = G.get(pid);
    if (pl && !pl.connected) G.setConnected(pid, true);
    if (msg.t === 'av') { S.avState[pid] = { cam: !!msg.cam, mic: !!msg.mic }; broadcast(true); return; } // qualquer mensagem prova que a pessoa está online
    if (msg.t === 'ping') { reply({ t: 'pong' }); broadcast(); return; }
    const r = G.handle(pid, msg);
    if (r && !r.ok) reply({ t: 'err', erro: r.erro });
    broadcast();
  }

  function hostLocal(msg) {
    const G = S.G;
    if (msg.t === 'start' || msg.t === 'again') {
      if (msg.t === 'again' && S.offline) { G.phase = 'lobby'; if (!S.tutorial) G.shuffleOrder(); G.start(); }
      else if (msg.t === 'again') { G.players = G.players.filter(p => p.connected); G.phase = 'lobby'; G.bump(); }
      else { const r = G.start(); if (!r.ok) toast(r.erro); }
    } else if (msg.t === 'mode') { G.setMode(msg.mode);
    } else if (msg.t === 'cfg') { G.setCfg(msg.k, msg.v);
    } else if (msg.t === 'move') { G.movePlayer(msg.id, msg.d);
    } else if (msg.t === 'shuffle') { G.shuffleOrder();
    } else if (msg.t === 'kick') {
      if (G.phase === 'lobby' && msg.id !== token) { G.players = G.players.filter(p => p.id !== msg.id); S.host.drop(msg.id); G.bump(); }
    } else {
      const r = G.handle(token, msg); if (r && !r.ok) toast(esc(r.erro));
    }
    broadcast();
  }

  function broadcast(force) {
    const G = S.G;
    if (!force && G.seq === S.lastSeq) return;
    S.lastSeq = G.seq;
    const now = Date.now();
    const peers = S.host ? S.host.peerMap(token) : {};
    S.peers = peers;
    S.host && S.host.each((pid, send) => send({ t: 'state', v: Object.assign(G.view(pid), { host: token, code: S.code }), now, peers, av: S.avState }));
    if (!S.offline) try { LS.setItem('ir_game', JSON.stringify({ code: S.code, g: G })); } catch (e) {}
    saveSession();
    gotView(Object.assign(G.view(token), { host: token, code: S.code }), now);
  }

  // ---------- CONVIDADO ----------
  function startClient(code, name) {
    S.code = code; S.isHost = false;
    saveSession();
    show('lobby'); $('#lobbyCode').textContent = code; $('#plist').innerHTML = '<div class="dim">Conectando à sala…</div>';
    $('#btnStart').style.display = 'none'; $('#lobbyMsg').textContent = '';
    setConn(false, 'conectando…');
    let gotFirst = false, nohostCount = 0;
    S.client = new Net.Client(code, () => ({ t: 'join', name, token, av: AV.started ? { cam: AV.cam, mic: AV.mic } : undefined }), msg => {
      if (msg.t === 'state') { gotFirst = true; S.offset = msg.now - Date.now(); S.peers = msg.peers || {}; S.avState = msg.av || {}; gotView(msg.v, msg.now); }
      else if (msg.t === 'err') {
        toast('⚠️ ' + esc(msg.erro));
        if (msg.fatal) { S.client.destroy(); LS.removeItem('ir_session'); setTimeout(() => location.href = location.pathname, 2500); }
      } else if (msg.t === 'kicked') { toast('Você foi removido da sala.'); S.client.destroy(); LS.removeItem('ir_session'); setTimeout(() => location.href = location.pathname, 2000); }
    }, st => {
      if (st === 'ok') { setConn(true); nohostCount = 0; }
      else if (st === 'nohost') { setConn(false, 'procurando sala…'); if (!gotFirst && ++nohostCount === 3) $('#plist').innerHTML = `<div class="dim">Não achei a sala <b>${esc(code)}</b>. Confira o código e se quem criou está com o app aberto. Continuo tentando…</div>`; }
      else setConn(false, 'reconectando…');
    });
  }

  function send(msg) { if (S.isHost) hostLocal(msg); else S.client && S.client.send(msg); }

  function setConn(ok, txt) {
    S.connOk = ok;
    ['#connL', '#connG'].forEach(id => { const e = $(id); e.className = 'conn ' + (ok ? 'ok' : 'bad'); e.textContent = ok ? '● online' : '● ' + (txt || 'offline'); });
  }

  // ---------- RENDER ----------
  function gotView(v, hostNow) {
    S.view = v; S.offset = hostNow - Date.now();
    const vm = v.mode === 'video';
    document.body.classList.toggle('vmode', vm);
    $('#game').classList.toggle('vlayout', vm);
    if (!vm && AV.started) { AV.stop(); }
    renderAV(v);
    if (v.phase === 'lobby') { show('lobby'); closeAuto(); renderLobby(v); }
    else { if (!$('#game').classList.contains('on')) show('game'); renderGame(v); }
  }
  function closeAuto() { if (sheetKind && sheetKind.startsWith('auto')) closeSheet(); }

  function renderLobby(v) {
    $('#lobbyCode').textContent = S.code;
    const n = v.players.length;
    $('#pcount').textContent = `(${n}/${MAX_PLAYERS})`;
    $('#plist').innerHTML = v.players.map((p, i) => `<div class="pitem"><b class="ord">${i + 1}º</b><span>${p.id === v.host ? '👑' : '🧑'}</span><span class="grow">${esc(p.name)}${p.id === token ? ' <span class="dim small">(você)</span>' : ''}</span>
      ${p.id === v.host ? '<span class="tag host">anfitrião</span>' : ''}${!p.connected ? '<span class="tag">saiu</span>' : ''}
      ${S.isHost ? `<button class="iconbtn b-ghost" data-mv="${esc(p.id)}" data-d="-1" ${i === 0 ? 'disabled' : ''}>▲</button><button class="iconbtn b-ghost" data-mv="${esc(p.id)}" data-d="1" ${i === n - 1 ? 'disabled' : ''}>▼</button>` : ''}
      ${S.isHost && p.id !== token ? `<button class="iconbtn b-ghost" data-kick="${esc(p.id)}">✕</button>` : ''}</div>`).join('');
    $('#plist').querySelectorAll('[data-mv]').forEach(b => b.onclick = () => send({ t: 'move', id: b.dataset.mv, d: +b.dataset.d }));
    $('#orderTools').style.display = S.isHost && n > 1 ? '' : 'none';
    $('#plist').querySelectorAll('[data-kick]').forEach(b => b.onclick = () => send({ t: 'kick', id: b.dataset.kick }));
    $('#modeMesa').classList.toggle('b-blue', v.mode === 'mesa'); $('#modeDig').classList.toggle('b-blue', v.mode === 'digital'); $('#modeVid').classList.toggle('b-blue', v.mode === 'video');
    $('#modeMesa').disabled = $('#modeDig').disabled = $('#modeVid').disabled = !S.isHost;
    $('#lobbyVids').style.display = v.mode === 'video' ? '' : 'none';
    if (v.mode === 'video') { const me = v.players.find(p => p.id === token); renderTiles(v, (me ? [me] : []).concat(v.players.filter(p => p.id !== token)), $('#lobbyVids'), true, true); }
    $('#modeTxt').innerHTML = v.mode === 'video'
      ? '🎥 <b>Chamada (online com câmera):</b> igual ao Online, mas com voz e vídeo de todo mundo no lugar das fotos. Cada um escolhe se liga a câmera e o microfone. Funciona melhor com até 6 pessoas.'
      : v.mode === 'mesa'
      ? '🗣️ <b>Mesa (juntos):</b> na sua vez, anuncie a ação em voz alta para a mesa e depois confirme no app. Aí aparece para todo mundo a opção de Duvidar ou Bloquear, e o app resolve o resto. Suas cartas começam viradas na tela: use o botão 👁️ para mostrar ou esconder.'
      : '📱 <b>Online (à distância):</b> tudo pelo app, com botões de Duvidar e Bloquear. Bom para jogar cada um na sua casa.';
    renderTimes(v);
    const bs = $('#btnStart');
    if (S.isHost) {
      bs.style.display = ''; bs.disabled = n < 2;
      $('#lobbyMsg').textContent = n < 2 ? 'Chame pelo menos mais 1 amigo com o código acima.' : `${n} jogadores prontos. Quando todos entrarem, comece!`;
    } else { bs.style.display = 'none'; $('#lobbyMsg').textContent = 'Esperando o anfitrião começar a partida…'; }
  }
  const fmtT = s => s ? (s < 60 ? s + ' s' : (s / 60) + ' min') : 'Sem limite';
  function renderTimes(v) {
    const cfg = v.cfg || Intriga.DEFAULT_CFG;
    $('#timesW').style.display = '';
    $('#times').innerHTML = Object.keys(Intriga.TIME_KEYS).map(k => `<div class="trow"><span class="grow">${Intriga.TIME_KEYS[k]}</span>${S.isHost
      ? `<select data-k="${k}">${Intriga.TIME_OPTS.map(o => `<option value="${o}" ${o === cfg[k] ? 'selected' : ''}>${fmtT(o)}</option>`).join('')}</select>`
      : `<b>${fmtT(cfg[k])}</b>`}</div>`).join('');
    $('#times').querySelectorAll('select').forEach(sel => sel.onchange = () => send({ t: 'cfg', k: sel.dataset.k, v: +sel.value }));
  }
  $('#btnShuffle').onclick = () => send({ t: 'shuffle' });
  $('#modeMesa').onclick = () => send({ t: 'mode', mode: 'mesa' });
  $('#modeDig').onclick = () => send({ t: 'mode', mode: 'digital' });
  $('#modeVid').onclick = () => send({ t: 'mode', mode: 'video' });
  $('#btnStart').onclick = () => { beep(520, .1); send({ t: 'start' }); };

  function inviteUrl() { return location.origin + location.pathname + '?sala=' + S.code; }
  $('#btnShare').onclick = () => {
    const txt = `⚔️ Bora jogar Intriga Real! Entre na sala ${S.code}: ${inviteUrl()}`;
    if (navigator.share) navigator.share({ title: 'Intriga Real', text: txt }).catch(() => {});
    else window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank');
  };
  $('#btnCopy').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(inviteUrl()).then(() => toast('Link copiado!')).catch(() => toast(inviteUrl())); };

  // ---------- quadros dos jogadores (com vídeo no modo Chamada) ----------
  const camOn = tok => tok === token ? AV.cam : !!(S.avState[tok] && S.avState[tok].cam && AV.hasStream(tok));
  const micOn = tok => tok === token ? (AV.started && AV.mic) : !!(S.avState[tok] && S.avState[tok].mic);
  function placeVideo(slot, tok, v) {
    const p = v.players.find(x => x.id === tok);
    let av = slot.querySelector('.avatar');
    if (!av) { av = document.createElement('div'); av.className = 'avatar'; slot.appendChild(av); }
    av.textContent = p ? (p.name.trim()[0] || '?').toUpperCase() : '?';
    if (AV.started && (tok === token || AV.hasStream(tok))) {
      const vid = AV.videoFor(tok);
      if (vid.parentNode !== slot) { slot.insertBefore(vid, av); AV.play(vid); }
    } else { const old = slot.querySelector('video'); if (old) old.remove(); }
    slot.classList.toggle('nocam', !camOn(tok));
    slot.classList.toggle('muted', AV.started ? !micOn(tok) : false);
  }
  function renderTiles(v, list, box, video, lobby) {
    const want = list.map(p => p.id);
    box.classList.toggle('many', list.length > 4);
    [...box.children].forEach(el => { if (!want.includes(el.dataset.tok)) el.remove(); });
    list.forEach((p, i) => {
      let el = [...box.children].find(x => x.dataset.tok === p.id);
      if (!el) { el = document.createElement('div'); el.dataset.tok = p.id; el.innerHTML = '<div class="vslot"></div><div class="info"></div>'; }
      if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
      const dead = !lobby && p.hidden === 0;
      el.className = `opp ${video ? 'vtile' : ''} ${!lobby && p.turn && v.phase !== 'over' ? 'turn' : ''} ${dead ? 'dead' : ''}`;
      const cards = lobby ? '' : '<span class="mini"></span>'.repeat(p.hidden) + p.lost.map(r => `<span class="mini lost">${ROLES[r].icone}</span>`).join('');
      const mic = video && AV.started && !micOn(p.id) ? '<span class="badge">🔇</span>' : '';
      el.querySelector('.info').innerHTML = `<div class="nm">${p.id === v.host ? '👑 ' : ''}${esc(p.name)}${p.id === token ? ' <span class="dim small">(você)</span>' : ''}</div>
        ${lobby ? `<div class="st">${mic}</div>` : `<div class="st"><span class="gold">🪙${p.gold}</span>${cards}${mic}${p.jailed ? '<span class="badge">⛓️ preso</span>' : ''}${!p.connected ? '<span class="badge">📴</span>' : ''}${dead ? '<span class="badge">☠️ fora</span>' : ''}</div>`}`;
      const slot = el.querySelector('.vslot');
      if (video) placeVideo(slot, p.id, v); else if (slot.firstChild) slot.innerHTML = '';
    });
  }
  function renderAV(v) {
    const on = v.mode === 'video';
    document.querySelectorAll('.avbar').forEach(bar => {
      bar.style.display = on ? '' : 'none';
      if (!on) return;
      if (!AV.started) {
        bar.innerHTML = `<button class="b-blue grow" data-av="joincam">🎥 Entrar com câmera</button><button class="b-ghost grow" data-av="joinvoice">🎤 Só voz</button>`;
      } else {
        bar.innerHTML = `<button class="grow ${AV.mic ? '' : 'b-red'}" data-av="mic" ${AV.noMic ? 'disabled' : ''}>${AV.mic ? '🎤 Mic ligado' : '🔇 Mic desligado'}</button>
          <button class="grow ${AV.cam ? '' : 'b-red'}" data-av="cam">${AV.cam ? '📷 Câmera ligada' : '🚫 Câmera desligada'}</button>
          ${AV.needTap ? '<button class="b-blue grow" data-av="tap">🔊 Ativar som</button>' : ''}`;
      }
      bar.querySelectorAll('[data-av]').forEach(b => b.onclick = () => avAction(b.dataset.av));
    });
  }
  function curPeer() { return S.isHost ? (S.host && S.host.peer) : (S.client && S.client.peer); }
  async function avAction(a) {
    if (a === 'joincam' || a === 'joinvoice') {
      if (!curPeer()) return toast('A chamada não funciona no modo de teste.');
      if (!navigator.mediaDevices) return toast('Este navegador não libera câmera/microfone. Abra o link no Chrome ou Safari (precisa ser https).', 6000);
      await AV.start(curPeer(), token, a === 'joincam');
      if (a === 'joincam' && !AV.cam) toast('Não consegui ligar a câmera. Confira a permissão no navegador.', 5000);
      if (AV.noMic) toast('Sem permissão de microfone: você ouve e vê os outros, mas não fala.', 6000);
      AV.sync(S.peers, curPeer());
    } else if (a === 'mic') AV.setMic(!AV.mic);
    else if (a === 'cam') { try { await AV.setCam(!AV.cam); } catch (e) { toast('Não consegui ligar a câmera. Confira a permissão no navegador.', 5000); } }
    else if (a === 'tap') AV.unlock();
    sendAV();
  }
  function sendAV() {
    const st = { cam: AV.cam, mic: AV.started && AV.mic };
    if (S.isHost) { S.avState[token] = st; broadcast(true); } else send({ t: 'av', ...st });
  }
  AV.onChange = () => { if (!S.view) return; renderAV(S.view); if (S.view.phase === 'lobby') renderLobby(S.view); else renderGame(S.view); };
  setInterval(() => { if (AV.started && S.view && S.view.mode === 'video') AV.sync(S.peers || {}, curPeer()); }, 2500);

  const pn = (v, id) => { const p = v.players.find(x => x.id === id); return p ? esc(p.name) : '?'; };
  const you = (v, id, cap) => id === token ? (cap ? 'Você' : 'você') : `<b>${pn(v, id)}</b>`;

  function describePending(v) {
    const P = v.pending; if (!P) return '';
    const A = ACTIONS[P.action];
    const claim = A.role ? ` dizendo ser ${ROLES[A.role].icone} <b>${ROLES[A.role].nome}</b>` : '';
    return `${you(v, P.actor, true)} ${P.actor === token ? 'usou' : 'usa'} <b>${A.nome}</b>${P.target ? ' em ' + you(v, P.target) : ''}${claim}`;
  }

  function renderGame(v) {
    $('#gCode').textContent = S.code;
    $('#gDeck').textContent = `🂠 ${v.deck}`;
    const meP = v.players.find(p => p.id === token);
    const mesa = v.mode === 'mesa';
    const myTurn = (v.phase === 'action' || v.phase === 'mesa') && meP && meP.turn && meP.hidden > 0;

    // adversários (na ordem da mesa, começando depois de mim)
    const idx = v.players.findIndex(p => p.id === token);
    const ord = v.players.slice(idx + 1).concat(v.players.slice(0, Math.max(idx, 0)));
    renderTiles(v, ord, $('#opps'), v.mode === 'video', false);
    if (v.mode === 'video') { const box = $('#meVid'); box.style.display = ''; placeVideo(box, token, v); } else $('#meVid').style.display = 'none';

    // eu
    if (meP) {
      $('#myName').innerHTML = `${esc(meP.name)} <span class="dim small">(você)</span>${meP.jailed ? ' <span class="badge">⛓️ preso</span>' : ''}`;
      $('#myGold').textContent = `🪙 ${meP.gold} ouro${meP.gold === 1 ? '' : 's'}`;
      const hide = !cardsVisible(v.mode);
      $('#btnEye').textContent = hide ? '👁️ Mostrar cartas' : '🙈 Esconder cartas';
      $('#myCards').innerHTML = (hide ? v.me.cards.map(() => '<div class="rc back"><div class="ic">👁️</div><div class="rn">Toque para ver</div></div>').join('') : v.me.cards.map(r => roleCard(r)).join(''))
        + meP.lost.map(r => roleCard(r, 'dead')).join('') || '<div class="dim">Sem cartas</div>';
      $('#mesaTools').style.display = 'none';
      $('#meBox').classList.toggle('turn', !!myTurn);
    }

    // status
    let st = '';
    const cur = v.players.find(p => p.turn);
    switch (v.phase) {
      case 'mesa': st = myTurn ? '⚔️ <b>Sua vez!</b> Diga sua ação em voz alta. Se ninguém duvidar nem bloquear, toque nela abaixo.' : `🗣️ Vez de <b>${esc(cur.name)}</b>. Escute a ação e, se desconfiar, grite <b>"Duvido!"</b>`; break;
      case 'action': st = myTurn ? (mesa ? '⚔️ <b>Sua vez!</b> Anuncie sua ação em voz alta para a mesa e depois toque nela abaixo.' : '⚔️ <b>Sua vez!</b> Escolha uma ação abaixo.') : `Vez de <b>${esc(cur.name)}</b>…`; break;
      case 'challengeAction': st = `${describePending(v)}.<br><span class="dim">Alguém duvida?</span>`; break;
      case 'block': st = `${describePending(v)}.<br><span class="dim">${you(v, v.ask.who[0], true)} ${v.ask.who[0] === token ? 'pode' : 'pode'} bloquear…</span>`; break;
      case 'challengeBlock': { const R = ROLES[v.ask.role]; st = `${you(v, v.ask.claimer, true)} ${v.ask.claimer === token ? 'bloqueou' : 'bloqueia'} dizendo ser ${R.icone} <b>${R.nome}</b>.<br><span class="dim">Alguém duvida?</span>`; break; }
      case 'lose': st = v.loser.id === token ? '💀 Escolha uma carta para perder.' : `💀 ${you(v, v.loser.id, true)} está escolhendo qual carta perder…`; break;
      case 'reveal': st = v.reveal.mine ? `🔮 Veja a carta de <b>${pn(v, v.reveal.target)}</b> e confirme.` : `🔮 ${pn(v, v.reveal.id)} está vendo uma carta de ${you(v, v.reveal.target)}…`; break;
      case 'exchange': st = v.exchange.mine ? '🃏 Escolha suas cartas.' : `🃏 ${pn(v, v.exchange.id)} está trocando cartas…`; break;
      case 'over': st = v.winner === token ? '👑 <b>Você venceu!</b>' : `👑 <b>${pn(v, v.winner)}</b> conquistou o trono!`; break;
    }
    if (v.ask && v.ask.who.length > 1 && (v.phase === 'challengeAction' || v.phase === 'challengeBlock')) st += ` <span class="dim small">(${v.ask.passed.length}/${v.ask.who.length} deixaram passar)</span>`;
    $('#statusTxt').innerHTML = st;
    $('#lastLog').textContent = v.log[v.log.length - 1] || '';

    // ações
    $('#actionsW').style.display = myTurn ? '' : 'none';
    if (myTurn) renderActions(v, meP);
    $('#actHint').innerHTML = mesa ? '🗣️ Primeiro anuncie em voz alta, depois toque na ação. Os outros vão poder duvidar ou bloquear pelo celular.' : 'Sua vez! Escolha uma ação (✓ = você tem a carta; o resto é blefe 😏)';
    $('#btnPass').style.display = 'none';
    if (myTurn && !wasMyTurn) alertMe();
    wasMyTurn = !!myTurn;

    // mensagens privadas
    if (v.round !== lastRoundSeen) { lastRoundSeen = v.round; lastPrivK = 0; }
    v.priv.forEach(m => { if (m.k > lastPrivK) { lastPrivK = m.k; toast(esc(m.t), 6000); } });
    if (!S.annInit) { S.annInit = true; lastAnnK = v.ann.length ? v.ann[v.ann.length - 1].k : 0; }
    v.ann.forEach(m => { if (m.k > lastAnnK) { lastAnnK = m.k; toast('<b style="font-size:1.15rem">' + esc(m.t) + '</b>', 5000); beep(440, .15); } });

    renderSheets(v, meP);
    renderCoach(v);
    tickTimer();
  }

  function renderActions(v, meP) {
    const must = meP.gold >= MUST_REBEL;
    const order = ['trabalhar', 'rebeliao', 'comercio', 'furto', 'prisao', 'veneno', 'cura', 'visao', 'truque'];
    $('#actions').innerHTML = order.map(a => {
      const A = ACTIONS[a];
      const ic = A.role ? ROLES[A.role].icone : (a === 'rebeliao' ? '🔥' : '⚒️');
      let ok = meP.gold >= A.custo && (!must || a === 'rebeliao');
      if (a === 'cura' && (meP.cured || !meP.lost.length || meP.hidden >= 2)) ok = false;
      const have = v.mode !== 'mesa' && A.role && v.me.cards.includes(A.role); // na mesa não mostra ✓ (vizinho pode ver)
      return `<button class="act ${have ? 'have' : ''} ${A.role ? '' : 'free'}" data-a="${a}" ${ok ? '' : 'disabled'}>
        <span class="ai">${ic}</span>${A.nome}<span class="ac">${A.custo ? 'custa ' + A.custo : (A.role ? ROLES[A.role].nome : 'sem carta')}</span></button>`;
    }).join('');
    $('#actions').querySelectorAll('[data-a]').forEach(b => b.onclick = () => chooseAction(b.dataset.a));
  }

  function chooseAction(a) {
    const A = ACTIONS[a], v = S.view;
    if (!A.alvo) { confirmAction(a, null); return; }
    const opts = v.players.filter(p => p.id !== token && p.hidden > 0);
    if (opts.length === 1) { confirmAction(a, opts[0].id); return; }
    openSheet('user-target', `<h2>${A.nome}: escolha o alvo</h2><div class="dim small" style="text-align:center;margin-bottom:.7rem">${A.desc}</div>
      <div class="targets">${opts.map(p => `<button data-t="${esc(p.id)}">${esc(p.name)}<br><span class="gold small">🪙${p.gold}</span> <span class="small dim">${'🂠'.repeat(p.hidden)}</span></button>`).join('')}</div>
      <div class="btns"><button class="b-ghost" data-close>Cancelar</button></div>`);
    $('#sheet').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { closeSheet(); confirmAction(a, b.dataset.t); });
  }
  function confirmAction(a, target) {
    const A = ACTIONS[a];
    const bluff = A.role && !S.view.me.cards.includes(A.role);
    if (S.view.mode === 'mesa') {
      const tn = target ? S.view.players.find(p => p.id === target).name : '';
      const fala = `"${A.nome}${tn ? ' em ' + tn : ''}!"`;
      openSheet('user-confirm', `<h2>🗣️ Anuncie para a mesa</h2><p style="text-align:center;font-size:1.3rem">${esc(fala)}${A.role ? `<br><span class="dim small">(dizendo ser ${ROLES[A.role].icone} ${ROLES[A.role].nome})</span>` : ''}</p>
        <div class="btns"><button class="b-red" id="goMesa">Já anunciei, confirmar</button><button class="b-ghost" data-close>Voltar</button></div>`);
      $('#goMesa').onclick = () => { closeSheet(); send({ t: 'act', action: a, target }); };
      return;
    }
    if (!bluff) { send({ t: 'act', action: a, target }); return; }
    // blefe: pede confirmação rápida
    openSheet('user-confirm', `<h2>😏 Blefar?</h2><p style="text-align:center">Você não tem ${ROLES[A.role].icone} <b>${ROLES[A.role].nome}</b>. Se alguém duvidar, você perde uma carta.</p>
      <div class="btns"><button class="b-red" id="goBluff">Blefar mesmo assim</button><button class="b-ghost" data-close>Voltar</button></div>`);
    $('#goBluff').onclick = () => { closeSheet(); send({ t: 'act', action: a, target }); };
  }

  // folhas automáticas (responder, perder carta, trocar, fim)
  function renderSheets(v, meP) {
    let kind = null, key = null;
    const a = v.ask;
    if (a && a.who.includes(token) && !a.passed.includes(token)) { kind = 'auto-ask'; key = 'ask|' + v.phase + '|' + a.n; }
    else if (v.phase === 'lose' && v.loser.id === token) { kind = 'auto-lose'; key = 'lose|' + v.log.length + '|' + v.me.cards.join(); }
    else if (v.phase === 'reveal' && v.reveal && v.reveal.mine) { kind = 'auto-reveal'; key = 'rev|' + v.round + '|' + v.reveal.target + '|' + v.reveal.role + '|' + v.log.length; }
    else if (v.phase === 'exchange' && v.exchange.mine) { kind = 'auto-ex'; key = 'ex|' + v.exchange.options.join(); }
    else if (v.mode === 'mesa' && v.me && v.me.mex) { kind = 'auto-mex'; key = 'mex|' + v.me.mex.join(); }
    else if (v.mode === 'mesa' && meP && meP.mustLose > 0 && v.me.cards.length) { kind = 'auto-mlose'; key = 'mlose|' + meP.mustLose + '|' + v.me.cards.join() + '|' + meP.lost.length; }
    else if (v.phase === 'over') { kind = 'auto-over'; key = 'over|' + v.round + '|' + v.winner + '|' + v.players.map(p => p.connected).join(); }

    if (kind === 'auto-mlose' && mloseSnooze === key) kind = null;
    if (!kind) { closeAuto(); lastAskKey = null; return; }
    if (sheetKind === kind && sheetKey === key) return;

    if (kind === 'auto-ask') {
      if (lastAskKey !== key) alertMe();
      lastAskKey = key;
      let h = '', btns = '';
      if (v.phase === 'challengeAction') {
        h = `<h2>${ACTIONS[v.pending.action].nome}!</h2><p style="text-align:center">${describePending(v)}.</p>`;
        btns = `<button class="b-red" data-r="challenge">❗ Duvido!</button>`;
      } else if (v.phase === 'challengeBlock') {
        const R = ROLES[a.role];
        h = `<h2>Bloqueio!</h2><p style="text-align:center">${you(v, a.claimer, true)} bloqueia <b>${ACTIONS[v.pending.action].nome}</b> dizendo ser ${R.icone} <b>${R.nome}</b>.</p>`;
        btns = `<button class="b-red" data-r="challenge">❗ Duvido!</button>`;
      } else if (v.phase === 'block') {
        h = `<h2>Você é o alvo!</h2><p style="text-align:center">${describePending(v)}.</p>`;
        btns = a.roles.map(r => `<button class="b-blue" data-r="block" data-role="${r}">✋ Bloquear como ${ROLES[r].icone} ${ROLES[r].nome}${v.mode === 'mesa' ? '' : (v.me.cards.includes(r) ? ' ✓' : ' (blefe)')}</button>`).join('');
      }
      openSheet(kind, `${h}<div class="btns">${btns}<button class="b-ghost" data-r="pass">👍 Deixar passar</button></div>
        ${v.mode === 'mesa' ? '' : `<div class="mycards" style="margin-top:.8rem">${v.me.cards.map(r => roleCard(r)).join('')}</div>`}`, key);
      $('#sheet').querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
        $('#sheet').querySelectorAll('button').forEach(x => x.disabled = true);
        send({ t: 'respond', kind: b.dataset.r, role: b.dataset.role });
        const k = sheetKey;
        setTimeout(() => { if (sheetKey === k) { $('#sheet').querySelectorAll('button').forEach(x => x.disabled = false); toast('Sinal fraco… toque de novo.'); } }, 5000);
        if (b.dataset.r === 'challenge') beep(220, .25, 'sawtooth');
      });
    } else if (kind === 'auto-lose') {
      buzz(200);
      openSheet(kind, `<h2>💀 Perca uma carta</h2><p class="dim" style="text-align:center">Toque na carta que você vai entregar.</p>
        <div class="mycards">${v.me.cards.map((r, i) => roleCard(r, 'pick', `data-i="${i}"`)).join('')}</div>`, key);
      $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { send({ t: 'lose', idx: +b.dataset.i }); closeSheet(); });
    } else if (kind === 'auto-ex') {
      const ex = v.exchange, sel = new Set();
      openSheet(kind, `<h2>🃏 Truque do Bobo</h2><p class="dim" style="text-align:center">Fique com ${ex.keep} carta${ex.keep > 1 ? 's' : ''}. As outras voltam para o baralho.</p>
        <div class="mycards" style="flex-wrap:wrap">${ex.options.map((r, i) => `<div style="flex:1 1 45%;display:flex">${roleCard(r, 'pick', `data-i="${i}"`)}</div>`).join('')}</div>
        <div class="btns"><button class="b-blue" id="exOk" disabled>Confirmar</button></div>`, key);
      $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
        const i = +b.dataset.i;
        if (sel.has(i)) sel.delete(i); else if (sel.size < ex.keep) sel.add(i);
        $('#sheet').querySelectorAll('[data-i]').forEach(x => x.classList.toggle('sel', sel.has(+x.dataset.i)));
        $('#exOk').disabled = sel.size !== ex.keep;
      });
      $('#exOk').onclick = () => { send({ t: 'exchange', keep: [...sel] }); closeSheet(); };
    } else if (kind === 'auto-reveal') {
      const R = ROLES[v.reveal.role], tn = pn(v, v.reveal.target);
      beep(520, .12); setTimeout(() => beep(780, .2), 140);
      openSheet(kind, `<h2>🔮 Visão da Vidente</h2>
        <p style="text-align:center;margin:.2rem 0 .8rem">Você espiou uma carta escondida de <b>${tn}</b>:</p>
        <div class="flip"><div class="flipIn"><div class="rc back flipBack"><div class="ic">🔮</div><div class="rn">…</div></div>
          <div class="flipFront">${roleCard(v.reveal.role)}</div></div></div>
        <p class="dim small" style="text-align:center;margin-top:.8rem">Só você está vendo. Fica salvo no seu histórico.</p>
        <div class="btns"><button class="b-blue" id="revOk" disabled>✅ Vi a carta, continuar</button></div>`, key);
      $('#sheetBg').classList.add('center');
      setTimeout(() => { const f = $('#sheet .flip'); if (f) f.classList.add('on'); }, 350);
      setTimeout(() => { const b = $('#revOk'); if (b) b.disabled = false; }, 1300);
      $('#revOk').onclick = () => { send({ t: 'reveal' }); closeSheet(); };
    } else if (kind === 'auto-mlose') {
      buzz(200);
      openSheet(kind, `<h2>💀 Você perde uma carta</h2><p class="dim" style="text-align:center">${esc(v.log.slice().reverse().find(l => l.includes(meP.name) && /perde uma carta/.test(l)) || '')}</p>
        <p class="dim" style="text-align:center">Se você bloqueou, ou provou que tinha a carta, avise a mesa e quem errou corrige. Toque na carta que vai entregar:</p>
        <div class="mycards">${v.me.cards.map((r, i) => roleCard(r, 'pick', `data-i="${i}"`)).join('')}</div>
        <div class="btns"><button class="b-ghost" id="mlLater">Ainda não (estamos discutindo)</button></div>`, key);
      $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { send({ t: 'm', op: 'lose', idx: +b.dataset.i }); closeSheet(); });
      $('#mlLater').onclick = () => { sheetKind = 'user-later'; closeSheet(); mloseSnooze = key; };
    } else if (kind === 'auto-mex') {
      const opts = v.me.mex, keepN = opts.length - 2, sel = new Set();
      openSheet(kind, `<h2>🃏 Truque do Bobo</h2><p class="dim" style="text-align:center">Fique com ${keepN} carta${keepN > 1 ? 's' : ''}. As outras voltam para o baralho.</p>
        <div class="mycards" style="flex-wrap:wrap">${opts.map((r, i) => `<div style="flex:1 1 45%;display:flex">${roleCard(r, 'pick', `data-i="${i}"`)}</div>`).join('')}</div>
        <div class="btns"><button class="b-blue" id="exOk" disabled>Confirmar</button></div>`, key);
      $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => {
        const i = +b.dataset.i;
        if (sel.has(i)) sel.delete(i); else if (sel.size < keepN) sel.add(i);
        $('#sheet').querySelectorAll('[data-i]').forEach(x => x.classList.toggle('sel', sel.has(+x.dataset.i)));
        $('#exOk').disabled = sel.size !== keepN;
      });
      $('#exOk').onclick = () => { send({ t: 'm', op: 'exchange', keep: [...sel] }); closeSheet(); };
    } else if (kind === 'auto-over') {
      const win = v.winner === token;
      if (win) { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, .25), i * 140)); }
      openSheet(kind, `<div class="over"><div class="crown">${win ? '👑' : '🏰'}</div><h2>${win ? 'Você conquistou o trono!' : pn(v, v.winner) + ' conquistou o trono!'}</h2>
        <p class="dim">Partida ${v.round} encerrada.</p></div>
        <div class="btns">${S.isHost ? (S.offline ? '<button class="b-red" id="again">⚔️ Jogar de novo</button>' : '<button class="b-red" id="again">⚔️ Jogar de novo (voltar à sala)</button>') : '<div class="dim" style="text-align:center">Esperando o anfitrião começar outra…</div>'}
        <button class="b-ghost" id="seeLog">📜 Ver histórico</button><button class="b-ghost" id="quit">Sair</button></div>`, key);
      if ($('#again')) $('#again').onclick = () => send({ t: 'again' });
      $('#seeLog').onclick = openLog; $('#quit').onclick = leave;
    }
  }

  function openLog() {
    const v = S.view; if (!v) return;
    openSheet('user-log', `<h2>📜 Histórico</h2><div class="logbox">${v.log.slice().reverse().map(l => `<div>${esc(l)}</div>`).join('')}</div>
      <div class="btns"><button class="b-blue" data-close>Fechar</button><button class="b-ghost" id="quitG">Sair da partida</button></div>`);
    let armed = false;
    $('#quitG').onclick = e => { if (armed) return leave(); armed = true; e.target.textContent = 'Toque de novo para sair'; e.target.classList.add('b-red'); };
  }
  $('#btnLog').onclick = openLog;

  // ---------- mostrar/esconder as próprias cartas (fica como o jogador deixar) ----------
  function cardsVisible(mode) { const k = LS.getItem('ir_show_' + mode); return k === null ? mode !== 'mesa' : k === '1'; }
  function toggleCards() { const m = S.view.mode; LS.setItem('ir_show_' + m, cardsVisible(m) ? '0' : '1'); renderGame(S.view); }
  $('#btnEye').onclick = e => { e.stopPropagation(); toggleCards(); };

  // ---------- ferramentas do modo Mesa ----------
  $('#myCards').addEventListener('click', () => {
    if (!S.view) return;
    if (cardsVisible('mesa')) return; // com as cartas à mostra, tocar nelas não esconde (use o botão)
    toggleCards();
  });
  $('#btnPass').onclick = () => send({ t: 'm', op: 'pass' });
  function pickCardSheet(title, hint, op, after) {
    const v = S.view;
    openSheet('user-pick', `<h2>${title}</h2><p class="dim" style="text-align:center">${hint}</p>
      <div class="mycards">${v.me.cards.map((r, i) => roleCard(r, 'pick', `data-i="${i}"`)).join('')}</div>
      <div class="btns"><button class="b-ghost" data-close>Cancelar</button></div>`);
    $('#sheet').querySelectorAll('[data-i]').forEach(b => b.onclick = () => { send({ t: 'm', op, idx: +b.dataset.i }); closeSheet(); after && setTimeout(after, 300); });
  }
  $('#toolChal').onclick = () => {
    openSheet('user-chal', `<h2>❗ Duvidaram de você</h2>
      <div class="btns">
        <button class="b-blue" id="chHave">✅ Eu TENHO a carta: mostrar para todos</button>
        <div class="dim small" style="text-align:center">A carta aparece no celular de todos e é trocada por outra do baralho. Quem duvidou perde uma carta.</div>
        <button class="b-red" id="chBluff">😬 Eu blefei: perder uma carta</button>
        <div class="dim small" style="text-align:center">Sua ação (ou bloqueio) não acontece.</div>
        <button class="b-ghost" data-close>Cancelar</button></div>`);
    $('#chHave').onclick = () => pickCardSheet('Qual carta você vai mostrar?', 'Ela volta pro baralho e você recebe outra.', 'prove', () => toast('Agora quem duvidou toca em 💀 Perder carta.', 5000));
    $('#chBluff').onclick = () => pickCardSheet('💀 Qual carta você perde?', 'Ela fica virada para cima, fora do jogo.', 'lose');
  };
  $('#toolLose').onclick = () => pickCardSheet('💀 Perder carta', 'Use quando perder uma dúvida, levar Veneno ou Rebelião.', 'lose');
  $('#toolGold').onclick = () => {
    const v = S.view, meP = v.players.find(p => p.id === token);
    const others = v.players.filter(p => p.id !== token && p.hidden > 0);
    openSheet('user-gold', `<h2>🪙 Ouro <span class="gold">(${meP.gold})</span></h2>
      <div class="dim small">Pagar ao banco (ex.: bloquearam sua Prisão ou Veneno, mas o custo fica pago)</div>
      <div class="row" style="flex-wrap:wrap;margin:.4rem 0 .8rem">${[1, 2, 3, 5, 7].map(n => `<button class="b-ghost" data-pay="${n}" ${meP.gold < n ? 'disabled' : ''}>−${n}</button>`).join('')}</div>
      <div class="dim small">Pegar do banco (só para corrigir algum engano)</div>
      <div class="row" style="flex-wrap:wrap;margin:.4rem 0 .8rem">${[1, 2, 3].map(n => `<button class="b-ghost" data-gain="${n}">+${n}</button>`).join('')}</div>
      <div class="dim small">Dar ouro para alguém</div>
      <div class="col" style="margin-top:.4rem">${others.map(p => `<div class="row"><span class="grow">${esc(p.name)}</span>${[1, 2].map(n => `<button class="b-ghost" data-give="${esc(p.id)}" data-n="${n}" ${meP.gold < n ? 'disabled' : ''}>+${n}</button>`).join('')}</div>`).join('')}</div>
      <div class="btns"><button class="b-blue" data-close>Fechar</button></div>`);
    $('#sheet').querySelectorAll('[data-pay]').forEach(b => b.onclick = () => { send({ t: 'm', op: 'pay', n: +b.dataset.pay }); closeSheet(); });
    $('#sheet').querySelectorAll('[data-gain]').forEach(b => b.onclick = () => { send({ t: 'm', op: 'gain', n: +b.dataset.gain }); closeSheet(); });
    $('#sheet').querySelectorAll('[data-give]').forEach(b => b.onclick = () => { send({ t: 'm', op: 'give', target: b.dataset.give, n: +b.dataset.n }); closeSheet(); });
  };

  // barra de tempo
  // relógio: anel que esvazia, fica vermelho e pulsa no fim; ∞ quando não tem limite
  const CLOCK = '<div class="clock"><svg viewBox="0 0 56 56"><circle class="cbg" cx="28" cy="28" r="24"/><circle class="cfg" cx="28" cy="28" r="24"/></svg><b class="cnum"></b></div>';
  const CIRC = 2 * Math.PI * 24;
  const PH_LBL = { action: 'para escolher a ação', challengeAction: 'para duvidar', challengeBlock: 'para duvidar do bloqueio', block: 'para bloquear', lose: 'para escolher a carta', exchange: 'para o Truque', reveal: 'para ver a carta' };
  let lastTickSec = null;
  function tickTimer() {
    const v = S.view; if (!v) return;
    const row = $('#clockRow');
    const timed = v.phase in PH_LBL;
    if (!timed) { row.style.display = 'none'; return; }
    row.style.display = 'inline-flex';
    const c = v.cfg || Intriga.DEFAULT_CFG;
    const totalS = { lose: c.perder, exchange: c.troca, reveal: c.troca, block: c.bloqueio, action: c.acao }[v.phase] ?? c.duvida;
    let txt, frac, urgent = false, inf = !v.deadline;
    if (inf) { txt = '∞'; frac = 1; }
    else {
      const left = Math.max(0, v.deadline - (Date.now() + S.offset));
      const sec = Math.ceil(left / 1000);
      frac = totalS ? Math.min(1, left / (totalS * 1000)) : 0;
      txt = sec >= 60 ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') : String(sec);
      urgent = sec <= 5 || frac < .25;
      // tique-taque nos últimos 5 s para quem precisa responder
      const needMe = (v.ask && v.ask.who.includes(token) && !v.ask.passed.includes(token)) || (v.phase === 'lose' && v.loser && v.loser.id === token) || (v.phase === 'exchange' && v.exchange && v.exchange.mine) || (v.phase === 'action' && v.players.some(p => p.turn && p.id === token));
      if (needMe && sec <= 5 && sec > 0 && sec !== lastTickSec) { lastTickSec = sec; beep(sec <= 2 ? 990 : 760, .06, 'square'); }
    }
    $('#clockLbl').innerHTML = inf ? `<b>Sem limite</b> ${PH_LBL[v.phase]}` : `<b>Tempo</b> ${PH_LBL[v.phase]}`;
    document.querySelectorAll('.clockLbl2').forEach(e => e.textContent = inf ? 'sem limite de tempo' : 'segundos ' + PH_LBL[v.phase]);
    document.querySelectorAll('.clock').forEach(el => {
      el.classList.toggle('urgent', urgent); el.classList.toggle('inf', inf);
      el.querySelector('.cfg').style.strokeDashoffset = (CIRC * (1 - frac)).toFixed(1);
      el.querySelector('.cnum').textContent = txt;
    });
  }
  setInterval(tickTimer, 250);

  // manter a tela acesa durante o jogo
  let wakeLock = null;
  async function keepAwake() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch (e) {} }
  document.addEventListener('click', keepAwake);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadCtrl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      const check = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 5 * 60e3);
    }).catch(() => {});
    // versão nova instalada: recarrega sozinho se ninguém estiver no meio de uma partida
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadCtrl) return;
      if (!S.code) location.reload(); else toast('🆕 Versão nova disponível. Ela entra quando você voltar para o início.', 6000);
    });
  }
})();
