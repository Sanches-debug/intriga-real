/* Intriga Real — voz e vídeo entre os jogadores (WebRTC via PeerJS, todos com todos) */
(function (root) {
  'use strict';

  const AV = {
    peer: null, myToken: null, local: null, started: false,
    cam: false, mic: true, hasCamHW: false,
    calls: {},      // token -> {call, peerId, stream}
    videos: {},     // token -> <video>
    onChange: null,

    // precisa ser chamado a partir de um toque (permissão de câmera/microfone e som)
    async start(peer, myToken, wantCam) {
      this.peer = peer; this.myToken = myToken;
      if (this.started) return true;
      let stream = null;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: wantCam ? { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 } } : false }); }
      catch (e) {
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); wantCam = false; }
        catch (e2) { stream = null; }
      }
      if (!stream) { stream = this.silent(); this.mic = false; this.noMic = true; }
      this.local = stream; this.cam = !!wantCam && stream.getVideoTracks().length > 0;
      if (!this.cam) stream.addTrack(this.blackTrack()); // sempre manda um vídeo (preto) para a câmera poder ligar depois sem refazer a chamada
      this.started = true;
      this.setupIncoming();
      this.changed();
      return true;
    },

    blackTrack() {
      if (this._black && this._black.readyState === 'live') return this._black;
      const c = document.createElement('canvas'); c.width = 160; c.height = 120;
      const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 160, 120);
      setInterval(() => { g.fillRect(0, 0, 1, 1); }, 1000);
      this._black = c.captureStream(2).getVideoTracks()[0];
      return this._black;
    },
    silent() { // fluxo vazio para quem não liberou nada (ainda ouve e vê os outros)
      try { const ctx = new (window.AudioContext || window.webkitAudioContext)(); return ctx.createMediaStreamDestination().stream; } catch (e) { return new MediaStream(); }
    },

    setupIncoming() {
      const peer = this.peer;
      if (!peer || peer._avInc) return; peer._avInc = true;
      peer.on('call', call => {
        const tok = call.metadata && call.metadata.token;
        if (!tok || !this.started) { try { call.close(); } catch (e) {} return; }
        const old = this.calls[tok]; if (old && old.call !== call) { try { old.call.close(); } catch (e) {} }
        call.answer(this.local);
        this.track(tok, call, call.peer);
      });
    },

    track(tok, call, peerId) {
      const entry = this.calls[tok] = { call, peerId, stream: null, t: Date.now() };
      call.on('stream', s => { if (this.calls[tok] !== entry) return; entry.stream = s; this.attach(tok, s); this.changed(); });
      const end = () => { if (this.calls[tok] === entry) { delete this.calls[tok]; this.changed(); } };
      call.on('close', end); call.on('error', end);
      setTimeout(() => {
        const pc = call.peerConnection;
        if (pc) pc.addEventListener('connectionstatechange', () => { if (['failed', 'closed'].includes(pc.connectionState)) { try { call.close(); } catch (e) {} end(); } });
        // câmera ligada depois: garante que o vídeo atual vai pela chamada
        this.applyVideo(entry);
      }, 300);
    },

    // peers: {token: peerId}. Quem tem o id "menor" liga para o outro, para não ligarem os dois.
    sync(peers, peer) {
      if (peer && peer !== this.peer) { this.peer = peer; }
      if (!this.started || !this.peer || !this.peer.id) return;
      this.setupIncoming();
      const me = this.peer.id;
      Object.keys(this.calls).forEach(tok => {
        if (!peers[tok] || peers[tok] !== this.calls[tok].peerId) { try { this.calls[tok].call.close(); } catch (e) {} delete this.calls[tok]; }
      });
      Object.keys(peers).forEach(tok => {
        const pid = peers[tok];
        if (tok === this.myToken || !pid || pid === me) return;
        const c = this.calls[tok];
        if (c && (c.stream || Date.now() - c.t < 15000)) return;
        if (c) { try { c.call.close(); } catch (e) {} delete this.calls[tok]; }
        if (me < pid) {
          const call = this.peer.call(pid, this.local, { metadata: { token: this.myToken } });
          if (call) this.track(tok, call, pid);
        }
      });
    },

    videoFor(tok) {
      let v = this.videos[tok];
      if (!v) {
        v = this.videos[tok] = document.createElement('video');
        v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', '');
        if (tok === this.myToken) { v.muted = true; v.classList.add('self'); }
      }
      if (tok === this.myToken && this.local && v.srcObject !== this.local) v.srcObject = this.local;
      return v;
    },
    attach(tok, s) { const v = this.videoFor(tok); if (v.srcObject !== s) v.srcObject = s; this.play(v); },
    play(v) { const p = v.play(); if (p && p.catch) p.catch(() => { this.needTap = true; this.changed(); }); },
    unlock() { this.needTap = false; Object.values(this.videos).forEach(v => this.play(v)); this.changed(); },
    hasStream(tok) { return tok === this.myToken ? !!this.local : !!(this.calls[tok] && this.calls[tok].stream); },

    setMic(on) {
      if (this.noMic) return;
      this.mic = on; this.local.getAudioTracks().forEach(t => t.enabled = on); this.changed();
    },
    async setCam(on) {
      if (on === this.cam) return;
      if (on) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15 } } });
          const t = s.getVideoTracks()[0];
          this.local.getVideoTracks().forEach(o => { this.local.removeTrack(o); if (o !== this._black) o.stop(); });
          this.local.addTrack(t); this.cam = true;
        } catch (e) { this.cam = false; this.changed(); throw e; }
      } else {
        this.local.getVideoTracks().forEach(t => { if (t !== this._black) t.stop(); this.local.removeTrack(t); });
        this.local.addTrack(this.blackTrack());
        this.cam = false;
      }
      const sv = this.videos[this.myToken]; if (sv) { sv.srcObject = null; sv.srcObject = this.local; }
      Object.values(this.calls).forEach(e => this.applyVideo(e, true));
      this.changed();
    },
    // troca o vídeo enviado sem refazer a chamada; se a chamada não tinha vídeo, refaz
    applyVideo(entry, force) {
      const pc = entry.call && entry.call.peerConnection; if (!pc) return;
      const t = this.local.getVideoTracks()[0] || null;
      const snd = pc.getSenders().find(s => (s.track && s.track.kind === 'video') || (s._kind === 'video'));
      const tr = pc.getTransceivers ? pc.getTransceivers().find(x => x.receiver && x.receiver.track && x.receiver.track.kind === 'video') : null;
      const sender = snd || (tr && tr.sender);
      if (sender) { if (sender.track !== t) sender.replaceTrack(t).catch(() => {}); sender._kind = 'video'; }
      else if (t && force) { try { entry.call.close(); } catch (e) {} entry.t = 0; } // sem canal de vídeo: liga de novo
    },

    stop() {
      Object.values(this.calls).forEach(c => { try { c.call.close(); } catch (e) {} });
      this.calls = {};
      if (this.local) this.local.getTracks().forEach(t => t.stop());
      this.started = false; this.changed();
    },
    changed() { this.onChange && this.onChange(); },
  };

  root.AV = AV;
})(self);
