/* Intriga Real — conexão entre celulares (PeerJS, servidor público e gratuito) */
(function (root) {
  'use strict';
  const PREFIX = 'intrigareal-v1-';
  const qs = new URLSearchParams(location.search);

  function peerOptions() {
    const o = { debug: 1, config: { iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ] } };
    const ps = qs.get('ps'); // só para testes: servidor PeerJS próprio
    if (ps) { const [h, p] = ps.split(':'); Object.assign(o, { host: h, port: +p || 9000, path: '/', secure: false }); }
    return o;
  }

  // ---- modo de teste: várias abas no mesmo aparelho (?local=1) ----
  class LocalBus {
    constructor(id) { this.id = id; this.ch = new BroadcastChannel('intriga-local'); this.h = {}; this.ch.onmessage = e => this.recv(e.data); }
    on(ev, fn) { this.h[ev] = fn; }
    recv(m) { if (m.to === this.id && this.h.msg) this.h.msg(m.from, m.data); }
    send(to, data) { this.ch.postMessage({ to, from: this.id, data }); }
  }

  // ---------- HOST ----------
  class Host {
    constructor(code, onReady, onError) {
      this.code = code; this.conns = new Map(); // peerId -> {conn, pid}
      this.onMessage = null; this.onLeave = null;
      this.onReady = onReady; this.onError = onError;
      this.tries = 0;
      if (qs.get('local')) {
        this.bus = new LocalBus(PREFIX + code);
        this.bus.on('msg', (from, data) => {
          if (!this.conns.has(from)) this.conns.set(from, { local: true, pid: null, id: from });
          this.gotData(from, data);
        });
        setTimeout(() => onReady && onReady(), 10);
        return;
      }
      this.open();
    }
    open() {
      this.peer = new Peer(PREFIX + this.code, peerOptions());
      this.peer.on('open', () => { this.tries = 0; this.onReady && this.onReady(); });
      this.peer.on('connection', conn => {
        conn.on('open', () => this.conns.set(conn.peer, { conn, pid: null, id: conn.peer }));
        conn.on('data', d => this.gotData(conn.peer, d));
        const bye = () => {
          const c = this.conns.get(conn.peer);
          if (!c || c.conn !== conn) return;
          this.conns.delete(conn.peer);
          // só marca como "saiu" se a pessoa não tiver outra conexão ativa (ex.: já reconectou)
          let still = false; this.conns.forEach(o => { if (o.pid === c.pid) still = true; });
          if (c.pid && !still && this.onLeave) this.onLeave(c.pid);
        };
        conn.on('close', bye); conn.on('error', bye);
      });
      this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch (e) {} });
      this.peer.on('error', e => {
        if (e.type === 'unavailable-id' && this.tries++ < 8) { // id ainda preso de antes (recarregou a página)
          try { this.peer.destroy(); } catch (x) {}
          return setTimeout(() => this.open(), 2500);
        }
        if (e.type === 'peer-unavailable') return;
        this.onError && this.onError(e);
      });
    }
    gotData(from, d) {
      const c = this.conns.get(from); if (!c) return;
      if (d && d.t === 'join') c.pid = d.token;
      if (d && d.token && !c.pid) c.pid = d.token;
      if (this.onMessage) this.onMessage(c.pid, d, msg => this.sendTo(from, msg));
    }
    sendTo(peerId, msg) {
      const c = this.conns.get(peerId); if (!c) return;
      if (c.local) this.bus.send(peerId, msg); else if (c.conn.open) c.conn.send(msg);
    }
    peerMap(hostToken) {
      const m = {}; if (this.peer && this.peer.id) m[hostToken] = this.peer.id;
      this.conns.forEach((c, id) => { if (c.pid && !c.local) m[c.pid] = id; });
      return m;
    }
    each(fn) { this.conns.forEach((c, id) => { if (c.pid) fn(c.pid, msg => this.sendTo(id, msg)); }); }
    drop(pid) { this.conns.forEach((c, id) => { if (c.pid === pid) { this.sendTo(id, { t: 'kicked' }); if (c.conn) setTimeout(() => c.conn.close(), 300); this.conns.delete(id); } }); }
    destroy() { try { this.peer && this.peer.destroy(); } catch (e) {} this.conns.clear(); }
  }

  // ---------- CLIENTE ----------
  class Client {
    constructor(code, hello, onMsg, onStatus) {
      this.code = code; this.hello = hello; this.onMsg = onMsg; this.onStatus = onStatus || (() => {});
      this.alive = true; this.connected = false; this.queue = []; this.lastMsg = Date.now();
      if (qs.get('local')) {
        const me = 'c-' + Math.random().toString(36).slice(2);
        this.bus = new LocalBus(me);
        this.bus.on('msg', (from, d) => this.onMsg(d));
        this.connected = true;
        setTimeout(() => { this.send(this.hello()); this.onStatus('ok'); }, 50);
        return;
      }
      // batimento: se o anfitrião sumir por 12s, reconecta sozinho
      this.hb = setInterval(() => {
        if (!this.alive) return;
        if (this.conn && this.conn.open) { try { this.conn.send({ t: 'ping', token: this.hello().token }); } catch (e) {} }
        if (this.connected && Date.now() - this.lastMsg > 12000) { this.connected = false; this.onStatus('caiu'); this.lastMsg = Date.now(); this.connect(); }
      }, 4000);
      this.peer = new Peer(undefined, peerOptions());
      this.peer.on('open', () => this.connect());
      this.peer.on('disconnected', () => { if (this.alive) try { this.peer.reconnect(); } catch (e) {} });
      this.peer.on('error', e => {
        if (e.type === 'peer-unavailable') { this.onStatus('nohost'); return this.retry(); }
        this.onStatus('erro', e);
        this.retry();
      });
    }
    connect() {
      if (!this.alive) return;
      if (this.conn) try { this.conn.close(); } catch (e) {}
      const conn = this.conn = this.peer.connect(PREFIX + this.code, { reliable: true });
      conn.on('open', () => {
        this.connected = true; this.lastMsg = Date.now(); this.onStatus('ok');
        conn.send(this.hello());
        const q = this.queue; this.queue = []; q.forEach(m => conn.send(m)); // envia o que ficou guardado
      });
      conn.on('data', d => { this.lastMsg = Date.now(); this.onMsg(d); });
      const lost = () => { if (this.conn !== conn) return; this.connected = false; this.onStatus('caiu'); this.retry(); };
      conn.on('close', lost); conn.on('error', lost);
    }
    retry() {
      if (!this.alive || this.retryT) return;
      this.retryT = setTimeout(() => {
        this.retryT = null;
        if (!this.alive) return;
        if (this.peer.disconnected) { try { this.peer.reconnect(); } catch (e) {} }
        if (this.peer.open) this.connect(); else this.retry();
      }, 3000);
    }
    send(m) {
      if (this.bus) return this.bus.send(PREFIX + this.code, m);
      if (this.conn && this.conn.open) { try { this.conn.send(m); return; } catch (e) {} }
      if (m.t !== 'ping' && m.t !== 'join') { this.queue.push(m); if (this.queue.length > 5) this.queue.shift(); }
    }
    destroy() { this.alive = false; clearInterval(this.hb); try { this.peer && this.peer.destroy(); } catch (e) {} }
  }

  root.Net = { Host, Client };
})(self);
