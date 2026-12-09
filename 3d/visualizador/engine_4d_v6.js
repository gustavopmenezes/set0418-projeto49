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
        // V7.2: opts.n teclas em rajada (n = 1 reproduz o clique unico da V6)
        var nKb = Math.max(1, Math.min(8, opts.n || 1));
        this._voiceGuard(0.12 + (nKb - 1) * 0.10, isAmb);
        for (var k8 = 0; k8 < nKb; k8++) {
          noiseLayer(false, "highpass", 3400 - (k8 % 3) * 360, 3400, 1.2, 0.001,
                     nKb === 1 ? 0.18 : 0.10 + Math.random() * 0.07, 0.03, k8 * (0.075 + Math.random() * 0.035));
        }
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
      } else if (name === "aplausos") {
        // V7.2: palmas = rajadas curtas de ruido em passa-faixa 900-2800 Hz, sorteadas em 5 posicoes do panorama estereo.
        // Um unico voiceGuard para a rajada inteira; a soma passa pelo mesmo compressor e pelo mesmo barramento dos demais timbres.
        var dAp = clamp(opts.dur || 3.2, 0.6, 6.0), densAp = clamp(opts.dens || 24, 6, 36);
        this._voiceGuard(dAp + 0.15, isAmb);
        var apBus = [];
        [-0.85, -0.42, 0, 0.42, 0.85].forEach(function (pv) {
          var gB = ctx.createGain(); gB.gain.value = 1;
          if (ctx.createStereoPanner) { var pB = ctx.createStereoPanner(); pB.pan.value = pv; gB.connect(pB); pB.connect(out); }
          else gB.connect(out);
          apBus.push(gB);
        });
        var nAp = Math.round(dAp * densAp);
        for (var a9 = 0; a9 < nAp; a9++) {
          var uAp = Math.random(), tAp = t + uAp * dAp;
          var envAp = Math.min(1, uAp / 0.16) * (uAp > 0.70 ? (1 - uAp) / 0.30 : 1);     // sobe, sustenta e morre
          var sAp = ctx.createBufferSource(), fAp = ctx.createBiquadFilter(), gAp = ctx.createGain();
          sAp.buffer = self.noiseBuf;
          fAp.type = "bandpass"; fAp.frequency.value = 900 + Math.random() * 1900; fAp.Q.value = 1.1 + Math.random() * 1.5;
          var pkAp = (0.10 + Math.random() * 0.12) * Math.max(0.05, envAp), dcAp = 0.009 + Math.random() * 0.016;
          gAp.gain.setValueAtTime(0.0001, tAp);
          gAp.gain.linearRampToValueAtTime(pkAp, tAp + 0.0015);
          gAp.gain.exponentialRampToValueAtTime(0.0001, tAp + 0.0015 + dcAp);
          sAp.connect(fAp); fAp.connect(gAp); gAp.connect(apBus[(Math.random() * apBus.length) | 0]);
          sAp.start(tAp, Math.random() * 1.2); sAp.stop(tAp + dcAp + 0.03);
        }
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

      // ---------- V7.2 · Colisao: cada barra do MODELO vira uma capsula (eixo A-B + raio) ----------
      // Fase larga = segmento x AABB inflada. Fase estreita = distancia segmento-segmento ate o eixo da barra.
      // (A AABB de uma diagonal ocupa o vao inteiro; so a capsula diz se a lanca ou o cabo passam mesmo pela barra.)
      allPieces.forEach(function (r) {
        var o = r.g.posOrig, k0 = r.p.k0, k1 = k0 + r.p.kLen, k, d, ia = k0, da = -1, ib = k0, db = -1;
        for (k = k0; k < k1; k += 3) {
          d = (o[k] - r.cx) * (o[k] - r.cx) + (o[k + 1] - r.cy) * (o[k + 1] - r.cy) + (o[k + 2] - r.cz) * (o[k + 2] - r.cz);
          if (d > da) { da = d; ia = k; }
        }
        for (k = k0; k < k1; k += 3) {
          d = (o[k] - o[ia]) * (o[k] - o[ia]) + (o[k + 1] - o[ia + 1]) * (o[k + 1] - o[ia + 1]) + (o[k + 2] - o[ia + 2]) * (o[k + 2] - o[ia + 2]);
          if (d > db) { db = d; ib = k; }
        }
        var L = Math.sqrt(Math.max(db, 1)), ux = (o[ib] - o[ia]) / L, uy = (o[ib + 1] - o[ia + 1]) / L, uz = (o[ib + 2] - o[ia + 2]) / L, rad = 0;
        for (k = k0; k < k1; k += 3) {
          var wx = o[k] - o[ia], wy = o[k + 1] - o[ia + 1], wz = o[k + 2] - o[ia + 2], tt = wx * ux + wy * uy + wz * uz;
          d = Math.sqrt(Math.max(0, wx * wx + wy * wy + wz * wz - tt * tt));
          if (d > rad) rad = d;
        }
        r.cap = [o[ia], o[ia + 1], o[ia + 2], o[ib], o[ib + 1], o[ib + 2], rad];
      });

      function segBoxHit(ax, ay, az, bx, by, bz, r, pad) {       // segmento A-B contra a AABB de r inflada de pad (metodo das fatias)
        var t0 = 0, t1 = 1, d, o, mn, mx, a, b, s;
        for (var k = 0; k < 3; k++) {
          if (k === 0) { d = bx - ax; o = ax; mn = r.x0 - pad; mx = r.x1 + pad; }
          else if (k === 1) { d = by - ay; o = ay; mn = r.y0 - pad; mx = r.y1 + pad; }
          else { d = bz - az; o = az; mn = r.z0 - pad; mx = r.z1 + pad; }
          if (Math.abs(d) < 1e-9) { if (o < mn || o > mx) return false; }
          else {
            a = (mn - o) / d; b = (mx - o) / d;
            if (a > b) { s = a; a = b; b = s; }
            if (a > t0) t0 = a;
            if (b < t1) t1 = b;
            if (t0 > t1) return false;
          }
        }
        return true;
      }
      function segSegDist(p1x, p1y, p1z, q1x, q1y, q1z, p2x, p2y, p2z, q2x, q2y, q2z) {   // menor distancia entre dois segmentos
        var d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z, d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
        var rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
        var a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz, s, t;
        if (a <= 1e-9 && e <= 1e-9) { s = 0; t = 0; }
        else if (a <= 1e-9) { s = 0; t = clamp(f / e, 0, 1); }
        else {
          var c = d1x * rx + d1y * ry + d1z * rz;
          if (e <= 1e-9) { t = 0; s = clamp(-c / a, 0, 1); }
          else {
            var b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
            s = den > 1e-9 ? clamp((b * f - c * e) / den, 0, 1) : 0;
            t = (b * s + f) / e;
            if (t < 0) { t = 0; s = clamp(-c / a, 0, 1); }
            else if (t > 1) { t = 1; s = clamp((b - c) / a, 0, 1); }
          }
        }
        var x = p1x + d1x * s - p2x - d2x * t, y = p1y + d1y * s - p2y - d2y * t, z = p1z + d1z * s - p2z - d2z * t;
        return Math.sqrt(x * x + y * y + z * z);
      }
      // Pecas ja assentadas (lastState === 2, ou o filtro quem(r)) tocadas pelo segmento A-B de raio rSeg.
      // acc.aabb soma a fase larga, acc.bar a estreita.
      function segHits(ax, ay, az, bx, by, bz, rSeg, acc, quem) {
        var nB = 0;
        for (var i = 0; i < allPieces.length; i++) {
          var r = allPieces[i];
          if (!(quem ? quem(r) : r.lastState === 2) || !segBoxHit(ax, ay, az, bx, by, bz, r, rSeg)) continue;
          if (acc) acc.aabb++;
          var c = r.cap;
          if (segSegDist(ax, ay, az, bx, by, bz, c[0], c[1], c[2], c[3], c[4], c[5]) < c[6] + rSeg) { nB++; if (acc && acc.ids) acc.ids.push(r.p.id + ":g" + r.p.g); }
        }
        if (acc) acc.bar += nB;
        return nB;
      }
      // Caixa alinhada (chassi, patola, carroceria) contra as pecas assentadas: AABB x AABB e depois eixo da barra x caixa.
      var _boxTmp = { x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0 };
      function boxHits(x0, y0, z0, x1, y1, z1, acc) {
        var nB = 0;
        _boxTmp.x0 = x0; _boxTmp.y0 = y0; _boxTmp.z0 = z0; _boxTmp.x1 = x1; _boxTmp.y1 = y1; _boxTmp.z1 = z1;
        for (var i = 0; i < allPieces.length; i++) {
          var r = allPieces[i];
          if (r.lastState !== 2 || r.x1 < x0 || r.x0 > x1 || r.y1 < y0 || r.y0 > y1 || r.z1 < z0 || r.z0 > z1) continue;
          if (acc) acc.aabb++;
          var c = r.cap;
          if (segBoxHit(c[0], c[1], c[2], c[3], c[4], c[5], _boxTmp, c[6])) nB++;
        }
        if (acc) acc.bar += nB;
        return nB;
      }

      // ---------- V7.2 · Corpos de icamento: peca avulsa ou conjunto rigido (pilar + console + placa, trelica inteira) ----------
      allPieces.forEach(function (r) {
        r.esc = !!(r.sub && !r.rigid && ((r.sub.alvos && r.sub.alvos.ids) || []).length > 1);   // escalonada na sub-etapa
        r.pm0 = r.esc ? r.p0 + (r.p1 - r.p0) * 0.26 : r.p0;                                       // P em que sai da baia
      });
      subList.forEach(function (sub) {
        if (!(sub.alvos && sub.alvos.conjunto_rigido)) return;
        var recs = [], R = null, lead = null;
        (sub.alvos.ids || []).forEach(function (id) {
          var r = pieceMetaById[id];
          if (!r) return;
          recs.push(r);
          if (!R) R = { x0: r.x0, x1: r.x1, y0: r.y0, y1: r.y1, z0: r.z0, z1: r.z1 };
          else {
            R.x0 = Math.min(R.x0, r.x0); R.x1 = Math.max(R.x1, r.x1); R.y0 = Math.min(R.y0, r.y0);
            R.y1 = Math.max(R.y1, r.y1); R.z0 = Math.min(R.z0, r.z0); R.z1 = Math.max(R.z1, r.z1);
          }
          if (r.p.g === 0 && !lead) lead = r;
        });
        if (!R) return;
        R.cx = lead ? lead.cx : (R.x0 + R.x1) * 0.5; R.cy = lead ? lead.cy : (R.y0 + R.y1) * 0.5; R.cz = (R.z0 + R.z1) * 0.5;
        R.gid = lead ? 0 : recs[0].p.g; R.recs = recs; R.sub = sub; R.rigid = true;
        R.p0 = recs[0].p0; R.p1 = recs[0].p1; R.pm0 = R.p0; R.bayX = sub._bayX; R.bayY = sub._bayY;
        R.axis = (R.x1 - R.x0) >= (R.y1 - R.y0) ? "x" : "y";
        R.sfxHit = recs[0].sfxHit; R.impactKg = Number(sub.alvos.kg_modelo) || 1500;
        sub._rig = R;
      });
      function bodyOf(rec) { return (rec.rigid && rec.sub && rec.sub._rig) ? rec.sub._rig : rec; }
      function gidOf(B) { return B.recs ? B.gid : B.p.g; }

      // ---------- V7.2 · Onde o guindaste e o Munck pisam (funcao pura da sub-etapa) ----------
      var Z_LIVRE = 14600;        // plano livre: estrutura ate +12.305, telha e platibanda +12.600, postes da linha de vida +13.200
      var Z_COTOVELO = 15400;     // topo do mastro (articulacao mastro-lanca), sempre acima do plano livre
      var Z_CARGA = 12900;        // face inferior da carga em transito: 300 mm acima de +12.600
      var Y_CORREDOR = -6200;     // corredor externo lateral, sobre a via de brita
      function subComGuindaste(sub) {                 // ultima sub-etapa, ate a atual, que traz params.guindaste
        for (var i = sub ? sub._idx : -1; i >= 0; i--) {
          var s = subList[i];
          if (s.fase >= 1 && s.params && s.params.guindaste) return s;
        }
        return null;
      }
      function craneBaseFor(sub, P) {
        var f = Math.floor(P), ref = subComGuindaste(sub), g = ref ? ref.params.guindaste : [11250, 8310];
        var b = { x: g[0], y: g[1], modo: "frente", livre: 0 };            // fases 1-3: frente livre, meio vao adiante do portico em montagem
        if (f >= 7) { b.x = 30000; b.y = Y_CORREDOR; b.modo = "lateral"; b.livre = -Math.PI / 2; }
        else if (f === 4 || f === 5) {                                      // todos os porticos de pe: so resta o corredor lateral
          b.x = clamp(g[0], 3750, 56250); b.y = Y_CORREDOR; b.modo = "lateral"; b.livre = -Math.PI / 2;
          // ponte rolante: a viga-ponte nasce sobre a faixa do guindaste em x = 48750; o guindaste recua um vao
          if (sub && sub.coreografia === "ponte_rolante") b.x = clamp(g[0] - 7500, 3750, 56250);
        } else if (f === 6) { b.modo = "oitao"; b.livre = g[0] < 30000 ? Math.PI : 0; }   // [-6000 | 66000, 8310]: fora dos oitoes
        return b;
      }
      function baseDoCorpo(B) {                       // base do guindaste durante o icamento de B (fixa para o corpo inteiro)
        if (!B._cb) B._cb = craneBaseFor(B.sub, B.sub ? Number(B.sub.progresso.p0) + 1e-6 : 1);
        return B._cb;
      }
      function pecaEmFoco(sub, P) {                   // peca da sub-etapa em voo (ou a proxima a sair) no instante P
        var ids = (sub && sub.alvos && sub.alvos.ids) || [], ult = null;
        for (var i = 0; i < ids.length; i++) {
          var r = pieceMetaById[ids[i]];
          if (!r) continue;
          ult = r;
          if (P < r.p1 - 1e-6) return r;
        }
        return ult;
      }
      var MUNCK_G = { 10: 1, 11: 1 };                 // vigas de rolamento e trilhos: icados pelo Munck, por baixo das trelicas
      function munckBaseFor(sub, P, cb) {
        var bx = clamp((sub && sub._bayX) || 8000, 2000, 56000);
        var m = { x: bx, y: (sub && sub._bayY < -28000) ? -27500 : -5500, modo: "patio" };
        var cor = sub ? sub.coreografia : "";
        if (cor === "viga_rolamento" || cor === "trilho_tr37") {
          // O Munck entra pelo oitao (aberto ate a fase 6) e trabalha no eixo do galpao, com a lanca abaixo do banzo inferior (+10.278).
          var fr = pecaEmFoco(sub, P);
          m.x = clamp(fr ? fr.cx : ((sub.params && sub.params.guindaste) ? sub.params.guindaste[0] : bx), 3750, 56250);
          m.y = Y_MID; m.modo = "interno";
        } else if (cb && cb.modo === "lateral" && Math.abs(bx - cb.x) < 8600) {
          m.x = cb.x + (cb.x < 30000 ? 8600 : -8600);                       // divide a via com o guindaste sem pisar nas patolas
        }
        return m;
      }
      // Prioridade de pega do guindaste. Sem gancho: bases (16), tirantes (7 e 9, levados na mao) e fechamentos (17).
      var HOOK_PRIO = { 0: 9, 2: 8, 3: 8, 4: 8, 5: 8, 15: 6, 6: 5, 8: 5, 12: 4, 13: 4, 14: 4, 1: 3 };

      // V7.2 (etapa 4): utilitarios das cenas com relogio
      function microOn() { return !!(window.__m72 && window.__m72.isActive && window.__m72.isActive()); }   // clipes de microexecucao tem prioridade
      function trS(s) { return window.__trStr ? window.__trStr(s) : s; }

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
      // V7.2: cobertura e parede oeste em vidro (a camera m4d-eng enxerga as estacoes por cima), moldura de aco nas bordas
      var mOffRoof = new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.10, depthWrite: false, side: THREE.DoubleSide });
      mkBox(officeGroup, 9000, 6000, 40, 0, 0, 3170, mOffRoof);
      mkBox(officeGroup, 9000, 120, 120, 0, 2940, 3150, mOffFrame);
      mkBox(officeGroup, 9000, 120, 120, 0, -2940, 3150, mOffFrame);
      mkBox(officeGroup, 120, 6000, 120, -4440, 0, 3150, mOffFrame);
      mkBox(officeGroup, 120, 6000, 120, 4440, 0, 3150, mOffFrame);
      [[-4440, -2940], [4440, -2940], [-4440, 2940], [4440, 2940]].forEach(function (c) {
        mkBox(officeGroup, 120, 120, 3100, c[0], c[1], 1600, mOffFrame);
      });
      mkBox(officeGroup, 9000, 60, 3100, 0, 2970, 1600, mOffFrame); // parede fundos (recebe o telao)
      mkBox(officeGroup, 60, 6000, 3100, -4470, 0, 1600, mOffGlass); // V7.2: oeste em vidro
      mkBox(officeGroup, 60, 6000, 3100, 4470, 0, 1600, mOffGlass); // vidro voltado ao galpao
      mkBox(officeGroup, 9000, 40, 3100, 0, -2980, 1600, mOffGlass); // vidro frontal

      // 3 estacoes de trabalho + mesa central c/ maquete holografica 1:50 + 3 capacetes brancos na parede
      // V7.2: a estacao central e a de destaque: mesa maior, teclado e mouse, sem monitor pequeno (usa o telao da parede)
      [-2600, 0, 2600].forEach(function (dx) {
        mkBox(officeGroup, dx ? 1400 : 1900, 750, 60, dx, 1850, 760, mDesk);
        if (dx) mkBox(officeGroup, 900, 60, 520, dx, 2080, 1080, mMon);
        else {
          mkBox(officeGroup, 520, 190, 26, 0, 1700, 803, mOffFrame);    // teclado
          mkBox(officeGroup, 80, 120, 34, 400, 1700, 807, mOffFrame);   // mouse
        }
        var cap = new THREE.Mesh(gSph, mWhiteHat);
        cap.scale.set(135, 135, 85); cap.position.set(dx ? dx - 500 : 3900, 2900, 1680); cap.raycast = noRay;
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
      var officeSign = mkWallBanner(officeGroup, 0, 0, 3550, "ESCRITÓRIO DE ENGENHARIA", "#0f172a", "#38bdf8");
      officeSign.scale.set(3600, 720, 1);


      // ---------- V7.2 · Fase -1: telao da estacao em destaque (CanvasTexture em tempo real) + pop-up 3D do pedido ----------
      // O painel clicavel do pedido (#v72-pedido / #sheet-pedido) continua sendo o do host, comandado por syncPedidoHud.
      var FE_SUBS = subList.filter(function (s) { return s.fase === -1; });
      var heroCv = document.createElement("canvas"); heroCv.width = 1024; heroCv.height = 576;
      var heroK = heroCv.getContext("2d");
      var heroTex = new THREE.CanvasTexture(heroCv);
      var heroMesh = new THREE.Mesh(new THREE.PlaneGeometry(3400, 1912), new THREE.MeshBasicMaterial({ map: heroTex }));
      heroMesh.rotation.x = Math.PI / 2;                 // normal para -y (para dentro da sala), texto sem espelhar
      heroMesh.position.set(0, 2925, 2040); heroMesh.raycast = noRay;
      officeGroup.add(heroMesh);
      mkBox(officeGroup, 3520, 40, 2030, 0, 2950, 2040, mOffFrame);                 // moldura do telao

      // Portico em elevacao (pilares, banzos, montantes e diagonais) em coordenadas do canvas; revelado barra a barra
      var HERO_BARS = (function () {
        var B = [], x0 = 70, x1 = 560, yg = 500, ye = 250, yr = 196, yb = 286, i, n = 8;
        B.push([x0, yg, x0, ye], [x1, yg, x1, ye]);
        B.push([x0, yb, x1, yb], [x0, ye, (x0 + x1) / 2, yr], [(x0 + x1) / 2, yr, x1, ye]);
        for (i = 1; i < n; i++) {
          var xa = x0 + (x1 - x0) * i / n, ta = Math.abs(i - n / 2) / (n / 2), ya = yr + (ye - yr) * ta;
          B.push([xa, yb, xa, ya]);
          var xb = x0 + (x1 - x0) * (i < n / 2 ? i + 1 : i - 1) / n, tb = Math.abs((i < n / 2 ? i + 1 : i - 1) - n / 2) / (n / 2);
          if (i !== n / 2) B.push([xa, yb, xb, yr + (ye - yr) * tb]);
        }
        B.push([x0 + 4, 392, x0 + 46, 392], [x1 - 46, 392, x1 - 4, 392]);       // consoles
        B.push([x0 + 30, 380, x1 - 30, 380]);                                    // ponte rolante
        return B;
      })();
      var _heroKey = "";
      function drawHero(P, typed, cursorOn) {
        var k = heroK, oU = clamp(P + 1, 0, 1), i;
        k.fillStyle = "#0b1220"; k.fillRect(0, 0, 1024, 576);
        k.fillStyle = "#0f172a"; k.fillRect(0, 0, 1024, 62);
        k.fillStyle = "#38bdf8"; k.fillRect(0, 62, 1024, 3);
        k.textBaseline = "middle"; k.textAlign = "left";
        k.font = "700 26px Segoe UI, sans-serif"; k.fillStyle = "#f8fafc";
        k.fillText(trS("PROJETO 49 · GALPÃO 60,00 × 16,62 m"), 24, 32, 640);
        k.textAlign = "right"; k.font = "600 20px Segoe UI, sans-serif"; k.fillStyle = "#93c5fd";
        k.fillText("BIM · IFC4", 1000, 32);
        // painel esquerdo: portico sendo modelado
        k.strokeStyle = "#1e293b"; k.lineWidth = 1;
        for (i = 0; i <= 12; i++) { k.beginPath(); k.moveTo(40 + i * 46, 84); k.lineTo(40 + i * 46, 520); k.stroke(); }
        for (i = 0; i <= 9; i++) { k.beginPath(); k.moveTo(40, 84 + i * 48.4); k.lineTo(592, 84 + i * 48.4); k.stroke(); }
        k.strokeStyle = "#64748b"; k.lineWidth = 3; k.beginPath(); k.moveTo(40, 500); k.lineTo(592, 500); k.stroke();
        var nB = Math.max(2, Math.round(HERO_BARS.length * clamp(oU / 0.72, 0, 1)));
        k.lineCap = "round";
        for (i = 0; i < nB; i++) {
          var b = HERO_BARS[i];
          k.strokeStyle = i < 2 ? "#60a5fa" : (i < 5 ? "#f87171" : "#fbbf24"); k.lineWidth = i < 5 ? 6 : 3;
          k.beginPath(); k.moveTo(b[0], b[1]); k.lineTo(b[2], b[3]); k.stroke();
        }
        var xs = 40 + 552 * ((typed * 0.031) % 1);                               // linha de varredura (so anda com o relogio)
        k.fillStyle = "rgba(56,189,248,0.20)"; k.fillRect(xs - 10, 84, 20, 436);
        // painel direito: as 8 etapas de engenharia do cronograma
        k.textAlign = "left";
        for (i = 0; i < FE_SUBS.length && i < 8; i++) {
          var s = FE_SUBS[i], y = 104 + i * 50, done = P >= Number(s.progresso.p1) - 1e-6, cur = !done && P >= Number(s.progresso.p0) - 1e-6;
          k.lineWidth = 3; k.strokeStyle = done ? "#22c55e" : (cur ? "#fbbf24" : "#475569");
          k.strokeRect(622, y - 13, 26, 26);
          if (done) {
            k.beginPath(); k.moveTo(628, y); k.lineTo(634, y + 7); k.lineTo(643, y - 7); k.stroke();
          } else if (cur) { k.fillStyle = "#fbbf24"; k.fillRect(629, y - 6, 12, 12); }
          k.font = (cur ? "700 " : "500 ") + "19px Segoe UI, sans-serif";
          k.fillStyle = done ? "#86efac" : (cur ? "#fde68a" : "#94a3b8");
          k.fillText(s.id + "  " + trS(s.nome || ""), 660, y, 340);
        }
        // linha de comando: o engenheiro digitando o nome da etapa corrente
        var sub = null;
        for (i = 0; i < FE_SUBS.length; i++) if (P >= Number(FE_SUBS[i].progresso.p0) - 1e-6) sub = FE_SUBS[i];
        var txt = sub ? trS(sub.nome || "") : "";
        k.fillStyle = "#020617"; k.fillRect(24, 528, 976, 36);
        k.font = "600 20px Consolas, monospace"; k.fillStyle = "#38bdf8";
        var shown = "> " + txt.slice(0, Math.max(0, Math.min(txt.length, typed)));
        k.fillText(shown, 36, 547, 930);
        if (cursorOn) { k.fillStyle = "#f8fafc"; k.fillRect(Math.min(966, 40 + k.measureText(shown).width), 536, 11, 22); }
        heroTex.needsUpdate = true;
      }

      // Pop-up 3D do pedido: sempre de frente para a camera, por cima da cena do escritorio
      var popCv = document.createElement("canvas"); popCv.width = 768; popCv.height = 432;
      var popTex = new THREE.CanvasTexture(popCv), _popLang = null;
      function drawPop() {
        var k = popCv.getContext("2d");
        k.clearRect(0, 0, 768, 432);
        k.fillStyle = "#0f172a"; k.fillRect(8, 8, 752, 416);
        k.strokeStyle = "#38bdf8"; k.lineWidth = 8; k.strokeRect(8, 8, 752, 416);
        k.fillStyle = "#1d4ed8"; k.fillRect(12, 12, 744, 118);
        k.textBaseline = "middle"; k.textAlign = "left";
        k.font = "800 54px Segoe UI, sans-serif"; k.fillStyle = "#fde68a";
        k.fillText(trS("NOVO PEDIDO #49"), 36, 56, 696);
        k.font = "700 26px Segoe UI, sans-serif"; k.fillStyle = "#dbeafe";
        k.fillText("SÃO CARLOS - SP", 38, 104, 696);
        var L = [trS("Vento"), trS("Terreno demarcado"), trS("Galpão") + " 60,00 × 16,62 m"];
        for (var i = 0; i < 3; i++) {
          var y = 188 + i * 84;
          k.fillStyle = "#38bdf8"; k.fillRect(40, y - 11, 22, 22);
          k.font = "700 40px Segoe UI, sans-serif"; k.fillStyle = "#f8fafc";
          if (i === 0) {                                   // V com indice 0 desenhado menor e mais baixo
            var a = L[0] + " V";
            k.fillText(a, 84, y);
            var wA = k.measureText(a).width;
            k.font = "700 26px Segoe UI, sans-serif"; k.fillText("0", 84 + wA + 2, y + 12);
            k.font = "700 40px Segoe UI, sans-serif"; k.fillText(" = 40 m/s", 84 + wA + 18, y);
          } else k.fillText(L[i], 84, y, 650);
        }
        popTex.needsUpdate = true;
      }
      var popSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: popTex, transparent: true, depthTest: false }));
      popSpr.renderOrder = 21; popSpr.visible = false; popSpr.raycast = noRay;
      officeGroup.add(popSpr);
      var POP_W = 2650, POP_H = 1490, _popT = 0;
      function placePop(k) {                               // k = 0 (saindo da tela) .. 1 (aberto a direita do telao, abaixo do #hud-orc)
        var e = k <= 0 ? 0 : (k >= 1 ? 1 : 1 - Math.pow(1 - k, 3) + 0.10 * Math.sin(k * Math.PI));
        popSpr.visible = k > 0;
        popSpr.position.set(lerp(0, 2850, e), lerp(2880, 2450, e), lerp(2040, 1420, e));
        popSpr.scale.set(POP_W * (0.12 + 0.88 * e), POP_H * (0.12 + 0.88 * e), 1);
      }

      var _kbNext = 0;
      // Chamado por applyProgress (pose pura de P) e por tickDynamic (relogio, so quando ha gente assistindo)
      function officeTick(P, vivo, dt) {
        if (!officeGroup.visible) { popSpr.visible = false; return; }
        var lang = document.documentElement.lang || "pt";
        if (lang !== _popLang) { _popLang = lang; drawPop(); _heroKey = ""; }
        var typed = 999, cur = true;
        if (vivo) {
          typed = Math.floor((_wkTime * 9) % 64);
          cur = Math.floor(_wkTime * 2.4) % 2 === 0;
        }
        var key = Math.floor(P * 200) + ":" + typed + ":" + (cur ? 1 : 0);
        if (key !== _heroKey) { _heroKey = key; drawHero(P, typed, cur); }
        if (!(P < 0) || microOn()) { popSpr.visible = false; return; }
        if (vivo) {
          // ciclo de 11 s: abre em 0,6 s, fica 4,6 s, fecha em 0,4 s
          _popT += dt || 0;
          var q = _popT % 11;
          placePop(q < 0.6 ? q / 0.6 : (q < 5.2 ? 1 : (q < 5.6 ? 1 - (q - 5.2) / 0.4 : 0)));
          if (popSpr.visible) popSpr.position.z += 40 * Math.sin(_wkTime * 2.2);
          var now = performance.now();
          if (SfxEngine.enabled && now >= _kbNext && (now - _lastScrubTs) >= 900) {
            _kbNext = now + rnd(1100, 2400);
            officeGroup.getWorldPosition(_tv); _tv.z += 900;
            var dK = _tv.distanceTo(listenerPos()) / 1000 * distScale();
            SfxEngine.play("teclado_mouse", { bus: "amb", n: 2 + ((Math.random() * 4) | 0), massaKg: 60, distGain: Math.max(0.25, sfxDistGain(dK)), pan: panOf(_tv), src: "esc" });
          }
        } else {
          placePop(P >= -0.82 && P < -0.15 ? 1 : 0);        // visivel durante o recorte do escritorio sem obstruir #hud-orc
        }
      }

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

      // Lote Industrial IAU0410 / NR-18: 111,00 x 75,00 m (x: -24000..87000, y: -47000..28000) com 26 recortes nos blocos B1..B3
      var mLot = new THREE.MeshLambertMaterial({ color: 0xe7e5e4 });
      var mBackfill = new THREE.MeshLambertMaterial({ color: 0xd6d3d1 });
      var lotMesh = null;
      var lotBackfillGroup = new THREE.Group();
      lotBackfillGroup.visible = false;
      yardGroup.add(lotBackfillGroup);
      var mTapume = new THREE.MeshLambertMaterial({ color: 0x1e3a5f });
      var mTapStripe = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
      var mWalkPath = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
      var mViv = new THREE.MeshLambertMaterial({ color: 0x0f766e });
      var mRccBins = [0x9ca3af, 0x2563eb, 0xdc2626, 0xea580c];
      // Tapume perimetral NR-18 (vao aberto nos portoes: Oeste [-9000..-2000], Oeste pedestres [5800..7200], Leste [-9000..-2000])
      function addFenceSpan(x0, y0, x1, y1) {
        var len = Math.hypot(x1 - x0, y1 - y0), mx = (x0 + x1) * 0.5, my = (y0 + y1) * 0.5, ang = Math.atan2(y1 - y0, x1 - x0);
        var fg = new THREE.Group(); fg.position.set(mx, my, 0); fg.rotation.z = ang;
        mkBox(fg, len, 80, 2200, 0, 0, 1100, mTapume);
        mkBox(fg, len, 96, 200, 0, 0, 1100, mTapStripe);
        for (var px = -len * 0.5; px <= len * 0.5 + 1; px += 2500) mkBox(fg, 100, 110, 2320, px, 0, 1160, mTruckDk);
        yardGroup.add(fg);
      }
      addFenceSpan(-24000, -47000, 87000, -47000);
      addFenceSpan(-24000, 28000, 87000, 28000);
      addFenceSpan(-24000, -47000, -24000, -9000);
      addFenceSpan(-24000, -2000, -24000, 5800);
      addFenceSpan(-24000, 7200, -24000, 28000);
      addFenceSpan(87000, -47000, 87000, -9000);
      addFenceSpan(87000, -2000, 87000, 28000);
      // Folhas dos portoes de correr estacionadas ao longo do tapume
      mkBox(yardGroup, 80, 6800, 2200, -23860, -12600, 1100, mGate);
      mkBox(yardGroup, 80, 1400, 2200, -23860, 8000, 1100, mGate);
      mkBox(yardGroup, 80, 6800, 2200, 86860, -12600, 1100, mGate);
      // Vias internas e passeio seguro
      mkBox(yardGroup, 111000, 7000, 55, 31500, -5500, 28, mRoad);     // via principal
      mkBox(yardGroup, 7000, 22000, 55, -14500, -20000, 28, mRoad);   // bypass Munck
      mkBox(yardGroup, 86000, 7000, 55, 25000, -27500, 28, mRoad);    // via sul Munck (P06..P09)
      mkBox(yardGroup, 1500, 17000, 48, -23150, 15100, 24, mWalkPath);
      // Guarita + Modulos NR-18 (face leste <= -19200, fora do disco oeste)
      mkBox(yardGroup, 2400, 2400, 2600, -20400, 4000, 1300, mGate);    // guarita
      mkBox(yardGroup, 2400, 7200, 2600, -20400, 11600, 1300, mViv);    // refeitorio
      mkBox(yardGroup, 2400, 7200, 2600, -20400, 20000, 1300, mViv);    // vestiario/sanitarios
      mkBox(yardGroup, 2400, 6000, 2600, -20400, -13000, 1300, mCont2); // almoxarifado P10
      mkBox(yardGroup, 2400, 6000, 2600, -20400, -22000, 1300, mCont1); // escritorio campo
      // Baia RCC CONAMA 307 (4 cacambas Classe A, B, C, D fora do disco leste)
      for (var ri9 = 0; ri9 < 4; ri9++) {
        mkBox(yardGroup, 1400, 2400, 1100, 79800 + ri9 * 1500, -15000, 550, new THREE.MeshLambertMaterial({ color: mRccBins[ri9] }));
      }
      // Bancada pre-montagem P02
      mkBox(yardGroup, 1400, 6000, 800, 13100, -17000, 400, mWood);

      // Baias P00..P09 (piso z=50, topo z=70) + dormentes + placas neutras P01 · 18
      var srBayEl = ctx.el("v72-bay-sr");
      var srBayHtml = [];
      ((SCHED.canteiro && SCHED.canteiro.baias) || []).forEach(function (b) {
        var bx = (b.x[0] + b.x[1]) * 0.5, bw = Math.max(2400, b.x[1] - b.x[0]);
        var by = (b.y[0] + b.y[1]) * 0.5, bd = Math.max(6000, b.y[1] - b.y[0]);
        if (b.id === "P11") {
          mkBox(yardGroup, bw, bd, 14, bx, by, 62, mTapStripe);
          srBayHtml.push("<span>" + ctx.esc(b.nome || b.id) + "</span>");
          return;
        }
        if (b.id === "P10") {
          srBayHtml.push("<span>" + ctx.esc(b.nome || b.id) + "</span>");
          return;
        }
        mkBox(yardGroup, bw, bd, 40, bx, by, 50, mPad);
        [-4000, -1500, 1500, 4000].forEach(function (dy) {
          mkBox(yardGroup, bw - 500, 140, 110, bx, by + dy, 95, mWood);
        });
        var sc = document.createElement("canvas"), sk = sc.getContext("2d");
        sc.width = 256; sc.height = 84;
        sk.fillStyle = "#0f172a"; sk.fillRect(0, 0, 256, 84);
        sk.strokeStyle = "#f59e0b"; sk.lineWidth = 4; sk.strokeRect(2, 2, 252, 80);
        sk.font = "800 32px Segoe UI, sans-serif"; sk.fillStyle = "#fde68a";
        sk.textAlign = "center"; sk.textBaseline = "middle";
        sk.fillText(b.n_feixes > 0 ? (b.id + " · " + b.n_feixes) : b.id, 128, 42);
        var bSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(sc), transparent: true }));
        bSpr.position.set(bx, b.y[1] + 550, 950);
        bSpr.scale.set(2200, 720, 1);
        yardGroup.add(bSpr);
        srBayHtml.push("<span>" + ctx.esc(b.id + " · " + b.n_feixes + " feixes · " + (b.nome || "")) + "</span>");
      });
      if (srBayEl) { srBayEl.innerHTML = srBayHtml.join(" "); if (window.__trEl) window.__trEl(srBayEl); }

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

      // Lote IAU0410 com 26 recortes nos blocos B1..B3 + colar de reaterro apos P >= 0.85
      (function () {
        var ls = new THREE.Shape();
        ls.moveTo(-24000, -47000);
        ls.lineTo(87000, -47000);
        ls.lineTo(87000, 28000);
        ls.lineTo(-24000, 28000);
        ls.closePath();
        allFoundBlocks.forEach(function (blk) {
          var hx = 780, hy = 580;
          var hp = new THREE.Path();
          hp.moveTo(blk.cx - hx, blk.cy - hy);
          hp.lineTo(blk.cx - hx, blk.cy + hy);
          hp.lineTo(blk.cx + hx, blk.cy + hy);
          hp.lineTo(blk.cx + hx, blk.cy - hy);
          hp.closePath();
          ls.holes.push(hp);

          // Colar de reaterro (fecha o perimetro da cava ao redor do pedestal quando P >= 0.85)
          var cw = hx * 2, cd = hy * 2, px0 = 360, py0 = 260;
          mkBox(lotBackfillGroup, cw, hy - py0, 56, blk.cx, blk.cy + (hy + py0) * 0.5, -30, mBackfill);
          mkBox(lotBackfillGroup, cw, hy - py0, 56, blk.cx, blk.cy - (hy + py0) * 0.5, -30, mBackfill);
          mkBox(lotBackfillGroup, hx - px0, py0 * 2, 56, blk.cx + (hx + px0) * 0.5, blk.cy, -30, mBackfill);
          mkBox(lotBackfillGroup, hx - px0, py0 * 2, 56, blk.cx - (hx + px0) * 0.5, blk.cy, -30, mBackfill);
        });
        var lGeo = new THREE.ExtrudeGeometry(ls, { depth: 28, bevelEnabled: false });
        lotMesh = new THREE.Mesh(lGeo, mLot);
        lotMesh.position.z = -30;
        lotMesh.raycast = noRay;
        yardGroup.add(lotMesh);
      })();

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
      // V7.2: lanca articulada no topo do mastro (boomMesh passa a ser o mastro) + carga de trabalho do ciclo vivo
      var jibPivot = new THREE.Group();
      boomPivot.add(jibPivot);
      var jibMesh = new THREE.Mesh(gBox, mCraneBoom);
      jibMesh.scale.set(9000, 300, 340); jibMesh.position.set(4500, 0, 0); jibMesh.raycast = function () {};
      jibPivot.add(jibMesh);
      mkBox(jibPivot, 520, 520, 520, 0, 0, 0, mCraneYel);                 // articulacao mastro-lanca
      var mSling = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
      var mCargaAco = new THREE.MeshLambertMaterial({ color: 0x64748b });
      var cargaGroup = new THREE.Group(); cargaGroup.visible = false; v6Root.add(cargaGroup);
      mkBox(cargaGroup, 2400, 760, 90, 0, 0, 45, mWood);                  // palete
      mkBox(cargaGroup, 2300, 680, 520, 0, 0, 350, mCargaAco);            // feixe de servico
      mkBox(cargaGroup, 70, 700, 540, -700, 0, 350, mSling);              // cintas
      mkBox(cargaGroup, 70, 700, 540, 700, 0, 350, mSling);

      function noRay() {}

      // Caminhao Munck (patio -> guindaste) + 2 PEMTs NBR 16776 / NR-18 (guarda-corpo duplo + rodape + ancoragem)
      var munckGroup = new THREE.Group(); munckGroup.visible = false; v6Root.add(munckGroup);
      mkBox(munckGroup, 6200, 2200, 420, 0, 0, 820, mTruckDk);
      mkBox(munckGroup, 1800, 2150, 1750, 2100, 0, 1620, mCont1);
      // V7.2: braco articulado do Munck (coluna giratoria + 2 lancas telescopicas) com cabo, gancho e feixe proprio
      var munckSlew = new THREE.Group(); munckSlew.position.set(-900, 0, 1030); munckGroup.add(munckSlew);
      mkBox(munckSlew, 380, 380, 1100, 0, 0, 550, mCraneYel);
      var munckA1 = new THREE.Group(); munckA1.position.set(0, 0, 1100); munckSlew.add(munckA1);
      var munckArm1 = new THREE.Mesh(gBox, mCraneYel); munckArm1.raycast = noRay; munckA1.add(munckArm1);
      var munckA2 = new THREE.Group(); munckA1.add(munckA2);
      var munckArm2 = new THREE.Mesh(gBox, mCraneBoom); munckArm2.raycast = noRay; munckA2.add(munckArm2);
      var munckCable = new THREE.Mesh(gCyl, mCable); munckCable.rotation.x = Math.PI / 2; munckCable.raycast = noRay; munckCable.visible = false;
      v6Root.add(munckCable);
      var munckHook = mkBox(v6Root, 220, 160, 220, 0, 0, 3000, mCraneYel); munckHook.visible = false;
      var munckLoad = new THREE.Group(); munckLoad.visible = false; v6Root.add(munckLoad);
      mkBox(munckLoad, 1800, 520, 380, 0, 0, 190, mCargaAco);
      mkBox(munckLoad, 60, 540, 400, -520, 0, 190, mSling);
      mkBox(munckLoad, 60, 540, 400, 520, 0, 190, mSling);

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

      // V7.2: opt = { hatMat, hatHex (null = capacete sem etiqueta de contagem), semCinto, semColete, terno, capa, prop: "prancheta" | "maleta" }
      function buildWorker(wi, mats, semCapacete, opt) {
        opt = opt || {};
        var wg = new THREE.Group();
        var upper = new THREE.Group(); upper.position.set(0, 0, WK_HIP_Z); wg.add(upper);
        mkBox(upper, 215, 340, 520, 0, 0, 220, mats.shirt);
        if (!opt.semColete) {
          mkBox(upper, 230, 352, 340, 0, 0, 220, mats.vest);
          if (!isMob) mkBox(upper, 236, 358, 45, 0, 0, 160, mats.reflect);
        }
        if (opt.terno) {
          mkBox(upper, 18, 150, 330, 109, 0, 300, mats.camisa);          // camisa branca aparente entre as lapelas
          mkBox(upper, 20, 52, 290, 119, 0, 290, mats.gravata);          // gravata escura
          mkBox(upper, 222, 346, 26, 0, 0, 470, mats.camisa);            // colarinho
        }
        if (opt.capa) mkBox(upper, 300, 430, 620, -14, 0, 190, mats.capa);
        if (!semCapacete && !opt.semCinto) {
          mkBox(upper, 240, 362, 60, 0, 0, 30, mats.harness);
          if (!isMob) {
            mkBox(upper, 30, 40, 470, 119, 95, 235, mats.harness);
            mkBox(upper, 30, 40, 470, 119, -95, 235, mats.harness);
            mkBox(upper, 30, 300, 40, -119, 0, 330, mats.harness);
          }
        }
        var dring = mkBox(upper, 40, 60, 60, -135, 0, 400, mats.steel);
        if (opt.semCinto || opt.terno) dring.visible = false;
        var hd = new THREE.Mesh(wkHeadGeo, mats.skin); hd.position.set(0, 0, 660); hd.raycast = noRay; upper.add(hd);
        if (!semCapacete) {
          var hl = new THREE.Mesh(wkHatGeo, opt.hatMat || mats.hatWhite); hl.rotation.x = Math.PI / 2; hl.position.set(0, 0, 690); hl.raycast = noRay;
          if (opt.hatHex !== null) hl.userData.hatColorHex = opt.hatHex || "#f8fafc";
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
        // Aderecos ficam na mao ESQUERDA, fora de tools (animateWorker esconde tools a cada quadro)
        var handL = new THREE.Group(); handL.position.set(0, 0, -300); aL.el.add(handL);
        if (opt.prop === "prancheta") {
          mkBox(handL, 26, 250, 330, 46, -70, -90, mats.reflect);         // prancheta
          mkBox(handL, 12, 200, 250, 62, -70, -100, mats.hatWhite);       // folha do checklist
          mkBox(handL, 22, 90, 34, 64, -70, 60, mats.steelDk);            // prendedor
        } else if (opt.prop === "maleta") {
          mkBox(handL, 150, 22, 60, 0, 0, -30, mats.couro);               // alca
          mkBox(handL, 470, 116, 300, 0, 0, -215, mats.couro);            // corpo de couro escuro
          mkBox(handL, 410, 86, 34, 0, 0, -58, mats.nota);                // macos de notas verdes na abertura
          mkBox(handL, 34, 90, 38, -110, 0, -57, mats.cinta);             // cintas de papel dos macos
          mkBox(handL, 34, 90, 38, 110, 0, -57, mats.cinta);
          mkBox(handL, 38, 14, 46, -120, 61, -96, mats.ouro);             // fechos dourados
          mkBox(handL, 38, 14, 46, 120, 61, -96, mats.ouro);
          var tampa = mkBox(handL, 470, 14, 150, 0, -96, -22, mats.couro); // tampa entreaberta
          tampa.rotation.x = -0.55;
        }
        wg.scale.setScalar(WK_SCALE);
        return {
          idx: wi, grp: wg, upper: upper, lArm: aL.sh, rArm: aR.sh, lEl: aL.el, rEl: aR.el, legL: lL, legR: lR,
          hand: hand, handL: handL, prop: opt.prop || null, tools: tools, visor: visor, dring: dring,
          phase: wi * 0.92, hatHex: semCapacete ? null : (opt.hatHex === null ? null : (opt.hatHex || "#f8fafc")),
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
      var mEngHero = new THREE.MeshLambertMaterial({ color: 0x0f766e });      // V7.2: engenheiro da estacao em destaque
      [-2600, 0, 2600].forEach(function (dx, i) {
        var engMats = {}; Object.keys(wkMats).forEach(function (k) { engMats[k] = wkMats[k]; });
        var mEngI = i === 1 ? mEngHero : mEngShirt;
        engMats.shirt = mEngI; engMats.vest = mEngI; engMats.reflect = mEngI;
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
        var andar = ps.mode === "andar", w = andar ? Math.sin(t * 7.5 + ph) : 0;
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
        } else if (andar) {
          L.yaw.rotation.z = 0; R.yaw.rotation.z = 0;
          L.th.rotation.y = 0.55 * w; R.th.rotation.y = -0.55 * w;
          L.sn.rotation.y = 0.9 * Math.max(0, -w); R.sn.rotation.y = 0.9 * Math.max(0, w);
          wk.upper.rotation.y = 0.05;
        } else {
          L.yaw.rotation.z = 0; R.yaw.rotation.z = 0; L.th.rotation.y = 0; R.th.rotation.y = 0; L.sn.rotation.y = 0; R.sn.rotation.y = 0;
          wk.upper.rotation.y = ps.task === "martelete" ? 0.22 : 0.04;
        }
        var k = t - wk.strikeT0, task = ps.task, sh = 0, el = 0, shL = sit ? -0.40 : 0, elL = sit ? -0.60 : 0, rx = 0;
        if (andar) { sh = 0.42 * w; shL = -0.42 * w; el = -0.22; elL = -0.22; }      // V7.2: bracos balancam em oposicao as pernas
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
        else if (task === "prancheta") { sh = -0.62; el = -1.12 + 0.07 * Math.sin(t * 9 + ph); }                 // anota no checklist
        else if (task === "aperto_mao") { sh = -1.05; el = -0.42 + 0.10 * Math.sin(t * 9.5); }                    // mao direita estendida, sacudindo
        else if (task === "palmas") {                                                                              // maos acima da cabeca, batendo
          var cp = 0.5 + 0.5 * Math.sin(t * 13 + ph);
          sh = -2.45; shL = -2.45; el = -0.50 - 0.20 * cp; elL = el; rx = 0.12 + 0.34 * cp;
        }
        else if (task === "comemorar") {                                                                           // bracos em V, acenando
          sh = -2.75 + 0.22 * Math.sin(t * 6.2 + ph); shL = -2.75 + 0.22 * Math.sin(t * 6.2 + ph + 1.4); el = -0.20; elL = -0.20; rx = -0.32;
        }
        if (wk.prop === "prancheta") { shL = -0.55; elL = -1.25; }                  // antebraco esquerdo a frente, segurando a prancheta
        else if (wk.prop === "maleta") { shL = andar ? -0.10 * w : 0.03; elL = 0; }  // braco esquerdo estendido com a maleta
        wk.rArm.rotation.y = sh; wk.rEl.rotation.y = el; wk.lArm.rotation.y = shL; wk.lEl.rotation.y = elL;
        wk.rArm.rotation.x = -rx; wk.lArm.rotation.x = wk.prop ? 0 : rx;
        for (var tk in wk.tools) wk.tools[tk].visible = (tk === task);
        wk.visor.visible = task === "tocha";
        var pulo = ps.jump ? ps.jump * Math.pow(Math.max(0, Math.sin(t * 6.4 + ph * 1.7)), 2) : 0;
        if (ps.base !== undefined) wk.grp.position.z = ps.base + pulo + ((task === "martelete" && k < 0.9) ? 6 * Math.sin(k * 170) : 0);
      }

      var SEAT_ORDER = [0, 2, 3, 4, 6, 7], SEAT_TASK = ["chave", "chave", "martelo", "chave", "martelo", "parafusadeira"];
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

      // Engenheiro de Calhas e Goteiras (articulado, capacete azul #1d4ed8, prancheta) + Entrega Finale (Cliente + Engenheiro)
      var blueInspectorGroup = new THREE.Group();
      blueInspectorGroup.visible = false;
      v6Root.add(blueInspectorGroup);
      // V7.2: Engenheiro de Calhas e Goteiras = personagem articulado completo (UNICO capacete azul #1d4ed8, colete azul, capa e prancheta)
      var mBlueHat = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
      var blueMats = {}; Object.keys(wkMats).forEach(function (k) { blueMats[k] = wkMats[k]; });
      blueMats.shirt = new THREE.MeshLambertMaterial({ color: 0x1e3a8a });
      blueMats.vest = new THREE.MeshLambertMaterial({ color: 0x1d4ed8 });
      blueMats.capa = new THREE.MeshLambertMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.52, depthWrite: false });
      var blueInspectorWk = buildWorker(200, blueMats, false, { hatMat: mBlueHat, hatHex: "#1d4ed8", semCinto: true, capa: true, prop: "prancheta" });
      blueInspectorWk.pose = { mode: "pe", task: "parado", base: 0 };
      blueInspectorGroup.add(blueInspectorWk.grp);
      var blueTag = mkWallBanner(blueInspectorGroup, 0, 0, 2300, "Eng. Calhas e Goteiras", "#1e3a8a", "#60a5fa");
      blueTag.scale.set(2700, 600, 1);

      // Circuito continuo: P 8.00..8.63 percorre inteiro ao lado externo das 5 descidas Fila A (visivel na chuva), depois Fila B e interior
      var BLUE_SEG = [], BLUE_T = 0;
      (function () {
        var yi = 1500, yo = -1850, pts = [];
        function add(x, y, stop, look, spd) { pts.push({ x: x, y: y, stop: stop || 0, look: look || 0, spd: spd || 650 }); }
        add(-2000, yo, 0, Math.PI / 2, 650);
        add(1500, yo, 4.2, Math.PI / 2, 650);
        add(15000, yo, 4.5, Math.PI / 2, 650);
        add(30000, yo, 4.5, Math.PI / 2, 650);
        add(45000, yo, 4.5, Math.PI / 2, 650);
        add(58800, yo, 5.0, Math.PI / 2, 7200);
        add(62200, yo, 0, 0, 7200);
        add(62200, Y1 - yo, 0, 0, 7200);
        add(45000, Y1 - yo, 0.25, -Math.PI / 2, 7200);
        add(30000, Y1 - yo, 0.25, -Math.PI / 2, 7200);
        add(15000, Y1 - yo, 0.25, -Math.PI / 2, 7200);
        add(-2200, Y1 - yo, 0, 0, 7200);
        add(-3000, Y_MID, 0, 0, 7200);
        add(900, Y_MID, 0, 0, 7200);
        add(1200, yi, 0.25, -Math.PI / 2, 7200);
        add(15000, yi, 0.25, -Math.PI / 2, 7200);
        add(30000, yi, 0.25, -Math.PI / 2, 7200);
        add(45000, yi, 0.25, -Math.PI / 2, 7200);
        add(58800, yi, 0.25, -Math.PI / 2, 7200);
        add(58800, Y1 - yi, 0.25, Math.PI / 2, 7200);
        add(45000, Y1 - yi, 0.25, Math.PI / 2, 7200);
        add(30000, Y1 - yi, 0.25, Math.PI / 2, 7200);
        add(15000, Y1 - yi, 0.25, Math.PI / 2, 7200);
        add(1200, Y1 - yi, 0.25, Math.PI / 2, 7200);
        add(900, Y_MID, 0, 0, 7200);
        add(-3000, Y_MID, 0, 0, 7200);
        for (var i = 0; i < pts.length; i++) {
          var a = pts[i], b = pts[(i + 1) % pts.length], d = Math.hypot(b.x - a.x, b.y - a.y);
          if (a.stop) { BLUE_SEG.push({ t0: BLUE_T, dur: a.stop, ax: a.x, ay: a.y, bx: a.x, by: a.y, yaw: a.look, stop: true }); BLUE_T += a.stop; }
          var dtS = d / a.spd;
          BLUE_SEG.push({ t0: BLUE_T, dur: dtS, ax: a.x, ay: a.y, bx: b.x, by: b.y, yaw: Math.atan2(b.y - a.y, b.x - a.x), stop: false });
          BLUE_T += dtS;
        }
      })();

      var _blueTau = 0, _blueSync = true;
      function blueTauOf(P) { return clamp((P - 8.0) / 0.8667, 0, 0.9995) * BLUE_T; }       // pose pura de P (arrasto, automacao, embed)
      function placeBlue(tau) {
        tau = ((tau % BLUE_T) + BLUE_T) % BLUE_T;
        var s = BLUE_SEG[BLUE_SEG.length - 1];
        for (var i = 0; i < BLUE_SEG.length; i++) { if (tau < BLUE_SEG[i].t0 + BLUE_SEG[i].dur) { s = BLUE_SEG[i]; break; } }
        var k = s.dur > 0 ? clamp((tau - s.t0) / s.dur, 0, 1) : 0;
        blueInspectorGroup.position.set(lerp(s.ax, s.bx, k), lerp(s.ay, s.by, k), 0);
        blueInspectorGroup.rotation.z = s.yaw;
        blueInspectorWk.pose.mode = s.stop ? "pe" : "andar";
        blueInspectorWk.pose.task = s.stop ? "prancheta" : "parado";
      }
      blueTag.visible = true;

      // ---------- V7.2 · Grand Finale (F8.ENTREGA): Cliente de terno com a maleta + Engenheiro-Chefe + palmas da equipe ----------
      var finaleGroup = new THREE.Group(); finaleGroup.visible = false; v6Root.add(finaleGroup);
      var cliMats = {}; Object.keys(wkMats).forEach(function (k) { cliMats[k] = wkMats[k]; });
      cliMats.shirt = new THREE.MeshLambertMaterial({ color: 0x111827 });        // terno preto #111827
      cliMats.pants = cliMats.shirt;
      cliMats.glove = wkMats.skin;                                               // maos sem luva
      cliMats.camisa = new THREE.MeshLambertMaterial({ color: 0xf8fafc });       // camisa branca #f8fafc
      cliMats.gravata = new THREE.MeshLambertMaterial({ color: 0x1f2937 });      // gravata escura
      cliMats.couro = new THREE.MeshLambertMaterial({ color: 0x3b2314 });
      cliMats.ouro = new THREE.MeshLambertMaterial({ color: 0xd4a017 });
      cliMats.nota = new THREE.MeshLambertMaterial({ color: 0x16a34a });
      cliMats.cinta = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
      // semCapacete = true: o Cliente nao entra na contagem de capacetes (whiteHatCount segue 8)
      var clientWk = buildWorker(300, cliMats, true, { terno: true, semColete: true, prop: "maleta" });
      var chMats = {}; Object.keys(wkMats).forEach(function (k) { chMats[k] = wkMats[k]; });
      chMats.shirt = mEngShirt; chMats.vest = new THREE.MeshLambertMaterial({ color: 0x166534 });
      // Engenheiro-Chefe: capacete branco SEM etiqueta hatColorHex e fora de workersV6Group (nao altera whiteHats nem blueHats)
      var chiefWk = buildWorker(301, chMats, false, { hatHex: null, semCinto: true });
      clientWk.pose = { mode: "pe", task: "parado", base: 0 };
      chiefWk.pose = { mode: "pe", task: "parado", base: 0 };
      finaleGroup.add(clientWk.grp, chiefWk.grp);
      var FIN = { P0: 8.8667, P1: 9.0, PW: 8.80, T_WALK: 3.4, T_APL: 4.6, T_SHAKE1: 6.6, T_PLAY: 9.5, T_LOOP: 13.0,
                  CX: -2900, RX: 1900, RY: 3900, CHIEF_X: -2500, CLI_X0: -8200, CLI_X1: -3380,
                  ANG: [-88, -65, -40, -15, 15, 40, 65, 88] };
      var entregaSub = subById["F8.ENTREGA"] || null;
      var FIN_SEM = Math.round(Number(entregaSub && entregaSub.tempo && entregaSub.tempo.sem_fim) || 14);
      var FIN_L1 = "OBRA CONCLUÍDA", FIN_L2 = "Preço Total: " + fmtBrlInt(ES3_TOTAL), FIN_L3 = "Tempo de Obra: " + FIN_SEM + " semanas";
      var finCv = document.createElement("canvas"); finCv.width = 1024; finCv.height = 288;
      var finTex = new THREE.CanvasTexture(finCv), _finLang = null;
      function drawFinBanner() {
        var k = finCv.getContext("2d");
        k.clearRect(0, 0, 1024, 288);
        k.fillStyle = "#052e16"; k.fillRect(6, 6, 1012, 276);
        k.strokeStyle = "#22c55e"; k.lineWidth = 10; k.strokeRect(6, 6, 1012, 276);
        k.textAlign = "center"; k.textBaseline = "middle";
        k.font = "800 92px Segoe UI, sans-serif"; k.fillStyle = "#f8fafc";
        k.fillText(trS(FIN_L1), 512, 96, 960);
        k.fillStyle = "#22c55e"; k.fillRect(112, 160, 800, 4);
        k.font = "700 40px Segoe UI, sans-serif"; k.fillStyle = "#bbf7d0";
        k.fillText(trS(FIN_L2) + " · " + trS(FIN_L3), 512, 220, 960);
        finTex.needsUpdate = true;
      }
      var finSpr = new THREE.Sprite(new THREE.SpriteMaterial({ map: finTex, transparent: true, depthTest: false }));
      finSpr.position.set(FIN.CX, Y_MID, 2880); finSpr.scale.set(5200, 1462, 1); finSpr.renderOrder = 22; finSpr.visible = false; finSpr.raycast = noRay;
      finaleGroup.add(finSpr);
      var entregaCard = ctx.el("v72-entrega");            // cartao do host (index.html): o motor so mostra e esconde
      function showEntrega(on) {
        if (!entregaCard) return;
        var was = entregaCard.hidden;
        entregaCard.hidden = !on;
        if (on && was && window.__trEl) window.__trEl(entregaCard);
      }
      var _finTau = 0, _finClock = 0, _apNext = 0, _finRev = false, _finFs = { x: 0, y: 0, yaw: 0 };
      function finaleSpot(wi, P, ps, o) {      // operario wi na transicao (8.80 a 8.8667) e no semicirculo voltado para a dupla
        var a = FIN.ANG[wi] * Math.PI / 180, sx = FIN.CX + FIN.RX * Math.cos(a), sy = Y_MID + FIN.RY * Math.sin(a);
        var lx = 1600 + wi * 1200, ly = -3200, wx = -2600, wy = -2600;
        var u = smoothstep(clamp((P - FIN.PW) / (FIN.P0 - FIN.PW), 0, 1));
        if (u >= 1) {
          o.x = sx; o.y = sy; o.yaw = Math.atan2(Y_MID - sy, (FIN.CX - 40) - sx);
          ps.mode = "pe";
          finalePose(wi, ps);
          return o;
        }
        var l1 = Math.hypot(wx - lx, wy - ly), l2 = Math.hypot(sx - wx, sy - wy), d = u * (l1 + l2);
        if (d < l1) { o.x = lerp(lx, wx, d / l1); o.y = lerp(ly, wy, d / l1); o.yaw = Math.atan2(wy - ly, wx - lx); }
        else { var k2 = (d - l1) / l2; o.x = lerp(wx, sx, k2); o.y = lerp(wy, sy, k2); o.yaw = Math.atan2(sy - wy, sx - wx); }
        ps.mode = u > 0 ? "andar" : "pe";
        return o;
      }
      function finalePose(wi, ps) {            // tarefa do operario em funcao do tempo de cena
        if (_finTau >= FIN.T_APL) { ps.task = ((wi + Math.floor(_finTau / 2.4)) % 3 === 0) ? "comemorar" : "palmas"; ps.jump = 95 + 12 * (wi % 3); }
        else { ps.task = "parado"; ps.jump = 0; }
      }
      function finaleApply(P, vivoRelogio) {   // dupla (Cliente + Chefe), faixa e card. Parado ou tocando: tau = f(P); pausado com gente: relogio em laco
        var on = P >= FIN.P0 && P < FIN.P1;
        finaleGroup.visible = on;
        if (!on) { showEntrega(false); finSpr.visible = false; _finClock = 0; _finTau = 0; _finRev = false; return; }
        var tau = vivoRelogio ? (_finClock < FIN.T_PLAY ? _finClock : (FIN.T_APL + ((_finClock - FIN.T_APL) % (FIN.T_LOOP - FIN.T_APL)))) : clamp((P - FIN.P0) / (FIN.P1 - FIN.P0), 0, 1) * FIN.T_PLAY;
        _finTau = tau;
        var kw = clamp(tau / FIN.T_WALK, 0, 1), cx = lerp(FIN.CLI_X0, FIN.CLI_X1, 1 - Math.pow(1 - kw, 1.6));
        clientWk.grp.position.set(cx, Y_MID, 0); clientWk.grp.rotation.z = 0;
        chiefWk.grp.position.set(FIN.CHIEF_X, Y_MID, 0); chiefWk.grp.rotation.z = Math.PI;
        var aperto = tau >= FIN.T_WALK && tau < FIN.T_SHAKE1;
        clientWk.pose.mode = kw < 1 ? "andar" : "pe";
        clientWk.pose.task = aperto ? "aperto_mao" : "parado";
        chiefWk.pose.mode = "pe";
        chiefWk.pose.task = aperto ? "aperto_mao" : (tau < FIN.T_WALK ? "sinal" : "palmas");
        chiefWk.pose.jump = 0;
        var lang = document.documentElement.lang || "pt";
        if (lang !== _finLang) { _finLang = lang; drawFinBanner(); }
        // Faixa e cartao: parado ou tocando valem por tau (funcao de P); no laco vivo, depois de revelados ficam ate sair da etapa
        var kb = smoothstep(clamp((tau - FIN.T_WALK) / 0.7, 0, 1));
        if (!vivoRelogio) _finRev = false; else if (kb >= 1) _finRev = true;
        if (_finRev) kb = 1;
        finSpr.visible = kb > 0;
        finSpr.scale.set(5200 * (0.3 + 0.7 * kb), 1462 * (0.3 + 0.7 * kb), 1);
        showEntrega(kb > 0 && ctx.isModo4D() && !microOn());
      }
      function fireAplausos() {
        var now = performance.now();
        if (!SfxEngine.enabled || now < _apNext || (now - _lastScrubTs) < 900) return;
        _apNext = now + 2900;
        _tv.set(FIN.CX, Y_MID, 1500);
        var dA = _tv.distanceTo(listenerPos()) / 1000 * distScale();
        SfxEngine.play("aplausos", { bus: "amb", massaKg: 260, dur: 3.2, dens: 24, distGain: Math.max(0.35, sfxDistGain(dA)), src: "fin", bypassThrottle: true });
      }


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
      var rainLines = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.85, depthWrite: false }));
      // Pre-popular gotas ja visiveis mesmo antes do primeiro tickDynamic
      for (var r0i = 0; r0i < RAIN_COUNT; r0i++) {
        var rb = r0i * 3, rk = r0i * 6;
        rainSeeds[rb] = -14000 + Math.random() * 88000;
        rainSeeds[rb + 1] = -20000 + Math.random() * 54000;
        rainPos[rk] = rainSeeds[rb]; rainPos[rk + 1] = rainSeeds[rb + 1]; rainPos[rk + 2] = rainSeeds[rb + 2];
        rainPos[rk + 3] = rainSeeds[rb] - 140; rainPos[rk + 4] = rainSeeds[rb + 1] - 40; rainPos[rk + 5] = rainSeeds[rb + 2] + 1150;
      }
      rainGeo.getAttribute("position").needsUpdate = true;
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
      // Lamina em V (0,5% declividade longitudinal rumo aos 5 funis nos eixos 1, 3, 5, 7, 9) nas calhas A e B
      var gutterWaterSegs = [];
      var mSplash = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.72, depthWrite: false });
      [385, Y1 - 385].forEach(function (yg) {
        for (var xi = 0; xi < 8; xi++) {
          var xMid = xi * 7500 + 3750;
          var dirS = (xi % 2 === 0) ? -0.005 : 0.005; // cai para o eixo par mais proximo (1, 3, 5, 7, 9)
          var segW = mkBox(waterFlowGroup, 7520, 230, 95, xMid, yg, 11292, mGutterWater);
          segW.rotation.y = dirS;
          gutterWaterSegs.push(segW);
        }
      });
      // 10 Prumadas translucidas + anel de escoamento/respingo no pe
      var downWaterMeshes = [], splashRings = [];
      [0, 15000, 30000, 45000, 60000].forEach(function (xc, ixc) {
        var rThin = (ixc === 0 || ixc === 4) ? 28 : 52;
        [195, Y1 - 195].forEach(function (yc) {
          var dm = new THREE.Mesh(gCyl, mGutterWater);
          dm.scale.set(rThin, 9400, rThin);
          dm.position.set(xc + 185, yc, 6510);
          dm.rotation.x = Math.PI / 2;
          dm.raycast = noRay;
          waterFlowGroup.add(dm);
          downWaterMeshes.push(dm);
          var sp = new THREE.Mesh(gCyl, mSplash);
          sp.rotation.x = Math.PI / 2;
          sp.scale.set(340, 24, 340);
          sp.position.set(xc + 185, yc, 42);
          sp.raycast = noRay;
          waterFlowGroup.add(sp);
          splashRings.push(sp);
        });
      });

      rainLines.frustumCulled = false;   // V7.2: a chuva nao pode sumir por recorte de camera (esfera envolvente calculada com posicoes antigas)
      // ---------- V7.2 · Fase 8: agua legivel (enxurrada nas duas aguas, corrente nas calhas, golfadas nas prumadas, saidas de piso) ----------
      function roofTop(y) { return 11476 + 0.10285 * Math.max(0, Math.min(y - 250, Y1 - 250 - y)); }   // face superior da telha
      var PRUM_X = [0, 15000, 30000, 45000, 60000], SAIDA_DY = 650;
      // Saidas de piso: bica + caixa de dissipacao por fora da parede, no pe de cada prumada (representacao didatica do deságue)
      var saidasGroup = new THREE.Group(); saidasGroup.visible = false; v6Root.add(saidasGroup);
      var mSaida = new THREE.MeshLambertMaterial({ color: 0x94a3b8 }), mPvc = new THREE.MeshLambertMaterial({ color: 0xe5e7eb });
      var mPoca = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55, depthWrite: false });
      var pocas = [];
      PRUM_X.forEach(function (xc) {
        [[-SAIDA_DY, -1], [Y1 + SAIDA_DY, 1]].forEach(function (q) {
          var x = xc + 185, y = q[0], dir = q[1];
          mkBox(saidasGroup, 760, 760, 110, x, y, 55, mSaida);                    // caixa de dissipacao
          mkBox(saidasGroup, 120, 380, 120, x, y - dir * 330, 330, mPvc);         // bica saindo da parede
          var pc = new THREE.Mesh(gCyl, mPoca); pc.rotation.x = Math.PI / 2; pc.scale.set(300, 12, 300); pc.position.set(x, y, 118); pc.raycast = noRay;
          waterFlowGroup.add(pc);
          var es = mkBox(waterFlowGroup, 300, 1700, 10, x, y + dir * 1230, 14, mPoca); // escorrimento para o terreno
          pocas.push({ pc: pc, es: es, x: x, y: y, dir: dir });
        });
      });
      // Discos largos de poça reluzente nos pes das 5 prumadas externas da Fila A
      var mPocaExt = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.42, depthWrite: false });
      var gPocaDisc = new THREE.CircleGeometry(1350, 24);
      PRUM_X.forEach(function (xc) {
        var pd = new THREE.Mesh(gPocaDisc, mPocaExt);
        pd.position.set(xc + 185, -1150, 36);
        pd.raycast = noRay;
        waterFlowGroup.add(pd);
      });
      // Funis no topo das prumadas (onde a calha entrega a agua)
      downWaterMeshes.forEach(function (dm) {
        var fn = new THREE.Mesh(gCyl, mGutterWater); fn.rotation.x = Math.PI / 2; fn.scale.set(120, 170, 120);
        fn.position.set(dm.position.x, dm.position.y, 11215); fn.raycast = noRay;
        waterFlowGroup.add(fn);
      });
      var WFX_RUN = isMob ? 180 : 520, WFX_RIP = 80, WFX_SLUG = 60, WFX_OUT = 100, WFX_N = WFX_RUN + WFX_RIP + WFX_SLUG + WFX_OUT;
      var mWfx = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.8, depthWrite: false });
      var wfxInst = new THREE.InstancedMesh(gBox, mWfx, WFX_N);
      wfxInst.raycast = noRay; wfxInst.frustumCulled = false;
      waterFlowGroup.add(wfxInst);
      var wfxSeed = new Float32Array(WFX_N * 3);
      for (var wq = 0; wq < WFX_N * 3; wq++) wfxSeed[wq] = Math.random();
      var _wqA = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1025, 0, 0)), _wqB = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.1025, 0, 0));
      var _wqI = new THREE.Quaternion(), _wp = new THREE.Vector3(), _ws = new THREE.Vector3(), _wm = new THREE.Matrix4(), _wfxT = 0;
      function frac(v) { return v - Math.floor(v); }
      // Tudo aqui sao malhas proprias: nada passa por spawnDustBurst (o contador de particulas do arrasto fica em zero)
      function stepWater(dt) {
        var kI = clamp(rainIntensityMmH / 178, 0.35, 1.6), i, n = 0, a, b, c, v, x, y, z;
        _wfxT += dt * kI;
        var t = _wfxT;
        for (i = 0; i < WFX_RUN; i++, n++) {                 // enxurrada: filetes descendo da cumeeira ate o beiral
          a = wfxSeed[n * 3]; b = wfxSeed[n * 3 + 1]; c = wfxSeed[n * 3 + 2];
          v = frac(b + t * (0.20 + 0.18 * c));
          y = (i & 1) ? Y_MID + 60 + v * 8000 : Y_MID - 60 - v * 8000;
          _wp.set(a * 60000, y, roofTop(y) + 72);
          _ws.set(46 + 34 * c, 420 + 620 * v, 9);
          _wm.compose(_wp, (i & 1) ? _wqB : _wqA, _ws);
          wfxInst.setMatrixAt(n, _wm);
        }
        for (i = 0; i < WFX_RIP; i++, n++) {                 // calhas: a corrente acelera no sentido do bocal mais proximo
          b = wfxSeed[n * 3 + 1]; c = wfxSeed[n * 3 + 2];
          var sg = (i >> 1) % 8, xo = PRUM_X[(sg + 1) >> 1], dr = (sg % 2 === 0) ? 1 : -1;
          v = frac(b + t * (0.30 + 0.12 * c));
          _wp.set(xo + dr * 7500 * (1 - v) * (1 - 0.35 * v), (i & 1) ? Y1 - 385 : 385, 11290 + 66);
          _ws.set(170 + 520 * (1 - v), 150, 14);
          _wm.compose(_wp, _wqI, _ws);
          wfxInst.setMatrixAt(n, _wm);
        }
        for (i = 0; i < WFX_SLUG; i++, n++) {                // prumadas: golfadas descendo dentro do tubo translucido
          b = wfxSeed[n * 3 + 1]; c = wfxSeed[n * 3 + 2];
          var pp = i % 10, rr = (pp < 2 || pp > 7) ? 28 : 52;
          v = frac(b + t * (0.85 + 0.30 * c));
          _wp.set(PRUM_X[pp >> 1] + 185, (pp & 1) ? Y1 - 195 : 195, 11150 - v * 9300);
          _ws.set(rr * 2.3, rr * 2.3, 420 + 260 * c);
          _wm.compose(_wp, _wqI, _ws);
          wfxInst.setMatrixAt(n, _wm);
        }
        for (i = 0; i < WFX_OUT; i++, n++) {                 // saidas de piso: jato da bica + respingos
          a = wfxSeed[n * 3]; b = wfxSeed[n * 3 + 1]; c = wfxSeed[n * 3 + 2];
          var pq = pocas[i % 10], j = (i / 10) | 0;
          if (j < 4) {
            v = frac(b + t * 1.7);
            _wp.set(pq.x + (a - 0.5) * 60, pq.y - pq.dir * 150 + pq.dir * v * 170, 300 - v * v * 180);
            _ws.set(64, 64, 120);
          } else {
            v = frac(b + t * (1.3 + 0.5 * c));
            var an = a * 6.2832, rd = v * (240 + 260 * c);
            _wp.set(pq.x + Math.cos(an) * rd, pq.y + Math.sin(an) * rd, 125 + 4 * (220 + 220 * c) * v * (1 - v));
            _ws.setScalar(52 * (1 - 0.55 * v));
          }
          _wm.compose(_wp, _wqI, _ws);
          wfxInst.setMatrixAt(n, _wm);
        }
        wfxInst.instanceMatrix.needsUpdate = true;
        var pul = 0.5 + 0.5 * Math.sin(t * 5.1);
        for (i = 0; i < pocas.length; i++) {
          var rp = 330 + 60 * Math.sin(t * 4.3 + i);
          pocas[i].pc.scale.set(rp, 12, rp);
          pocas[i].es.scale.y = 1500 + 260 * Math.sin(t * 2.1 + i * 1.7);
        }
        mPoca.opacity = 0.45 + 0.18 * pul;
      }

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
        var startY = Math.round(hostRect.height + 8);
        counts.forEach(function (cnt, bIdx) {
          var trgRect = buckets[bIdx].getBoundingClientRect();
          var tx = trgRect.left - hostRect.left + trgRect.width * 0.5;
          var ty = Math.min(hostRect.height - 2, trgRect.bottom - hostRect.top + 2);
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
          var chipPed = P < 0 ? ("<li data-open-pedido='1' style='cursor:pointer;background:#eff6ff;border-color:#38bdf8;color:#184980;font-weight:700'>" + _uBtn3("lightbulb", "2 módulos registrados") + "</li>") : "";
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
            + "<ul class='of-list'>" + chipPed + feSubs.map(function (s) {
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
        if (hostEl.querySelector("[data-open-pedido]")) hostEl.querySelector("[data-open-pedido]").onclick = function () { _pedidoClosed = false; syncPedidoHud(lastRenderedP); if (isSheet) closeSidebarMode(); };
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

      // ---------- 6. HUD Hidraulico, Volume & Cartoes Pedido/Entrega ----------
      var _pedidoClosed = false;
      function buildPedidoHtml() {
        var _ui = window.uiIco || function () { return ""; };
        var _uB = window.uiBtnHtml || function (n, l) { return "<span class='ui-lbl'>" + l + "</span>"; };
        return "<div class='ped-head'><div class='ped-head-l'>" + _ui("building-2") + "<div><div class='ped-kick'>SET0418 · EESC-USP · IAU0410</div><h3 id='v72-ped-tit' class='ped-tit'>Novo Pedido · Projeto nº 49</h3></div></div>"
          + "<button type='button' class='ped-x has-ico ico-only' aria-label='Fechar pedido'>" + _ui("x") + "</button></div>"
          + "<div class='ped-sec'>" + _ui("map") + "<div><h4>Localização</h4><ul><li>São Carlos – SP</li><li>Vento básico V0 = 40 m/s (NBR 6123)</li><li>Chuva intensa: premissa I = 178 mm/h (NBR 10844), a confirmar</li><li>Logística rodoviária a partir do interior de SP</li></ul></div></div>"
          + "<div class='ped-sec'>" + _ui("square") + "<div><h4>Terreno (lote industrial)</h4><ul><li>111,00 × 75,00 m</li><li>Área 8.325,0 m²</li><li>O canteiro é desenhado dentro deste lote</li></ul></div></div>"
          + "<div class='ped-sec'>" + _ui("warehouse") + "<div><h4>Galpão (restrições fixas)</h4><ul><li>60,00 × 16,62 m</li><li>997,2 m²</li><li>Vão entre trilhos A = 15,50 m</li><li>H = 7,00 m</li><li>Ponte Q = 160 kN</li></ul></div></div>"
          + "<div id='v72-ideias' class='ped-sec'>" + _ui("lightbulb") + "<div><h4>Próximos módulos</h4><ul>"
          + "<li>Calha e condutores: declividade ainda não calculada (0,5% fixo; DN150 sem ábaco)</li>"
          + "<li data-tip='O 4D mantém os blocos B1 já adotados no projeto estrutural'>Fundações: SPT, estacas e blocos ficam para o módulo seguinte</li>"
          + "</ul></div></div>"
          + "<button type='button' class='ped-btn has-ico'>" + _uB("check", "Registrar restrições e abrir o canteiro") + "</button>";
      }
      function syncPedidoHud(P) {
        var desk = ctx.el("v72-pedido"), mob = ctx.el("sheet-pedido");
        if (!desk && !mob) return;
        if (P <= -0.95) _pedidoClosed = false;
        var microOn = !!(window.__m72 && window.__m72.isActive && window.__m72.isActive());
        var show = ctx.isModo4D() && P >= -1.0 && P < -0.58 && !_pedidoClosed && !microOn;
        var isM = !!(ctx.isMobile && ctx.isMobile());
        if (desk) desk.hidden = !show || isM;
        if (mob) mob.hidden = !show || !isM;
        if (!show) return;
        var tgt = isM ? mob : desk;
        if (tgt && !tgt._built) {
          tgt.innerHTML = buildPedidoHtml();
          tgt._built = true;
          var closeFn = function () { _pedidoClosed = true; syncPedidoHud(lastRenderedP); };
          if (tgt.querySelector(".ped-x")) tgt.querySelector(".ped-x").onclick = closeFn;
          if (tgt.querySelector(".ped-btn")) tgt.querySelector(".ped-btn").onclick = closeFn;
        }
        if (tgt && window.__trEl) window.__trEl(tgt);
      }

      var rainIntensityMmH = 178;
      var checkedGoteiras = 0;
      function updateHydraulicHud(P, sub) {
        var hud = ctx.el("v6-hydro-hud");
        if (!hud) return;
        var show = P >= 8.0 && P < 8.87 && ctx.isModo4D() && !(window.__m72 && window.__m72.isActive && window.__m72.isActive());
        hud.hidden = !show;
        if (!show) return;
        var aProj = 8.06, hDes = 0.80, bLen = 60.0;
        var area = (aProj + hDes * 0.5) * bLen; // 507.6 m2
        var qCalha = (rainIntensityMmH * area) / 60;
        var qTot = qCalha * 2;
        var qCrit = qCalha / 8; // 7.5 m trecho critico
        var v5m3 = (qTot * 5) / 1000;
        var ratio = clamp(rainIntensityMmH / 178, 0.2, 1.8);
        var lamina = 26.3 * Math.pow(ratio, 0.6);
        var hEffM = (110 + lamina) / 1000;
        var qCapFD = 0.61 * 0.01767 * Math.sqrt(2 * 9.81 * hEffM) * 60000;
        var occPct = (qCrit * 2 / qCapFD) * 100;
        var nChk = Math.max(P < 8.67 ? 0 : (P < 8.87 ? Math.min(6, Math.floor(((P - 8.67) / 0.20) * 6)) : 6), (typeof P === "number" && P >= 8.0) ? Math.min(6, Math.floor(((P - 8.0) / 0.44) * 6) + 1) : 0);
        checkedGoteiras = nChk;
        if (ctx.el("vh-intensity-val")) ctx.el("vh-intensity-val").textContent = rainIntensityMmH + " mm/h";
        if (ctx.el("vh-qcalha")) ctx.el("vh-qcalha").textContent = ctx.pt(qCalha, 1) + " L/min (" + ctx.pt(qTot, 1) + " total · 10 DN150: 4 cantos " + ctx.pt(qCrit, 1) + " / 6 int. " + ctx.pt(qCrit * 2, 1) + " L/min)";
        if (ctx.el("vh-vol")) ctx.el("vh-vol").textContent = ctx.pt(v5m3, 1) + " m³ (evento de 5 min, duas águas)";
        if (ctx.el("vh-lamina")) ctx.el("vh-lamina").textContent = ctx.pt(lamina, 1) + " mm na calha (aba 160 mm · decliv. 0,5% · ábaco NBR 10844 p/ funil)";
        if (ctx.el("vh-cap")) ctx.el("vh-cap").textContent = "DN150 · Dantas (funil 110 mm): Qcap≈" + Math.round(qCapFD).toLocaleString("pt-BR") + " L/min · uso " + fmtPct1(occPct);
        if (ctx.el("vh-check-status")) ctx.el("vh-check-status").textContent = "Checklist goteiras: " + nChk + "/6 pontos verificados (0 vazamentos)";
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
        // V7.2: em modo 4D, para gente (nunca em automacao: a 1a linha ja devolveu false), o canteiro segue vivo com a etapa pausada.
        // Embeds mantem o limite de 20/45 s da V6.
        if (ctx.isModo4D() && !(ctx.isEmbed && ctx.isEmbed())) return true;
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
          // V7.2: kind "viva" = exclamacao alegre (2 a 3 silabas subindo, ultima longa), usada nas palmas da entrega
          var tb = ch.tb, riso = kind === "riso", viva = kind === "viva", fMax = viva ? 300 : 230;
          var n = riso ? 3 + ((Math.random() * 2) | 0) : (viva ? 2 + ((Math.random() * 2) | 0) : 3 + ((Math.random() * 6) | 0));
          var t = t0, f0 = tb.f0 * (0.94 + Math.random() * 0.14);
          for (var s = 0; s < n; s++) {
            var u = n > 1 ? s / (n - 1) : 1, last = s === n - 1;
            var dur = riso ? 0.09 : tb.syl[0] + Math.random() * (tb.syl[1] - tb.syl[0]);
            if (last && !riso) dur *= viva ? 1.7 : 1.35;
            var vg = riso ? this.VOG.a : (viva ? this.VOG[["e", "a", "E", "i"][(Math.random() * 4) | 0]] : this.VOG[this.KEYS[(Math.random() * this.KEYS.length) | 0]]);
            var fc = f0 * (1.12 - 0.20 * u) * (0.94 + Math.random() * 0.12), fe = fc;
            if (last) fe = fc * (kind === "pergunta" ? 1.26 : 0.82);
            if (riso) { fc = f0 * (1.45 - 0.11 * s); fe = fc * 0.93; }
            if (viva) { fc = f0 * (1.28 + 0.24 * u); fe = fc * (last ? 1.18 : 1.04); }
            fc = clamp(fc, 105, fMax); fe = clamp(fe, 105, fMax);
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
          var festa = this.mood === "festa";              // V7.2: na entrega a equipe so comemora
          var r = Math.random(), kind = festa ? (r < 0.72 ? "viva" : "riso") : (r < 0.06 ? "riso" : (r < 0.42 ? "pergunta" : "fala"));
          var tEnd = this.phrase(c2, now + 0.06, kind);
          var gap = (Math.random() < 0.7 ? 0.18 + Math.random() * 0.27 : 0.6 + Math.random() * 1.4) * (narr ? 2.2 : 1) * (festa ? 0.55 : 1);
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
        var ronda = _vivoPausado() && lastRenderedP >= 1 && lastRenderedP < 8;
        for (i = 0; i < whiteWorkers.length; i++) {
          wk = whiteWorkers[i];
          // V7.2: com a etapa pausada, quem esta no chao sem tarefa faz ronda curta (vai e volta 1,6 m)
          if (ronda && wk.pose && wk.pose.base === 0 && wk.pose.task === "parado" && (wk.pose.mode === "pe" || wk.pose.ronda)) {
            var pr = wk.pose;
            if (!pr.ronda) pr.ronda = { x: wk.grp.position.x, yaw: wk.grp.rotation.z };
            var qq = (_wkTime * 0.11 + wk.idx * 0.37) % 1, tri = qq < 0.5 ? qq * 2 : 2 - qq * 2, quieto = tri < 0.07 || tri > 0.93;
            wk.grp.position.x = pr.ronda.x + (tri - 0.5) * 1600;
            wk.grp.rotation.z = quieto ? pr.ronda.yaw : (qq < 0.5 ? 0 : Math.PI);
            pr.mode = quieto ? "pe" : "andar";
          }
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

      // ---------- V7.2 · Trajetoria de icamento: funcao pura de (corpo, u) ----------
      var _fo = { dx: 0, dy: 0, dz: 0, rot: 0, hx: 0, hy: 0, hz: 0 };
      var _cr = { on: false, cb: null, body: null, u: 0, ghost: 0, cyc: 0, off: null, piv: [0, 0, 0], cot: [0, 0, 0], tip: [0, 0, 0], hook: [0, 0, 0], ponte: false };
      var _mk = { on: false, mb: null, body: null, u: 0, ghost: 0, cyc: 0, off: null, sh: [0, 0, 0], cot: [0, 0, 0], tip: [0, 0, 0], hook: [0, 0, 0] };

      function approachOf(B) {              // pecas dos planos de fechamento descem 1,10 m por fora e entram de lado
        if (B._ap) return B._ap;
        var g = gidOf(B), ap = [0, 0];
        if (g === 14 || g === 8 || g === 9 || g === 15) {
          if (B.axis === "x" && Math.abs(B.cy - Y0) < 800) ap = [0, -1100];
          else if (B.axis === "x" && Math.abs(B.cy - Y1) < 800) ap = [0, 1100];
          else if (Math.abs(B.cx - X0) < 800) ap = [-1100, 0];
          else if (Math.abs(B.cx - X1) < 800) ap = [1100, 0];
        }
        B._ap = ap;
        return ap;
      }
      function emCorpo(B, r) { return B.recs ? r.sub === B.sub : r === B; }
      // Ponto de pega: o cabo desce na vertical desde o plano livre. Se o centro da peca tem barra ja assentada por cima,
      // a pega corre ao longo da peca (quartos) ou sai de lado (300 a 1100 mm). Resultado guardado no corpo (funcao pura do cronograma).
      function hookOffsetOf(B) {
        if (B._hk) return B._hk;
        var ap = approachOf(B), ex = B.axis === "x" ? 1 : 0, ey = 1 - ex, L = ex ? (B.x1 - B.x0) : (B.y1 - B.y0);
        var nx = ap[0] ? (ap[0] > 0 ? 1 : -1) : (ap[1] ? 0 : -ey), ny = ap[1] ? (ap[1] > 0 ? 1 : -1) : (ap[0] ? 0 : ex);
        var C = [[0, 0], [0, 300], [0, -300], [0.22, 0], [-0.22, 0], [0, 500], [0, -500], [0.36, 0], [-0.36, 0], [0, 800], [0, -800],
                 [0.22, 300], [-0.22, 300], [0.22, -300], [-0.22, -300], [0, 1100], [0, -1100]];
        var quem = function (r) { return r.p1 <= B.pm0 + 1e-6 && !emCorpo(B, r); };
        // 1a passada: cabo e moitao do gancho livres; 2a passada: so o cabo
        for (var pass = 0; pass < 2; pass++) {
          for (var i = 0; i < C.length; i++) {
            var x = B.cx + ex * C[i][0] * L + nx * C[i][1], y = B.cy + ey * C[i][0] * L + ny * C[i][1];
            if (segHits(x, y, Z_LIVRE, x, y, B.z1 + 450, 60, null, quem)) continue;
            if (!pass && segHits(x, y, B.z1 + 420, x, y, B.z1 + 80, 200, null, quem)) continue;
            B._hk = [x - B.cx, y - B.cy];
            return B._hk;
          }
        }
        B._hk = [0, 0]; B._hkFalha = true;
        return B._hk;
      }

      // Ponto de pega no piso. Baia ao alcance do guindaste (ate 22 m do eixo da torre): pega direto na baia.
      // Fora do alcance, o Munck entrega o feixe na faixa de entrega mais proxima (acostamento da via principal),
      // no ponto mais perto da baia. Corpo comprido em y (trelica) fica mais afastado para nao invadir a projecao do galpao.
      var R_PEGA = 22000, Y_FAIXA_N = -2600, Y_FAIXA_S = -10000;
      function pegaDe(B, cb) {
        if (B._pg) return B._pg;
        var bx = B.bayX !== undefined ? B.bayX : B.cx, by = B.bayY !== undefined ? B.bayY : -16500;
        var ax = cb.x - 500, ay = cb.y;
        if (Math.hypot(bx - ax, by - ay) > R_PEGA) {
          var half = Math.max(0, (B.y1 - B.y0) * 0.5 - 1200);
          by = (cb.modo === "lateral" ? Y_FAIXA_S : Y_FAIXA_N) - half;
          var rx = Math.sqrt(Math.max(0, R_PEGA * R_PEGA - (by - ay) * (by - ay)));
          bx = clamp(bx, ax - rx, ax + rx);
          if (cb.modo === "lateral" && Math.abs(bx - ax) < 7000) bx = ax + (bx >= ax ? 7000 : -7000);   // nunca em cima do proprio guindaste
        }
        B._pg = [bx, by];
        return B._pg;
      }
      function flightOffset(B, u, o) {
        var g = gidOf(B), h = B.z1 - B.z0;
        var bx = B.bayX !== undefined ? B.bayX : B.cx, by = B.bayY !== undefined ? B.bayY : -16500;
        var dx = 0, dy = 0, dz = 0;
        o.rot = 0;
        if (MUNCK_G[g]) {
          // Rota baixa (Munck): a peca espera no piso, 2,40 m para dentro do apoio; sobe, corre de lado e pousa. Nunca passa de +9.400.
          var pyL = (B.cy < Y_MID ? 2400 : -2400), zl = (g === 10 ? 8750 : 9050) - B.cz, zrL = 450 - B.cz;
          if (u < 0.30) { dy = pyL; dz = lerp(zrL, zl, easeOutCubic(u / 0.30)); }
          else if (u < 0.62) { dy = pyL * (1 - smoothstep((u - 0.30) / 0.32)); dz = zl; }
          else if (u < 0.92) { dz = lerp(zl, 300, smoothstep((u - 0.62) / 0.30)); }
          else { var qL = clamp((u - 0.92) / 0.08, 0, 1); dz = lerp(300, 0, qL * qL); }
          o.dx = 0; o.dy = dy; o.dz = dz;
          o.hx = B.cx; o.hy = B.cy + dy; o.hz = B.z1 + dz + 150;
          return o;
        }
        if (HOOK_PRIO[g] === undefined) {
          // Sem guindaste (bases, tirantes, fechamentos): trajetoria da V6, intacta
          var zS = Math.max(13800, B.z1 + 1800);
          if (u < 0.25) { dx = bx - B.cx; dy = by - B.cy; dz = lerp(600 - B.cz, zS - B.cz, easeOutCubic(u / 0.25)); }
          else if (u < 0.65) {
            var tV = smoothstep((u - 0.25) / 0.40), gV = B.sub && B.sub.params && B.sub.params.guindaste;
            var pvX = gV ? gV[0] : B.cx, pvY = gV ? gV[1] : 8310;
            var aV = lerp(Math.atan2(by - pvY, bx - pvX), Math.atan2(B.cy - pvY, B.cx - pvX), tV);
            var rV = lerp(Math.hypot(bx - pvX, by - pvY), Math.hypot(B.cx - pvX, B.cy - pvY), tV);
            dx = pvX + Math.cos(aV) * rV - B.cx; dy = pvY + Math.sin(aV) * rV - B.cy; dz = zS - B.cz;
          } else if (u < 0.92) { dz = lerp(zS - B.cz, 300, smoothstep((u - 0.65) / 0.27)); }
          else { var qV = clamp((u - 0.92) / 0.08, 0, 1); dz = lerp(300, 0, qV * qV); }
          o.dx = dx; o.dy = dy; o.dz = dz;
          o.hx = B.cx + dx; o.hy = B.cy + dy; o.hz = B.z1 + dz + 250;
          return o;
        }
        // Guindaste: sobe na baia, gira com a face inferior acima de +12.900, desce no ponto de aproximacao, entra de lado e pousa.
        var cb = baseDoCorpo(B), ax = cb.x - 500, ay = cb.y, ap = approachOf(B), hk = hookOffsetOf(B);
        var zc = Math.max(13800, Z_CARGA + h * 0.5) - B.cz, zr = Math.max(600, h * 0.5 + 150) - B.cz;
        var pg = pegaDe(B, cb), uu = u, rot = 0, x0 = pg[0], y0 = pg[1], kb = 0;
        if (g === 0) {
          // Pilar: nasce deitado na baia e verticaliza girando em torno da base (o gancho puxa o topo), depois sobe
          x0 = pg[0] - h * 0.5; zr = 350 - B.z0;
          if (u < 0.20) { rot = 1.5 * (1 - smoothstep(u / 0.20)); uu = 0; }
          else uu = (u - 0.20) / 0.80;
        }
        var sx = B.cx + ap[0], sy = B.cy + ap[1];
        if (uu < 0.22) { dx = x0 - B.cx; dy = y0 - B.cy; dz = lerp(zr, zc, easeOutCubic(uu / 0.22)); }
        else if (uu < 0.62) {
          var t2 = smoothstep((uu - 0.22) / 0.40);
          var a0 = Math.atan2(y0 - ay, x0 - ax), da = Math.atan2(sy - ay, sx - ax) - a0;
          if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
          var an = a0 + da * t2, rr = lerp(Math.hypot(x0 - ax, y0 - ay), Math.hypot(sx - ax, sy - ay), t2);
          dx = ax + Math.cos(an) * rr - B.cx; dy = ay + Math.sin(an) * rr - B.cy; dz = zc; kb = t2;
        } else if (uu < 0.86) { dx = ap[0]; dy = ap[1]; dz = lerp(zc, 300, smoothstep((uu - 0.62) / 0.24)); kb = 1; }
        else if (uu < 0.94) { var t4 = 1 - smoothstep((uu - 0.86) / 0.08); dx = ap[0] * t4; dy = ap[1] * t4; dz = 300; kb = 1; }
        else { var t5 = clamp((uu - 0.94) / 0.06, 0, 1); dz = lerp(300, 0, t5 * t5); kb = 1; }
        o.dx = dx; o.dy = dy; o.dz = dz; o.rot = rot;
        o.hx = B.cx + dx + (rot ? h * Math.sin(rot) : 0) + hk[0] * kb;
        o.hy = B.cy + dy + hk[1] * kb;
        o.hz = (rot ? B.z0 + h * Math.cos(rot) : B.z1) + dz + 250;
        return o;
      }
      function writePiece(rec, B, o) {
        var k0 = rec.p.k0, k1 = k0 + rec.p.kLen, arr = rec.g.malha.geometry.getAttribute("position").array, orig = rec.g.posOrig, k;
        if (o.rot !== 0) {
          var cR = Math.cos(o.rot), sR = Math.sin(o.rot), cx = B.cx, zb = B.z0;
          for (k = k0; k < k1; k += 3) {
            var lx = orig[k] - cx, lz = orig[k + 2] - zb;
            arr[k] = cx + lx * cR + lz * sR + o.dx;
            arr[k + 1] = orig[k + 1] + o.dy;
            arr[k + 2] = zb - lx * sR + lz * cR + o.dz;
          }
        } else {
          for (k = k0; k < k1; k += 3) { arr[k] = orig[k] + o.dx; arr[k + 1] = orig[k + 1] + o.dy; arr[k + 2] = orig[k + 2] + o.dz; }
        }
      }
      function uMovOf(rec, u) { return rec.esc ? clamp((u - 0.26) / 0.74, 0, 1) : u; }   // escalonada: espera na baia ate o gancho livrar
      function updatePieceTransform(rec, u) {
        var B = bodyOf(rec);
        writePiece(rec, B, flightOffset(B, uMovOf(rec, u), _fo));
      }
      function moveBody(B, uMov) {          // ciclo vivo: reposiciona o corpo inteiro e devolve o deslocamento (com o ponto de pega)
        var o = flightOffset(B, uMov, _fo), i;
        if (B.recs) {
          for (i = 0; i < B.recs.length; i++) {
            writePiece(B.recs[i], B, o);
            B.recs[i].g.malha.geometry.getAttribute("position").needsUpdate = true;
          }
        } else {
          writePiece(B, B, o);
          B.g.malha.geometry.getAttribute("position").needsUpdate = true;
        }
        return o;
      }
      function pickHooked(sub, P, out) {    // quem esta no gancho do guindaste e quem esta no Munck no instante P
        out.crane = null; out.munck = null; out.cu = 0; out.mu = 0;
        var ids = (sub && sub.alvos && sub.alvos.ids) || [], best = -1;
        for (var i = 0; i < ids.length; i++) {
          var r = pieceMetaById[ids[i]];
          if (!r || P <= r.pm0 + 1e-6 || P >= r.p1 - 1e-6) continue;
          var B = bodyOf(r), g = gidOf(B), um = uMovOf(r, clamp((P - r.p0) / Math.max(1e-4, r.p1 - r.p0), 0, 1));
          if (MUNCK_G[g]) { if (!out.munck) { out.munck = B; out.mu = um; } }
          else if (HOOK_PRIO[g] !== undefined && HOOK_PRIO[g] > best) { best = HOOK_PRIO[g]; out.crane = B; out.cu = um; }
          if (B.recs) break;
        }
        return out;
      }
      var _hkSel = { crane: null, munck: null, cu: 0, mu: 0 };

      // ---------- V7.2 · Pose do guindaste: mastro quase vertical + lanca articulada, tudo acima do plano livre ----------
      function poseCrane(cb, hx, hy, hz) {
        var ax = cb.x - 500, ay = cb.y, dx = hx - ax, dy = hy - ay, d = Math.hypot(dx, dy);
        var yaw = d > 1 ? Math.atan2(dy, dx) : craneTurret.rotation.z, cs = Math.cos(yaw), sn = Math.sin(yaw);
        craneTurret.rotation.z = yaw;
        var tz = Math.max(Z_LIVRE + 300, hz + 1500);                       // ponta da lanca, na vertical do gancho
        var lean = clamp(d - 1600, 0, 1400);                                // o mastro inclina no maximo 1,40 m em 12,50 m
        var mz = Z_COTOVELO - 2900, mLen = Math.hypot(lean, mz), pm = Math.atan2(mz, lean);
        boomPivot.rotation.y = -pm;
        boomMesh.scale.set(mLen, 420, 460); boomMesh.position.set(mLen * 0.5, 0, 0);
        var jx = d - 200 - lean, jz = tz - Z_COTOVELO, jLen = Math.max(600, Math.hypot(jx, jz)), pj = Math.atan2(jz, jx);
        jibPivot.position.set(mLen, 0, 0);
        jibPivot.rotation.y = -(pj - pm);
        jibMesh.scale.set(jLen, 300, 340); jibMesh.position.set(jLen * 0.5, 0, 0);
        var cab = Math.max(200, tz - hz);
        craneCable.scale.set(22, cab, 22); craneCable.position.set(hx, hy, hz + cab * 0.5);
        craneHook.position.set(hx, hy, hz);
        _cr.piv[0] = ax + cs * 200; _cr.piv[1] = ay + sn * 200; _cr.piv[2] = 2900;
        _cr.cot[0] = ax + cs * (200 + lean); _cr.cot[1] = ay + sn * (200 + lean); _cr.cot[2] = Z_COTOVELO;
        _cr.tip[0] = hx; _cr.tip[1] = hy; _cr.tip[2] = tz;
        _cr.hook[0] = hx; _cr.hook[1] = hy; _cr.hook[2] = hz;
      }
      // Gancho livre: carga de trabalho indo e voltando entre dois apoios do vao livre (t = 0 e a pose estatica)
      function poseCraneLivre(cb, t) {
        var ax = cb.x - 500, ay = cb.y, R = 6000, aA = cb.livre - 0.96, aB = cb.livre + 0.96, zG = 860, zT = 8200;
        var q = (t % 18) / 18, ida = q < 0.5, s = ida ? q / 0.5 : (q - 0.5) / 0.5, k, hz;
        if (s < 0.06) { k = 0; hz = zG; }
        else if (s < 0.28) { k = 0; hz = lerp(zG, zT, smoothstep((s - 0.06) / 0.22)); }
        else if (s < 0.72) { k = smoothstep((s - 0.28) / 0.44); hz = zT; }
        else if (s < 0.94) { k = 1; hz = lerp(zT, zG, smoothstep((s - 0.72) / 0.22)); }
        else { k = 1; hz = zG; }
        var ang = ida ? lerp(aA, aB, k) : lerp(aB, aA, k), hx = ax + Math.cos(ang) * R, hy = ay + Math.sin(ang) * R;
        poseCrane(cb, hx, hy, hz);
        cargaGroup.position.set(hx, hy, hz - zG);
        cargaGroup.rotation.z = ang + Math.PI / 2;
        _cr.off = null;
      }
      function restCarga(cb) {              // carga de trabalho apoiada no ponto A enquanto o gancho leva uma peca do MODELO
        var a = cb.livre - 0.96;
        cargaGroup.position.set(cb.x - 500 + Math.cos(a) * 6000, cb.y + Math.sin(a) * 6000, 0);
        cargaGroup.rotation.z = a + Math.PI / 2;
      }

      // ---------- V7.2 · Pose do Munck: coluna giratoria + 2 lancas; no modo interno o cotovelo nunca passa de +9.780 ----------
      function poseMunck(mb, tx, ty, tz, hz) {
        var sx = mb.x - 900, sy = mb.y, sz = 2130, dx = tx - sx, dy = ty - sy, d = Math.max(400, Math.hypot(dx, dy));
        var yaw = Math.atan2(dy, dx), h = tz - sz, ex = d * 0.34, ez = h + Math.max(900, 0.30 * d);
        if (mb.modo === "interno") ez = Math.min(ez, 9780 - sz);
        munckSlew.rotation.z = yaw;
        var l1 = Math.hypot(ex, ez), p1 = Math.atan2(ez, ex), jx = d - ex, jz = h - ez, l2 = Math.max(300, Math.hypot(jx, jz)), p2 = Math.atan2(jz, jx);
        munckA1.rotation.y = -p1;
        munckArm1.scale.set(l1, 300, 320); munckArm1.position.set(l1 * 0.5, 0, 0);
        munckA2.position.set(l1, 0, 0); munckA2.rotation.y = -(p2 - p1);
        munckArm2.scale.set(l2, 230, 250); munckArm2.position.set(l2 * 0.5, 0, 0);
        var cab = Math.max(60, tz - hz);
        munckCable.scale.set(16, cab, 16); munckCable.position.set(tx, ty, hz + cab * 0.5);
        munckHook.position.set(tx, ty, hz);
        _mk.sh[0] = sx; _mk.sh[1] = sy; _mk.sh[2] = sz;
        _mk.cot[0] = sx + Math.cos(yaw) * ex; _mk.cot[1] = sy + Math.sin(yaw) * ex; _mk.cot[2] = sz + ez;
        _mk.tip[0] = tx; _mk.tip[1] = ty; _mk.tip[2] = tz;
        _mk.hook[0] = tx; _mk.hook[1] = ty; _mk.hook[2] = hz;
      }
      // Munck no patio: feixe indo e voltando entre a carroceria e o apoio ao lado da via (t = 0 e a pose estatica)
      function poseMunckLivre(mb, t) {
        var sx = mb.x - 900, sy = mb.y, interno = mb.modo === "interno";
        var bx = sx - 1700, byb = sy, bzb = 1030, yx = sx + 500, yy = sy - 4300, yz = 60, zT = 2700;
        var q = (t % 12) / 12, ida = q < 0.5, s = ida ? q / 0.5 : (q - 0.5) / 0.5, k, kz;
        if (s < 0.08) { k = 0; kz = 0; }
        else if (s < 0.30) { k = 0; kz = smoothstep((s - 0.08) / 0.22); }
        else if (s < 0.70) { k = smoothstep((s - 0.30) / 0.40); kz = 1; }
        else if (s < 0.92) { k = 1; kz = 1 - smoothstep((s - 0.70) / 0.22); }
        else { k = 1; kz = 0; }
        if (!ida) k = 1 - k;
        var lx = lerp(bx, yx, k), ly = lerp(byb, yy, k), z0 = lerp(bzb, yz, k), lz = lerp(z0, zT, kz);
        if (interno) { lx = bx; ly = byb; lz = bzb; }
        munckLoad.visible = munckGroup.visible && !interno;
        munckLoad.position.set(lx, ly, lz);
        munckLoad.rotation.z = interno ? 0 : lerp(0, Math.PI / 2, k);
        poseMunck(mb, lx, ly, lz + 380 + 150 + 900, lz + 380 + 150);
        _mk.off = null;
      }

      // Ponte rolante descendo pela janela do vao 7-8 (5.7549 a 5.8922): deslocamento do grupo e ponto de pega
      var _ponteTop = { z: 9700, y: Y_MID };
      try {
        if (ctx.craneGroup) {
          var _pbx = new THREE.Box3().setFromObject(ctx.craneGroup);
          if (isFinite(_pbx.max.z)) { _ponteTop.z = clamp(_pbx.max.z, 8700, 11000); _ponteTop.y = clamp((_pbx.min.y + _pbx.max.y) * 0.5, 6000, 10600); }
        }
      } catch (ePb) {}
      function ponteOffset(P, o) {
        var pu = (P - 5.7549) / (5.8922 - 5.7549);
        o.y = pu < 0.5 ? lerp(-16000, 0, pu / 0.5) : 0;
        o.z = pu < 0.45 ? lerp(0, 5200, pu / 0.45) : lerp(5200, 0, (pu - 0.45) / 0.55);
        return o;
      }
      var _po = { y: 0, z: 0 }, _ponteHk = null;
      function pontePega() {                 // ponto de pega sobre a viga-ponte com o moitao livre das barras ja assentadas no vao 7-8
        if (_ponteHk) return _ponteHk;
        var C = [0, 600, -600, 1200, -1200, 1800, -1800, 2400, -2400], z = _ponteTop.z + 250;
        var quem = function (r) { return r.p1 <= 5.7549 + 1e-6; };
        for (var i = 0; i < C.length; i++) {
          var y = _ponteTop.y + C[i];
          if (!segHits(48750, y, Z_LIVRE, 48750, y, z + 200, 60, null, quem) && !segHits(48750, y, z + 170, 48750, y, z - 170, 200, null, quem)) { _ponteHk = [0, C[i]]; return _ponteHk; }
        }
        _ponteHk = [0, 0];
        return _ponteHk;
      }

      // Varredura geometrica do estado atual (segmento x AABB na fase larga, capsula na estreita). So leitura.
      function craneInspect() {
        var acc = { aabb: 0, bar: 0 }, out = { on: _cr.on, munckOn: _mk.on };
        if (_cr.on && _cr.cb) {
          var cb = _cr.cb, p = _cr.piv, c = _cr.cot, t = _cr.tip, k = _cr.hook, B = _cr.body;
          out.base = [cb.x, cb.y]; out.modo = cb.modo;
          out.corpo = B ? (B.recs ? B.sub.id : B.p.id) : (_cr.ponte ? "PONTE" : null);
          out.pegaFalhou = !!(B && B._hkFalha);
          out.lancaZmin = Math.round(Math.min(c[2], t[2]) - 170);
          out.raio = Math.round(Math.hypot(k[0] - (cb.x - 500), k[1] - cb.y));        // alcance: eixo da torre ate a vertical do gancho
          out.mastro = segHits(p[0], p[1], p[2], c[0], c[1], c[2], 320, acc);
          out.lanca = segHits(c[0], c[1], c[2], t[0], t[1], t[2], 240, acc);
          out.cabo = segHits(t[0], t[1], t[2], k[0], k[1], k[2] + 200, 40, acc);
          out.gancho = segHits(k[0], k[1], k[2] + 170, k[0], k[1], k[2] - 170, 200, acc);
          if (out.gancho) { acc.ids = []; segHits(k[0], k[1], k[2] + 170, k[0], k[1], k[2] - 170, 200, acc); out.ganchoEm = acc.ids.join(" "); acc.ids = null; }
          out.chassi = boxHits(cb.x - 3600, cb.y - 1300, 540, cb.x + 3600, cb.y + 1300, 2900, acc);
          [[-3200, -2900], [-3200, 2900], [3200, -2900], [3200, 2900]].forEach(function (q) {
            out.chassi += boxHits(cb.x + q[0] - 210, cb.y + q[1] - 210, 0, cb.x + q[0] + 210, cb.y + q[1] + 210, 860, acc);
          });
          // Carga em voo contra as barras assentadas. Ficam de fora as vizinhas de ligacao (as que a peca toca na posicao final).
          out.carga = 0; out.cargaRente = 0;
          if (B && _cr.off && _cr.off[3] === 0 && (_cr.off[2] > 320 || Math.abs(_cr.off[0]) + Math.abs(_cr.off[1]) > 200)) {
            var of = _cr.off, lst = B.recs || [B];
            for (var i = 0; i < lst.length; i++) {
              var cp = lst[i].cap;
              for (var j = 0; j < allPieces.length; j++) {
                var r = allPieces[j], q = r.cap;
                if (r.lastState !== 2) continue;
                if (segSegDist(cp[0] + of[0], cp[1] + of[1], cp[2] + of[2], cp[3] + of[0], cp[4] + of[1], cp[5] + of[2], q[0], q[1], q[2], q[3], q[4], q[5]) >= cp[6] + q[6]) continue;
                var dFim = segSegDist(cp[0], cp[1], cp[2], cp[3], cp[4], cp[5], q[0], q[1], q[2], q[3], q[4], q[5]) - cp[6] - q[6];
                if (dFim < 60) continue;                       // encosta na posicao final: e a propria ligacao
                if (dFim < 250) { out.cargaRente++; continue; } // mesmo no (ate 250 mm): passagem rente, contada a parte
                out.carga++;
                if (!out.cargaEm) out.cargaEm = r.p.id + " g" + r.p.g;
              }
            }
          }
        }
        if (_mk.on && _mk.mb) {
          var mb = _mk.mb, s = _mk.sh, e = _mk.cot, tp = _mk.tip, hk2 = _mk.hook;
          out.munck = { base: [mb.x, mb.y], modo: mb.modo, corpo: _mk.body ? (_mk.body.recs ? _mk.body.sub.id : _mk.body.p.id) : null, topo: Math.round(Math.max(e[2], tp[2]) + 160) };
          out.munck.braco = segHits(s[0], s[1], s[2], e[0], e[1], e[2], 210, acc) + segHits(e[0], e[1], e[2], tp[0], tp[1], tp[2], 170, acc);
          out.munck.cabo = segHits(tp[0], tp[1], tp[2], hk2[0], hk2[1], hk2[2] + 120, 30, acc);
          out.munck.chassi = boxHits(mb.x - 3100, mb.y - 1100, 610, mb.x + 3100, mb.y + 1100, 2500, acc);
        }
        out.aabb = acc.aabb; out.bar = acc.bar;
        return out;
      }

      function aimCrane(gPos, tgt) {
        cargaGroup.visible = false;
        poseCrane({ x: gPos[0], y: gPos[1], livre: 0 }, tgt[0], tgt[1], tgt[2]);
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
          syncPedidoHud(9);
          lotBackfillGroup.visible = false;
          if (ctx.renderer) ctx.renderer.setClearColor(0xf3f4f6);
          if (ctx.el("v72-entrega")) ctx.el("v72-entrega").hidden = true;
          finaleGroup.visible = false; finSpr.visible = false; popSpr.visible = false; Vox.mood = ""; _cr.on = false; _mk.on = false;   // V7.2 (etapa 4)
          if (_v72 && _v72.hooks.afterApply) _v72.hooks.afterApply(null);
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

        // 2) Escritoriozinho 3D (Fase -1) + Monitor 1024x576 Pedido + 3 engenheiros
        officeGroup.visible = P < 0.15;
        if (officeGroup.visible) {
          var oU = clamp(P + 1, 0, 1);
          holoParts.forEach(function (h) { h.mesh.visible = oU >= h.th * 0.72; });
          var clashesResolved = P >= -0.25;
          holoClashes.forEach(function (cMesh) { cMesh.material = clashesResolved ? mClashGreen : mClashRed; });
          if (!_dynAlive()) { for (var ei = 0; ei < officePeople.length; ei++) animateWorker(officePeople[ei], _wkTime); }
        }
        syncPedidoHud(P);
        officeTick(P, !isScrub && _dynAlive(), 0);          // V7.2 (etapa 4): telao, pop-up 3D e teclado (o som passa a ser do relogio)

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

        // 5) Guindaste 30t + Munck (V7.2): base fora da projecao ja fechada; oculta mastro ocioso durante subetapas exclusivas do Munck
        lotBackfillGroup.visible = P >= 0.85;
        var craneField = P >= 1.0 && P < 7.15;
        pickHooked(activeSub, P, _hkSel);
        var craneIdleRail = craneField && P >= 5.05 && P < 6.00 && !_hkSel.crane && !(P >= 5.7549 && P < 5.8922);
        var showCrane = craneField && !craneIdleRail;
        mobCraneGroup.visible = showCrane;
        craneCable.visible = showCrane;
        craneHook.visible = showCrane;
        conesGroup.visible = showCrane;
        cargaGroup.visible = showCrane;
        var cb = _hkSel.crane ? baseDoCorpo(_hkSel.crane) : craneBaseFor(activeSub, P);
        var gPos = [cb.x, cb.y];
        if (_cr.body !== _hkSel.crane || isScrub || _tocando()) _cr.ghost = 0;
        if (isScrub || _tocando()) { _cr.cyc = 0; _mk.cyc = 0; }
        _cr.on = craneField; _cr.cb = cb; _cr.body = craneField ? _hkSel.crane : null; _cr.u = _hkSel.cu;
        _cr.ponte = craneField && !_cr.body && P >= 5.7549 && P < 5.8922;
        if (craneField) {
          mobCraneGroup.position.set(cb.x, cb.y, 0);
          conesGroup.position.set(cb.x, cb.y, 0);
          var cKey = cb.x + ":" + cb.y;
          if (forwardPlay && _prevCraneKey && cKey !== _prevCraneKey) queueBip(cb.x, cb.y, 6);
          _prevCraneKey = cKey;
          if (_cr.body) {
            flightOffset(_cr.body, _cr.u, _fo);
            _cr.off = [_fo.dx, _fo.dy, _fo.dz, _fo.rot];
            poseCrane(cb, _fo.hx, _fo.hy, _fo.hz);
            restCarga(cb);
          } else if (_cr.ponte) {
            ponteOffset(P, _po);
            _cr.off = null;
            poseCrane(cb, 48750, _ponteTop.y + _po.y + pontePega()[1], _ponteTop.z + _po.z + 250);
            restCarga(cb);
          } else {
            poseCraneLivre(cb, _cr.cyc);
          }
        } else {
          _prevCraneKey = "";
        }

        // Munck: no patio alimenta a via; nas vigas de rolamento e trilhos entra no galpao e trabalha por baixo das trelicas
        munckGroup.visible = P >= 0.50 && P < 7.0;
        var mb = munckBaseFor(activeSub, P, craneField ? cb : null);
        if (_mk.body !== _hkSel.munck || isScrub || _tocando()) _mk.ghost = 0;
        _mk.on = munckGroup.visible; _mk.mb = mb; _mk.body = (munckGroup.visible && mb.modo === "interno") ? _hkSel.munck : null; _mk.u = _hkSel.mu;
        munckCable.visible = munckGroup.visible; munckHook.visible = munckGroup.visible;
        if (munckGroup.visible) {
          munckGroup.position.set(mb.x, mb.y, 0);
          if (forwardPlay && _prevMunckX > -1e8 && Math.abs(mb.x - _prevMunckX) > 500) queueBip(mb.x, mb.y, 5);
          _prevMunckX = mb.x;
          if (_mk.body) {
            flightOffset(_mk.body, _mk.u, _fo);
            _mk.off = [_fo.dx, _fo.dy, _fo.dz, 0];
            munckLoad.visible = false;
            poseMunck(mb, _fo.hx, _fo.hy, Math.min(9750, _fo.hz + 700), _fo.hz);
          } else {
            poseMunckLivre(mb, _mk.cyc);
          }
        } else {
          _prevMunckX = -1e9;
          munckLoad.visible = false;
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

        // V7.2: cena final (dupla, faixa e card) antes da equipe, para o semicirculo ja nascer na tarefa certa
        if (isScrub || _tocando() || !_dynAlive()) _finClock = clamp((P - FIN.P0) / (FIN.P1 - FIN.P0), 0, 1) * FIN.T_PLAY;
        finaleApply(P, !isScrub && !_tocando() && _dynAlive());
        if (forwardPlay && P >= FIN.P0 + 0.0645 && prevP < FIN.P0 + 0.0645) fireAplausos();
        if (!_dynAlive() && finaleGroup.visible) { animateWorker(clientWk, _wkTime); animateWorker(chiefWk, _wkTime); }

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
              if (P >= FIN.PW) { finaleSpot(wi, P, ps, _finFs); px = _finFs.x; py = _finFs.y; yaw = _finFs.yaw; }   // V7.2 (etapa 4): semicirculo da entrega no eixo 1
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
              px = gPos[0] - 4600; py = gPos[1] + (cb.modo === "lateral" ? 2200 : -3900); ps.task = "sinal";   // V7.2: fora das patolas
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

        // V7.2: sai de cena em 8.8667 (entrega) e volta na auditoria de 10 anos; anda sem parar pelo circuito das 10 prumadas
        var blueVisible = (P >= 8.0 && P < FIN.P0) || P >= 9.80;
        blueInspectorGroup.visible = blueVisible;
        if (blueVisible) {
          blueInspectorGroup.scale.setScalar(1.38);   // iter5: escala legivel ao lado dos funis DN150
          if (P >= 9.80) {
            blueInspectorGroup.position.set(15000, 8310, 0);
            blueInspectorGroup.rotation.z = -Math.PI / 2;
            blueInspectorWk.pose.mode = "pe"; blueInspectorWk.pose.task = "prancheta";
            _blueSync = true;
          } else {
            // com gente assistindo quem anda e o relogio (tickDynamic); no arrasto, em salto e em automacao vale a pose pura de P
            if (isScrub || _blueSync || !_dynAlive() || Math.abs(dtFwd) > 0.04) { _blueTau = blueTauOf(P); _blueSync = false; }
            placeBlue(_blueTau);
          }
          if (!_dynAlive()) animateWorker(blueInspectorWk, _wkTime);
        } else {
          _blueSync = true;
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
        saidasGroup.visible = P >= 7.364 && P < 9.95;                  // V7.2: as saidas de piso nascem com as prumadas de PVC
        if (waterFlowGroup.visible) stepWater(0);                      // posiciona os filetes mesmo com o relogio parado
        SfxEngine.setHallClosed(P >= 7.30);
        SfxEngine.updateRain(rainActive, rainIntensityMmH);
        if (forwardPlay && P >= 8.178 && prevP < 8.178) {
          SfxEngine.play("trovao_distante", { massaKg: 2000, bypassThrottle: true });
        }
        if (ctx.renderer) {
          ctx.renderer.setClearColor(rainActive ? 0x263244 : (P >= 9.0 ? 0xe0f2fe : 0xf3f4f6));
        }
        if (mLot) mLot.color.setHex(rainActive ? 0x94a3b8 : 0xe7e5e4);
        if (mBackfill) mBackfill.color.setHex(rainActive ? 0x64748b : 0xd6d3d1);

        if (ctx.renderer && !rainActive && P >= 8.8667 && P < 9.0) ctx.renderer.setClearColor(0xe0f2fe);   // V7.2 (etapa 4): o sol volta na entrega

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
        if (P >= 8.8667 && P < 9.0 && ctx.el("v6-hydro-hud")) ctx.el("v6-hydro-hud").hidden = true;   // V7.2 (etapa 4): na entrega o lugar e do cartao OBRA CONCLUIDA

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
        if (_v72 && _v72.hooks.afterApply) _v72.hooks.afterApply(P);
        return bud;
      }

      // ---------- V7.2 · Canteiro vivo com a etapa pausada (guindaste e Munck) ----------
      function _vivoPausado() {
        return !AUTOMACAO && !_tocando() && ctx.isModo4D() && !_scrubHold && _dynAlive() && (performance.now() - _lastScrubTs) >= 900 && !microOn();
      }
      function ghostU(st, dt, T) {              // repete a manobra da peca que esta no gancho: u real -> pouso -> pausa -> baia -> ...
        var a = (st.u + st.ghost) % 1.16;
        st.ghost += dt / T;
        var b = (st.u + st.ghost) % 1.16;
        st.bateu = a < 1 && b >= 1;
        return b > 1 ? 1 : b;
      }
      function pousoVivo(B) {                   // pouso do ciclo vivo: so som no barramento ambiente (sem poeira e sem moedas)
        if (!SfxEngine.enabled) return;
        _tv.set(B.cx, B.cy, B.z0);
        var dM = _tv.distanceTo(listenerPos()) / 1000 * distScale();
        SfxEngine.play(B.sfxHit || "estrondo_medio", { bus: "amb", massaKg: B.impactKg || 350, distGain: sfxDistGain(dM), pan: panOf(_tv), src: "vivo" });
      }
      function tickHoists(dt) {
        if (!_vivoPausado()) return;
        var o;
        if (_cr.on && _cr.cb) {
          if (_cr.body) {
            o = moveBody(_cr.body, ghostU(_cr, dt, 12));
            _cr.off = [o.dx, o.dy, o.dz, o.rot];
            poseCrane(_cr.cb, o.hx, o.hy, o.hz);
            if (_cr.bateu) pousoVivo(_cr.body);
          } else if (!_cr.ponte) {
            _cr.cyc += dt;
            poseCraneLivre(_cr.cb, _cr.cyc);
          }
        }
        if (_mk.on && _mk.mb) {
          if (_mk.body) {
            o = moveBody(_mk.body, ghostU(_mk, dt, 9));
            _mk.off = [o.dx, o.dy, o.dz, 0];
            poseMunck(_mk.mb, o.hx, o.hy, Math.min(9750, o.hz + 700), o.hz);
            if (_mk.bateu) pousoVivo(_mk.body);
          } else {
            _mk.cyc += dt;
            poseMunckLivre(_mk.mb, _mk.cyc);
          }
        }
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
        tickHoists(dt);                     // V7.2: guindaste e Munck trabalham com a etapa pausada
        _voxAcc += dt;
        if (_voxAcc >= 0.1) {
          _voxAcc = 0;
          SfxEngine.setDuck(_narrando());
          Vox.tick(voxGroup(lastRenderedP), listenerPos(), _dynAlive() && (performance.now() - _lastScrubTs) >= 900);
        }
        // V7.2: cenas com relogio. So andam com gente assistindo; em automacao, no arrasto e em embed parado vale a pose pura de P.
        var vivoT = _dynAlive() && !_scrubHold && (performance.now() - _lastScrubTs) >= 900 && !microOn(), Pn = lastRenderedP;
        if (officeGroup.visible) officeTick(Pn, vivoT, dt);
        if (blueInspectorGroup.visible) {
          if (vivoT && Pn < 9.0) { _blueTau += dt; placeBlue(_blueTau); }
          animateWorker(blueInspectorWk, _wkTime);
        }
        if (finaleGroup.visible) {
          if (vivoT && !_tocando()) { _finClock += dt; finaleApply(Pn, true); }
          for (var fw = 0; fw < whiteWorkers.length; fw++) { if (whiteWorkers[fw].pose) finalePose(fw, whiteWorkers[fw].pose); }
          animateWorker(clientWk, _wkTime); animateWorker(chiefWk, _wkTime);
          if (vivoT && _finTau >= FIN.T_APL) fireAplausos();
        }
        Vox.mood = (finaleGroup.visible && _finTau >= FIN.T_APL) ? "festa" : "";
        if (rainGroup.visible) {
          // V7.2: mesma chuva da rodada 1 (volume 88 x 54 m, risco de 1,15 m); aqui cada gota morre na telha em vez de atravessar a cobertura
          var arr = rainGeo.getAttribute("position").array;
          var kR = clamp(rainIntensityMmH / 178, 0.35, 1.6);
          var dropV = 8500 * dt, windX = 1200 * dt;
          for (var i = 0; i < RAIN_COUNT; i++) {
            var base = i * 3;
            var x = (rainSeeds[base] + windX + 14000) % 88000 - 14000, y = rainSeeds[base + 1], z = rainSeeds[base + 2] - dropV;
            var piso = (x > -300 && x < 60300 && y > -150 && y < Y1 + 150) ? roofTop(y) + 40 : 0;
            if (z < piso) z = 14500 - Math.random() * 500;
            rainSeeds[base] = x; rainSeeds[base + 2] = z;
            var k = i * 6;
            arr[k] = x; arr[k + 1] = y; arr[k + 2] = z;
            arr[k + 3] = x - 140; arr[k + 4] = y - 40; arr[k + 5] = z + 1150;
          }
          rainGeo.setDrawRange(0, 2 * Math.floor(RAIN_COUNT * clamp(kR, 0.3, 1)));
          rainGeo.getAttribute("position").needsUpdate = true;
        }
        if (waterFlowGroup.visible) {
          var nowMs = performance.now();
          mWaterFilm.opacity = 0.26 + 0.10 * Math.sin(nowMs * 0.006);
          for (var si9 = 0; si9 < splashRings.length; si9++) {
            var spPulse = 1 + 0.32 * Math.sin(nowMs * 0.012 + si9 * 0.9);
            splashRings[si9].scale.set(340 * spPulse, 24, 340 * spPulse);
          }
          stepWater(dt);
        }
        if (_v72 && _v72.hooks.tick) _v72.hooks.tick(dt);
      }

      // V7.2: API de extensao consumida por micro_4d_v72.js
      var _v72 = {
        root: v6Root, buildWorker: buildWorker, animateWorker: animateWorker, wkMats: wkMats,
        actors: { mixer: mixerGroup, mixerStream: mixerPourStream, workers: workersV6Group, munck: munckGroup, lotMesh: lotMesh, lotBackfill: lotBackfillGroup },
        aimCrane: aimCrane,
        foundAt: function (x, y) {
          for (var i = 0; i < pitMeshes.length; i++) {
            var b = pitMeshes[i].blk;
            if (Math.abs(b.cx - x) < 60 && Math.abs(b.cy - y) < 60) return pitMeshes[i];
          }
          return null;
        },
        sfx: SfxEngine, alive: _dynAlive, automacao: AUTOMACAO,
        distGain: function (p) { return sfxDistGain(p.distanceTo(listenerPos()) / 1000 * distScale()); },
        hooks: { afterApply: null, tick: null, needsTick: null }
      };

      buildCronTree();

      return {
        schedule: SCHED,
        v72: _v72,
        getBluePos: function () { return blueInspectorGroup.visible ? [blueInspectorGroup.position.x, blueInspectorGroup.position.y, blueInspectorGroup.position.z] : null; },
        getFinClientPos: function () { return finaleGroup.visible ? [clientWk.grp.position.x, clientWk.grp.position.y, _finTau] : null; },
        applyProgress: applyProgress,
        tickDynamic: tickDynamic,
        needsDynamicTick: function () {
          if (_v72 && _v72.hooks.needsTick && _v72.hooks.needsTick()) return 2;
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
        // V7.2 (ponto de toque opcional do host): fator de velocidade da reproducao por trecho.
        // Em automacao devolve sempre 1, entao os testes mantem os tempos da V6.
        playRateAt: function (P) {
          if (AUTOMACAO) return 1;
          if (P < 0) return 0.5;
          if (P >= 8.0 && P < FIN.P0) return 0.25;
          if (P >= FIN.P0 && P < FIN.P1) return 0.045;
          return 1;
        },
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
            crane: craneInspect(),            // V7.2: varredura geometrica do guindaste e do Munck (somente leitura)
            finale: { on: finaleGroup.visible, tau: Math.round(_finTau * 100) / 100, aplauso: finaleGroup.visible && _finTau >= FIN.T_APL,
                      card: !!(entregaCard && !entregaCard.hidden), popup: popSpr.visible, azulTau: Math.round(_blueTau * 10) / 10 },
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
