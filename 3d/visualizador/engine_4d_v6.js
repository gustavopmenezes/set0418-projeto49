/* SET0418 Projeto 49 - Engine 4D V6 (Fisica, Patios, Betoneira, Guindaste, VFX InstancedMesh, 23 SFX WebAudio, Chuva/Calhas, Manutencao & Orcamento Vivo) */
(function () {
  "use strict";

  var SCHED = window.CRONOGRAMA_4D_V6 || null;
  var ES3_TOTAL = 3056056;

  // Helpers puros
  function clamp(v, mn, mx) { return v < mn ? mn : (v > mx ? mx : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function easeOutCubic(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function fmtBrlInt(v) {
    return "R$ " + Math.round(Number(v || 0)).toLocaleString("pt-BR");
  }
  function fmtMi(v) {
    var r = Number(v || 0);
    if (r >= 1000000) return "R$ " + (r / 1000000).toFixed(2).replace(".", ",") + " mi";
    if (r >= 1000) return "R$ " + Math.round(r / 1000) + " mil";
    return fmtBrlInt(r);
  }
  function fmtPct1(v) {
    return Number(v || 0).toFixed(1).replace(".", ",") + "%";
  }

  // ---------- 1. Motor Procedural Web Audio (Timbres de Obra V6.1, Opt-In, Zero Externos) ----------
  var SfxEngine = {
    enabled: false,
    ctx: null,
    masterGain: null,
    comp: null,
    dryBus: null,
    wetSend: null,
    wetGain: null,
    noiseBuf: null,
    brownBuf: null,
    voices: 0,
    maxVoices: 8,
    firedCount: 0,
    lastKeyTs: {},
    rainNodes: null,
    userMuted: false,
    primed: false,
    duck: null,
    ambGain: null,
    voxGain: null,
    loops: {},
    ambVoices: 0,
    maxAmbVoices: 5,
    ambFired: 0,
    _duckOn: false,
    _onStop: null,

    ensureCtx: function () {
      if (this.ctx) {
        if (this.ctx.state === "suspended") { try { this.ctx.resume(); } catch (e) {} }
        return this.ctx;
      }
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      var ctx = new AC();
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6;
      comp.attack.value = 0.003; comp.release.value = 0.18;
      var master = ctx.createGain();
      master.gain.value = 0.6;
      var dry = ctx.createGain(); dry.gain.value = 1.0;
      var wetSend = ctx.createGain(); wetSend.gain.value = 0.10;
      var wetLP = ctx.createBiquadFilter(); wetLP.type = "lowpass"; wetLP.frequency.value = 2400; wetLP.Q.value = -3;

      // 3 linhas paralelas de atraso (31, 47, 71 ms) simulando galpao metalico (3 x 0.24 = 0.72 < 1)
      [0.031, 0.047, 0.071].forEach(function (dt) {
        var dly = ctx.createDelay(0.2); dly.delayTime.value = dt;
        var fb = ctx.createGain(); fb.gain.value = 0.24;
        wetSend.connect(dly); dly.connect(fb); fb.connect(wetLP); wetLP.connect(dly);
        dly.connect(comp);
      });
      dry.connect(comp);
      var duck = ctx.createGain(); duck.gain.value = 1.0; // ducking da narracao (-9 dB)
      var scrubBus = ctx.createGain(); scrubBus.gain.value = 1.0;
      comp.connect(duck); duck.connect(scrubBus); scrubBus.connect(master);
      master.connect(ctx.destination);
      var analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      master.connect(analyser);
      var amb = ctx.createGain(); amb.gain.value = 0.55; amb.connect(dry); amb.connect(wetSend);
      var vox = ctx.createGain(); vox.gain.value = 0.90; vox.connect(dry); vox.connect(wetSend);

      // Buffers de ruido gerados por Math.random
      var sr = ctx.sampleRate || 44100;
      var nb = ctx.createBuffer(1, Math.floor(sr * 1.5), sr);
      var nd = nb.getChannelData(0);
      for (var i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      var bb = ctx.createBuffer(1, Math.floor(sr * 1.5), sr);
      var bd = bb.getChannelData(0);
      var lastB = 0;
      for (var j = 0; j < bd.length; j++) {
        var w = Math.random() * 2 - 1;
        lastB = (lastB + 0.02 * w) / 1.02;
        bd[j] = lastB * 3.2;
      }

      this.ctx = ctx; this.comp = comp; this.masterGain = master;
      this.dryBus = dry; this.wetSend = wetSend;
      this.duck = duck; this.scrubBus = scrubBus; this._scrubMuted = false;
      this.analyser = analyser; this._rmsBuf = new Float32Array(analyser.fftSize);
      this.ambGain = amb; this.voxGain = vox;
      this.noiseBuf = nb; this.brownBuf = bb;
      return ctx;
    },

    setHallClosed: function (closed) {
      if (this.wetSend && this.ctx) {
        this.wetSend.gain.setTargetAtTime(closed ? 0.22 : 0.08, this.ctx.currentTime, 0.1);
      }
    },

    prime: function () {
      if (this.userMuted) return false;
      this.primed = !!this.ensureCtx();
      return this.primed;
    },

    toggle: function (forceState, opts) {
      opts = opts || {};
      this.enabled = forceState !== undefined ? !!forceState : !this.enabled;
      if (!opts.auto) {
        this.userMuted = !this.enabled;
        try { localStorage.setItem("p49_sfx", this.enabled ? "1" : "0"); } catch (e) {}
      }
      if (this.enabled) {
        try {
          if (this.ensureCtx()) {
            if (opts.auto) {
              var t0 = this.ctx.currentTime;
              this.masterGain.gain.cancelScheduledValues(t0);
              this.masterGain.gain.setValueAtTime(0.0001, t0);
              this.masterGain.gain.linearRampToValueAtTime(0.6, t0 + 1.2);
            } else {
              this.play("sino_marco", { massaKg: 250, bypassThrottle: true });
            }
          } else {
            this.enabled = false;
          }
        } catch (e) { this.enabled = false; }
      } else {
        this.stopRain();
        this.stopLoops();
        if (typeof this._onStop === "function") this._onStop();
      }
      return this.enabled;
    },

    setDuck: function (on) {
      on = !!on;
      if (!this.ctx || !this.duck || on === this._duckOn) return;
      this._duckOn = on;
      var t = this.ctx.currentTime;
      this.duck.gain.setTargetAtTime(on ? (this.duckLevel || 0.355) : 1.0, t, on ? 0.08 : 0.35);
      if (this.voxGain) this.voxGain.gain.setTargetAtTime(on ? 0.45 : 0.90, t, on ? 0.08 : 0.35);
    },

    setScrubMute: function (m) {
      m = !!m;
      if (!this.ctx || !this.scrubBus || m === this._scrubMuted) return;
      this._scrubMuted = m;
      this.scrubBus.gain.setTargetAtTime(m ? 0.0001 : 1.0, this.ctx.currentTime, 0.02);
    },

    measureRms: function () {
      if (!this.ctx || !this.analyser || !this._rmsBuf) return null;
      this.analyser.getFloatTimeDomainData(this._rmsBuf);
      var sum = 0, hasNaN = false;
      for (var i = 0; i < this._rmsBuf.length; i++) {
        var v = this._rmsBuf[i];
        if (!Number.isFinite(v)) { hasNaN = true; break; }
        sum += v * v;
      }
      return { rms: hasNaN ? NaN : Math.sqrt(sum / this._rmsBuf.length), hasNaN: hasNaN };
    },

    _canSpawn: function (name, bypass, isAmb, src) {
      if (!this.enabled || !this.ctx) return false;
      if (this.voices >= this.maxVoices) return false;
      if (isAmb && (this.voices >= this.maxVoices - 2 || this.ambVoices >= this.maxAmbVoices)) return false;
      var now = performance.now(), key = name + (src ? ":" + src : "");
      var minGap = bypass ? 0 : 90;
      if (!bypass && this.lastKeyTs[key] && now - this.lastKeyTs[key] < minGap) return false;
      this.lastKeyTs[key] = now;
      return true;
    },

    _voiceGuard: function (dur, isAmb) {
      var self = this;
      self.voices++;
      if (isAmb) self.ambVoices++;
      setTimeout(function () {
        if (self.voices > 0) self.voices--;
        if (isAmb && self.ambVoices > 0) self.ambVoices--;
      }, Math.ceil((dur + 0.05) * 1000));
    },

    play: function (name, opts) {
      opts = opts || {};
      if (!this.enabled) return;
      var ctx = this.ctx;
      if (!ctx) return;
      var isAmb = opts.bus === "amb";
      if (!this._canSpawn(name, opts.bypassThrottle, isAmb, opts.src)) return;
      var t = ctx.currentTime + (opts.when || 0);
      var mKg = Number(opts.massaKg || 400);
      var gainMul = clamp(0.35 + 0.25 * Math.log10(1 + mKg / 50), 0.30, 1.00) * (opts.gainMul || 1.0)
                  * (opts.distGain !== undefined ? opts.distGain : 1.0);
      var lenM = Number(opts.lengthM || 7.5);
      this.firedCount++;
      if (isAmb) this.ambFired++;

      var out = ctx.createGain();
      out.gain.value = gainMul * 0.45;
      var dest = out;
      if (opts.pan && ctx.createStereoPanner) {
        var pn = ctx.createStereoPanner();
        pn.pan.value = clamp(opts.pan, -1, 1);
        out.connect(pn);
        dest = pn;
      }
      if (isAmb && this.ambGain) {
        dest.connect(this.ambGain);
      } else {
        dest.connect(this.dryBus);
        dest.connect(this.wetSend);
      }

      var self = this;
      function oscLayer(type, f0, f1, rampDur, atk, peak, dec, startOff) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        var st = t + (startOff || 0);
        o.type = type;
        o.frequency.setValueAtTime(Math.max(20, f0), st);
        if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), st + (rampDur || dec));
        g.gain.setValueAtTime(0.0001, st);
        g.gain.linearRampToValueAtTime(peak, st + (atk || 0.004));
        g.gain.exponentialRampToValueAtTime(0.0001, st + (atk || 0.004) + dec);
        o.connect(g); g.connect(out);
        o.start(st); o.stop(st + (atk || 0.004) + dec + 0.03);
      }
      function noiseLayer(brown, filterType, f0, f1, qVal, atk, peak, dec, startOff) {
        var s = ctx.createBufferSource();
        s.buffer = brown ? self.brownBuf : self.noiseBuf;
        s.loop = true;
        var flt = ctx.createBiquadFilter();
        flt.type = filterType;
        var st = t + (startOff || 0);
        flt.frequency.setValueAtTime(f0, st);
        if (f1 && f1 !== f0) flt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), st + dec);
        if (qVal) flt.Q.value = qVal;
        var g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, st);
        g.gain.linearRampToValueAtTime(peak, st + (atk || 0.003));
        g.gain.exponentialRampToValueAtTime(0.0001, st + (atk || 0.003) + dec);
        s.connect(flt); flt.connect(g); g.connect(out);
        s.start(st); s.stop(st + (atk || 0.003) + dec + 0.03);
      }

      if (name === "estrondo_pesado") {
        this._voiceGuard(1.0, isAmb);
        oscLayer("sine", 85, 38, 0.28, 0.004, 0.85, 0.45);
        oscLayer("triangle", 190, 70, 0.18, 0.002, 0.42, 0.22);
        noiseLayer(false, "lowpass", 1800, 220, 0.7, 0.001, 0.48, 0.35);
        var fBase = 92 * (11.8 / clamp(lenM, 3, 20));
        var rts = [1.0, 2.756, 5.404, 8.933], gs = [0.24, 0.12, 0.06, 0.03], ds = [0.85, 0.55, 0.35, 0.22];
        for (var i = 0; i < 4; i++) oscLayer("sine", fBase * rts[i], fBase * rts[i], 0.01, 0.002, gs[i], ds[i]);
      } else if (name === "estrondo_medio") {
        this._voiceGuard(0.7, isAmb);
        oscLayer("sine", 110, 50, 0.20, 0.004, 0.68, 0.32);
        noiseLayer(false, "lowpass", 2200, 300, 0.8, 0.001, 0.40, 0.25);
        var fm = 150 * (7.5 / clamp(lenM, 2, 16));
        oscLayer("sine", fm, fm, 0.01, 0.002, 0.20, 0.50);
        oscLayer("sine", fm * 2.756, fm * 2.756, 0.01, 0.002, 0.09, 0.32);
      } else if (name === "clang_leve") {
        this._voiceGuard(0.42, isAmb);
        var j = 0.94 + Math.random() * 0.12;
        var fc = 310 * j;
        [1.0, 2.756, 5.404, 8.933].forEach(function (r, idx) {
          oscLayer("sine", fc * r, fc * r, 0.01, 0.001, 0.22 * Math.pow(0.55, idx), 0.32 - idx * 0.06);
        });
        noiseLayer(false, "bandpass", 3200 * j, 2800, 1.2, 0.001, 0.20, 0.05);
      } else if (name === "clang_trilho") {
        this._voiceGuard(0.85, isAmb);
        oscLayer("sine", 120, 60, 0.15, 0.003, 0.35, 0.20);
        [1.0, 2.756, 5.404, 8.933].forEach(function (r, idx) {
          oscLayer("sine", 420 * r, 420 * r, 0.01, 0.001, 0.26 * Math.pow(0.66, idx), 0.85 - idx * 0.16);
        });
      } else if (name === "martelo_aco") {
        this._voiceGuard(0.62, isAmb);
        var jm = 0.94 + Math.random() * 0.12, fr = (opts.ringHz || 640) * jm;
        noiseLayer(false, "bandpass", 4200, 3000, 1.4, 0.0005, 0.55, 0.028);
        oscLayer("triangle", 900, 520, 0.03, 0.001, 0.25, 0.03);
        [1.0, 2.756, 5.404, 8.933, 13.34].forEach(function (r, idx) {
          oscLayer("sine", fr * r, fr * r, 0.01, 0.001, [0.30, 0.22, 0.13, 0.07, 0.04][idx], [0.55, 0.42, 0.28, 0.18, 0.12][idx]);
        });
        oscLayer("sine", fr * 1.007, fr * 1.007, 0.01, 0.001, 0.16, 0.50);
      } else if (name === "chave_pneumatica" || name === "chave_impacto") {
        var nT = opts.n || (3 + Math.floor(Math.random() * 3));
        this._voiceGuard(0.34 + nT * 0.085, isAmb);
        noiseLayer(false, "highpass", 5200, 5200, 0.7, 0.01, 0.05, 0.20);
        for (var b9 = 0; b9 < 9; b9++) noiseLayer(false, "bandpass", 1700, 1700, 2.2, 0.001, 0.16, 0.014, b9 * 0.022);
        for (var k9 = 0; k9 < nT; k9++) {
          var o9 = 0.24 + k9 * 0.085;
          noiseLayer(false, "bandpass", 2300, 1700, 2.5, 0.001, 0.34, 0.035, o9);
          oscLayer("triangle", 310, 200, 0.035, 0.001, 0.18, 0.04, o9);
          oscLayer("sine", 2850, 2850, 0.01, 0.001, 0.06, 0.06, o9);
        }
      } else if (name === "catraca") {
        this._voiceGuard(0.25, isAmb);
        for (var q = 0; q < 3; q++) noiseLayer(false, "highpass", 2400, 2400, 1.0, 0.001, 0.22, 0.03, q * 0.06);
      } else if (name === "furadeira_telha" || name === "parafusadeira") {
        this._voiceGuard(0.78, isAmb);
        (function () {
          var o = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
          var lfo = ctx.createOscillator(), lg = ctx.createGain(), g2 = ctx.createGain();
          var f = 1450 * (0.92 + Math.random() * 0.16);
          o.type = "sawtooth"; o2.type = "sine"; lp.type = "lowpass"; lp.frequency.value = 3800; g2.gain.value = 0.3;
          [[o, 1], [o2, 2.02]].forEach(function (p) {
            p[0].frequency.setValueAtTime(380 * p[1], t);
            p[0].frequency.exponentialRampToValueAtTime(f * p[1], t + 0.16);
            p[0].frequency.setValueAtTime(f * p[1], t + 0.54);
            p[0].frequency.exponentialRampToValueAtTime(500 * p[1], t + 0.64);
          });
          lfo.frequency.value = 31; lg.gain.value = 18; lfo.connect(lg); lg.connect(o.frequency);
          g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.11, t + 0.03);
          g.gain.setValueAtTime(0.11, t + 0.56); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.66);
          o.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(g); g.connect(out);
          [o, o2, lfo].forEach(function (nd) { nd.start(t); nd.stop(t + 0.70); });
        })();
        noiseLayer(false, "bandpass", 3400, 3000, 3.0, 0.02, 0.09, 0.30, 0.20);
        for (var q9 = 0; q9 < 3; q9++) noiseLayer(false, "highpass", 2600, 2600, 1.0, 0.001, 0.16, 0.022, 0.60 + q9 * 0.045);
      } else if (name === "martelete") {
        this._voiceGuard(1.0, isAmb);
        for (var m9 = 0; m9 < 18; m9++) noiseLayer(false, "lowpass", 1100, 500, 0.8, 0.001, 0.22, 0.024, m9 * 0.05);
        oscLayer("square", 27, 27, 0.01, 0.02, 0.07, 0.86);
      } else if (name === "solda_arco") {
        var dA = opts.dur || 1.0;
        this._voiceGuard(dA + 0.1, isAmb);
        for (var s9 = 0; s9 < 12; s9++) {
          noiseLayer(false, "bandpass", 3800 + Math.random() * 2600, 3200, 1.2, 0.001, 0.10 + Math.random() * 0.08, 0.03 + Math.random() * 0.05, Math.random() * dA);
        }
        oscLayer("sawtooth", 120, 120, 0.01, 0.02, 0.035, dA);
      } else if (name === "cascalho") {
        this._voiceGuard(0.25, isAmb);
        noiseLayer(true, "bandpass", 700, 1500, 1.2, 0.002, 0.30, 0.05);
        for (var c9 = 0; c9 < 4; c9++) noiseLayer(false, "highpass", 2500, 2500, 1.0, 0.001, 0.10, 0.012, 0.02 + Math.random() * 0.16);
      } else if (name === "motor_diesel") {
        this._voiceGuard(0.45, isAmb);
        oscLayer("sawtooth", 58, 74, 0.25, 0.03, 0.18, 0.34);
        noiseLayer(true, "lowpass", 280, 180, 0.9, 0.03, 0.20, 0.36);
      } else if (name === "betoneira_tambor") {
        this._voiceGuard(0.42, isAmb);
        noiseLayer(true, "bandpass", 220, 160, 1.1, 0.04, 0.28, 0.35);
      } else if (name === "concreto_lancamento") {
        this._voiceGuard(0.40, isAmb);
        noiseLayer(true, "lowpass", 650, 240, 0.8, 0.02, 0.34, 0.32);
      } else if (name === "vibrador") {
        this._voiceGuard(0.32, isAmb);
        oscLayer("sawtooth", 145, 142, 0.25, 0.01, 0.16, 0.26);
      } else if (name === "re_bip") {
        var nB = Math.max(1, opts.n || 1), ON = 0.32, OFF = 0.36, durB = nB * (ON + OFF);
        this._voiceGuard(durB, isAmb);
        (function () {
          var oq = ctx.createOscillator(), os = ctx.createOscillator(), gq = ctx.createGain(), gs = ctx.createGain();
          var bp = ctx.createBiquadFilter(), g = ctx.createGain();
          oq.type = "square"; os.type = "sine"; oq.frequency.value = 1050; os.frequency.value = 1050;
          gq.gain.value = 0.4; gs.gain.value = 0.6;
          bp.type = "bandpass"; bp.frequency.value = 1050; bp.Q.value = 6;
          oq.connect(gq); gq.connect(bp); os.connect(gs); gs.connect(bp); bp.connect(g); g.connect(out);
          g.gain.setValueAtTime(0.0001, t);
          for (var ib = 0; ib < nB; ib++) {
            var a = t + ib * (ON + OFF);
            g.gain.setValueAtTime(0.0001, a);
            g.gain.linearRampToValueAtTime(0.16, a + 0.008);
            g.gain.setValueAtTime(0.16, a + ON - 0.025);
            g.gain.linearRampToValueAtTime(0.0001, a + ON);
          }
          oq.start(t); os.start(t); oq.stop(t + durB + 0.02); os.stop(t + durB + 0.02);
        })();
      } else if (name === "motor_eletrico") {
        this._voiceGuard(0.45, isAmb);
        oscLayer("sine", 320, 480, 0.35, 0.02, 0.14, 0.35);
      } else if (name === "encaixe_pvc") {
        this._voiceGuard(0.22, isAmb);
        oscLayer("sine", 240, 110, 0.12, 0.002, 0.30, 0.14);
      } else if (name === "colher_pedreiro") {
        this._voiceGuard(0.20, isAmb);
        noiseLayer(false, "bandpass", 1950, 1500, 1.5, 0.002, 0.20, 0.08);
      } else if (name === "teclado_mouse") {
        this._voiceGuard(0.12, isAmb);
        noiseLayer(false, "highpass", 3400, 3400, 1.2, 0.001, 0.18, 0.03);
      } else if (name === "carimbo") {
        this._voiceGuard(0.22, isAmb);
        oscLayer("sine", 140, 55, 0.09, 0.002, 0.42, 0.12);
        noiseLayer(false, "bandpass", 1200, 500, 1.0, 0.002, 0.22, 0.09);
      } else if (name === "sino_marco") {
        this._voiceGuard(0.95, isAmb);
        [660, 1188, 1716].forEach(function (fh, idx) {
          oscLayer("sine", fh, fh, 0.01, 0.004, 0.22 * Math.pow(0.45, idx), 0.75 - idx * 0.18);
        });
      } else if (name === "moeda") {
        // Duas parciais simultaneas sem melodia protegida
        this._voiceGuard(0.22, isAmb);
        oscLayer("sine", 2093, 2093, 0.01, 0.003, 0.16, 0.16);
        oscLayer("sine", 3410, 3410, 0.01, 0.003, 0.08, 0.12);
      } else if (name === "trovao_distante") {
        this._voiceGuard(2.4, isAmb);
        noiseLayer(true, "lowpass", 220, 70, 0.9, 0.12, 0.55, 2.2);
      } else {
        this._voiceGuard(0.25, isAmb);
        oscLayer("triangle", 280, 110, 0.12, 0.003, 0.24, 0.15);
      }
    },

    setLoop: function (name, on, level) {
      var ctx = this.ctx; if (!ctx) return;
      if (!this.enabled) on = false;
      var L = this.loops[name];
      if (!on) {
        if (L) {
          try { L.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15); L.nodes.forEach(function (nd) { nd.stop(ctx.currentTime + 0.7); }); } catch (e) {}
          delete this.loops[name];
        }
        return;
      }
      if (!L) {
        var self = this, g = ctx.createGain(), nodes = [];
        g.gain.value = 0.0001;
        g.connect(this.ambGain || this.dryBus);
        var src = function () { var s = ctx.createBufferSource(); s.buffer = self.brownBuf; s.loop = true; nodes.push(s); return s; };
        var osc = function (type, f) { var o = ctx.createOscillator(); o.type = type; o.frequency.value = f; nodes.push(o); return o; };
        var flt = function (type, f, q) { var b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; };
        var am = function (rate, depth, base) {
          var v = ctx.createGain(); v.gain.value = base;
          var l = osc("sine", rate), lg = ctx.createGain(); lg.gain.value = depth; l.connect(lg); lg.connect(v.gain);
          return v;
        };
        var mixTo = function (node, gainV, dest) { var gg = ctx.createGain(); gg.gain.value = gainV; node.connect(gg); gg.connect(dest); };
        if (name === "betoneira") {
          var v1 = am(0.47, 0.42, 0.58);
          var f1 = flt("lowpass", 190, 0.8); src().connect(f1); f1.connect(v1);
          var f2 = flt("bandpass", 420, 0.8); src().connect(f2); mixTo(f2, 0.35, v1);
          var fd = flt("lowpass", 140); osc("sawtooth", 31).connect(fd); mixTo(fd, 0.30, g);
          v1.connect(g);
        } else if (name === "perfuratriz") {
          var v2 = am(3.1, 0.45, 0.55);
          var fa = flt("lowpass", 220, 0.9); osc("sawtooth", 46).connect(fa); mixTo(osc("square", 23), 0.5, fa); fa.connect(v2);
          var f3 = flt("bandpass", 900, 0.9); src().connect(f3); mixTo(f3, 0.5, v2);
          v2.connect(g);
        } else {
          var v3 = am(11, 0.25, 0.75);
          var f4 = flt("lowpass", 160); osc("sawtooth", 34).connect(f4); f4.connect(v3);
          var f5 = flt("lowpass", 240); src().connect(f5); mixTo(f5, 0.4, v3);
          v3.connect(g);
        }
        nodes.forEach(function (nd) { nd.start(ctx.currentTime); });
        L = this.loops[name] = { g: g, nodes: nodes, last: -1 };
      }
      var lv = clamp(level, 0, 0.5);
      if (Math.abs(lv - L.last) > 0.01) { L.last = lv; L.g.gain.setTargetAtTime(lv, ctx.currentTime, 0.25); }
    },

    stopLoops: function () {
      var self = this;
      Object.keys(this.loops).forEach(function (k) { self.setLoop(k, false); });
    },

    updateRain: function (active, intensityMmH) {
      if (!this.enabled || !this.ctx || !active) {
        this.stopRain();
        return;
      }
      if (!this.rainNodes) {
        var ctx = this.ctx;
        var s = ctx.createBufferSource();
        s.buffer = this.noiseBuf; s.loop = true;
        var flt = ctx.createBiquadFilter();
        flt.type = "bandpass"; flt.frequency.value = 3200; flt.Q.value = 0.7;
        var g = ctx.createGain();
        g.gain.value = 0.0001;
        s.connect(flt); flt.connect(g); g.connect(this.dryBus);
        s.start(ctx.currentTime);
        this.rainNodes = { src: s, gain: g };
      }
      var targetG = clamp((intensityMmH || 178) / 178, 0.2, 1.5) * 0.12;
      this.rainNodes.gain.gain.setTargetAtTime(targetG, this.ctx.currentTime, 0.25);
    },

    stopRain: function () {
      if (!this.rainNodes) return;
      try {
        if (this.ctx) this.rainNodes.gain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.1);
        this.rainNodes.src.stop(this.ctx ? this.ctx.currentTime + 0.2 : 0);
      } catch (e) {}
      this.rainNodes = null;
    }
  };

  // ---------- 2. Inicializacao Principal ----------
  window.Engine4DV6 = {
    init: function (ctx) {
      if (!SCHED) return null;
      var THREE = ctx.THREE, scene = ctx.scene, grupos = ctx.grupos, M = ctx.M;
      var X0 = ctx.X0, X1 = ctx.X1, Y0 = ctx.Y0, Y1 = ctx.Y1;
      var Y_MID = (Y0 + Y1) * 0.5;
      var isMob = !!ctx.isMobile();
      SfxEngine.maxAmbVoices = isMob ? 3 : 5;

      // Lookup rapido de grupos e pecas do MODELO (1.369 pecas em bijection 1-a-1)
      var pieceMetaById = {};
      var allPieces = [];
      grupos.forEach(function (g) {
        var orig = g.posOrig;
        g.pecas.forEach(function (p) {
          var mnX = 1e9, mxX = -1e9, mnY = 1e9, mxY = -1e9, mnZ = 1e9, mxZ = -1e9;
          for (var k = p.k0; k < p.k0 + p.kLen; k += 3) {
            var vx = orig[k], vy = orig[k + 1], vz = orig[k + 2];
            if (vx < mnX) mnX = vx; if (vx > mxX) mxX = vx;
            if (vy < mnY) mnY = vy; if (vy > mxY) mxY = vy;
            if (vz < mnZ) mnZ = vz; if (vz > mxZ) mxZ = vz;
          }
          var rec = {
            p: p, g: g,
            cx: (mnX + mxX) * 0.5, cy: (mnY + mxY) * 0.5, cz: (mnZ + mxZ) * 0.5,
            x0: mnX, x1: mxX, y0: mnY, y1: mxY, z0: mnZ, z1: mxZ,
            sub: null, p0: 0, p1: 1, arrivalP: 0, bayId: "P00",
            sfxHit: "estrondo_medio", vfxPreset: "poeira_impacto_medio",
            impactKg: Number(p.kg) || 350,
            lastState: -1
          };
          pieceMetaById[p.id] = rec;
          allPieces.push(rec);
        });
      });

      allPieces.forEach(function (r) {
        var dx = r.x1 - r.x0, dy = r.y1 - r.y0, dz = r.z1 - r.z0;
        r.axis = dx >= dy ? "x" : "y";
        r.noSeat = (/fechament/i.test(r.g.nome || "")) || r.p.g === 3 || r.p.g === 4 || r.p.g === 5 || dz >= 2500 || Math.min(dx, dy) >= 700 || Math.max(dx, dy) < 900;
      });
      function seatZ(r, y) {
        if (r.axis === "x") return r.z1;
        var dy = Math.max(1, r.y1 - r.y0), sec = clamp((r.z1 - r.z0) - 0.09917 * dy, 50, 220);
        var u = clamp(r.cy < Y_MID ? (y - r.y0) / dy : (r.y1 - y) / dy, 0, 1);
        return r.z0 + sec + (r.z1 - r.z0 - sec) * u;
      }
      function topPieceAt(x, y, zMin, zMax) {
        var best = null, bz = -1e9;
        for (var i = 0; i < allPieces.length; i++) {
          var r = allPieces[i];
          if (r.lastState !== 2 || r.noSeat) continue;
          if (x < r.x0 - 150 || x > r.x1 + 150 || y < r.y0 - 150 || y > r.y1 + 150) continue;
          var z = seatZ(r, y);
          if (z < zMin || z > zMax) continue;
          if (z > bz) { bz = z; best = r; }
        }
        return best;
      }
      function pilarAt(x, y) {
        for (var i = 0; i < allPieces.length; i++) {
          var r = allPieces[i];
          if (r.p.g === 0 && r.lastState === 2 && Math.abs(r.cx - x) < 450 && Math.abs(r.cy - y) < 450) return r;
        }
        return null;
      }

      var bayById = {};
      ((SCHED.canteiro && SCHED.canteiro.baias) || []).forEach(function (b) { bayById[b.id] = b; });
      var feixeBySub = {};
      ((SCHED.canteiro && SCHED.canteiro.feixes) || []).forEach(function (fx) { feixeBySub[fx.subetapa] = fx; });
      var phaseByIdx = {};
      SCHED.fases.forEach(function (f) { phaseByIdx[f.fase] = f; });

      var subList = SCHED.subetapas.slice();
      var subById = {};
      subList.forEach(function (sub, idx) {
        sub._idx = idx;
        subById[sub.id] = sub;
        var fx = feixeBySub[sub.id];
        var bayId = (fx && fx.baia) || (sub.params && sub.params.baia) || "P00";
        var bay = bayById[bayId];
        var bx = bay ? (bay.x[0] + bay.x[1]) * 0.5 : (sub.params && sub.params.guindaste ? sub.params.guindaste[0] : 11250);
        var by = bay ? (bay.y[0] + bay.y[1]) * 0.5 : -16500;
        var arrivalP = fx ? Number(fx.chegada_p || 0) : 0;
        sub._bayX = bx; sub._bayY = by; sub._arrivalP = arrivalP; sub._bayId = bayId;

        var cor = (SCHED.coreografias && SCHED.coreografias[sub.coreografia]) || {};
        var passos = cor.passos || [];
        var impSfx = "estrondo_medio", impVfx = "poeira_impacto_medio", hasImpact = false;
        passos.forEach(function (ps) {
          if (ps.impacto) {
            hasImpact = true;
            if (ps.sfx) impSfx = Array.isArray(ps.sfx) ? ps.sfx[0] : ps.sfx;
            if (ps.vfx) impVfx = ps.vfx;
          }
        });
        sub._hasImpact = hasImpact;
        sub._impSfx = impSfx;
        sub._impVfx = impVfx;

        var ids = (sub.alvos && sub.alvos.ids) || [];
        var isRigid = !!(sub.alvos && sub.alvos.conjunto_rigido);
        var p0 = Number(sub.progresso.p0), p1 = Number(sub.progresso.p1);
        ids.forEach(function (gid, j) {
          var rec = pieceMetaById[gid];
          if (!rec) return;
          rec.sub = sub;
          rec.sfxHit = impSfx;
          rec.vfxPreset = impVfx;
          rec.arrivalP = arrivalP;
          rec.bayId = bayId;
          rec.bayX = bx;
          rec.bayY = by;
          rec.rigid = isRigid;
          var span = p1 - p0;
          if (isRigid || ids.length <= 1) {
            rec.p0 = p0; rec.p1 = p1;
          } else {
            // Sobreposicao leve 1.35x: proxima peca sai enquanto a anterior pousa
            var n = ids.length;
            var j0 = j / n;
            var j1 = Math.min(1, (j + 1.35) / n);
            rec.p0 = p0 + span * j0;
            rec.p1 = p0 + span * j1;
          }
        });
      });

      // Mapa rapido dos 26 blocos de fundacao (fila A, fila B, oitões) p/ chumbadores e betoneira
      var colMetaByKey = {};
      var blockOrderF07 = [], blockOrderF08 = [], blockOrderF09 = [];
      subList.forEach(function (sub) {
        var ids = (sub.alvos && sub.alvos.ids) || [];
        if (sub.id === "F0.07") ids.forEach(function (id) { if (pieceMetaById[id]) blockOrderF07.push(pieceMetaById[id]); });
        if (sub.id === "F0.08") ids.forEach(function (id) { if (pieceMetaById[id]) blockOrderF08.push(pieceMetaById[id]); });
        if (sub.id === "F0.09") ids.forEach(function (id) { if (pieceMetaById[id]) blockOrderF09.push(pieceMetaById[id]); });
        ids.forEach(function (id) {
          var rec = pieceMetaById[id];
          if (rec && (rec.p.g === 0 || rec.p.g === 15)) {
            var k = Math.round(rec.cx / 100) + ":" + Math.round(rec.cy / 100);
            colMetaByKey[k] = rec;
          }
        });
      });

      // ---------- 3. Atores 3D Procedurais do Canteiro V6 ----------
      var v6Root = new THREE.Group();
      v6Root.visible = false;
      scene.add(v6Root);

      var gBox = new THREE.BoxGeometry(1, 1, 1);
      var gCyl = new THREE.CylinderGeometry(1, 1, 1, 12);
      var gSph = new THREE.SphereGeometry(1, 10, 8);
      function mkBox(parent, sx, sy, sz, px, py, pz, mat, rz) {
        var m = new THREE.Mesh(gBox, mat);
        m.scale.set(sx, sy, sz);
        m.position.set(px, py, pz);
        if (rz) m.rotation.z = rz;
        m.raycast = function () {};
        parent.add(m);
        return m;
      }

      // 3A. Escritoriozinho Fase -1 (x=-34000, y=2000, dim 9000x6000x3200)
      var officeGroup = new THREE.Group();
      officeGroup.position.set(-34000, 2000, 0);
      officeGroup.visible = false;
      v6Root.add(officeGroup);

      var mOffFloor = new THREE.MeshLambertMaterial({ color: 0xf1f5f9 });
      var mOffFrame = new THREE.MeshLambertMaterial({ color: 0x334155 });
      var mOffGlass = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
      var mDesk = new THREE.MeshLambertMaterial({ color: 0xd6d3d1 });
      var mMon = new THREE.MeshBasicMaterial({ color: 0x0ea5e9 });
      var mHolo = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 });
      var mClashRed = new THREE.MeshBasicMaterial({ color: 0xef4444 });
      var mClashGreen = new THREE.MeshBasicMaterial({ color: 0x22c55e });
      var mWhiteHat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });

      mkBox(officeGroup, 9000, 6000, 120, 0, 0, 60, mOffFloor);
      mkBox(officeGroup, 9000, 6000, 100, 0, 0, 3150, mOffFrame);
      mkBox(officeGroup, 9000, 60, 3100, 0, 2970, 1600, mOffFrame); // parede fundos
      mkBox(officeGroup, 60, 6000, 3100, -4470, 0, 1600, mOffFrame);
      mkBox(officeGroup, 60, 6000, 3100, 4470, 0, 1600, mOffGlass); // vidro voltado ao galpao
      mkBox(officeGroup, 9000, 40, 3100, 0, -2980, 1600, mOffGlass); // vidro frontal

      // 3 estacoes de trabalho + mesa central c/ maquete holografica 1:50 + 3 capacetes brancos na parede
      [-2600, 0, 2600].forEach(function (dx) {
        mkBox(officeGroup, 1400, 750, 60, dx, 1850, 760, mDesk);
        mkBox(officeGroup, 900, 60, 520, dx, 2080, 1080, mMon);
        var cap = new THREE.Mesh(gSph, mWhiteHat);
        cap.scale.set(135, 135, 85); cap.position.set(dx - 500, 2900, 1680); cap.raycast = function () {};
        officeGroup.add(cap);
      });
      // Maquete 1:50 sobre mesa central
      mkBox(officeGroup, 2600, 1200, 70, 0, -450, 760, mDesk);
      var holoParts = [];
      for (var hx = -950; hx <= 950; hx += 237) {
        var hp = mkBox(officeGroup, 22, 420, 280, hx, -450, 940, mHolo);
        holoParts.push({ mesh: hp, th: (hx + 950) / 1900 });
      }
      var holoClashes = [
        mkBox(officeGroup, 95, 95, 95, -350, -320, 1080, mClashRed),
        mkBox(officeGroup, 95, 95, 95, 180, -560, 1060, mClashRed),
        mkBox(officeGroup, 95, 95, 95, 580, -450, 1090, mClashRed),
        mkBox(officeGroup, 95, 95, 95, -720, -450, 980, mClashRed)
      ];

      function mkWallBanner(parent, px, py, pz, tit, bg, border) {
        var c = document.createElement("canvas"), k = c.getContext("2d");
        c.width = 512; c.height = 112;
        k.fillStyle = bg || "#0f172a"; k.fillRect(0, 0, 512, 112);
        k.strokeStyle = border || "#38bdf8"; k.lineWidth = 6; k.strokeRect(4, 4, 504, 104);
        k.font = "700 28px Segoe UI, sans-serif"; k.fillStyle = "#f8fafc";
        k.textAlign = "center"; k.textBaseline = "middle";
        k.fillText(tit, 256, 56);
        var spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
        spr.position.set(px, py, pz); spr.scale.set(4200, 920, 1); spr.renderOrder = 20;
        parent.add(spr);
        return spr;
      }
      var officeSign = mkWallBanner(officeGroup, 0, 0, 3850, "ESCRITÓRIO · Eng. 16 sem. (> 14 sem. obra)", "#0f172a", "#38bdf8");

      // 3B. Canteiro & Patio Numerado P01-P08 (81 feixes em InstancedMesh)
      var yardGroup = new THREE.Group();
      yardGroup.visible = false;
      v6Root.add(yardGroup);

      var mRoad = new THREE.MeshLambertMaterial({ color: 0x9ca3af });
      var mPad = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
      var mWood = new THREE.MeshLambertMaterial({ color: 0x92400e });
      var mCont1 = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
      var mCont2 = new THREE.MeshLambertMaterial({ color: 0x475569 });
      var mGate = new THREE.MeshLambertMaterial({ color: 0xf59e0b });

      // Via de brita e portaria
      mkBox(yardGroup, 84000, 7000, 55, 26000, -5500, 27, mRoad);
      mkBox(yardGroup, 2600, 2200, 2500, -16000, -3200, 1250, mGate);
      mkBox(yardGroup, 6000, 2400, 2600, -12000, -14000, 1300, mCont1);
      mkBox(yardGroup, 6000, 2400, 2600, -12000, -18000, 1300, mCont2);

      // Baias P01..P08 + dormentes + placas de numero da baia
      ((SCHED.canteiro && SCHED.canteiro.baias) || []).forEach(function (b) {
        var bx = (b.x[0] + b.x[1]) * 0.5, bw = Math.max(4000, b.x[1] - b.x[0]);
        var by = (b.y[0] + b.y[1]) * 0.5, bd = Math.max(8000, b.y[1] - b.y[0]);
        mkBox(yardGroup, bw, bd, 30, bx, by, 15, mPad);
        [-4000, -1500, 1500, 4000].forEach(function (dy) {
          mkBox(yardGroup, bw - 500, 140, 110, bx, by + dy, 80, mWood);
        });
        var sc = document.createElement("canvas"), sk = sc.getContext("2d");
        sc.width = 256; sc.height = 84;
        sk.fillStyle = "#0f172a"; sk.fillRect(0, 0, 256, 84);
        sk.strokeStyle = "#f59e0b"; sk.lineWidth = 4; sk.strokeRect(2, 2, 252, 80);
        sk.font = "800 30px Segoe UI, sans-serif"; sk.fillStyle = "#fde68a";
        sk.textAlign = "center"; sk.textBaseline = "middle";
        sk.fillText(b.id + " (" + b.n_feixes + " feixes)", 128, 42);
        var bSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sc), transparent: true }));
        bSpr.position.set(bx, b.y[1] + 550, 950);
        bSpr.scale.set(2200, 720, 1);
        yardGroup.add(bSpr);
      });

      // InstancedMesh dos 81 feixes empilhados por baia em ordem inversa
      var feixesList = (SCHED.canteiro && SCHED.canteiro.feixes) || [];
      var mBundleMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      var instBundles = new THREE.InstancedMesh(gBox, mBundleMat, Math.max(1, feixesList.length));
      var bundleCoords = [];
      var _bm = new THREE.Matrix4(), _bp = new THREE.Vector3(), _bq = new THREE.Quaternion(), _bs = new THREE.Vector3(), _bc = new THREE.Color();
      var _mZero = new THREE.Matrix4().makeScale(0, 0, 0);

      feixesList.forEach(function (fx, idx) {
        var b = bayById[fx.baia] || { x: [0, 6000], y: [-22000, -11000], empilhamento: { colunas: 3, passo_mm: 900, altura_camada_mm: 400 } };
        var emp = b.empilhamento || {};
        var cols = Math.max(1, Number(emp.colunas || 3));
        var pitch = Number(emp.passo_mm || 700);
        var layerH = Number(emp.altura_camada_mm || 350);
        var lvl = Number(fx.nivel_pilha || 0);
        var col = lvl % cols, row = Math.floor(lvl / cols);
        var bx0 = (b.x[0] + b.x[1]) * 0.5 + (col - (cols - 1) * 0.5) * pitch;
        var by0 = (b.y[0] + b.y[1]) * 0.5;
        var bz0 = 160 + row * layerH + layerH * 0.42;
        var bw = Math.max(420, Math.min(1800, pitch ? pitch * 0.82 : 1600));
        var bl = 9600;
        bundleCoords.push({
          fx: fx, sub: subById[fx.subetapa],
          x: bx0, y: by0, z: bz0, sx: bw, sy: bl, sz: Math.max(220, layerH * 0.82)
        });
        instBundles.setMatrixAt(idx, _mZero);
        instBundles.setColorAt(idx, _bc.setHex(0x64748b));
      });
      instBundles.instanceMatrix.needsUpdate = true;
      if (instBundles.instanceColor) instBundles.instanceColor.needsUpdate = true;
      yardGroup.add(instBundles);

      // Placa piscante do feixe ativo no patio
      var activeBundleSpr = mkWallBanner(yardGroup, 0, -16000, 2200, "P49 · FEIXE ATIVO", "#78350f", "#facc15");
      activeBundleSpr.visible = false;
      activeBundleSpr.scale.set(3600, 820, 1);

      // 3C. Caminhao Betoneira + Calha + Jato Concreto (F0.07..F0.09)
      var mixerGroup = new THREE.Group();
      mixerGroup.visible = false;
      v6Root.add(mixerGroup);
      var mTruckCab = new THREE.MeshLambertMaterial({ color: 0xea580c });
      var mTruckDk = new THREE.MeshLambertMaterial({ color: 0x1e293b });
      var mDrum = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
      var mDrumStripe = new THREE.MeshLambertMaterial({ color: 0x0284c7 });
      var mConcPour = new THREE.MeshBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.88 });

      mkBox(mixerGroup, 6800, 2350, 420, 0, 0, 920, mTruckDk); // chassi
      mkBox(mixerGroup, 2100, 2300, 1950, 2400, 0, 1950, mTruckCab); // cabine
      [[-2100, -1080], [-2100, 1080], [-700, -1080], [-700, 1080], [2200, -1080], [2200, 1080]].forEach(function (w) {
        var wh = new THREE.Mesh(gCyl, mTruckDk);
        wh.scale.set(520, 320, 520); wh.position.set(w[0], w[1], 520); wh.raycast = function () {};
        mixerGroup.add(wh);
      });
      var mixerDrumPivot = new THREE.Group();
      mixerDrumPivot.position.set(-700, 0, 2250);
      mixerDrumPivot.rotation.y = -0.22;
      mixerGroup.add(mixerDrumPivot);
      var dMesh = new THREE.Mesh(gCyl, mDrum); dMesh.rotation.z = Math.PI / 2; dMesh.scale.set(1050, 3800, 1050); dMesh.raycast = function () {};
      var dStripe = new THREE.Mesh(gBox, mDrumStripe); dStripe.scale.set(3600, 2160, 240); dStripe.raycast = function () {};
      mixerDrumPivot.add(dMesh, dStripe);
      var mixerChute = mkBox(mixerGroup, 2100, 340, 180, -3900, 0, 1450, mTruckDk);
      mixerChute.rotation.y = 0.38;
      var mixerPourStream = mkBox(mixerGroup, 220, 220, 1300, -4850, 0, 620, mConcPour);

      // Fôrmas / cavas / lastro temporarios das fundacoes (F0.03..F0.09)
      var foundTempGroup = new THREE.Group();
      foundTempGroup.visible = false;
      v6Root.add(foundTempGroup);
      var mPit = new THREE.MeshLambertMaterial({ color: 0x78350f });
      var mForm = new THREE.MeshLambertMaterial({ color: 0xd97706 });
      var mBoltStem = new THREE.MeshLambertMaterial({ color: 0x334155 });
      var mGrout = new THREE.MeshLambertMaterial({ color: 0x64748b });
      var allFoundBlocks = blockOrderF07.concat(blockOrderF08).concat(blockOrderF09);
      var pitMeshes = [];
      allFoundBlocks.forEach(function (blk) {
        var pm = mkBox(foundTempGroup, 1320, 920, 60, blk.cx, blk.cy, -660, mPit);
        var fm = mkBox(foundTempGroup, 1180, 740, 560, blk.cx, blk.cy, -380, mForm);
        // 4 hastes de chumbadores preliminares aparentes desde F0.06
        var stems = new THREE.Group();
        [[-180, -140], [180, -140], [-180, 140], [180, 140]].forEach(function (o) {
          mkBox(stems, 34, 34, 720, blk.cx + o[0], blk.cy + o[1], -240, mBoltStem);
        });
        foundTempGroup.add(stems);
        pitMeshes.push({ pit: pm, form: fm, stems: stems, blk: blk });
      });

      // 3D. Guindaste Rodoviario 30t IK + Cabo + Gancho + Munck + Plataformas NR-35
      var mobCraneGroup = new THREE.Group();
      mobCraneGroup.visible = false;
      v6Root.add(mobCraneGroup);
      var mCraneYel = new THREE.MeshLambertMaterial({ color: 0xf59e0b });
      var mCraneBoom = new THREE.MeshLambertMaterial({ color: 0xeab308 });
      var mCable = new THREE.MeshLambertMaterial({ color: 0x1e293b });

      mkBox(mobCraneGroup, 7200, 2600, 680, 0, 0, 880, mTruckDk); // carrier
      mkBox(mobCraneGroup, 2200, 2400, 1950, 2500, 0, 1750, mCraneYel); // cab
      [[-3200, -2900], [-3200, 2900], [3200, -2900], [3200, 2900]].forEach(function (p) {
        mkBox(mobCraneGroup, 420, 420, 860, p[0], p[1], 430, mTruckDk); // 4 patolas 6x6 m
      });
      var craneTurret = new THREE.Group();
      craneTurret.position.set(-500, 0, 1450);
      mobCraneGroup.add(craneTurret);
      mkBox(craneTurret, 3400, 2300, 1400, -400, 0, 750, mCraneYel);
      var boomPivot = new THREE.Group();
      boomPivot.position.set(200, 0, 1450);
      craneTurret.add(boomPivot);
      var boomMesh = new THREE.Mesh(gBox, mCraneBoom);
      boomMesh.scale.set(12000, 420, 460);
      boomMesh.position.set(6000, 0, 0);
      boomMesh.raycast = function () {};
      boomPivot.add(boomMesh);
      var craneCable = new THREE.Mesh(gCyl, mCable);
      craneCable.rotation.x = Math.PI / 2;
      craneCable.raycast = function () {};
      v6Root.add(craneCable);
      var craneHook = mkBox(v6Root, 340, 240, 340, 0, 0, 4000, mCraneYel);

      function noRay() {}

      // Caminhao Munck (patio -> guindaste) + 2 PEMTs NBR 16776 / NR-18 (guarda-corpo duplo + rodape + ancoragem)
      var munckGroup = new THREE.Group(); munckGroup.visible = false; v6Root.add(munckGroup);
      mkBox(munckGroup, 6200, 2200, 420, 0, 0, 820, mTruckDk);
      mkBox(munckGroup, 1800, 2150, 1750, 2100, 0, 1620, mCont1);
      mkBox(munckGroup, 3800, 420, 420, 600, 0, 2300, mCraneYel, 0.25);

      var liftsGroup = new THREE.Group(); liftsGroup.visible = false; v6Root.add(liftsGroup);
      var liftPlatforms = [];
      for (var li = 0; li < 2; li++) {
        var lg = new THREE.Group();
        mkBox(lg, 2200, 1180, 520, 0, 0, 280, mTruckDk);
        var mast = mkBox(lg, 360, 360, 4000, 0, 0, 2200, mCraneYel);
        var cage = new THREE.Group(); cage.position.set(0, 0, 4200);
        mkBox(cage, 2100, 1100, 120, 0, 0, 0, mTruckDk);              // piso antiderrapante
        mkBox(cage, 2100, 45, 150, 0, 525, 120, mCraneYel);            // rodape NR-18 150 mm
        mkBox(cage, 2100, 45, 150, 0, -525, 120, mCraneYel);
        mkBox(cage, 45, 1100, 150, 1025, 0, 120, mCraneYel);
        mkBox(cage, 45, 1100, 150, -1025, 0, 120, mCraneYel);
        mkBox(cage, 2100, 55, 55, 0, 525, 550, mCraneYel);             // travessao intermediario
        mkBox(cage, 2100, 55, 55, 0, -525, 550, mCraneYel);
        mkBox(cage, 2100, 65, 65, 0, 525, 1100, mCraneYel);            // guarda-corpo superior 1,10 m
        mkBox(cage, 2100, 65, 65, 0, -525, 1100, mCraneYel);
        mkBox(cage, 65, 1100, 65, 1025, 0, 1100, mCraneYel);
        mkBox(cage, 65, 1100, 65, -1025, 0, 1100, mCraneYel);
        [[-1025, -525], [-1025, 525], [1025, -525], [1025, 525]].forEach(function (cp) {
          mkBox(cage, 55, 55, 1100, cp[0], cp[1], 560, mCraneYel);
        });
        lg.add(cage);
        liftsGroup.add(lg);
        liftPlatforms.push({ grp: lg, mast: mast, cage: cage });
      }

      // Perfuratriz de fundacao (F0.03)
      var augerGroup = new THREE.Group(); augerGroup.visible = false; v6Root.add(augerGroup);
      mkBox(augerGroup, 2600, 1500, 700, -1900, 0, 650, mTruckDk);
      mkBox(augerGroup, 1300, 1300, 1300, -2100, 0, 1650, mCraneYel);
      mkBox(augerGroup, 260, 260, 5200, -500, 0, 2900, mCraneYel);
      var augerBit = new THREE.Mesh(gCyl, mTruckDk);
      augerBit.scale.set(170, 2600, 170); augerBit.rotation.x = Math.PI / 2; augerBit.position.set(0, 0, 700); augerBit.raycast = noRay;
      augerGroup.add(augerBit);
      [-0.3, 0, 0.3].forEach(function (yy) { var fl = mkBox(augerBit, 2.2, 0.03, 0.5, 0, yy, 0, mCraneYel); fl.rotation.y = yy * 3; });

      // Sistemas de Seguranca NR-18 / NR-35 / NR-17 / NR-11: Linha de vida, Rede de protecao, Andaime acesso, Passarelas e Cones
      var lifelinesGroup = new THREE.Group(); lifelinesGroup.visible = false; v6Root.add(lifelinesGroup);
      var mSteelLine = new THREE.LineBasicMaterial({ color: 0xfde047 });
      var llPts = [0, 560, 9750, 60000, 560, 9750, 0, Y1 - 560, 9750, 60000, Y1 - 560, 9750];
      var llGeo = new THREE.BufferGeometry(); llGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(llPts), 3));
      var llSeg = new THREE.LineSegments(llGeo, mSteelLine); llSeg.raycast = noRay; lifelinesGroup.add(llSeg);
      var ridgeLineGroup = new THREE.Group(); ridgeLineGroup.visible = false; lifelinesGroup.add(ridgeLineGroup);
      var rPts = [0, Y_MID, 13200, 60000, Y_MID, 13200];
      var rGeo = new THREE.BufferGeometry(); rGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(rPts), 3));
      var rSeg = new THREE.LineSegments(rGeo, mSteelLine); rSeg.raycast = noRay; ridgeLineGroup.add(rSeg);
      for (var xi = 0; xi <= 60000; xi += 7500) {
        mkBox(lifelinesGroup, 75, 75, 1150, xi, 560, 9180, mCraneYel);
        mkBox(lifelinesGroup, 75, 75, 1150, xi, Y1 - 560, 9180, mCraneYel);
        mkBox(ridgeLineGroup, 75, 75, 1100, xi, Y_MID, 12650, mCraneYel);
      }

      var safetyNetGroup = new THREE.Group(); safetyNetGroup.visible = false; v6Root.add(safetyNetGroup);
      var mSafetyNet = new THREE.MeshBasicMaterial({ color: 0x10b981, wireframe: true, transparent: true, opacity: 0.25, depthWrite: false });
      var safetyNetMesh = mkBox(safetyNetGroup, 15000, Y1 - 1200, 20, 7500, Y_MID, 9650, mSafetyNet);

      var scaffoldGroup = new THREE.Group(); scaffoldGroup.visible = false; v6Root.add(scaffoldGroup);
      var mScafSteel = new THREE.MeshLambertMaterial({ color: 0x64748b });
      [[-1100, -1100], [1100, -1100], [-1100, 1100], [1100, 1100]].forEach(function (sp) {
        mkBox(scaffoldGroup, 95, 95, 10400, sp[0], sp[1], 5200, mScafSteel);
      });
      for (var shz = 2000; shz <= 10000; shz += 2000) {
        mkBox(scaffoldGroup, 2240, 2240, 65, 0, 0, shz, mTruckDk);
        mkBox(scaffoldGroup, 2240, 60, 60, 0, 1100, shz + 550, mCraneYel);
        mkBox(scaffoldGroup, 2240, 60, 60, 0, -1100, shz + 550, mCraneYel);
        mkBox(scaffoldGroup, 2240, 60, 150, 0, -1100, shz + 100, mCraneYel);
      }

      var crawlBoardsGroup = new THREE.Group(); crawlBoardsGroup.visible = false; v6Root.add(crawlBoardsGroup);
      var mAlumWalk = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
      var cbL = mkBox(crawlBoardsGroup, 650, 7600, 55, 0, 4340, 11640, mAlumWalk); cbL.rotation.x = +0.0989;
      var cbR = mkBox(crawlBoardsGroup, 650, 7600, 55, 0, 12280, 11640, mAlumWalk); cbR.rotation.x = -0.0989;

      var conesGroup = new THREE.Group(); conesGroup.visible = false; v6Root.add(conesGroup);
      var mConeOrg = new THREE.MeshLambertMaterial({ color: 0xea580c });
      for (var ci = 0; ci < 8; ci++) {
        var angC = (ci / 8) * Math.PI * 2;
        mkBox(conesGroup, 320, 320, 680, Math.cos(angC) * 4800, Math.sin(angC) * 4800, 340, mConeOrg);
      }

      // 3E. Estais provisorios (laranja) + Laser alinhamento F5.ALINHA + Gabarito ponte
      var guysGroup = new THREE.Group(); guysGroup.visible = false; v6Root.add(guysGroup);
      var guysGeo = new THREE.BufferGeometry();
      var guyLines = new THREE.LineSegments(guysGeo, new THREE.LineBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 }));
      guyLines.raycast = noRay;
      guysGroup.add(guyLines);

      var laserGroup = new THREE.Group(); laserGroup.visible = false; v6Root.add(laserGroup);
      var mLaser = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
      mkBox(laserGroup, 60600, 16620, 14, 30000, 8310, 8605, mLaser);

      // 3F. Equipe 8 operarios articulados (CAPACETE BRANCO #f8fafc) + Engenheiros escritorio + Talabartes NR-35
      var workersV6Group = new THREE.Group(); workersV6Group.visible = false; v6Root.add(workersV6Group);
      var whiteWorkers = [];
      var WK_HIP_Z = 800, WK_THIGH = 400, WK_SHIN = 400, WK_SCALE = isMob ? 1.25 : 1.0;
      var WK_SEAT_DROP = (WK_HIP_Z - 70) * WK_SCALE;
      var wkMats = {
        skin: new THREE.MeshLambertMaterial({ color: 0xd9b596 }), shirt: new THREE.MeshLambertMaterial({ color: 0x475569 }),
        pants: new THREE.MeshLambertMaterial({ color: 0x1e293b }), vest: new THREE.MeshLambertMaterial({ color: 0xf97316 }),
        reflect: new THREE.MeshLambertMaterial({ color: 0xe5e7eb }), hatWhite: new THREE.MeshLambertMaterial({ color: 0xf8fafc }),
        harness: new THREE.MeshLambertMaterial({ color: 0xfacc15 }), steel: new THREE.MeshLambertMaterial({ color: 0x94a3b8 }),
        steelDk: new THREE.MeshLambertMaterial({ color: 0x475569 }), wood: new THREE.MeshLambertMaterial({ color: 0x92400e }),
        toolYel: new THREE.MeshLambertMaterial({ color: 0xf59e0b }), boot: new THREE.MeshLambertMaterial({ color: 0x111827 }),
        glove: new THREE.MeshLambertMaterial({ color: 0xfbbf24 }), visor: new THREE.MeshLambertMaterial({ color: 0x0f172a }),
        tip: new THREE.MeshBasicMaterial({ color: 0xfef9c3 })
      };
      var wkHeadGeo = new THREE.SphereGeometry(110, 10, 8);
      var wkHatGeo = new THREE.SphereGeometry(132, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);

      function buildWorker(wi, mats, semCapacete) {
        var wg = new THREE.Group();
        var upper = new THREE.Group(); upper.position.set(0, 0, WK_HIP_Z); wg.add(upper);
        mkBox(upper, 215, 340, 520, 0, 0, 220, mats.shirt);
        mkBox(upper, 230, 352, 340, 0, 0, 220, mats.vest);
        if (!isMob) mkBox(upper, 236, 358, 45, 0, 0, 160, mats.reflect);
        if (!semCapacete) {
          mkBox(upper, 240, 362, 60, 0, 0, 30, mats.harness);
          if (!isMob) {
            mkBox(upper, 30, 40, 470, 119, 95, 235, mats.harness);
            mkBox(upper, 30, 40, 470, 119, -95, 235, mats.harness);
            mkBox(upper, 30, 300, 40, -119, 0, 330, mats.harness);
          }
        }
        var dring = mkBox(upper, 40, 60, 60, -135, 0, 400, mats.steel);
        var hd = new THREE.Mesh(wkHeadGeo, mats.skin); hd.position.set(0, 0, 660); hd.raycast = noRay; upper.add(hd);
        if (!semCapacete) {
          var hl = new THREE.Mesh(wkHatGeo, mats.hatWhite); hl.rotation.x = Math.PI / 2; hl.position.set(0, 0, 690); hl.raycast = noRay;
          hl.userData.hatColorHex = "#f8fafc";
          upper.add(hl);
        }
        var visor = mkBox(upper, 60, 230, 200, 135, 0, 650, mats.visor); visor.visible = false;
        function arm(s) {
          var sh = new THREE.Group(); sh.position.set(0, 215 * s, 440); upper.add(sh);
          mkBox(sh, 95, 95, 260, 0, 0, -130, mats.shirt);
          var el = new THREE.Group(); el.position.set(0, 0, -260); sh.add(el);
          mkBox(el, 85, 85, 240, 0, 0, -120, mats.shirt);
          mkBox(el, 92, 92, 80, 0, 0, -270, mats.glove);
          return { sh: sh, el: el };
        }
        function leg(s) {
          var yaw = new THREE.Group(); yaw.position.set(0, 85 * s, WK_HIP_Z); wg.add(yaw);
          var th = new THREE.Group(); yaw.add(th);
          mkBox(th, 120, 120, WK_THIGH, 0, 0, -WK_THIGH / 2, mats.pants);
          var sn = new THREE.Group(); sn.position.set(0, 0, -WK_THIGH); th.add(sn);
          mkBox(sn, 105, 105, WK_SHIN - 60, 0, 0, -(WK_SHIN - 60) / 2, mats.pants);
          mkBox(sn, 240, 120, 90, 55, 0, -WK_SHIN + 45, mats.boot);
          return { yaw: yaw, th: th, sn: sn };
        }
        var aL = arm(1), aR = arm(-1), lL = leg(1), lR = leg(-1);
        var hand = new THREE.Group(); hand.position.set(0, 0, -300); aR.el.add(hand);
        function tool(build) { var g = new THREE.Group(); build(g); g.visible = false; hand.add(g); return g; }
        var tools = {
          chave: tool(function (g) { mkBox(g, 300, 40, 28, 150, 0, 0, mats.steel); mkBox(g, 70, 90, 28, 320, 0, 0, mats.steel); }),
          martelo: tool(function (g) { mkBox(g, 320, 32, 32, 160, 0, 0, mats.wood); mkBox(g, 56, 56, 120, 320, 0, 0, mats.steelDk); }),
          tocha: tool(function (g) { mkBox(g, 220, 36, 36, 110, 0, 0, mats.steelDk); mkBox(g, 60, 24, 24, 250, 0, 0, mats.tip); }),
          parafusadeira: tool(function (g) { mkBox(g, 200, 60, 70, 100, 0, 30, mats.toolYel); mkBox(g, 60, 55, 150, 20, 0, -60, mats.steelDk); mkBox(g, 90, 14, 14, 245, 0, 30, mats.steel); }),
          martelete: tool(function (g) { mkBox(g, 140, 140, 520, 0, 0, -260, mats.toolYel); mkBox(g, 40, 40, 380, 0, 0, -700, mats.steel); })
        };
        wg.scale.setScalar(WK_SCALE);
        return {
          idx: wi, grp: wg, upper: upper, lArm: aL.sh, rArm: aR.sh, lEl: aL.el, rEl: aR.el, legL: lL, legR: lR,
          hand: hand, tools: tools, visor: visor, dring: dring,
          phase: wi * 0.92, hatHex: semCapacete ? null : "#f8fafc",
          pose: null, nextEvt: 0, strikeT0: -9, strikesLeft: 0, arcUntil: 0, sparkAt: null
        };
      }
      for (var wi = 0; wi < 8; wi++) {
        var wkNew = buildWorker(wi, wkMats, false);
        workersV6Group.add(wkNew.grp);
        whiteWorkers.push(wkNew);
      }
      var _uz = new THREE.Vector3(0, 0, 1);
      var _lMid = new THREE.Vector3(), _lDir = new THREE.Vector3(), _lMidPt = new THREE.Vector3(), _la = new THREE.Vector3();
      var gLanUnit = new THREE.BoxGeometry(1, 1, 1), gMsq = new THREE.BoxGeometry(70, 70, 110);
      var mLanOrange = new THREE.MeshLambertMaterial({ color: 0xf97316 }), mMsq = new THREE.MeshLambertMaterial({ color: 0x334155 });
      var lanyardMeshes = [];
      for (var li = 0; li < 8; li++) {
        var lGrp = new THREE.Group(); lGrp.visible = false;
        var seg1 = new THREE.Mesh(gLanUnit, mLanOrange); seg1.raycast = noRay;
        var seg2 = new THREE.Mesh(gLanUnit, mLanOrange); seg2.raycast = noRay;
        var msq = new THREE.Mesh(gMsq, mMsq); msq.raycast = noRay;
        lGrp.add(seg1, seg2, msq);
        workersV6Group.add(lGrp);
        lanyardMeshes.push({ grp: lGrp, s1: seg1, s2: seg2, msq: msq });
      }

      var officePeople = [];
      var mEngShirt = new THREE.MeshLambertMaterial({ color: 0xe5e7eb });
      [-2600, 0, 2600].forEach(function (dx, i) {
        var engMats = {}; Object.keys(wkMats).forEach(function (k) { engMats[k] = wkMats[k]; });
        engMats.shirt = mEngShirt; engMats.vest = mEngShirt; engMats.reflect = mEngShirt;
        var eg = buildWorker(100 + i, engMats, true);
        mkBox(officeGroup, 450, 450, 450, dx, 1250, 285, mDesk);
        eg.grp.position.set(dx, 1250, 120 + 450 - WK_SEAT_DROP);
        eg.grp.rotation.z = Math.PI / 2;
        eg.pose = { mode: "banco", task: "teclado" };
        officeGroup.add(eg.grp);
        officePeople.push(eg);
      });

      function animateWorker(wk, t) {
        var ps = wk.pose; if (!ps) return;
        var ph = wk.phase, s1 = Math.sin(t * 3.46 + ph), s2 = Math.sin(t * 3.46 + ph + 2.67);
        var L = wk.legL, R = wk.legR, sit = ps.mode === "sela" || ps.mode === "banco" || ps.mode === "telha";
        if (ps.mode === "telha") {
          L.yaw.rotation.z = 0.14; R.yaw.rotation.z = -0.14;
          L.th.rotation.y = -1.42; R.th.rotation.y = -1.42;
          L.sn.rotation.y = 0.08 + 0.04 * s1; R.sn.rotation.y = 0.08 + 0.04 * s2;
          wk.upper.rotation.y = 0.18 + 0.03 * Math.sin(t * 1.3 + ph);
        } else if (sit) {
          var sp = ps.mode === "sela" ? 0.55 : 0.10, th = ps.mode === "sela" ? -1.48 : -1.50, am = ps.mode === "sela" ? 0.36 : 0.42;
          L.yaw.rotation.z = sp; R.yaw.rotation.z = -sp;
          L.th.rotation.y = th; R.th.rotation.y = th;
          L.sn.rotation.y = -th + am * s1; R.sn.rotation.y = -th + am * s2;
          wk.upper.rotation.y = ps.mode === "sela" ? 0.16 + 0.03 * Math.sin(t * 1.3 + ph) : 0.12;
        } else if (ps.mode === "andar") {
          var w = Math.sin(t * 7.5 + ph);
          L.yaw.rotation.z = 0; R.yaw.rotation.z = 0;
          L.th.rotation.y = 0.55 * w; R.th.rotation.y = -0.55 * w;
          L.sn.rotation.y = 0.9 * Math.max(0, -w); R.sn.rotation.y = 0.9 * Math.max(0, w);
          wk.upper.rotation.y = 0.05;
        } else {
          L.yaw.rotation.z = 0; R.yaw.rotation.z = 0; L.th.rotation.y = 0; R.th.rotation.y = 0; L.sn.rotation.y = 0; R.sn.rotation.y = 0;
          wk.upper.rotation.y = ps.task === "martelete" ? 0.22 : 0.04;
        }
        var k = t - wk.strikeT0, task = ps.task, sh = 0, el = 0, shL = sit ? -0.40 : 0, elL = sit ? -0.60 : 0;
        if (task === "chave") { sh = -0.55; el = -0.90 + (k < 0.67 ? 0.06 * Math.sin(k * 280) * (k < 0.24 ? 0.4 : 1) : 0); }
        else if (task === "martelo") {
          var u = clamp(k / 0.42, 0, 1);
          if (u < 0.55) { var e1 = smoothstep(u / 0.55); sh = lerp(-0.50, -2.10, e1); el = lerp(-0.90, -1.50, e1); }
          else if (u < 0.65) { var e2 = (u - 0.55) / 0.10; sh = lerp(-2.10, -0.45, e2); el = lerp(-1.50, -0.50, e2); }
          else { var e3 = smoothstep((u - 0.65) / 0.35); sh = lerp(-0.45, -0.50, e3); el = lerp(-0.50, -0.90, e3); }
        }
        else if (task === "tocha") { sh = -0.75 + 0.02 * Math.sin(t * 40); el = -0.70; }
        else if (task === "parafusadeira") { sh = -0.90 + (k < 0.7 ? 0.12 * Math.sin(Math.PI * k / 0.7) : 0); el = -0.60; }
        else if (task === "martelete") { sh = -0.50; el = -0.30; shL = sh; elL = el; }
        else if (task === "sinal") { sh = -2.60 + 0.35 * Math.sin(t * 2.2); el = -0.30; }
        else if (task === "cabo") { sh = -1.30; el = -0.40 + 0.10 * Math.sin(t * 1.7 + ph); shL = sh; elL = el; }
        else if (task === "teclado") { sh = -0.90; el = -0.90 + 0.05 * Math.sin(t * 11 + ph); shL = sh; elL = -0.90 + 0.05 * Math.sin(t * 11 + ph + 1.6); }
        wk.rArm.rotation.y = sh; wk.rEl.rotation.y = el; wk.lArm.rotation.y = shL; wk.lEl.rotation.y = elL;
        for (var tk in wk.tools) wk.tools[tk].visible = (tk === task);
        wk.visor.visible = task === "tocha";
        if (ps.base !== undefined) wk.grp.position.z = ps.base + ((task === "martelete" && k < 0.9) ? 6 * Math.sin(k * 170) : 0);
      }

      var SEAT_ORDER = [0, 2, 3, 4, 6, 7], SEAT_TASK = ["chave", "tocha", "martelo", "chave", "martelo", "parafusadeira"];
      var SEAT_MAX = { 1: 4, 2: 5, 3: 5, 4: 5, 5: 5, 6: 4, 7: 6 };
      var _seatKey = "", _seatCache = [];

      function eixoAtivo(sub) {
        var pr = (sub && sub.params) || {};
        if (pr.eixo) return pr.eixo;
        if (pr.vao) return Number(String(pr.vao).split("-")[1]) || 2;
        if (pr.guindaste) return clamp(Math.round(pr.guindaste[0] / 7500) + 1, 1, 9);
        return 2;
      }
      function seatTargets(P, sub) {
        var f = Math.floor(P), T = [], e = eixoAtivo(sub), xe = (e - 1) * 7500, xi = Math.max(0, xe - 7500), xm = (xi + xe) / 2;
        function bs(x, y) { T.push({ x: clamp(x, 0, 60000), y: y, zMin: 9800, zMax: 13200, mode: "sela" }); }
        function vr(x, y) { T.push({ x: clamp(x, 300, 59700), y: y, zMin: 7600, zMax: 9000, mode: "sela" }); }
        function pil(x, y) { T.push({ x: x, y: y, pilar: true, mode: "banco" }); }
        if (f === 1) { pil(0, 0); pil(7500, 0); pil(0, Y1); pil(7500, Y1); }
        else if (f === 2) { bs(0, 4379); bs(0, 12241); bs(7500, 6270); bs(7500, 10350); pil(0, 0); pil(7500, Y1); pil(7500, 0); pil(0, Y1); }
        else if (f === 3) { bs(xi, 4379); bs(xi, 12241); bs(xe, 6270); bs(xe, 10350); pil(xe, 0); pil(xe, Y1); bs(xi, 7400); pil(xi, 0); }
        else if (f === 4) { bs(xm, 4379); bs(xm, 12241); bs(xi, 6270); bs(xe, 10350); bs(xm, 2489); bs(xm, 14131); bs(xi, 12241); bs(xe, 4379); }
        else if (f === 5) {
          if (sub && sub.id === "F5.PONTE") xm = 48750;
          vr(xm - 1500, 560); vr(xm + 1500, Y1 - 560); vr(xm - 7500, 560); vr(xm - 7500, Y1 - 560); bs(xi, 4379); bs(xe, 12241);
        }
        else if (f === 6) { var xg = P < 6.5 ? 0 : 60000; bs(xg, 4379); bs(xg, 12241); pil(xg, 0); pil(xg, Y1); bs(xg, 7400); }
        else if (f === 7) {
          var u = sub ? clamp((P - sub.progresso.p0) / Math.max(1e-4, sub.progresso.p1 - sub.progresso.p0), 0, 0.999) : 0;
          var xs = 3750 + 7500 * Math.floor(u * 8);
          bs(xs, 7400); bs(xs, 9200); bs(xs + 7500, 4379); bs(xs + 7500, 12241); bs(xs - 7500, 2489); bs(xs - 7500, 14131);
        }
        T.nMax = SEAT_MAX[f] || 0; T.lift = 0;
        if (f === 7 && P >= 7.36) {
          T.nMax = 0;
        } else if (f === 7 && P >= 7.09) {
          for (var ti = 0; ti < T.length; ti++) T[ti].mode = "telha";
          T.lift = 85;
        }
        return T;
      }
      function resolveSeats(P, sub) {
        var key = (sub ? sub.id : "-") + "|" + Math.floor(P * 40) + "|" + (P >= 7.36 ? 2 : (P >= 7.09 ? 1 : 0));
        if (key === _seatKey) return _seatCache;
        _seatKey = key;
        var T = seatTargets(P, sub), out = [], used = {};
        for (var i = 0; i < T.length && out.length < T.nMax; i++) {
          var tg = T[i], r = tg.pilar ? pilarAt(tg.x, tg.y) : topPieceAt(tg.x, tg.y, tg.zMin, tg.zMax);
          var uk = Math.round(tg.x / 600) + ":" + Math.round(tg.y / 600);
          if (!r || used[uk]) continue;
          used[uk] = 1;
          var z = (tg.pilar ? r.z1 : seatZ(r, tg.y)) + T.lift, ax = tg.pilar ? "p" : r.axis;
          var yaw = ax === "x" ? ((out.length % 2) ? Math.PI : 0) : ((tg.y < Y_MID ? 1 : -1) * Math.PI / 2);
          out.push({ x: tg.x, y: tg.y, z: z, yaw: yaw, mode: tg.mode, ringHz: tg.pilar ? 520 : (z < 9200 ? 420 : (ax === "x" ? 980 : 760)) });
        }
        _seatCache = out; return out;
      }
      function resolveSeats9() {
        var pts = [[9750, 560], [12750, 560]], out = [null, null];
        for (var i = 0; i < 2; i++) {
          var r = topPieceAt(pts[i][0], pts[i][1], 7600, 9000);
          if (r) out[i] = { x: pts[i][0], y: pts[i][1], z: seatZ(r, pts[i][1]), yaw: i ? Math.PI : 0, mode: "sela", ringHz: 420 };
        }
        return out;
      }
      function f0Slot(wi, P, sub) {
        var uSub = sub ? clamp((P - sub.progresso.p0) / Math.max(1e-4, sub.progresso.p1 - sub.progresso.p0), 0, 0.999) : 0;
        var bIdx = allFoundBlocks.length ? Math.min(allFoundBlocks.length - 1, Math.floor(uSub * allFoundBlocks.length)) : 0;
        var F = allFoundBlocks[bIdx] || { cx: 7500, cy: 0 };
        var fx = F.cx, fy = F.cy, bayX = (sub && sub._bayX) || 8000;
        if (wi === 1) return { x: clamp(fx - 3200, 500, 56000), y: -3400, yaw: Math.PI * 0.5, task: "parado" };
        if (wi === 5) return { x: clamp(fx - 2600, 500, 56000), y: clamp(fy - 2600, -1800, 18000), yaw: Math.atan2(fy - clamp(fy - 2600, -1800, 18000), 2600), task: "parado" };
        if (wi === 6) return { x: clamp(bayX - 1800, -12000, 56000), y: -11000, yaw: -Math.PI * 0.5, task: (P >= 0.50 && P < 0.95) ? "cabo" : "parado" };
        if (wi === 7) return { x: clamp(bayX + 2500, -10000, 58000), y: -7500, yaw: Math.PI * 0.5, task: "sinal" };
        if (P < 0.20) {
          var sx = 2400 + wi * 1100;
          return { x: sx, y: -2600, yaw: Math.PI * 0.5, task: wi === 3 ? "cabo" : "parado" };
        }
        if (P < 0.30) {
          if (wi === 0) return { x: fx + 1500, y: fy - 900, yaw: Math.atan2(900, -1500), task: "martelete" };
          if (wi === 2) return { x: fx - 1300, y: fy + 700, yaw: Math.atan2(-700, 1300), task: "sinal" };
          if (wi === 3) return { x: fx + 900, y: fy + 1100, yaw: Math.atan2(-1100, -900), task: "martelo" };
          return { x: fx - 2100, y: fy - 1200, yaw: Math.atan2(1200, 2100), task: "parado" };
        }
        if (P < 0.56) {
          var offs = { 0: [950, -650, "martelo"], 2: [-950, 650, "chave"], 3: [950, 750, "martelo"], 4: [-1050, -650, "parafusadeira"] }[wi] || [1400, 0, "parado"];
          return { x: fx + offs[0], y: fy + offs[1], yaw: Math.atan2(-offs[1], -offs[0]), task: offs[2] };
        }
        if (P < 0.83) {
          var mx = mixerGroup.visible ? mixerGroup.position.x : fx + 4600;
          var my = mixerGroup.visible ? mixerGroup.position.y : fy + (fy > 8000 ? 3200 : -3200);
          if (wi === 0) return { x: fx + 900, y: fy + 600, yaw: Math.atan2(-600, -900), task: "martelete" };
          if (wi === 2) return { x: fx - 950, y: fy + 600, yaw: Math.atan2(-600, 950), task: "martelo" };
          if (wi === 3) return { x: mx - 4200, y: my, yaw: 0, task: "sinal" };
          return { x: mx - 3500, y: my + 900, yaw: -Math.PI * 0.5, task: "cabo" };
        }
        var curOff = { 0: [900, -600, "martelo"], 2: [-900, 600, "martelo"], 3: [900, 700, "martelo"], 4: [-1400, -600, "parado"] }[wi] || [1200, 0, "parado"];
        return { x: fx + curOff[0], y: fy + curOff[1], yaw: Math.atan2(-curOff[1], -curOff[0]), task: curOff[2] };
      }
      var _lv = new THREE.Vector3();
      function orientSeg(seg, pA, pB) {
        _lDir.subVectors(pB, pA);
        var len = _lDir.length();
        if (len < 2) { seg.visible = false; return; }
        seg.visible = true;
        _lMidPt.addVectors(pA, pB).multiplyScalar(0.5);
        seg.position.copy(_lMidPt);
        seg.quaternion.setFromUnitVectors(_uz, _lDir.multiplyScalar(1 / len));
        seg.scale.set(24, 24, len);
      }
      function updateLanyards() {
        workersV6Group.updateMatrixWorld(true);
        for (var i = 0; i < whiteWorkers.length; i++) {
          var wk = whiteWorkers[i], lm = lanyardMeshes[i], a = wk.pose && wk.pose.anchor;
          if (!a || wk.grp.position.z + WK_HIP_Z * WK_SCALE < 2000) {
            if (lm) lm.grp.visible = false;
            continue;
          }
          wk.dring.getWorldPosition(_lv); workersV6Group.worldToLocal(_lv);
          _la.set(a[0], a[1], a[2]);
          _lMid.addVectors(_lv, _la).multiplyScalar(0.5);
          _lMid.z -= 140;
          if (lm) {
            lm.grp.visible = true;
            orientSeg(lm.s1, _lv, _lMid);
            orientSeg(lm.s2, _lMid, _la);
            lm.msq.position.copy(_la);
          }
        }
      }

      var blueInspectorGroup = new THREE.Group();
      blueInspectorGroup.visible = false;
      v6Root.add(blueInspectorGroup);
      (function () {
        var gHd = new THREE.SphereGeometry(118, 12, 8);
        var gHl = new THREE.SphereGeometry(142, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.56);
        var mSkin = new THREE.MeshLambertMaterial({ color: 0xd9b596 });
        var mSuit = new THREE.MeshLambertMaterial({ color: 0x1e3a8a });
        var mBlueVest = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
        var mBlueHat = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
        var mClip = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
        mkBox(blueInspectorGroup, 120, 120, 780, 0, 90, 390, mSuit);
        mkBox(blueInspectorGroup, 120, 120, 780, 0, -90, 390, mSuit);
        mkBox(blueInspectorGroup, 230, 360, 540, 0, 0, 1040, mBlueVest);
        mkBox(blueInspectorGroup, 320, 220, 28, 280, -180, 1080, mClip); // prancheta checklist
        var hd = new THREE.Mesh(gHd, mSkin); hd.position.set(0, 0, 1480); hd.raycast = function () {};
        var hl = new THREE.Mesh(gHl, mBlueHat); hl.rotation.x = Math.PI / 2; hl.position.set(0, 0, 1515); hl.raycast = function () {};
        hl.userData.hatColorHex = "#1d4ed8";
        blueInspectorGroup.add(hd, hl);
        var tag = mkWallBanner(blueInspectorGroup, 0, 0, 2350, "Eng. Calhas e Goteiras (Capacete Azul)", "#1e3a8a", "#60a5fa");
        tag.scale.set(3400, 760, 1);
      })();

      // 3G. Fase 8: Chuva (LineSegments) + Filme Agua Telhas + Lamina Calha + Prumadas PVC Translucidas
      var rainGroup = new THREE.Group(); rainGroup.visible = false; v6Root.add(rainGroup);
      var RAIN_COUNT = isMob ? 1800 : 6000;
      var rainPos = new Float32Array(RAIN_COUNT * 6);
      var rainSeeds = new Float32Array(RAIN_COUNT * 3);
      for (var ri = 0; ri < RAIN_COUNT; ri++) {
        rainSeeds[ri * 3] = -2000 + Math.random() * 64000;
        rainSeeds[ri * 3 + 1] = -2000 + Math.random() * 20620;
        rainSeeds[ri * 3 + 2] = Math.random() * 14500;
      }
      var rainGeo = new THREE.BufferGeometry();
      rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
      var rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.48, depthWrite: false }));
      rainLines.raycast = function () {};
      rainGroup.add(rainLines);

      var waterFlowGroup = new THREE.Group(); waterFlowGroup.visible = false; v6Root.add(waterFlowGroup);
      var mWaterFilm = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide });
      var mGutterWater = new THREE.MeshBasicMaterial({ color: 0x0284c7, transparent: true, opacity: 0.65, depthWrite: false });
      // Laminas nas duas aguas (+85 mm acima da face inf. para nao colidir com TR-40)
      var filmL = mkBox(waterFlowGroup, 60100, 7950, 14, 30000, 4340, 11960, mWaterFilm);
      filmL.rotation.x = +0.0989;
      var filmR = mkBox(waterFlowGroup, 60100, 7950, 14, 30000, 12280, 11960, mWaterFilm);
      filmR.rotation.x = -0.0989;
      // Lamina subindo nas calhas A e B
      var gutterWaterA = mkBox(waterFlowGroup, 60400, 230, 120, 30000, 385, 11290, mGutterWater);
      var gutterWaterB = mkBox(waterFlowGroup, 60400, 230, 120, 30000, Y1 - 385, 11290, mGutterWater);
      // 10 Prumadas translucidas mostrando fluxo interno (eixos 1 e 9 metade dos eixos 3,5,7)
      var downWaterMeshes = [];
      [0, 15000, 30000, 45000, 60000].forEach(function (xc, ixc) {
        var rThin = (ixc === 0 || ixc === 4) ? 28 : 52; // eixos 1 e 9: meio trecho = filme mais fino
        [195, Y1 - 195].forEach(function (yc) {
          var dm = new THREE.Mesh(gCyl, mGutterWater);
          dm.scale.set(rThin, 9400, rThin);
          dm.position.set(xc + 185, yc, 6510);
          dm.rotation.x = Math.PI / 2;
          dm.raycast = function () {};
          waterFlowGroup.add(dm);
          downWaterMeshes.push(dm);
        });
      });

      // 3H. Pool Unificado de Poeira/Fumaca + Faiscas (InstancedMesh, zero depthWrite)
      var MAX_PARTICLES = isMob ? 480 : 1600;
      var puffTex = (function () {
        var c = document.createElement("canvas"); c.width = 64; c.height = 64;
        var k = c.getContext("2d");
        var gr = k.createRadialGradient(32, 32, 2, 32, 32, 31);
        gr.addColorStop(0, "rgba(255,255,255,0.95)");
        gr.addColorStop(0.42, "rgba(241,245,249,0.58)");
        gr.addColorStop(1, "rgba(226,232,240,0.0)");
        k.fillStyle = gr; k.fillRect(0, 0, 64, 64);
        return new THREE.CanvasTexture(c);
      })();
      var pMat = new THREE.MeshBasicMaterial({ map: puffTex, transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide });
      var instDust = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), pMat, MAX_PARTICLES);
      instDust.frustumCulled = false;
      instDust.raycast = function () {};
      scene.add(instDust);
      var pState = [];
      var _pm4 = new THREE.Matrix4(), _pp = new THREE.Vector3(), _pq = new THREE.Quaternion(), _ps = new THREE.Vector3(), _pc = new THREE.Color();
      for (var pi = 0; pi < MAX_PARTICLES; pi++) {
        pState.push({ active: false, age: 0, life: 1, x: 0, y: 0, z: -99999, vx: 0, vy: 0, vz: 0, r0: 250, r1: 1600, drag: 1.9, buoy: 300 });
        instDust.setMatrixAt(pi, _mZero);
        instDust.setColorAt(pi, _pc.setHex(0xd6c6a8));
      }
      instDust.instanceMatrix.needsUpdate = true;
      if (instDust.instanceColor) instDust.instanceColor.needsUpdate = true;
      var pCursor = 0;
      var activeParticleCount = 0;
      var totalParticlesSpawned = 0;

      function spawnDustBurst(cx, cy, cz, presetName, kgModel) {
        var nBase = presetName === "poeira_impacto_pesado" ? 190 : (presetName === "poeira_impacto_medio" ? 95 : (presetName === "faiscas_torque" ? 28 : 42));
        var nMin = presetName === "poeira_impacto_pesado" ? 140 : (presetName === "poeira_impacto_medio" ? 70 : 22);
        var nMax = isMob ? 120 : 380;
        var mTon = Math.max(0.05, Number(kgModel || 350) / 1000);
        var n = Math.round(clamp(nBase * (0.6 + 0.8 * Math.sqrt(mTon)), nMin, nMax));
        if (isMob) n = Math.max(12, Math.round(n * 0.35));

        var hex = (presetName === "faiscas_torque") ? 0xfacc15
          : (presetName === "poeira_concreto" ? 0xcbd5e1
          : (cz > 1200 ? 0xe2e8f0 : 0xd6c6a8));
        var isGround = cz < 1200;
        for (var i = 0; i < n; i++) {
          var slot = pState[pCursor];
          pCursor = (pCursor + 1) % MAX_PARTICLES;
          var ang = Math.random() * Math.PI * 2;
          var isCol = !isGround || i >= n * 0.72;
          var spdR = (presetName === "poeira_impacto_pesado" ? 2200 : 1200) * (0.35 + Math.random() * 0.9);
          slot.active = true;
          slot.age = 0;
          slot.life = (presetName === "faiscas_torque" ? 0.5 : (presetName === "poeira_impacto_pesado" ? 1.8 : 1.2)) * (0.75 + Math.random() * 0.6);
          slot.x = cx + (Math.random() - 0.5) * 420;
          slot.y = cy + (Math.random() - 0.5) * 420;
          slot.z = Math.max(120, cz + (Math.random() - 0.5) * 280);
          slot.vx = Math.cos(ang) * spdR + 180;
          slot.vy = Math.sin(ang) * spdR;
          slot.vz = isCol ? (450 + Math.random() * 1100) : (80 + Math.random() * 340);
          slot.r0 = presetName === "faiscas_torque" ? 90 : 280 + Math.random() * 240;
          slot.r1 = presetName === "faiscas_torque" ? 40 : (presetName === "poeira_impacto_pesado" ? 2400 : 1400);
          slot.drag = 1.9;
          slot.buoy = presetName === "faiscas_torque" ? -600 : 320;
          instDust.setColorAt(pCursor === 0 ? MAX_PARTICLES - 1 : pCursor - 1, _pc.setHex(hex));
        }
        totalParticlesSpawned += n;
        if (instDust.instanceColor) instDust.instanceColor.needsUpdate = true;
      }

      function stepParticles(dt) {
        var cam = ctx.getCam ? ctx.getCam() : null;
        if (cam) _pq.copy(cam.quaternion);
        var cnt = 0;
        for (var i = 0; i < MAX_PARTICLES; i++) {
          var s = pState[i];
          if (!s.active) {
            instDust.setMatrixAt(i, _mZero);
            continue;
          }
          s.age += dt;
          if (s.age >= s.life) {
            s.active = false;
            instDust.setMatrixAt(i, _mZero);
            continue;
          }
          cnt++;
          var u = s.age / s.life;
          var damp = Math.exp(-s.drag * dt);
          s.vx *= damp; s.vy *= damp;
          s.vz = s.vz * damp + s.buoy * dt;
          s.x += s.vx * dt; s.y += s.vy * dt; s.z = Math.max(60, s.z + s.vz * dt);
          var fade = u < 0.14 ? (u / 0.14) : (1 - (u - 0.14) / 0.86);
          var rad = lerp(s.r0, s.r1, easeOutCubic(u)) * clamp(fade, 0.05, 1.0);
          _pp.set(s.x, s.y, s.z);
          _ps.set(rad, rad, rad);
          _pm4.compose(_pp, _pq, _ps);
          instDust.setMatrixAt(i, _pm4);
        }
        activeParticleCount = cnt;
        instDust.instanceMatrix.needsUpdate = true;
      }

      // ---------- 4. Orcamento Vivo BDI & 12 Moedas Animadas ----------
      function computeBudgetAt(P) {
        var spent = 0, mat = 0, mo = 0, eq = 0, bdi = 0;
        var activeSub = findSubAt(P);
        for (var i = 0; i < subList.length; i++) {
          var s = subList[i], c = s.custo;
          if (!c || !c.total) continue;
          var sp0 = s.progresso.p0, sp1 = s.progresso.p1;
          var frac = P >= sp1 ? 1 : (P <= sp0 ? 0 : (P - sp0) / (sp1 - sp0));
          if (frac > 0) {
            spent += c.total * frac;
            mat += c.materiais * frac;
            mo += c.mao_de_obra * frac;
            eq += c.equipamentos * frac;
            bdi += c.bdi * frac;
          }
        }
        var spentR = Math.round(clamp(spent, 0, ES3_TOTAL));
        var saldoR = Math.max(0, ES3_TOTAL - spentR);
        return {
          total: ES3_TOTAL,
          consumido: spentR,
          saldo: saldoR,
          mat: Math.round(mat), mo: Math.round(mo), eq: Math.round(eq), bdi: Math.round(bdi),
          activeSub: activeSub,
          activePhase: phaseByIdx[Math.max(-1, Math.min(9, P < 0 ? -1 : (P >= 9 ? 9 : Math.floor(P))))] || phaseByIdx[0]
        };
      }

      function findSubAt(P) {
        if (P < 0) {
          for (var i = 0; i < subList.length; i++) {
            var s = subList[i];
            if (s.fase === -1 && P >= s.progresso.p0 - 0.0001 && P <= s.progresso.p1 + 0.0001) return s;
          }
          return subList[0];
        }
        for (var j = 0; j < subList.length; j++) {
          var sj = subList[j];
          if (sj.fase >= 0 && P >= sj.progresso.p0 - 0.0001 && P <= sj.progresso.p1 + 0.0001) return sj;
        }
        return subList[subList.length - 1];
      }

      function allocTwelveCoins(custo) {
        var vals = [custo.materiais || 0, custo.mao_de_obra || 0, custo.equipamentos || 0, custo.bdi || 0];
        var sum = vals[0] + vals[1] + vals[2] + vals[3];
        if (sum <= 0) return [0, 0, 0, 0];
        var raw = vals.map(function (v) { return (v / sum) * 12; });
        var ints = raw.map(function (r) { return Math.floor(r); });
        var rem = 12 - (ints[0] + ints[1] + ints[2] + ints[3]);
        var ord = [0, 1, 2, 3].sort(function (a, b) { return (raw[b] - ints[b]) - (raw[a] - ints[a]); });
        for (var k = 0; k < rem; k++) ints[ord[k]]++;
        return ints;
      }

      var _coinRunCount = 0;
      function launchHudCoins(hostEl, custo) {
        if (!hostEl || !custo || !custo.total) return;
        if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        var buckets = hostEl.querySelectorAll(".bk");
        if (buckets.length < 4) return;
        // Limpeza defensiva para teto de <= 12 nos DOM de moeda
        hostEl.querySelectorAll("span.moeda").forEach(function (n) { n.remove(); });
        var counts = allocTwelveCoins(custo);
        var cols = ["#0284c7", "#d97706", "#7c3aed", "#059669"];
        var delay = 0;
        var hostRect = hostEl.getBoundingClientRect();
        var startX = Math.max(10, hostRect.width * 0.5);
        var startY = -12;
        counts.forEach(function (cnt, bIdx) {
          var trgRect = buckets[bIdx].getBoundingClientRect();
          var tx = trgRect.left - hostRect.left + trgRect.width * 0.5;
          var ty = trgRect.top - hostRect.top + trgRect.height * 0.5;
          for (var c = 0; c < cnt; c++) {
            var sp = document.createElement("span");
            sp.className = "moeda";
            sp.style.background = cols[bIdx];
            sp.style.left = Math.round(startX) + "px";
            sp.style.top = Math.round(startY) + "px";
            sp.style.transitionDelay = delay + "ms";
            hostEl.appendChild(sp);
            (function (node, destX, destY) {
              requestAnimationFrame(function () {
                node.style.transform = "translate(" + Math.round(destX - startX) + "px," + Math.round(destY - startY) + "px) scale(0.9)";
                node.style.opacity = "0";
              });
              setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 760 + delay);
            })(sp, tx, ty);
            delay += 40;
          }
        });
        _coinRunCount++;
        SfxEngine.play("moeda", { massaKg: 100 });
      }

      var _orcAnimRaf = 0, _dispSaldo = ES3_TOTAL, _dispGasto = 0;
      function renderBudgetHud(bud, animateRoll, triggerSubCoins) {
        var saldoTxt = fmtBrlInt(bud.saldo);
        var gastoTxt = fmtBrlInt(bud.consumido);
        var applyNums = function (sVal, gVal) {
          if (ctx.el("orc-saldo")) ctx.el("orc-saldo").textContent = fmtBrlInt(sVal);
          if (ctx.el("orc-gasto")) ctx.el("orc-gasto").textContent = fmtBrlInt(gVal);
          if (ctx.el("orc-pill-num")) ctx.el("orc-pill-num").textContent = fmtMi(sVal);
          if (ctx.el("sorc-saldo")) ctx.el("sorc-saldo").textContent = fmtBrlInt(sVal);
          if (ctx.el("sorc-gasto")) ctx.el("sorc-gasto").textContent = fmtBrlInt(gVal);
        };

        if (animateRoll && !(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
          if (_orcAnimRaf) cancelAnimationFrame(_orcAnimRaf);
          var s0 = _dispSaldo, g0 = _dispGasto, t0 = performance.now();
          var stepOrc = function (ag) {
            var u = Math.min(1, (ag - t0) / 650);
            var e = 1 - Math.pow(1 - u, 2);
            _dispSaldo = Math.round(lerp(s0, bud.saldo, e));
            _dispGasto = Math.round(lerp(g0, bud.consumido, e));
            applyNums(_dispSaldo, _dispGasto);
            if (u < 1) _orcAnimRaf = requestAnimationFrame(stepOrc);
            else _orcAnimRaf = 0;
          };
          _orcAnimRaf = requestAnimationFrame(stepOrc);
        } else {
          if (_orcAnimRaf) { cancelAnimationFrame(_orcAnimRaf); _orcAnimRaf = 0; }
          _dispSaldo = bud.saldo; _dispGasto = bud.consumido;
          applyNums(bud.saldo, bud.consumido);
        }

        var pctG = (bud.consumido / ES3_TOTAL) * 100;
        if (ctx.el("orc-bar-i")) ctx.el("orc-bar-i").style.width = pctG.toFixed(2) + "%";
        if (ctx.el("orc-pill-bar")) ctx.el("orc-pill-bar").style.width = pctG.toFixed(2) + "%";
        if (ctx.el("sorc-bar-i")) ctx.el("sorc-bar-i").style.width = pctG.toFixed(2) + "%";

        var isFullObra = !ctx.isModo4D();
        var ph = bud.activePhase || {};
        var phCost = isFullObra
          ? { total: ES3_TOTAL, pct_interno: { materiais: 56.9, mao_de_obra: 21.1, equipamentos: 3.9, bdi: 18.1 } }
          : ((ph.custo && ph.custo.total) ? ph.custo : (bud.activeSub && bud.activeSub.custo ? bud.activeSub.custo : null));
        var phPv = phCost ? Number(phCost.total || 0) : 0;
        var phPct = (phPv / ES3_TOTAL) * 100;
        var pi = (phCost && phCost.pct_interno) || (bud.activeSub && bud.activeSub.custo && bud.activeSub.custo.pct_interno) || { materiais: 0, mao_de_obra: 0, equipamentos: 0, bdi: 0 };

        var lblEtapa = isFullObra
          ? "Obra completa · 100% do Escopo 3"
          : (phPv > 0 ? (fmtPct1(phPct) + " desta etapa no Escopo 3 (" + fmtBrlInt(phPv) + ")") : "R$ 0 · fora do Escopo 3");
        [ctx.el("orc-pct-obra"), ctx.el("sorc-pct-obra")].forEach(function (elm) {
          if (elm && elm._pt !== lblEtapa) {
            elm._pt = lblEtapa;
            elm.textContent = lblEtapa;
            if (window.__trEl) window.__trEl(elm);
          }
        });
        [ctx.el("orc-seta-i"), ctx.el("sorc-seta-i")].forEach(function (elm) {
          if (elm) elm.style.width = isFullObra ? "100%" : (clamp(phPct * 2.2, phPv > 0 ? 4 : 0, 100).toFixed(1) + "%");
        });

        var splitHtml = phPv > 0 ? (
          "<i style='width:" + pi.materiais + "%;background:#0284c7' data-tip='Materiais " + pi.materiais + "%'></i>"
          + "<i style='width:" + pi.mao_de_obra + "%;background:#d97706' data-tip='Mão de obra " + pi.mao_de_obra + "%'></i>"
          + "<i style='width:" + pi.equipamentos + "%;background:#7c3aed' data-tip='Equipamentos " + pi.equipamentos + "%'></i>"
          + "<i style='width:" + pi.bdi + "%;background:#059669' data-tip='BDI " + pi.bdi + "%'></i>"
        ) : "<i style='width:100%;background:#cbd5e1'></i>";
        [ctx.el("orc-split"), ctx.el("sorc-split")].forEach(function (spEl) {
          if (spEl && spEl._pt !== splitHtml) {
            spEl._pt = splitHtml;
            spEl.innerHTML = splitHtml;
            if (window.__trEl) window.__trEl(spEl);
          }
        });

        // Percentual ou totais nos 4 baldes
        var bkTxt = isFullObra
          ? ["Mat " + fmtMi(bud.mat), "MO " + fmtMi(bud.mo), "Equip. " + fmtMi(bud.eq), "BDI " + fmtMi(bud.bdi)]
          : (phPv > 0
            ? ["Mat " + Math.round(pi.materiais) + "%", "MO " + Math.round(pi.mao_de_obra) + "%", "Equip. " + Math.round(pi.equipamentos) + "%", "BDI " + Math.round(pi.bdi) + "%"]
            : ["Mat —", "MO —", "Equip. —", "BDI —"]);
        var bkKey = bkTxt.join("|");
        [ctx.el("orc-moedas"), ctx.el("sorc-moedas")].forEach(function (mEl) {
          if (!mEl || mEl._pt === bkKey) return;
          mEl._pt = bkKey;
          var bks = mEl.querySelectorAll(".bk");
          for (var bi = 0; bi < 4 && bi < bks.length; bi++) bks[bi].textContent = bkTxt[bi];
          if (window.__trEl) window.__trEl(mEl);
        });

        if (triggerSubCoins && triggerSubCoins.custo && triggerSubCoins.custo.total > 0) {
          if (ctx.el("orc-moedas") && !document.body.classList.contains("orc-recolhido") && !isMob) {
            launchHudCoins(ctx.el("orc-moedas"), triggerSubCoins.custo);
          }
          if (ctx.el("sheet-orc") && !ctx.el("sheet-orc").hidden && ctx.el("sorc-moedas")) {
            launchHudCoins(ctx.el("sorc-moedas"), triggerSubCoins.custo);
          }
        }
      }

      // ---------- 5. Renderizacao da Arvore 11 Fases / 128 Sub-etapas + Modos Mapa e Escritorio ----------
      var openPhases = {};
      var curTreeSubId = "";
      function buildCronTree() {
        var host = ctx.el("cron-tree");
        if (!host) return;
        host.innerHTML = "";
        SCHED.fases.forEach(function (fd) {
          var li = document.createElement("li");
          li.className = "cron-node" + (fd.gargalo ? " gargalo" : "");
          li.dataset.fase = String(fd.fase);
          var pv = (fd.custo && fd.custo.total) || 0;
          var pct = (pv / ES3_TOTAL) * 100;
          var semStr = fd.semanas ? ("Sem. " + fd.semanas[0] + "–" + fd.semanas[1]) : "Pós-entrega";
          var headBtn = document.createElement("button");
          headBtn.type = "button";
          headBtn.className = "cron-head";
          headBtn.innerHTML = "<span class='cron-chev'>▸</span>"
            + "<span class='cron-nm'><b>" + (fd.fase >= 0 ? ("F" + fd.fase) : "F−1") + "</b> · " + ctx.esc(fd.curto || fd.nome)
            + "<small>" + ctx.esc(semStr) + (fd.n_pecas_modelo ? (" · " + fd.n_pecas_modelo + " pç") : "") + "</small></span>"
            + "<span class='cron-pv'>" + (pv > 0 ? ("<b>" + fmtBrlInt(pv) + "</b><small>" + fmtPct1(pct) + "</small>") : "<small class='fora'>fora do Escopo 3</small>") + "</span>";
          headBtn.onclick = function () {
            openPhases[fd.fase] = !openPhases[fd.fase];
            li.classList.toggle("open", !!openPhases[fd.fase]);
            if (window.v6JumpToPhase) window.v6JumpToPhase(fd.fase);
          };
          li.appendChild(headBtn);

          // Botao especial de modo escritorio / mapa quando aplicavel
          if (fd.fase === -1 || fd.fase === 0) {
            var actRow = document.createElement("div");
            actRow.className = "cron-mode-row";
            var _uBtn = window.uiBtnHtml || function (n, l) { return "<span class='ui-lbl'>" + l + "</span>"; };
            if (fd.fase === -1) {
              actRow.innerHTML = "<button type='button' class='cron-mode-btn has-ico' data-open-mode='escritorio'>" + _uBtn("building-2", "Abrir escritório (16 vs 14 sem.)") + "</button>";
            } else {
              actRow.innerHTML = "<button type='button' class='cron-mode-btn has-ico' data-open-mode='mapa'>" + _uBtn("map", "Abrir mapa logístico SP (offline)") + "</button>";
            }
            actRow.querySelector("button").onclick = function () {
              openSidebarMode(this.getAttribute("data-open-mode"));
            };
            li.appendChild(actRow);
          }

          var kids = document.createElement("ol");
          kids.className = "cron-kids";
          subList.forEach(function (sub) {
            if (sub.fase !== fd.fase) return;
            var kl = document.createElement("li");
            kl.className = "cron-kid";
            kl.dataset.subid = sub.id;
            var spv = (sub.custo && sub.custo.total) || 0;
            kl.innerHTML = "<button type='button' class='ck-btn'>"
              + "<span class='ck-id'>" + ctx.esc(sub.id) + "</span>"
              + "<span class='ck-nm'>" + ctx.esc(sub.nome) + "</span>"
              + "<span class='ck-pv'>" + (spv > 0 ? fmtMi(spv) : "R$ 0") + "</span>"
              + "</button>";
            kl.querySelector("button").onclick = function () {
              if (window.v6JumpToP) window.v6JumpToP((sub.progresso.p0 + sub.progresso.p1) * 0.5, sub);
            };
            kids.appendChild(kl);
          });
          li.appendChild(kids);
          host.appendChild(li);
        });
        if (window.__trEl) window.__trEl(host);
      }

      // Mapa Offline SP (SVG equirretangular) + Escritorio CSS/SVG no Modo Lateral
      var mapZoom = 1, mapPanX = 0, mapPanY = 0;
      function projSp(lat, lon) {
        var k = 120, lat0 = -22.5, lon0 = -47.4;
        var x = 210 + (lon - lon0) * Math.cos(lat0 * Math.PI / 180) * k * 1.15;
        var y = 140 + (lat0 - lat) * k * 1.15;
        return [x, y];
      }
      function renderSpMapSvg(P) {
        var nos = (SCHED.logistica && SCHED.logistica.nos) || [];
        var rotas = (SCHED.logistica && SCHED.logistica.rotas) || [];
        var noMap = {}; nos.forEach(function (n) { noMap[n.id] = n; });
        var pathsHtml = "", nodesHtml = "", trucksHtml = "";
        rotas.forEach(function (rt) {
          var a = noMap[rt.de], b = noMap[rt.para];
          if (!a || !b) return;
          var pA = projSp(a.lat, a.lon), pB = projSp(b.lat, b.lon);
          var cx = (pA[0] + pB[0]) * 0.5 - 18, cy = (pA[1] + pB[1]) * 0.5 - 12;
          var d = "M " + pA[0].toFixed(1) + " " + pA[1].toFixed(1) + " Q " + cx.toFixed(1) + " " + cy.toFixed(1) + " " + pB[0].toFixed(1) + " " + pB[1].toFixed(1);
          pathsHtml += "<path d='" + d + "' fill='none' stroke='#d97706' stroke-width='6' stroke-linecap='round' opacity='0.35'/>"
            + "<path d='" + d + "' fill='none' stroke='#facc15' stroke-width='2.6' stroke-dasharray='6 3'/>";
          var uT = clamp((P - 0.12) / 0.38, 0, 1);
          var tx = (1 - uT) * (1 - uT) * pA[0] + 2 * (1 - uT) * uT * cx + uT * uT * pB[0];
          var ty = (1 - uT) * (1 - uT) * pA[1] + 2 * (1 - uT) * uT * cy + uT * uT * pB[1];
          trucksHtml += "<g transform='translate(" + tx.toFixed(1) + "," + ty.toFixed(1) + ")'><rect x='-9' y='-6' width='18' height='12' rx='3' fill='#0284c7' stroke='#fff' stroke-width='1.5'/><path d='M-5 -1h6v4h-6zm6 1h3l1 2v1h-4z' fill='#fff'/></g>";
        });
        nos.forEach(function (n) {
          if (n.id === "SCA-U") return;
          var xy = projSp(n.lat, n.lon);
          var isDest = n.id === "SCA";
          nodesHtml += "<g class='sp-pin' data-nid='" + ctx.esc(n.id) + "'>"
            + "<circle cx='" + xy[0].toFixed(1) + "' cy='" + xy[1].toFixed(1) + "' r='" + (isDest ? 8 : 5.5) + "' fill='" + (isDest ? "#dc2626" : "#184980") + "' stroke='#fff' stroke-width='2'/>"
            + "<text x='" + (xy[0] + 9).toFixed(1) + "' y='" + (xy[1] + 3).toFixed(1) + "' font-size='10.5' font-weight='700' fill='#0f172a'>" + ctx.esc(n.nome.split(" - ")[0]) + "</text>"
            + "</g>";
        });
        var vbW = 420 / mapZoom, vbH = 310 / mapZoom;
        var vbX = clamp(210 - vbW * 0.5 + mapPanX, -40, 420), vbY = clamp(155 - vbH * 0.5 + mapPanY, -40, 310);
        // Contorno esquematico offline de SP no viewport (sem tiles externos)
        var spOutline = "M 30 95 L 140 35 L 285 45 L 395 140 L 385 245 L 295 280 L 185 275 L 95 235 Z";
        return "<svg class='sp-map-svg' viewBox='" + vbX.toFixed(1) + " " + vbY.toFixed(1) + " " + vbW.toFixed(1) + " " + vbH.toFixed(1) + "' aria-label='Mapa logístico offline de São Paulo'>"
          + "<rect x='-100' y='-100' width='700' height='550' fill='#dbeafe'/>"
          + "<path d='" + spOutline + "' fill='#f8fafc' stroke='#94a3b8' stroke-width='2'/>"
          + pathsHtml + nodesHtml + trucksHtml
          + "</svg>";
      }

      var curSidebarMode = ""; // "" | "mapa" | "escritorio"
      var lastRenderedP = 8;
      function buildModeHtml(mode, P) {
        if (mode === "mapa") {
          var cards = (SCHED.logistica.nos || []).filter(function (n) { return n.id !== "SCA-U"; }).map(function (n) {
            return "<div class='mp-card'><b>" + ctx.esc(n.nome) + "</b> <span>(" + ctx.esc(n.ref || (n.real ? "real" : "hip.")) + ")</span><div>" + ctx.esc(n.papel) + "</div></div>";
          }).join("");
          var _uIco = window.uiIco || function () { return ""; };
          var _uBtn2 = window.uiBtnHtml || function (n, l) { return "<span class='ui-lbl'>" + l + "</span>"; };
          return "<div class='mode-head'><strong class='has-ico'>" + _uBtn2("map", "Origens SP → São Carlos (EESC-USP)") + "</strong>"
            + "<div class='mode-acts'><button type='button' id='mp-zin' aria-label='Aumentar zoom'>" + _uIco("plus") + "</button><button type='button' id='mp-zout' aria-label='Reduzir zoom'>" + _uIco("minus") + "</button><button type='button' id='mp-min'><span class='ui-lbl'>Minimizar</span></button></div></div>"
            + "<div class='mp-canvas'>" + renderSpMapSvg(P) + "<div class='mp-stamp" + (P >= 0.1 ? " has-ico" : "") + "'>" + (P >= 0.1 ? _uBtn2("check", "PEDIDOS LIBERADOS · EM ROTA") : "<span class='ui-lbl'>AGUARDANDO PEDIDO</span>") + "</div></div>"
            + "<div class='mp-note'><b>Aviso:</b> Origens e distâncias rodoviárias estimadas (ref. hipotética). Frete e logística <b>fora do Escopo 3</b> (R$ 3.056.056). Mapa 100% offline.</div>"
            + "<div class='mp-list'>" + cards + "</div>";
        }
        if (mode === "escritorio") {
          var feSubs = subList.filter(function (s) { return s.fase === -1; });
          var doneCount = feSubs.filter(function (s) { return P >= s.progresso.p1; }).length;
          var _uBtn3 = window.uiBtnHtml || function (n, l) { return "<span class='ui-lbl'>" + l + "</span>"; };
          return "<div class='mode-head'><strong class='has-ico'>" + _uBtn3("building-2", "Escritório de Engenharia (Fase −1)") + "</strong>"
            + "<div class='mode-acts'><button type='button' id='of-cam'>Ver 3D</button><button type='button' id='of-min'>Minimizar</button></div></div>"
            + "<div class='of-scene'>"
            + "  <div class='of-avatar'><span class='of-hat'></span><span class='of-vest'></span></div>"
            + "  <div class='of-desk'><div class='of-screen'>AcadFrame P-Δ + BIM IFC4 · Clash 0/4</div></div>"
            + "  <div class='of-bars'>"
            + "    <div><span>Engenharia: <b>16 semanas</b> (−16 → 0)</span><i class='b-eng' style='width:100%'></i></div>"
            + "    <div><span>Campo (obra): <b>14 semanas</b> (0 → 14)</span><i class='b-fld' style='width:87.5%'></i></div>"
            + "  </div>"
            + "</div>"
            + "<div class='mp-note'><b>Projeto: contrato à parte (R$ 0 no Escopo 3).</b> Etapas concluídas: " + doneCount + " / " + feSubs.length + ".</div>"
            + "<ul class='of-list'>" + feSubs.map(function (s) {
              var on = P >= s.progresso.p1 ? "ok" : (P >= s.progresso.p0 ? "cur" : "");
              return "<li class='" + on + "' data-sub='" + s.id + "'><b>" + ctx.esc(s.id) + "</b> · " + ctx.esc(s.nome) + " <em>" + s.tempo.sem_ini + " a " + s.tempo.sem_fim + " sem.</em></li>";
            }).join("") + "</ul>";
        }
        return "";
      }

      function wireModeHost(hostEl, isSheet) {
        if (hostEl.querySelector("#mp-min")) hostEl.querySelector("#mp-min").onclick = closeSidebarMode;
        if (hostEl.querySelector("#of-min")) hostEl.querySelector("#of-min").onclick = closeSidebarMode;
        if (hostEl.querySelector("#mp-zin")) hostEl.querySelector("#mp-zin").onclick = function () { mapZoom = Math.min(3.5, mapZoom * 1.25); renderModeUI(); };
        if (hostEl.querySelector("#mp-zout")) hostEl.querySelector("#mp-zout").onclick = function () { mapZoom = Math.max(0.8, mapZoom * 0.8); renderModeUI(); };
        if (hostEl.querySelector("#of-cam")) hostEl.querySelector("#of-cam").onclick = function () { if (ctx.vista) ctx.vista("m4d-eng"); if (isSheet) closeSidebarMode(); };
        if (window.__trEl) window.__trEl(hostEl);
      }

      function renderModeUI() {
        var esq = ctx.el("esq"), host = ctx.el("esq-modo-host");
        if (!curSidebarMode) {
          if (esq) esq.classList.remove("modo-mapa", "modo-escritorio");
          if (host) { host.hidden = true; host.innerHTML = ""; }
          if (ctx.el("sheet-mapa")) { ctx.el("sheet-mapa").hidden = true; ctx.el("sheet-mapa").innerHTML = ""; }
          if (ctx.el("sheet-escritorio")) { ctx.el("sheet-escritorio").hidden = true; ctx.el("sheet-escritorio").innerHTML = ""; }
          return;
        }
        var html = buildModeHtml(curSidebarMode, lastRenderedP);
        if (ctx.isMobile()) {
          var sid = curSidebarMode === "mapa" ? "sheet-mapa" : "sheet-escritorio";
          var sh = ctx.el(sid);
          if (sh) { sh.innerHTML = html; sh.hidden = false; wireModeHost(sh, true); }
        } else {
          if (esq) {
            esq.classList.toggle("modo-mapa", curSidebarMode === "mapa");
            esq.classList.toggle("modo-escritorio", curSidebarMode === "escritorio");
          }
          if (host) { host.innerHTML = html; host.hidden = false; wireModeHost(host, false); }
          if (window.abaSidebar) window.abaSidebar("cron", true);
          if (window.setGaveta) window.setGaveta(false);
        }
        if (window.__v6Resize) window.__v6Resize();
      }

      function openSidebarMode(mode) {
        curSidebarMode = mode;
        renderModeUI();
      }
      function closeSidebarMode() {
        curSidebarMode = "";
        renderModeUI();
      }

      // ---------- 6. HUD Hidraulico & Checklist da Fase 8 ----------
      var rainIntensityMmH = 178;
      var checkedGoteiras = 0;
      function updateHydraulicHud(P, sub) {
        var hud = ctx.el("v6-hydro-hud");
        if (!hud) return;
        var show = P >= 8.0 && P < 9.0 && ctx.isModo4D();
        hud.hidden = !show;
        if (!show) return;
        var aProj = 8.06, hDes = 0.80, bLen = 60.0;
        var area = (aProj + hDes * 0.5) * bLen; // 507.6 m2
        var qCalha = (rainIntensityMmH * area) / 60;
        var qTot = qCalha * 2;
        var qCrit = qCalha / 8; // 7.5 m trecho critico
        var ratio = clamp(rainIntensityMmH / 178, 0.2, 1.8);
        var lamina = 26.3 * Math.pow(ratio, 0.6);
        var nDone = P < 8.67 ? 0 : (P < 8.87 ? Math.min(6, Math.floor(((P - 8.67) / 0.20) * 6)) : 6);
        checkedGoteiras = nDone;
        if (ctx.el("vh-intensity-val")) ctx.el("vh-intensity-val").textContent = rainIntensityMmH + " mm/h";
        if (ctx.el("vh-qcalha")) ctx.el("vh-qcalha").textContent = ctx.pt(qCalha, 1) + " L/min (" + ctx.pt(qTot, 1) + " total · 10 prumadas DN150: " + ctx.pt(qCrit, 1) + "–" + ctx.pt(qCrit * 2, 1) + " L/min)";
        if (ctx.el("vh-lamina")) ctx.el("vh-lamina").textContent = ctx.pt(lamina, 1) + " mm (aba 160 mm) · Cap. DN150 não calculada (ver ábaco NBR 10844)";
        if (ctx.el("vh-check-status")) ctx.el("vh-check-status").textContent = "Checklist goteiras: " + nDone + "/6 pontos verificados (0 vazamentos)";
        if (window.__trEl) window.__trEl(hud);
      }
      if (ctx.el("vh-intensity")) {
        ctx.el("vh-intensity").oninput = function () {
          rainIntensityMmH = Number(this.value || 178);
          updateHydraulicHud(lastRenderedP, findSubAt(lastRenderedP));
          if (SfxEngine.enabled) SfxEngine.updateRain(lastRenderedP >= 8.17 && lastRenderedP < 8.87, rainIntensityMmH);
        };
      }

      // ---------- 7. Funcao Pura de Aplicacao de Progresso P em [-1, 10] ----------
      var _lastActiveSub = null;
      var _lastPhaseForRain = -1;
      var _animTimeSec = 0;
      var _wkTime = 0, _ambTokens = 0, _lastScrubTs = -1e9, _scrubHold = false, _lastInteractTs = -1e9, _voxAcc = 0;
      document.addEventListener("pointerdown", function (ev) {
        if (ev.target && ev.target.id === "sl-4d") { _scrubHold = true; _lastScrubTs = performance.now(); SfxEngine.setScrubMute(true); }
      }, { capture: true, passive: true });
      ["pointerup", "pointercancel"].forEach(function (n) {
        document.addEventListener(n, function () {
          if (_scrubHold) {
            _scrubHold = false; _lastScrubTs = performance.now();
            setTimeout(function () { if (!_scrubHold && (performance.now() - _lastScrubTs) >= 880) SfxEngine.setScrubMute(false); }, 920);
          }
        }, { capture: true, passive: true });
      });
      var _bipQueue = [], _bipBusyUntil = 0, _gravelAt = 0;
      var _prevMixIdx = -1, _prevMunckX = -1e9, _prevCraneKey = "", _prevArrived = {};
      var AUTOMACAO = !!navigator.webdriver && !(ctx.forceAmbient && ctx.forceAmbient());
      var AUTO_SOM = !(ctx.isEmbed && ctx.isEmbed()) && !(ctx.autoSomOff && ctx.autoSomOff()) && !AUTOMACAO;
      try { SfxEngine.userMuted = localStorage.getItem("p49_sfx") === "0"; } catch (e) {}
      var _tv = new THREE.Vector3(), _rv = new THREE.Vector3();

      function rnd(a, b) { return a + Math.random() * (b - a); }
      function listenerPos() { return ctx.getCameraPos ? ctx.getCameraPos() : ctx.getCam().position; }
      function distScale() { var k = ctx.getAudioK ? ctx.getAudioK() : 1; return 1 / Math.max(1, k); }
      function sfxDistGain(dM) { return Math.max(0.04, 1 / (1 + (dM / 14) * (dM / 14))); }
      function panOf(p) {
        var cam = ctx.getCam();
        if (!cam || !cam.matrixWorld) return 0;
        _rv.setFromMatrixColumn(cam.matrixWorld, 0);
        return clamp(_tv.copy(p).sub(cam.position).normalize().dot(_rv) * 0.8, -0.8, 0.8);
      }
      function _narrando() { return !!(ctx.isNarrating && ctx.isNarrating()); }
      function _tocando() { return !!(ctx.isPlay4D && ctx.isPlay4D()); }
      function _dynAlive() {
        if (AUTOMACAO || document.hidden) return false;
        if (_tocando() || (ctx.isWalkActive && ctx.isWalkActive())) return true;
        return (performance.now() - _lastInteractTs) < (SfxEngine.enabled ? 45000 : 20000);
      }

      var TASK_CFG = {
        martelo:       { sfx: "martelo_aco",      lead: 0.27, gap: 0.42, burst: [3, 5], rest: [1.6, 3.2], spark: 6,  kg: 300 },
        chave:         { sfx: "chave_pneumatica", lead: 0.24, gap: 0,    burst: [1, 1], rest: [2.4, 4.0], spark: 14, kg: 200 },
        tocha:         { sfx: "solda_arco",       lead: 0,    gap: 0,    burst: [1, 1], rest: [3.0, 5.0], spark: 0,  kg: 120, arc: [0.8, 1.6] },
        parafusadeira: { sfx: "furadeira_telha",  lead: 0.20, gap: 0,    burst: [1, 1], rest: [1.6, 2.6], spark: 4,  kg: 150 },
        martelete:     { sfx: "martelete",        lead: 0,    gap: 0,    burst: [1, 1], rest: [2.2, 3.5], spark: 0,  kg: 500 }
      };

      function voxGainDist(d) {
        if (d <= 6) return 1;
        if (d <= 18) return 1 - 0.58 * smoothstep((d - 6) / 12);
        if (d <= 38) { var q = 1 - smoothstep((d - 18) / 20); return 0.03 + 0.39 * q * q; }
        if (d <= 46) return 0.03 * (1 - smoothstep((d - 38) / 8));
        return 0;
      }
      var _voxPts = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      function headOf(obj, out) { return obj.getWorldPosition(out).setZ(out.z + 1450 * WK_SCALE); }
      function voxGroup(P) {
        var pts = [], lp = listenerPos(), i;
        if (P < 0.15) { for (i = 0; i < 3; i++) pts.push(headOf(officePeople[i].grp, _voxPts[i])); return pts; }
        if (!workersV6Group.visible) return pts;
        var ord = whiteWorkers.slice().sort(function (a, b) { return a.grp.position.distanceToSquared(lp) - b.grp.position.distanceToSquared(lp); });
        var k = 0;
        if (blueInspectorGroup.visible) pts.push(headOf(blueInspectorGroup, _voxPts[k++]));
        for (i = 0; i < ord.length && k < 3; i++) pts.push(headOf(ord[i].grp, _voxPts[k++]));
        return pts;
      }

      var Vox = {
        chains: [], nextAt: 0, turn: 0, phrases: 0,
        VOG: { a: [730, 1090, 2440], e: [530, 1840, 2480], i: [270, 2290, 3010], o: [570, 840, 2410], u: [300, 870, 2240], E: [610, 1900, 2500], O: [590, 920, 2400] },
        KEYS: ["a", "e", "i", "o", "u", "E", "O"],
        TIMBRES: [{ f0: 112, k: 0.94, syl: [0.14, 0.19] }, { f0: 148, k: 1.00, syl: [0.12, 0.17] }, { f0: 205, k: 1.10, syl: [0.11, 0.15] }],

        ensure: function () {
          var S = SfxEngine, ac = S.ctx; if (!ac || this.chains.length) return;
          var n = isMob ? 2 : 3;
          for (var i = 0; i < n; i++) {
            var tb = this.TIMBRES[i];
            var osc = ac.createOscillator(); osc.type = "sawtooth"; osc.frequency.value = tb.f0;
            var pre = ac.createBiquadFilter(); pre.type = "lowpass"; pre.frequency.value = 3200;
            var vca = ac.createGain(); vca.gain.value = 0.0001;
            var sum = ac.createGain(), bps = [];
            [[9, 1.0], [11, 0.63], [13, 0.28]].forEach(function (q) {
              var b = ac.createBiquadFilter(); b.type = "bandpass"; b.Q.value = q[0]; b.frequency.value = 500;
              var g = ac.createGain(); g.gain.value = q[1];
              vca.connect(b); b.connect(g); g.connect(sum); bps.push(b);
            });
            var air = ac.createBiquadFilter(); air.type = "lowpass"; air.frequency.value = 6500;
            var dist = ac.createGain(); dist.gain.value = 0;
            var pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
            osc.connect(pre); pre.connect(vca); sum.connect(air); air.connect(dist);
            if (pan) { dist.connect(pan); pan.connect(S.voxGain); } else dist.connect(S.voxGain);
            osc.start();
            this.chains.push({ osc: osc, vca: vca, bps: bps, air: air, dist: dist, pan: pan, tb: tb, busyUntil: 0 });
          }
        },

        consoante: function (ch, t) {
          var ac = SfxEngine.ctx, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
          var d = 0.015 + Math.random() * 0.012, t0 = Math.max(ac.currentTime, t - d);
          s.buffer = SfxEngine.noiseBuf; f.type = "bandpass"; f.frequency.value = 1800 + Math.random() * 3400; f.Q.value = 1.4;
          g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(0.09, t0 + d * 0.6); g.gain.linearRampToValueAtTime(0.0001, t + 0.006);
          s.connect(f); f.connect(g); g.connect(ch.dist);
          s.start(t0, Math.random()); s.stop(t + 0.02);
        },

        phrase: function (ch, t0, kind) {
          var tb = ch.tb, riso = kind === "riso";
          var n = riso ? 3 + ((Math.random() * 2) | 0) : 3 + ((Math.random() * 6) | 0);
          var t = t0, f0 = tb.f0 * (0.94 + Math.random() * 0.14);
          for (var s = 0; s < n; s++) {
            var u = n > 1 ? s / (n - 1) : 1, last = s === n - 1;
            var dur = riso ? 0.09 : tb.syl[0] + Math.random() * (tb.syl[1] - tb.syl[0]);
            if (last && !riso) dur *= 1.35;
            var vg = riso ? this.VOG.a : this.VOG[this.KEYS[(Math.random() * this.KEYS.length) | 0]];
            var fc = f0 * (1.12 - 0.20 * u) * (0.94 + Math.random() * 0.12), fe = fc;
            if (last) fe = fc * (kind === "pergunta" ? 1.26 : 0.82);
            if (riso) { fc = f0 * (1.45 - 0.11 * s); fe = fc * 0.93; }
            fc = clamp(fc, 105, 230); fe = clamp(fe, 105, 230);
            ch.osc.frequency.setValueAtTime(fc, t);
            ch.osc.frequency.linearRampToValueAtTime(fe, t + dur);
            for (var b = 0; b < 3; b++) ch.bps[b].frequency.setTargetAtTime(vg[b] * tb.k, t, 0.018);
            var pk = 0.22 * (0.8 + Math.random() * 0.4) * (s === 0 ? 1.15 : 1);
            ch.vca.gain.setValueAtTime(0.0001, t);
            ch.vca.gain.linearRampToValueAtTime(pk, t + 0.012);
            ch.vca.gain.setValueAtTime(pk * 0.85, t + dur - 0.03);
            ch.vca.gain.linearRampToValueAtTime(0.0001, t + dur);
            if (!riso && Math.random() < 0.6) this.consoante(ch, t);
            t += dur + (riso ? 0.05 : (Math.random() < 0.18 ? 0.07 : 0.012));
          }
          ch.busyUntil = t; this.phrases++;
          return t;
        },

        tick: function (pts, lp, alive) {
          var S = SfxEngine, ac = S.ctx;
          if (!S.enabled || !ac) return;
          this.ensure();
          var now = ac.currentTime, aud = false, narr = _narrando();
          for (var i = 0; i < this.chains.length; i++) {
            var ch = this.chains[i], p = pts && pts.length ? pts[i % pts.length] : null, g = 0, d = 99;
            if (p && alive) { d = p.distanceTo(lp) / 1000 * distScale(); g = voxGainDist(d); }
            ch.dist.gain.setTargetAtTime(g * 0.9, now, 0.12);
            ch.air.frequency.setTargetAtTime(clamp(6500 - 130 * d, 1400, 6500), now, 0.2);
            if (ch.pan && p) ch.pan.pan.setTargetAtTime(panOf(p), now, 0.1);
            ch.aud = g > 0.004; if (ch.aud) aud = true;
          }
          if (!aud || now < this.nextAt) return;
          var c2 = this.chains[this.turn % this.chains.length];
          if (!c2.aud) { this.turn++; return; }
          if (now < c2.busyUntil) return;
          var r = Math.random(), kind = r < 0.06 ? "riso" : (r < 0.42 ? "pergunta" : "fala");
          var tEnd = this.phrase(c2, now + 0.06, kind);
          var gap = (Math.random() < 0.7 ? 0.18 + Math.random() * 0.27 : 0.6 + Math.random() * 1.4) * (narr ? 2.2 : 1);
          if (Math.random() < 0.7) this.turn += 1 + ((Math.random() * (this.chains.length - 1)) | 0);
          this.nextAt = tEnd + gap;
        },

        silence: function () {
          var ac = SfxEngine.ctx; if (!ac) return;
          this.chains.forEach(function (ch) {
            ch.vca.gain.cancelScheduledValues(ac.currentTime); ch.vca.gain.setValueAtTime(0.0001, ac.currentTime);
            ch.dist.gain.setTargetAtTime(0, ac.currentTime, 0.05);
          });
          this.nextAt = 0;
        }
      };
      SfxEngine._onStop = function () { Vox.silence(); };

      function toolTip(wk) { return wk.hand.localToWorld(_tv.set(300, 0, 0)).clone(); }

      function fireWorkerEvent(wk, lp) {
        var c = TASK_CFG[wk.pose.task];
        if (wk.strikesLeft <= 0) wk.strikesLeft = c.burst[0] + Math.floor(Math.random() * (c.burst[1] - c.burst[0] + 1));
        wk.strikesLeft--;
        wk.strikeT0 = _wkTime;
        var tip = toolTip(wk), dM = tip.distanceTo(lp) / 1000 * distScale();
        var arcDur = c.arc ? rnd(c.arc[0], c.arc[1]) : 0;
        if (arcDur) wk.arcUntil = _wkTime + arcDur;
        if (c.spark) wk.sparkAt = { t: _wkTime + c.lead, n: c.spark };
        if (SfxEngine.enabled && dM < 60) {
          SfxEngine.play(c.sfx, { bus: "amb", when: c.lead, massaKg: c.kg, distGain: sfxDistGain(dM), pan: panOf(tip),
                                  src: "w" + wk.idx, dur: arcDur, ringHz: wk.pose.ringHz });
        }
        wk.nextEvt = _wkTime + (wk.strikesLeft > 0 ? c.gap : rnd(c.rest[0], c.rest[1]) + arcDur);
      }

      function tickWorkers(dt) {
        _wkTime += dt;
        var i, wk, alive = _dynAlive(), scrubHold = (performance.now() - _lastScrubTs) < 900;
        var rate = (isMob ? 2.0 : 3.2) * (_narrando() ? 0.5 : 1) * (_tocando() ? 1 : 0.35);
        _ambTokens = Math.min(3, _ambTokens + dt * rate);
        var lp = listenerPos();
        if (officeGroup.visible) for (i = 0; i < officePeople.length; i++) animateWorker(officePeople[i], _wkTime);
        if (!workersV6Group.visible) return;
        for (i = 0; i < whiteWorkers.length; i++) {
          wk = whiteWorkers[i];
          animateWorker(wk, _wkTime);
          var ps = wk.pose;
          if (!ps || !TASK_CFG[ps.task] || !alive) continue;
          if (wk.sparkAt && _wkTime >= wk.sparkAt.t) {
            var tp = toolTip(wk); spawnDustBurst(tp.x, tp.y, tp.z, "faiscas_torque", wk.sparkAt.n * 10); wk.sparkAt = null;
          }
          if (_wkTime < wk.arcUntil && Math.floor(_wkTime / 0.12) !== Math.floor((_wkTime - dt) / 0.12)) {
            var ta = toolTip(wk); spawnDustBurst(ta.x, ta.y, ta.z, "faiscas_torque", 40);
          }
          if (_wkTime < wk.nextEvt) continue;
          if (scrubHold || _ambTokens < 1) { wk.nextEvt = _wkTime + 0.15; continue; }
          _ambTokens -= 1;
          fireWorkerEvent(wk, lp);
        }
        updateLanyards();
      }

      function queueBip(x, y, n) { if (_bipQueue.length < 2) _bipQueue.push({ x: x, y: y, n: n }); }

      function tickSiteAmbience() {
        var S = SfxEngine; if (!S.ctx) return;
        var on = S.enabled && _dynAlive() && (performance.now() - _lastScrubTs) >= 900;
        var lp = listenerPos();
        function lvl(o, base) { return base * sfxDistGain(Math.hypot(lp.x - o.x, lp.y - o.y, lp.z) / 1000 * distScale()); }
        S.setLoop("betoneira", on && mixerGroup.visible, lvl(mixerGroup.position, 0.34));
        S.setLoop("perfuratriz", on && augerGroup.visible, lvl(augerGroup.position, 0.30));
        S.setLoop("diesel_idle", on && (mobCraneGroup.visible || munckGroup.visible), lvl(mobCraneGroup.visible ? mobCraneGroup.position : munckGroup.position, 0.10));
        var now = performance.now();
        if (on && augerGroup.visible && now >= _gravelAt) {
          _gravelAt = now + rnd(350, 800);
          S.play("cascalho", { bus: "amb", massaKg: 300, distGain: lvl(augerGroup.position, 1), src: "trado" });
        }
        if (!on) { _bipQueue.length = 0; return; }
        if (_bipQueue.length && now >= _bipBusyUntil) {
          var b = _bipQueue.shift();
          _tv.set(b.x, b.y, 1200);
          S.play("re_bip", { bus: "amb", n: b.n, massaKg: 400, distGain: lvl(b, 1), pan: panOf(_tv), src: "re", bypassThrottle: true });
          _bipBusyUntil = now + b.n * 680 + 500;
        }
      }

      function updatePieceTransform(rec, u) {
        var g = rec.g, k0 = rec.p.k0, k1 = k0 + rec.p.kLen;
        var arr = g.malha.geometry.getAttribute("position").array, orig = g.posOrig;
        var by = rec.bayY !== undefined ? rec.bayY : -16500;
        var bx = rec.bayX !== undefined ? rec.bayX : rec.cx;
        var bz = 600;
        var dx = 0, dy = 0, dz = 0;
        var zSafe = Math.max(13800, rec.z1 + 1800);
        if (rec.p.g === 10 || rec.p.g === 11) zSafe = 9400; // vigas/trilhos abaixo da trelica

        if (u < 0.25) {
          var t1 = easeOutCubic(u / 0.25);
          dx = (bx - rec.cx);
          dy = (by - rec.cy);
          dz = lerp(bz - rec.cz, zSafe - rec.cz, t1);
        } else if (u < 0.65) {
          var t2 = smoothstep((u - 0.25) / 0.40);
          // Arco em curva suave em volta do pivo do guindaste
          var pivX = (rec.sub && rec.sub.params && rec.sub.params.guindaste) ? rec.sub.params.guindaste[0] : rec.cx;
          var pivY = (rec.sub && rec.sub.params && rec.sub.params.guindaste) ? rec.sub.params.guindaste[1] : 8310;
          var ang0 = Math.atan2(by - pivY, bx - pivX);
          var ang1 = Math.atan2(rec.cy - pivY, rec.cx - pivX);
          var r0 = Math.hypot(bx - pivX, by - pivY);
          var r1 = Math.hypot(rec.cx - pivX, rec.cy - pivY);
          var ang = lerp(ang0, ang1, t2), rr = lerp(r0, r1, t2);
          dx = (pivX + Math.cos(ang) * rr) - rec.cx;
          dy = (pivY + Math.sin(ang) * rr) - rec.cy;
          dz = zSafe - rec.cz;
        } else if (u < 0.92) {
          var t3 = smoothstep((u - 0.65) / 0.27);
          dz = lerp(zSafe - rec.cz, 300, t3);
        } else {
          var t4 = clamp((u - 0.92) / 0.08, 0, 1);
          dz = lerp(300, 0, t4 * t4);
        }

        // Pequeno tombamento apenas para pilares engastados na fase inicial de verticalizacao
        var rotY = 0;
        if (rec.p.g === 0 && u < 0.32) {
          rotY = (1 - smoothstep(u / 0.32)) * (Math.PI * 0.48);
        }
        var cy = rec.cy, cx = rec.cx, zBase = rec.z0;
        if (rotY !== 0) {
          var cR = Math.cos(rotY), sR = Math.sin(rotY);
          for (var k = k0; k < k1; k += 3) {
            var lx = orig[k] - cx, ly = orig[k + 1] - cy, lz = orig[k + 2] - zBase;
            arr[k] = cx + lx * cR + lz * sR + dx;
            arr[k + 1] = cy + ly + dy;
            arr[k + 2] = zBase - lx * sR + lz * cR + dz;
          }
        } else {
          for (var k2 = k0; k2 < k1; k2 += 3) {
            arr[k2] = orig[k2] + dx;
            arr[k2 + 1] = orig[k2 + 1] + dy;
            arr[k2 + 2] = orig[k2 + 2] + dz;
          }
        }
      }

      function applyProgress(P, opts) {
        opts = opts || {};
        var isScrub = !!opts.isScrub;
        if (isScrub) _lastScrubTs = performance.now();
        var prevP = lastRenderedP;
        var dtFwd = P - prevP;
        var forwardPlay = !isScrub && dtFwd > 0 && dtFwd < 0.55;
        P = clamp(Number(P), -1, 10);
        lastRenderedP = P;
        _animTimeSec += 0.016;

        var restored = !ctx.isModo4D();
        v6Root.visible = !restored;

        // Restauracao completa fora do modo 4D
        if (restored) {
          grupos.forEach(function (g) {
            g.malha.geometry.getAttribute("position").array.set(g.posOrig);
            g.malha.geometry.getAttribute("position").needsUpdate = true;
            g.arestas.visible = g.visivel && ctx.el("arestas") && ctx.el("arestas").checked;
            g.malha.geometry.setAttribute("color", new THREE.BufferAttribute(ctx.getModo() === "u" ? g.cu : g.cg, 3));
            g.malha.geometry.getAttribute("color").needsUpdate = true;
          });
          if (ctx.envCalhasGroup) ctx.envCalhasGroup.children.forEach(function (m) { m.visible = true; });
          if (ctx.envTelhasGroup) ctx.envTelhasGroup.children.forEach(function (m) { m.visible = true; });
          if (ctx.envCantGroup) ctx.envCantGroup.visible = true;
          if (ctx.envParafGroup) ctx.envParafGroup.visible = true;
          if (ctx.craneGroup) ctx.craneGroup.position.set(11250, 0, 0);
          SfxEngine.stopRain();
          SfxEngine.stopLoops();
          Vox.silence();
          rainGroup.visible = false;
          waterFlowGroup.visible = false;
          augerGroup.visible = false;
          lifelinesGroup.visible = false;
          safetyNetGroup.visible = false;
          scaffoldGroup.visible = false;
          crawlBoardsGroup.visible = false;
          conesGroup.visible = false;
          if (ctx.el("v6-hydro-hud")) ctx.el("v6-hydro-hud").hidden = true;
          if (ctx.el("v6-maint-badge")) ctx.el("v6-maint-badge").hidden = true;
          if (ctx.renderer) ctx.renderer.setClearColor(0xf3f4f6);
          var bFull = computeBudgetAt(8);
          renderBudgetHud(bFull, null, null);
          return bFull;
        }

        var activeSub = findSubAt(P);
        var activePhaseIdx = P < 0 ? -1 : (P >= 9 ? 9 : Math.floor(P));

        // 1) Atualiza todas as 1.369 pecas em funcao pura de P
        var craneTargetPos = null;
        var visibleCount = 0;
        var seatedSubsImpact = [];

        grupos.forEach(function (g) {
          var posAttr = g.malha.geometry.getAttribute("position"), arr = posAttr.array, orig = g.posOrig;
          var cArr = g.c4d, cOrig = g.cg;
          var grpAllSeated = true;

          g.pecas.forEach(function (p) {
            var rec = pieceMetaById[p.id];
            var k0 = p.k0, k1 = k0 + p.kLen;
            var curSub = rec ? rec.sub : null;
            var p0 = rec ? rec.p0 : 0, p1 = rec ? rec.p1 : 1;
            var st;
            if (P >= p1 - 1e-6) {
              st = 2; // montada na posicao final
              visibleCount++;
              for (var k = k0; k < k1; k++) arr[k] = orig[k];
              // Impacto no instante do pouso (somente em reproducao para frente!)
              if (forwardPlay && rec && rec.lastState < 2 && prevP < p1 - 1e-6) {
                seatedSubsImpact.push(rec);
              }
            } else if (P <= p0 + 1e-6) {
              st = 0; // oculta (feixe no patio ou ainda nao fabricada)
              grpAllSeated = false;
              for (var kOff = k0; kOff < k1; kOff += 3) {
                arr[kOff] = orig[k0]; arr[kOff + 1] = orig[k0 + 1]; arr[kOff + 2] = -99999;
              }
            } else {
              st = 1; // em movimento (icamento guindaste)
              grpAllSeated = false;
              var u = clamp((P - p0) / Math.max(0.0001, p1 - p0), 0, 1);
              if (rec) updatePieceTransform(rec, u);
              craneTargetPos = craneTargetPos || [rec.cx, rec.cy, rec.z1 + 1200];
            }
            if (rec) rec.lastState = st;

            if (ctx.getModo() === "grupo") {
              var isCur = (curSub && activeSub && curSub.id === activeSub.id);
              for (var c = k0; c < k1; c += 3) {
                if (isCur) {
                  cArr[c] = Math.min(1, cOrig[c] * 1.22 + 0.08);
                  cArr[c + 1] = Math.min(1, cOrig[c + 1] * 1.22 + 0.08);
                  cArr[c + 2] = Math.min(1, cOrig[c + 2] * 1.22 + 0.08);
                } else {
                  cArr[c] = cOrig[c] * 0.48 + 0.34;
                  cArr[c + 1] = cOrig[c + 1] * 0.48 + 0.34;
                  cArr[c + 2] = cOrig[c + 2] * 0.48 + 0.34;
                }
              }
            }
          });
          posAttr.needsUpdate = true;
          if (ctx.getModo() === "grupo") {
            g.malha.geometry.setAttribute("color", new THREE.BufferAttribute(cArr, 3));
            g.malha.geometry.getAttribute("color").needsUpdate = true;
          }
          g.arestas.visible = g.visivel && ctx.el("arestas") && ctx.el("arestas").checked && grpAllSeated;
        });

        // Disparo de poeira & som nos impactos recem-ocorridos (SOMENTE !isScrub && forwardPlay)
        if (forwardPlay && seatedSubsImpact.length > 0 && seatedSubsImpact.length <= 40) {
          var firstRec = seatedSubsImpact[0];
          spawnDustBurst(firstRec.cx, firstRec.cy, firstRec.z0, firstRec.vfxPreset, firstRec.impactKg);
          SfxEngine.play(firstRec.sfxHit, { massaKg: firstRec.impactKg, lengthM: (firstRec.p.L || 7500) / 1000 });
        }

        // 2) Escritoriozinho 3D (Fase -1) + 3 engenheiros
        officeGroup.visible = P < 0.15;
        if (officeGroup.visible) {
          var oU = clamp(P + 1, 0, 1);
          holoParts.forEach(function (h) { h.mesh.visible = oU >= h.th * 0.72; });
          var clashesResolved = P >= -0.25;
          holoClashes.forEach(function (cMesh) { cMesh.material = clashesResolved ? mClashGreen : mClashRed; });
          if (!_dynAlive()) { for (var ei = 0; ei < officePeople.length; ei++) animateWorker(officePeople[ei], _wkTime); }
        }

        // 3) Patio Numerado P01..P08 + 81 Feixes (visivel P >= 0.08)
        yardGroup.visible = P >= 0.08 && P < 9.95;
        if (yardGroup.visible) {
          var anyPick = false, bipBundleDone = false;
          for (var bi = 0; bi < bundleCoords.length; bi++) {
            var bc = bundleCoords[bi];
            var arrived = P >= (bc.fx.chegada_p || 0);
            var consumed = bc.sub && P >= bc.sub.progresso.p1 - 1e-6;
            var activeB = bc.sub && activeSub && activeSub.id === bc.fx.subetapa;
            if (forwardPlay && arrived && !_prevArrived[bi] && !bipBundleDone) {
              queueBip(bc.x, -5500, 4);
              bipBundleDone = true;
            }
            _prevArrived[bi] = arrived;
            if (!arrived || consumed) {
              instBundles.setMatrixAt(bi, _mZero);
            } else {
              var shrink = (bc.sub && P > bc.sub.progresso.p0) ? clamp(1 - (P - bc.sub.progresso.p0) / Math.max(0.001, bc.sub.progresso.p1 - bc.sub.progresso.p0), 0.15, 1) : 1;
              _bp.set(bc.x, bc.y, bc.z);
              _bs.set(bc.sx, bc.sy, bc.sz * shrink);
              _pm4.compose(_bp, _bq, _bs);
              instBundles.setMatrixAt(bi, _pm4);
              instBundles.setColorAt(bi, _pc.setHex(activeB ? 0xf59e0b : 0x64748b));
              if (activeB) {
                anyPick = true;
                activeBundleSpr.visible = true;
                activeBundleSpr.position.set(bc.x, bc.y, bc.z + 1850);
              }
            }
          }
          if (!anyPick) activeBundleSpr.visible = false;
          instBundles.instanceMatrix.needsUpdate = true;
          if (instBundles.instanceColor) instBundles.instanceColor.needsUpdate = true;
        }

        // 4) Fundacoes temporarias (cavas, formas, chumbadores, betoneira, perfuratriz)
        foundTempGroup.visible = P >= 0.20 && P < 1.02;
        if (foundTempGroup.visible) {
          pitMeshes.forEach(function (pm, idx) {
            pm.pit.visible = P >= 0.20 + (idx / 26) * 0.08;
            pm.form.visible = P >= 0.36 && P < 0.85;
            pm.stems.visible = P >= 0.45 && P < 1.00;
          });
        }
        augerGroup.visible = P >= 0.20 && P < 0.30;
        if (augerGroup.visible && allFoundBlocks.length) {
          var au = clamp((P - 0.20) / 0.10, 0, 0.999);
          var aIdx = Math.min(allFoundBlocks.length - 1, Math.floor(au * allFoundBlocks.length));
          var aBlk = allFoundBlocks[aIdx];
          if (aBlk) {
            augerGroup.position.set(aBlk.cx, aBlk.cy, 0);
            augerGroup.rotation.z = aBlk.cy > 8000 ? -Math.PI * 0.5 : Math.PI * 0.5;
            augerBit.position.z = 700 - 900 * ((au * allFoundBlocks.length) - aIdx);
          }
        }
        var mixerActive = P >= 0.56 && P < 0.83;
        mixerGroup.visible = mixerActive;
        if (mixerActive) {
          var blkList = P < 0.66 ? blockOrderF07 : (P < 0.76 ? blockOrderF08 : blockOrderF09);
          var mP0 = P < 0.66 ? 0.56 : (P < 0.76 ? 0.66 : 0.76);
          var mP1 = P < 0.66 ? 0.66 : (P < 0.76 ? 0.76 : 0.83);
          var mu = clamp((P - mP0) / (mP1 - mP0), 0, 0.999);
          var bIdx = Math.min(blkList.length - 1, Math.floor(mu * blkList.length));
          var blkNow = blkList[bIdx];
          if (blkNow) {
            mixerGroup.position.set(blkNow.cx + 4600, blkNow.cy + (blkNow.cy > 8000 ? 3200 : -3200), 0);
            mixerGroup.rotation.z = blkNow.cy > 8000 ? 0.6 : -0.6;
            mixerPourStream.visible = (mu * blkList.length - bIdx) > 0.15;
            if (forwardPlay && bIdx !== _prevMixIdx) queueBip(mixerGroup.position.x, mixerGroup.position.y, 4);
            _prevMixIdx = bIdx;
          }
        } else {
          _prevMixIdx = -1;
        }

        // 5) Guindaste 30t + Munck + PEMTs + NR-18/NR-35/NR-17/NR-11
        var craneField = P >= 1.0 && P < 7.15;
        mobCraneGroup.visible = craneField;
        craneCable.visible = craneField;
        craneHook.visible = craneField;
        conesGroup.visible = craneField;
        var gPos = (activeSub && activeSub.params && activeSub.params.guindaste) || [11250, 8310];
        if (craneField) {
          mobCraneGroup.position.set(gPos[0], gPos[1], 0);
          conesGroup.position.set(gPos[0], gPos[1], 0);
          var cKey = gPos[0] + ":" + gPos[1];
          if (forwardPlay && _prevCraneKey && cKey !== _prevCraneKey) queueBip(gPos[0], gPos[1], 6);
          _prevCraneKey = cKey;
          var tgt = craneTargetPos || [activeSub._bayX || gPos[0], activeSub._bayY || -16500, 7500];
          var dxC = tgt[0] - gPos[0], dyC = tgt[1] - gPos[1];
          var yawC = Math.atan2(dyC, dxC);
          craneTurret.rotation.z = yawC;
          var distH = Math.max(2500, Math.hypot(dxC, dyC));
          var topZ = clamp(tgt[2] + 3200, 9500, 22000);
          var boomLen = Math.min(31000, Math.hypot(distH, topZ - 2900));
          var pitchB = Math.atan2(topZ - 2900, distH);
          boomPivot.rotation.y = -pitchB;
          boomMesh.scale.set(boomLen, 420, 460);
          boomMesh.position.set(boomLen * 0.5, 0, 0);
          var tipX = gPos[0] + Math.cos(yawC) * distH, tipY = gPos[1] + Math.sin(yawC) * distH;
          var cabH = Math.max(1200, topZ - tgt[2]);
          craneCable.scale.set(22, cabH, 22);
          craneCable.position.set(tipX, tipY, tgt[2] + cabH * 0.5);
          craneHook.position.set(tipX, tipY, tgt[2]);
        } else {
          _prevCraneKey = "";
        }

        // Munck & Lifts & Torre de Andaime & Linhas de Vida & Redes NR-18
        munckGroup.visible = P >= 0.50 && P < 7.0;
        if (munckGroup.visible) {
          var mxP = clamp((activeSub._bayX || 8000), 2000, 56000);
          munckGroup.position.set(mxP, -5500, 0);
          if (forwardPlay && _prevMunckX > -1e8 && Math.abs(mxP - _prevMunckX) > 500) queueBip(mxP, -5500, 5);
          _prevMunckX = mxP;
        } else {
          _prevMunckX = -1e9;
        }
        var lx = (activeSub && activeSub.params && activeSub.params.eixo) ? (activeSub.params.eixo - 1) * 7500 : 7500;
        liftsGroup.visible = (P >= 1.29 && P < 7.95) || (P >= 9.0 && P < 9.8);
        if (liftsGroup.visible) {
          var lz = clamp(craneTargetPos ? craneTargetPos[2] - 1200 : 6200, 2200, 9800);
          liftPlatforms[0].grp.position.set(lx - 1400, 1200, 0);
          liftPlatforms[1].grp.position.set(lx + 1400, 15400, 0);
          liftPlatforms.forEach(function (lf) {
            lf.mast.scale.z = lz; lf.mast.position.z = lz * 0.5;
            lf.cage.position.z = lz;
          });
        }
        lifelinesGroup.visible = P >= 2.0 && P < 8.0;
        ridgeLineGroup.visible = P >= 3.0 && P < 8.0;
        safetyNetGroup.visible = (P >= 4.0 && P < 5.0) || (P >= 7.0 && P < 7.45);
        if (safetyNetGroup.visible) safetyNetMesh.position.x = clamp(lx, 7500, 52500);
        scaffoldGroup.visible = P >= 1.5 && P < 7.95;
        if (scaffoldGroup.visible) scaffoldGroup.position.set(clamp(lx, 0, 58000), -1900, 0);
        crawlBoardsGroup.visible = P >= 7.05 && P < 7.42;
        if (crawlBoardsGroup.visible) {
          var cbU = activeSub ? clamp((P - activeSub.progresso.p0) / Math.max(1e-4, activeSub.progresso.p1 - activeSub.progresso.p0), 0, 0.999) : 0;
          crawlBoardsGroup.position.x = 3750 + 7500 * Math.floor(cbU * 8);
        }

        // Laser alinhamento F5.ALINHA
        laserGroup.visible = P >= 5.705 && P < 5.756;

        // 6) Estais provisorios laranja (entre pouso do pilar e fechamento longitudinal)
        var estPts = [];
        allPieces.forEach(function (rec) {
          if (rec.p.g !== 0 || rec.lastState < 2) return;
          if (P < rec.sub.progresso.p1 + 0.16 && P < 4.05) {
            var yAnc = rec.cy < 8000 ? -6200 : 22800;
            estPts.push(rec.cx, rec.cy, 11700, rec.cx - 2400, yAnc, 0);
            estPts.push(rec.cx, rec.cy, 11700, rec.cx + 2400, yAnc, 0);
          }
        });
        guysGroup.visible = estPts.length > 0;
        if (guysGroup.visible) {
          guysGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(estPts), 3));
        }

        // 7) Equipe de 8 Operarios articulados (CAPACETE BRANCO #f8fafc): pose e assento = funcao pura de P
        workersV6Group.visible = P >= 0.15;
        if (workersV6Group.visible) {
          var seats = (P >= 1 && P < 8) ? resolveSeats(P, activeSub) : [];
          var seats9 = (P >= 9) ? resolveSeats9() : [null, null];
          var baseSpotX = (activeSub && activeSub.params && activeSub.params.eixo) ? (activeSub.params.eixo - 1) * 7500 : (P < 1 ? 7500 : 22500);
          for (var wi = 0; wi < whiteWorkers.length; wi++) {
            var wk = whiteWorkers[wi], ps = { mode: "pe", task: "parado", ringHz: 640 };
            var sIdx = SEAT_ORDER.indexOf(wi);
            var seat = (P >= 9) ? (wi === 0 ? seats9[0] : (wi === 4 ? seats9[1] : null)) : ((sIdx >= 0 && sIdx < seats.length) ? seats[sIdx] : null);
            var px, py, pz = 0, yaw = 0;
            if (P >= 8 && P < 9) {
              var uD = smoothstep(clamp((P - 8) / 0.06, 0, 1));
              px = 1600 + wi * 1200; py = lerp(600, -3200, uD); yaw = Math.PI * 0.5;
              ps.mode = uD < 1 ? "andar" : "pe";
            } else if (P < 1) {
              var g0 = f0Slot(wi, P, activeSub);
              px = g0.x; py = g0.y; yaw = g0.yaw; ps.task = g0.task;
            } else if (seat && !(wi === 7 && Math.floor(P) !== 7)) {
              px = seat.x; py = seat.y; pz = seat.z - WK_SEAT_DROP; yaw = seat.yaw;
              ps.mode = seat.mode; ps.task = (P >= 9) ? "chave" : SEAT_TASK[sIdx]; ps.ringHz = seat.ringHz;
              var ancZ = (seat.z > 9800 && ridgeLineGroup.visible) ? Math.max(seat.z + 180, 12900) : Math.max(seat.z + 140, 9750);
              ps.anchor = [seat.x - Math.cos(yaw) * 420, seat.y - Math.sin(yaw) * 420, Math.min(ancZ, seat.z + 1400)];
            } else if (liftsGroup.visible && (wi === 1 || wi === 5)) {
              var lf = liftPlatforms[wi === 1 ? 0 : 1];
              px = lf.grp.position.x; py = lf.grp.position.y; pz = lf.cage.position.z + 120; ps.task = "chave";
              yaw = wi === 1 ? -Math.PI / 2 : Math.PI / 2;
              ps.anchor = [px, py + (wi === 1 ? -520 : 520), pz + 1050];
            } else if (wi === 7 && P < 7) {
              px = gPos[0] - 3500; py = gPos[1] - 2600; ps.task = "sinal";
              yaw = Math.atan2(gPos[1] - py, gPos[0] - px);
            } else if (P >= 9) {
              px = 1600 + wi * 1200; py = -3200; yaw = Math.PI * 0.5;
            } else {
              px = clamp(baseSpotX + ((wi % 3) - 1) * 1800, 500, 59500);
              py = wi < 4 ? (600 + (wi % 2) * 800) : (15200 + (wi % 2) * 800);
              ps.task = (craneTargetPos && (wi === 0 || wi === 3 || wi === 6)) ? "cabo" : "parado";
              yaw = craneTargetPos ? Math.atan2(craneTargetPos[1] - py, craneTargetPos[0] - px) : (wi < 4 ? Math.PI / 2 : -Math.PI / 2);
            }
            ps.base = pz;
            wk.grp.position.set(px, py, pz);
            wk.grp.rotation.z = yaw;
            if (!wk.pose || wk.pose.task !== ps.task) { wk.strikesLeft = 0; wk.nextEvt = 0; }
            wk.pose = ps;
          }
          if (!_dynAlive()) { for (var wj = 0; wj < whiteWorkers.length; wj++) animateWorker(whiteWorkers[wj], _wkTime); updateLanyards(); }
        }

        // Engenheiro de Calhas e Goteiras (UNICO CAPACETE AZUL #1d4ed8): visivel na Fase 8 e auditoria F9.M120
        var blueVisible = (P >= 8.0 && P < 9.0) || P >= 9.80;
        blueInspectorGroup.visible = blueVisible;
        if (blueVisible) {
          if (P >= 9.80) {
            blueInspectorGroup.position.set(15000, 8310, 0);
          } else {
            var bU = clamp(P - 8.0, 0, 1);
            var bxWalk = bU < 0.18 ? lerp(-3000, 2000, bU / 0.18) : (bU < 0.67 ? 3200 : lerp(3200, 56000, smoothstep((bU - 0.67) / 0.25)));
            var byWalk = bU < 0.79 ? lerp(8310, 1800, smoothstep(clamp((bU - 0.2) / 0.4, 0, 1))) : 15200;
            blueInspectorGroup.position.set(bxWalk, byWalk, 0);
            blueInspectorGroup.rotation.z = Math.sin(_wkTime * 2) * 0.25;
          }
        }

        // 8) Fase 7: Envoltoria sub-etapa a sub-etapa (Calhas ANTES das telhas!)
        if (ctx.envCalhasGroup) {
          ctx.envCalhasGroup.visible = P >= 7.0;
          ctx.envCalhasGroup.children.forEach(function (m) {
            var ev = m.userData && m.userData.env;
            var ld = (ev && ev.localDesc) || "";
            var cod = (ev && ev.cod) || "";
            if (cod === "ENV-CALHA" && ld.indexOf("Contrarrufo") < 0) m.visible = P >= 7.0;
            else if (ld.indexOf("Cumeeira") >= 0 || ld.indexOf("Rufo capa") >= 0 || ld.indexOf("Contrarrufo") >= 0) m.visible = P >= 7.299;
            else if (cod === "ENV-PVC150") m.visible = P >= 7.364;
            else if (ld.indexOf("Rufo de empena") >= 0) m.visible = P >= 7.870;
            else m.visible = P >= 7.0;
          });
        }
        if (ctx.envTelhasGroup) {
          ctx.envTelhasGroup.visible = P >= 7.091;
          var rightIdx = 0;
          ctx.envTelhasGroup.children.forEach(function (m) {
            var ev = m.userData && m.userData.env;
            var ld = (ev && ev.localDesc) || "";
            var cod = (ev && ev.cod) || "";
            if (cod === "ENV-COB") {
              if (ld.indexOf("Esquerda") >= 0) m.visible = P >= 7.091;
              else if (ld.indexOf("Direita") >= 0) m.visible = P >= 7.195;
              else {
                // instRibL (even) vs instRibR (odd)
                m.visible = (rightIdx++ % 2 === 0) ? (P >= 7.091) : (P >= 7.195);
              }
            } else if (cod === "ENV-ALV") {
              m.visible = P >= 7.442;
            } else if (cod === "ENV-LAT") {
              if (ld.indexOf("Fila A") >= 0) m.visible = P >= 7.533;
              else if (ld.indexOf("Fila B") >= 0) m.visible = P >= 7.623;
              else if (ld.indexOf("Eixo 1") >= 0) m.visible = P >= 7.714;
              else if (ld.indexOf("Eixo 9") >= 0) m.visible = P >= 7.792;
              else m.visible = P >= 7.533;
            } else if (cod === "ENV-BRISE") {
              m.visible = P >= 7.935;
            } else {
              m.visible = P >= 7.091;
            }
          });
        }
        if (ctx.envCantGroup) ctx.envCantGroup.visible = P >= 7.870;
        if (ctx.envParafGroup) ctx.envParafGroup.visible = P >= 7.12;
        if (ctx.craneGroup) {
          var chkCr = ctx.el("chk-crane") ? ctx.el("chk-crane").checked : true;
          ctx.craneGroup.visible = chkCr && P >= 5.7549;
          if (P >= 5.7549 && P < 5.8922) {
            // Icamento pela janela do vao 7-8 (x = 48750)
            var pu = (P - 5.7549) / (5.8922 - 5.7549);
            ctx.craneGroup.position.set(48750, pu < 0.5 ? lerp(-16000, 0, pu / 0.5) : 0, pu < 0.45 ? lerp(0, 5200, pu / 0.45) : lerp(5200, 0, (pu - 0.45) / 0.55));
          } else if (P >= 5.951 && P < 6.0) {
            // Comissionamento percorrendo eixo 1 -> 9
            var cu = (P - 5.951) / (6.0 - 5.951);
            ctx.craneGroup.position.set(lerp(7500, 52500, Math.sin(cu * Math.PI)), 0, 0);
            if (ctx.trolleyGroup) ctx.trolleyGroup.position.y = lerp(2600, 13800, cu);
          } else {
            ctx.craneGroup.position.set(11250, 0, 0);
          }
        }

        // 9) Fase 8: Chuva + Filme d'agua + Calha + Descidas PVC
        var rainActive = P >= 8.178 && P < 8.867;
        rainGroup.visible = rainActive;
        waterFlowGroup.visible = P >= 8.22 && P < 8.92;
        SfxEngine.setHallClosed(P >= 7.30);
        SfxEngine.updateRain(rainActive, rainIntensityMmH);
        if (forwardPlay && P >= 8.178 && prevP < 8.178) {
          SfxEngine.play("trovao_distante", { massaKg: 2000, bypassThrottle: true });
        }
        if (ctx.renderer) {
          ctx.renderer.setClearColor(rainActive ? 0x94a3b8 : (P >= 9.0 ? 0xe0f2fe : 0xf3f4f6));
        }

        // 10) Fase 9: Ciclos de Manutencao (time-skip badge + highlight alvos)
        var mBadge = ctx.el("v6-maint-badge");
        if (mBadge) {
          var showM = P >= 9.0;
          mBadge.hidden = !showM;
          if (showM && activeSub) {
            if (window.setBtn) window.setBtn(mBadge, "calendar-days", "Pós-Obra · " + activeSub.nome);
            else mBadge.textContent = "Pós-Obra · " + activeSub.nome;
          }
        }

        // 11) Sub-step tracking, HUDs, Coins & Tree sync
        var triggeredCoinsSub = null;
        if (forwardPlay && _lastActiveSub && activeSub && _lastActiveSub.id !== activeSub.id) {
          if (_lastActiveSub.custo && _lastActiveSub.custo.total > 0 && P >= _lastActiveSub.progresso.p1) {
            triggeredCoinsSub = _lastActiveSub;
          }
          if (activeSub.coreografia === "marco" || activeSub.coreografia === "entrega") {
            SfxEngine.play("sino_marco", { massaKg: 300 });
          } else if (activeSub.coreografia === "escritorio_engenharia") {
            SfxEngine.play("teclado_mouse", { massaKg: 80 });
          } else if (activeSub.coreografia === "mapa_logistica") {
            SfxEngine.play("carimbo", { massaKg: 100 });
          } else if (activeSub.coreografia === "concretagem_betoneira") {
            SfxEngine.play("betoneira_tambor", { massaKg: 800 });
          }
        }
        _lastActiveSub = activeSub;

        var bud = computeBudgetAt(P);
        renderBudgetHud(bud, forwardPlay && !!triggeredCoinsSub, triggeredCoinsSub);
        updateHydraulicHud(P, activeSub);

        // Atualizar rail & arvore lateral
        if (ctx.el("h4-rail-tit") && activeSub) {
          var fObj = bud.activePhase || {};
          var subNm = window.__trStr ? window.__trStr(activeSub.nome || "") : (activeSub.nome || "");
          ctx.el("h4-rail-tit").textContent = (fObj.fase >= 0 ? ("F" + fObj.fase) : "F−1") + " · " + (activeSub.id || "") + " — " + subNm;
        }
        if (ctx.el("h4-ton")) {
          var kgAc = 0;
          for (var si = 0; si < subList.length; si++) {
            if (P >= subList[si].progresso.p1 && subList[si].alvos) kgAc += Number(subList[si].alvos.kg_modelo || 0);
          }
          ctx.el("h4-ton").textContent = (kgAc / 1000).toFixed(1).replace(".", ",") + " t · " + visibleCount + "/1369 pç";
          if (window.__trEl) window.__trEl(ctx.el("h4-ton"));
        }
        if (ctx.el("cron-tree") && activeSub && activeSub.id !== curTreeSubId) {
          curTreeSubId = activeSub.id;
          ctx.el("cron-tree").querySelectorAll(".cron-node").forEach(function (li) {
            var fn = Number(li.dataset.fase);
            var isCurF = fn === activePhaseIdx;
            li.classList.toggle("ativo", isCurF);
            if (isCurF && !openPhases[fn]) { openPhases[fn] = true; li.classList.add("open"); }
          });
          ctx.el("cron-tree").querySelectorAll(".cron-kid").forEach(function (ki) {
            ki.classList.toggle("ativo", ki.dataset.subid === curTreeSubId);
          });
        }
        if (curSidebarMode) renderModeUI();

        _lastPhaseForRain = activePhaseIdx;
        return bud;
      }

      // Tick de animacao continua (particulas, chuva, agua, betoneira, operarios, audio e Simlish)
      function tickDynamic(dt) {
        if (_scrubHold) _lastScrubTs = performance.now();
        SfxEngine.setScrubMute(_scrubHold || (performance.now() - _lastScrubTs) < 900);
        dt = clamp(dt || 0.016, 0.001, 0.06);
        stepParticles(dt);
        if (mixerGroup.visible) mixerDrumPivot.rotation.x += 1.47 * dt;
        if (augerGroup.visible) augerBit.rotation.y += 9 * dt;
        tickWorkers(dt);
        tickSiteAmbience();
        _voxAcc += dt;
        if (_voxAcc >= 0.1) {
          _voxAcc = 0;
          SfxEngine.setDuck(_narrando());
          Vox.tick(voxGroup(lastRenderedP), listenerPos(), _dynAlive() && (performance.now() - _lastScrubTs) >= 900);
        }
        if (rainGroup.visible) {
          var arr = rainGeo.getAttribute("position").array;
          var dropV = 8500 * dt, windX = 1200 * dt;
          for (var i = 0; i < RAIN_COUNT; i++) {
            var base = i * 3;
            rainSeeds[base] = (rainSeeds[base] + windX + 2000) % 64000 - 2000;
            rainSeeds[base + 2] -= dropV;
            if (rainSeeds[base + 2] < 0) rainSeeds[base + 2] += 14500;
            var x = rainSeeds[base], y = rainSeeds[base + 1], z = rainSeeds[base + 2];
            var k = i * 6;
            arr[k] = x; arr[k + 1] = y; arr[k + 2] = z;
            arr[k + 3] = x - 65; arr[k + 4] = y - 20; arr[k + 5] = z + 460;
          }
          rainGeo.getAttribute("position").needsUpdate = true;
        }
        if (waterFlowGroup.visible) {
          var wave = 0.28 + 0.10 * Math.sin(performance.now() * 0.006);
          mWaterFilm.opacity = wave;
        }
      }

      buildCronTree();

      return {
        schedule: SCHED,
        applyProgress: applyProgress,
        tickDynamic: tickDynamic,
        needsDynamicTick: function () {
          if (activeParticleCount > 0 || rainGroup.visible) return 2;
          if (!_dynAlive()) return 0;
          if (workersV6Group.visible || officeGroup.visible || mixerGroup.visible || augerGroup.visible || blueInspectorGroup.visible
              || (lastRenderedP >= 5.75 && lastRenderedP < 6.0)) return 1;
          return 0;
        },
        computeBudgetAt: computeBudgetAt,
        findSubAt: findSubAt,
        toggleSound: function (f) { return SfxEngine.toggle(f); },
        setDuckLevel: function (g) { SfxEngine.duckLevel = g > 0 ? g : 0; SfxEngine._duckOn = null; },
        primeAudio: function () { return AUTO_SOM ? SfxEngine.prime() : false; },
        armSound: function () {
          if (!AUTO_SOM || SfxEngine.enabled || SfxEngine.userMuted || !SfxEngine.primed) return false;
          if (!SfxEngine.ctx || SfxEngine.ctx.state !== "running") return false;
          return SfxEngine.toggle(true, { auto: true });
        },
        noteInteraction: function () { _lastInteractTs = performance.now(); },
        soundState: function () {
          return {
            enabled: SfxEngine.enabled, hasCtx: !!SfxEngine.ctx, firedCount: SfxEngine.firedCount,
            userMuted: SfxEngine.userMuted, primed: SfxEngine.primed, ambFired: SfxEngine.ambFired,
            voxPhrases: Vox.phrases, duckGain: SfxEngine.duck ? SfxEngine.duck.gain.value : 1.0,
            scrubMuted: !!SfxEngine._scrubMuted, rms: SfxEngine.measureRms()
          };
        },
        workerInspect: function () {
          var hats = [];
          workersV6Group.traverse(function (o) {
            if (o.visible && o.userData && o.userData.hatColorHex) hats.push(o.userData.hatColorHex);
          });
          var bs = [];
          blueInspectorGroup.traverse(function (o) {
            if (o.userData && o.userData.hatColorHex) bs.push(o.userData.hatColorHex);
          });
          return {
            whiteHats: hats,
            blueHats: blueInspectorGroup.visible ? bs : [],
            workers: whiteWorkers.map(function (w) {
              var sit = w.pose && (w.pose.mode === "sela" || w.pose.mode === "banco" || w.pose.mode === "telha");
              var sup = sit ? (topPieceAt(w.grp.position.x, w.grp.position.y, 7000, 13500) || pilarAt(w.grp.position.x, w.grp.position.y)) : null;
              return {
                idx: w.idx, mode: w.pose && w.pose.mode, task: w.pose && w.pose.task,
                x: Math.round(w.grp.position.x), y: Math.round(w.grp.position.y), z: Math.round(w.grp.position.z),
                hasSupport: !sit || !!sup
              };
            }),
            lanyardColor: "#f97316",
            activeLanyards: lanyardMeshes.filter(function (l) { return l.grp.visible; }).length,
            nr18: {
              lifelines: lifelinesGroup.visible,
              safetyNet: safetyNetGroup.visible,
              scaffold: scaffoldGroup.visible,
              crawlBoards: crawlBoardsGroup.visible,
              cones: conesGroup.visible,
              auger: augerGroup.visible
            }
          };
        },
        openMode: openSidebarMode,
        closeMode: closeSidebarMode,
        getMode: function () { return curSidebarMode; },
        getStats: function (P) {
          var vis = 0;
          allPieces.forEach(function (r) { if (r.lastState === 2) vis++; });
          return {
            p: lastRenderedP,
            visiblePieces: vis,
            seatedPieces: vis,
            activeParticles: activeParticleCount,
            totalParticlesSpawned: totalParticlesSpawned,
            sfxFired: SfxEngine.firedCount,
            sfxHasCtx: !!SfxEngine.ctx,
            ambFired: SfxEngine.ambFired,
            voxPhrases: Vox.phrases,
            coinsRuns: _coinRunCount,
            blueHatCount: blueInspectorGroup.visible ? 1 : 0,
            whiteHatCount: workersV6Group.visible ? whiteWorkers.length : 0,
            rainActive: rainGroup.visible,
            checkedGoteiras: checkedGoteiras,
            budget: computeBudgetAt(P !== undefined ? P : lastRenderedP)
          };
        },
        getAnchorLockCheck: function (P, gx, gy) {
          var k = Math.round(gx / 100) + ":" + Math.round(gy / 100);
          var rec = colMetaByKey[k];
          if (!rec) return { stem: P >= 0.45, nut: P >= 1.90 };
          return { stem: P >= 0.45, nut: P >= rec.p0 + (rec.p1 - rec.p0) * 0.70 };
        }
      };
    }
  };
})();
