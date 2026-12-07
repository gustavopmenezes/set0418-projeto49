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

  // ---------- 1. Motor Procedural Web Audio (23 Presets, Opt-In, Zero Externos) ----------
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
      var wetLP = ctx.createBiquadFilter(); wetLP.type = "lowpass"; wetLP.frequency.value = 2400;

      // 3 linhas paralelas de atraso (31, 47, 71 ms) simulando galpao metalico
      [0.031, 0.047, 0.071].forEach(function (dt) {
        var dly = ctx.createDelay(0.2); dly.delayTime.value = dt;
        var fb = ctx.createGain(); fb.gain.value = 0.34;
        wetSend.connect(dly); dly.connect(fb); fb.connect(wetLP); wetLP.connect(dly);
        dly.connect(comp);
      });
      dry.connect(comp);
      comp.connect(master);
      master.connect(ctx.destination);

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
      this.noiseBuf = nb; this.brownBuf = bb;
      return ctx;
    },

    setHallClosed: function (closed) {
      if (this.wetSend && this.ctx) {
        this.wetSend.gain.setTargetAtTime(closed ? 0.22 : 0.08, this.ctx.currentTime, 0.1);
      }
    },

    toggle: function (forceState) {
      this.enabled = forceState !== undefined ? !!forceState : !this.enabled;
      if (this.enabled) {
        try {
          if (this.ensureCtx()) this.play("sino_marco", { massaKg: 250, bypassThrottle: true });
        } catch (e) { this.enabled = false; }
      } else {
        this.stopRain();
      }
      return this.enabled;
    },

    _canSpawn: function (name, bypass) {
      if (!this.enabled || !this.ctx) return false;
      if (this.voices >= this.maxVoices) return false;
      var now = performance.now();
      var minGap = bypass ? 0 : 90;
      if (this.lastKeyTs[name] && now - this.lastKeyTs[name] < minGap) return false;
      this.lastKeyTs[name] = now;
      return true;
    },

    _voiceGuard: function (dur) {
      var self = this;
      self.voices++;
      setTimeout(function () { if (self.voices > 0) self.voices--; }, Math.ceil((dur + 0.05) * 1000));
    },

    play: function (name, opts) {
      opts = opts || {};
      if (!this.enabled) return;
      var ctx = this.ctx;
      if (!ctx) return;
      if (!this._canSpawn(name, opts.bypassThrottle)) return;
      var t = ctx.currentTime;
      var mKg = Number(opts.massaKg || 400);
      var gainMul = clamp(0.35 + 0.25 * Math.log10(1 + mKg / 50), 0.30, 1.00) * (opts.gainMul || 1.0);
      var lenM = Number(opts.lengthM || 7.5);
      this.firedCount++;

      var out = ctx.createGain();
      out.gain.value = gainMul * 0.45;
      out.connect(this.dryBus);
      out.connect(this.wetSend);

      var self = this;
      function oscLayer(type, f0, f1, rampDur, atk, peak, dec) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(Math.max(20, f0), t);
        if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + (rampDur || dec));
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(peak, t + (atk || 0.004));
        g.gain.exponentialRampToValueAtTime(0.0001, t + (atk || 0.004) + dec);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(t + (atk || 0.004) + dec + 0.03);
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
        this._voiceGuard(1.0);
        oscLayer("sine", 85, 38, 0.28, 0.004, 0.85, 0.45);
        oscLayer("triangle", 190, 70, 0.18, 0.002, 0.42, 0.22);
        noiseLayer(false, "lowpass", 1800, 220, 0.7, 0.001, 0.48, 0.35);
        var fBase = 92 * (11.8 / clamp(lenM, 3, 20));
        var rts = [1.0, 2.756, 5.404, 8.933], gs = [0.24, 0.12, 0.06, 0.03], ds = [0.85, 0.55, 0.35, 0.22];
        for (var i = 0; i < 4; i++) oscLayer("sine", fBase * rts[i], fBase * rts[i], 0.01, 0.002, gs[i], ds[i]);
      } else if (name === "estrondo_medio") {
        this._voiceGuard(0.7);
        oscLayer("sine", 110, 50, 0.20, 0.004, 0.68, 0.32);
        noiseLayer(false, "lowpass", 2200, 300, 0.8, 0.001, 0.40, 0.25);
        var fm = 150 * (7.5 / clamp(lenM, 2, 16));
        oscLayer("sine", fm, fm, 0.01, 0.002, 0.20, 0.50);
        oscLayer("sine", fm * 2.756, fm * 2.756, 0.01, 0.002, 0.09, 0.32);
      } else if (name === "clang_leve") {
        this._voiceGuard(0.42);
        var j = 0.94 + Math.random() * 0.12;
        var fc = 310 * j;
        [1.0, 2.756, 5.404, 8.933].forEach(function (r, idx) {
          oscLayer("sine", fc * r, fc * r, 0.01, 0.001, 0.22 * Math.pow(0.55, idx), 0.32 - idx * 0.06);
        });
        noiseLayer(false, "bandpass", 3200 * j, 2800, 1.2, 0.001, 0.20, 0.05);
      } else if (name === "clang_trilho") {
        this._voiceGuard(0.85);
        oscLayer("sine", 120, 60, 0.15, 0.003, 0.35, 0.20);
        [1.0, 2.756, 5.404, 8.933].forEach(function (r, idx) {
          oscLayer("sine", 420 * r, 420 * r, 0.01, 0.001, 0.26 * Math.pow(0.66, idx), 0.85 - idx * 0.16);
        });
      } else if (name === "chave_impacto") {
        this._voiceGuard(0.45);
        for (var k = 0; k < 5; k++) {
          noiseLayer(false, "bandpass", 1800, 1600, 2.0, 0.002, 0.30, 0.045, k * 0.07);
          oscLayer("triangle", 260, 180, 0.03, 0.002, 0.14, 0.04);
        }
      } else if (name === "catraca") {
        this._voiceGuard(0.25);
        for (var q = 0; q < 3; q++) noiseLayer(false, "highpass", 2400, 2400, 1.0, 0.001, 0.22, 0.03, q * 0.06);
      } else if (name === "parafusadeira") {
        this._voiceGuard(0.28);
        oscLayer("sawtooth", 440, 620, 0.18, 0.01, 0.14, 0.20);
        noiseLayer(false, "bandpass", 2600, 3200, 1.8, 0.005, 0.14, 0.18);
      } else if (name === "motor_diesel") {
        this._voiceGuard(0.45);
        oscLayer("sawtooth", 58, 74, 0.25, 0.03, 0.18, 0.34);
        noiseLayer(true, "lowpass", 280, 180, 0.9, 0.03, 0.20, 0.36);
      } else if (name === "betoneira_tambor") {
        this._voiceGuard(0.42);
        noiseLayer(true, "bandpass", 220, 160, 1.1, 0.04, 0.28, 0.35);
      } else if (name === "concreto_lancamento") {
        this._voiceGuard(0.40);
        noiseLayer(true, "lowpass", 650, 240, 0.8, 0.02, 0.34, 0.32);
      } else if (name === "vibrador") {
        this._voiceGuard(0.32);
        oscLayer("sawtooth", 145, 142, 0.25, 0.01, 0.16, 0.26);
      } else if (name === "re_bip") {
        this._voiceGuard(0.24);
        oscLayer("square", 1240, 1240, 0.01, 0.005, 0.11, 0.14);
      } else if (name === "motor_eletrico") {
        this._voiceGuard(0.45);
        oscLayer("sine", 320, 480, 0.35, 0.02, 0.14, 0.35);
      } else if (name === "encaixe_pvc") {
        this._voiceGuard(0.22);
        oscLayer("sine", 240, 110, 0.12, 0.002, 0.30, 0.14);
      } else if (name === "colher_pedreiro") {
        this._voiceGuard(0.20);
        noiseLayer(false, "bandpass", 1950, 1500, 1.5, 0.002, 0.20, 0.08);
      } else if (name === "teclado_mouse") {
        this._voiceGuard(0.12);
        noiseLayer(false, "highpass", 3400, 3400, 1.2, 0.001, 0.18, 0.03);
      } else if (name === "carimbo") {
        this._voiceGuard(0.22);
        oscLayer("sine", 140, 55, 0.09, 0.002, 0.42, 0.12);
        noiseLayer(false, "bandpass", 1200, 500, 1.0, 0.002, 0.22, 0.09);
      } else if (name === "sino_marco") {
        this._voiceGuard(0.95);
        [660, 1188, 1716].forEach(function (fh, idx) {
          oscLayer("sine", fh, fh, 0.01, 0.004, 0.22 * Math.pow(0.45, idx), 0.75 - idx * 0.18);
        });
      } else if (name === "moeda") {
        // Duas parciais simultaneas sem melodia protegida
        this._voiceGuard(0.22);
        oscLayer("sine", 2093, 2093, 0.01, 0.003, 0.16, 0.16);
        oscLayer("sine", 3410, 3410, 0.01, 0.003, 0.08, 0.12);
      } else if (name === "trovao_distante") {
        this._voiceGuard(2.4);
        noiseLayer(true, "lowpass", 220, 70, 0.9, 0.12, 0.55, 2.2);
      } else {
        this._voiceGuard(0.25);
        oscLayer("triangle", 280, 110, 0.12, 0.003, 0.24, 0.15);
      }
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

      // Caminhao Munck (patio -> guindaste) + 2 Plataformas Elevatorias NR-35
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
        mkBox(cage, 2100, 1100, 120, 0, 0, 0, mTruckDk);
        mkBox(cage, 2100, 60, 1050, 0, 520, 525, mCraneYel);
        mkBox(cage, 2100, 60, 1050, 0, -520, 525, mCraneYel);
        lg.add(cage);
        liftsGroup.add(lg);
        liftPlatforms.push({ grp: lg, mast: mast, cage: cage });
      }

      // 3E. Estais provisorios (laranja) + Laser alinhamento F5.ALINHA + Gabarito ponte
      var guysGroup = new THREE.Group(); guysGroup.visible = false; v6Root.add(guysGroup);
      var guysGeo = new THREE.BufferGeometry();
      var guyLines = new THREE.LineSegments(guysGeo, new THREE.LineBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 }));
      guyLines.raycast = function () {};
      guysGroup.add(guyLines);

      var laserGroup = new THREE.Group(); laserGroup.visible = false; v6Root.add(laserGroup);
      var mLaser = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
      mkBox(laserGroup, 60600, 16620, 14, 30000, 8310, 8605, mLaser);

      // 3F. Equipe 8 Operarios (CAPACETE BRANCO #f8fafc) + 1 Engenheiro de Calhas e Goteiras (CAPACETE AZUL #1d4ed8)
      var workersV6Group = new THREE.Group(); workersV6Group.visible = false; v6Root.add(workersV6Group);
      var whiteWorkers = [];
      (function () {
        var gHd = new THREE.SphereGeometry(110, 10, 8);
        var gHl = new THREE.SphereGeometry(132, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
        var mSkin = new THREE.MeshLambertMaterial({ color: 0xd9b596 });
        var mShirt = new THREE.MeshLambertMaterial({ color: 0x475569 });
        var mPants = new THREE.MeshLambertMaterial({ color: 0x1e293b });
        var mVest = new THREE.MeshLambertMaterial({ color: 0xf97316 });
        var mReflect = new THREE.MeshLambertMaterial({ color: 0xe5e7eb });
        var mHatWhite = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
        for (var wi = 0; wi < 8; wi++) {
          var wg = new THREE.Group();
          mkBox(wg, 115, 115, 760, 0, 85, 380, mPants);
          mkBox(wg, 115, 115, 760, 0, -85, 380, mPants);
          mkBox(wg, 215, 340, 520, 0, 0, 1020, mShirt);
          mkBox(wg, 230, 352, 340, 0, 0, 1020, mVest);
          mkBox(wg, 236, 358, 45, 0, 0, 960, mReflect);
          var lArm = new THREE.Group(); lArm.position.set(0, 215, 1240); lArm.add(mkBox(lArm, 95, 95, 450, 0, 0, -210, mShirt)); wg.add(lArm);
          var rArm = new THREE.Group(); rArm.position.set(0, -215, 1240); rArm.add(mkBox(rArm, 95, 95, 450, 0, 0, -210, mShirt)); wg.add(rArm);
          var hd = new THREE.Mesh(gHd, mSkin); hd.position.set(0, 0, 1460); hd.raycast = function () {};
          var hl = new THREE.Mesh(gHl, mHatWhite); hl.rotation.x = Math.PI / 2; hl.position.set(0, 0, 1490); hl.raycast = function () {};
          hl.userData.hatColorHex = "#f8fafc";
          wg.add(hd, hl);
          workersV6Group.add(wg);
          whiteWorkers.push({ grp: wg, lArm: lArm, rArm: rArm, phase: wi * 0.92, hatHex: "#f8fafc" });
        }
      })();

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

        var ph = bud.activePhase || {};
        var phCost = (ph.custo && ph.custo.total) ? ph.custo : (bud.activeSub && bud.activeSub.custo ? bud.activeSub.custo : null);
        var phPv = phCost ? Number(phCost.total || 0) : 0;
        var phPct = (phPv / ES3_TOTAL) * 100;
        var pi = (phCost && phCost.pct_interno) || (bud.activeSub && bud.activeSub.custo && bud.activeSub.custo.pct_interno) || { materiais: 0, mao_de_obra: 0, equipamentos: 0, bdi: 0 };

        var lblEtapa = phPv > 0
          ? (fmtPct1(phPct) + " desta etapa no Escopo 3 (" + fmtBrlInt(phPv) + ")")
          : "R$ 0 · fora do Escopo 3";
        [ctx.el("orc-pct-obra"), ctx.el("sorc-pct-obra")].forEach(function (elm) {
          if (elm) elm.textContent = lblEtapa;
        });
        [ctx.el("orc-seta-i"), ctx.el("sorc-seta-i")].forEach(function (elm) {
          if (elm) elm.style.width = clamp(phPct * 2.2, phPv > 0 ? 4 : 0, 100).toFixed(1) + "%";
        });

        var splitHtml = phPv > 0 ? (
          "<i style='width:" + pi.materiais + "%;background:#0284c7' data-tip='Materiais " + pi.materiais + "%'></i>"
          + "<i style='width:" + pi.mao_de_obra + "%;background:#d97706' data-tip='Mão de obra " + pi.mao_de_obra + "%'></i>"
          + "<i style='width:" + pi.equipamentos + "%;background:#7c3aed' data-tip='Equipamentos " + pi.equipamentos + "%'></i>"
          + "<i style='width:" + pi.bdi + "%;background:#059669' data-tip='BDI " + pi.bdi + "%'></i>"
        ) : "<i style='width:100%;background:#cbd5e1'></i>";
        [ctx.el("orc-split"), ctx.el("sorc-split")].forEach(function (spEl) {
          if (spEl) spEl.innerHTML = splitHtml;
        });

        // Percentual nos 4 baldes
        var bkTxt = phPv > 0
          ? ["Mat " + Math.round(pi.materiais) + "%", "MO " + Math.round(pi.mao_de_obra) + "%", "Equip. " + Math.round(pi.equipamentos) + "%", "BDI " + Math.round(pi.bdi) + "%"]
          : ["Mat —", "MO —", "Equip. —", "BDI —"];
        [ctx.el("orc-moedas"), ctx.el("sorc-moedas")].forEach(function (mEl) {
          if (!mEl) return;
          var bks = mEl.querySelectorAll(".bk");
          for (var bi = 0; bi < 4 && bi < bks.length; bi++) bks[bi].textContent = bkTxt[bi];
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
            if (fd.fase === -1) {
              actRow.innerHTML = "<button type='button' class='cron-mode-btn' data-open-mode='escritorio'>🏢 Abrir escritório (16 vs 14 sem.)</button>";
            } else {
              actRow.innerHTML = "<button type='button' class='cron-mode-btn' data-open-mode='mapa'>🗺 Abrir mapa logístico SP (offline)</button>";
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
          trucksHtml += "<g transform='translate(" + tx.toFixed(1) + "," + ty.toFixed(1) + ")'><rect x='-9' y='-6' width='18' height='12' rx='3' fill='#0284c7' stroke='#fff' stroke-width='1.5'/><text x='0' y='3' font-size='8' text-anchor='middle' fill='#fff' font-weight='700'>🚛</text></g>";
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
          return "<div class='mode-head'><strong>🗺 Origens SP → São Carlos (EESC-USP)</strong>"
            + "<div class='mode-acts'><button type='button' id='mp-zin'>+</button><button type='button' id='mp-zout'>−</button><button type='button' id='mp-min'>Minimizar</button></div></div>"
            + "<div class='mp-canvas'>" + renderSpMapSvg(P) + "<div class='mp-stamp'>" + (P >= 0.1 ? "✔ PEDIDOS LIBERADOS · EM ROTA" : "AGUARDANDO PEDIDO") + "</div></div>"
            + "<div class='mp-note'><b>Aviso:</b> Origens e distâncias rodoviárias estimadas (ref. hipotética). Frete e logística <b>fora do Escopo 3</b> (R$ 3.056.056). Mapa 100% offline.</div>"
            + "<div class='mp-list'>" + cards + "</div>";
        }
        if (mode === "escritorio") {
          var feSubs = subList.filter(function (s) { return s.fase === -1; });
          var doneCount = feSubs.filter(function (s) { return P >= s.progresso.p1; }).length;
          return "<div class='mode-head'><strong>🏢 Escritório de Engenharia (Fase −1)</strong>"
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
          rainGroup.visible = false;
          waterFlowGroup.visible = false;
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

        // 2) Escritoriozinho 3D (Fase -1)
        officeGroup.visible = P < 0.15;
        if (officeGroup.visible) {
          var oU = clamp(P + 1, 0, 1);
          holoParts.forEach(function (h) { h.mesh.visible = oU >= h.th * 0.72; });
          var clashesResolved = P >= -0.25;
          holoClashes.forEach(function (cMesh) { cMesh.material = clashesResolved ? mClashGreen : mClashRed; });
        }

        // 3) Patio Numerado P01..P08 + 81 Feixes (visivel P >= 0.08)
        yardGroup.visible = P >= 0.08 && P < 9.95;
        if (yardGroup.visible) {
          var anyPick = false;
          for (var bi = 0; bi < bundleCoords.length; bi++) {
            var bc = bundleCoords[bi];
            var arrived = P >= (bc.fx.chegada_p || 0);
            var consumed = bc.sub && P >= bc.sub.progresso.p1 - 1e-6;
            var activeB = bc.sub && activeSub && activeSub.id === bc.fx.subetapa;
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

        // 4) Fundacoes temporarias (cavas, formas, chumbadores, betoneira)
        foundTempGroup.visible = P >= 0.20 && P < 1.02;
        if (foundTempGroup.visible) {
          pitMeshes.forEach(function (pm, idx) {
            pm.pit.visible = P >= 0.20 + (idx / 26) * 0.08;
            pm.form.visible = P >= 0.36 && P < 0.85;
            pm.stems.visible = P >= 0.45 && P < 1.00;
          });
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
            mixerDrumPivot.rotation.x += 0.28;
            mixerPourStream.visible = (mu * blkList.length - bIdx) > 0.15;
          }
        }

        // 5) Guindaste 30t + Munck + Plataformas NR-35
        var craneField = P >= 1.0 && P < 7.15;
        mobCraneGroup.visible = craneField;
        craneCable.visible = craneField;
        craneHook.visible = craneField;
        if (craneField) {
          var gPos = (activeSub && activeSub.params && activeSub.params.guindaste) || [11250, 8310];
          mobCraneGroup.position.set(gPos[0], gPos[1], 0);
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
        }

        // Munck & Lifts
        munckGroup.visible = P >= 0.50 && P < 7.0;
        if (munckGroup.visible) munckGroup.position.set(clamp((activeSub._bayX || 8000), 2000, 56000), -5500, 0);
        liftsGroup.visible = (P >= 1.29 && P < 7.95) || (P >= 9.0 && P < 9.8);
        if (liftsGroup.visible) {
          var lx = (activeSub && activeSub.params && activeSub.params.eixo) ? (activeSub.params.eixo - 1) * 7500 : 7500;
          var lz = clamp(craneTargetPos ? craneTargetPos[2] - 1200 : 6200, 2200, 9800);
          liftPlatforms[0].grp.position.set(lx - 1400, 1200, 0);
          liftPlatforms[1].grp.position.set(lx + 1400, 15400, 0);
          liftPlatforms.forEach(function (lf) {
            lf.mast.scale.z = lz; lf.mast.position.z = lz * 0.5;
            lf.cage.position.z = lz;
          });
        }

        // Laser alinhamento F5.ALINHA
        laserGroup.visible = P >= 5.705 && P < 5.756;

        // 6) Estais provisorios laranja (entre pouso do pilar e fechamento longitudinal)
        var estPts = [];
        allPieces.forEach(function (rec) {
          if (rec.p.g !== 0 || rec.lastState < 2) return;
          // Mantem estai provisorio enquanto o vao vizinho de contraventamento/X nao fechou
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

        // 7) Equipe de 8 Operarios (CAPACETE BRANCO #f8fafc) vs 1 Capacete Azul (#1d4ed8)
        workersV6Group.visible = P >= 0.15;
        if (workersV6Group.visible) {
          var isPhase8 = P >= 8.0 && P < 9.0;
          var baseSpotX = (activeSub && activeSub.params && activeSub.params.eixo) ? (activeSub.params.eixo - 1) * 7500 : (P < 1 ? 7500 : 22500);
          for (var wi = 0; wi < whiteWorkers.length; wi++) {
            var wk = whiteWorkers[wi];
            if (isPhase8) {
              // Operarios recolhem ferramentas e se alinham na entrada esperando o inspetor
              wk.grp.position.set(1600 + wi * 1200, -3200, 0);
              wk.grp.rotation.z = Math.PI * 0.5;
              wk.rArm.rotation.y = 0.0;
            } else {
              var onLift = liftsGroup.visible && (wi % 4 === 1);
              var wy = wi < 4 ? (600 + (wi % 2) * 800) : (15200 + (wi % 2) * 800);
              var wz = onLift ? liftPlatforms[wi < 4 ? 0 : 1].cage.position.z + 120 : 0;
              var wx = clamp(baseSpotX + ((wi % 3) - 1) * 1800, 500, 59500);
              if (onLift) {
                var lfP = liftPlatforms[wi < 4 ? 0 : 1].grp.position;
                wx = lfP.x; wy = lfP.y;
              }
              wk.grp.position.set(wx, wy, wz);
              wk.grp.rotation.z = _animTimeSec * 0.8 + wk.phase;
              wk.rArm.rotation.y = -0.6 + Math.sin(_animTimeSec * 8 + wk.phase) * 0.85;
            }
          }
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
            blueInspectorGroup.rotation.z = Math.sin(_animTimeSec * 2) * 0.25;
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
            mBadge.textContent = "🗓 Pós-Obra · " + activeSub.nome;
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
          ctx.el("h4-rail-tit").textContent = (fObj.fase >= 0 ? ("F" + fObj.fase) : "F−1") + " · " + (activeSub.id || "") + " — " + (activeSub.nome || "");
        }
        if (ctx.el("h4-ton")) {
          var kgAc = 0;
          for (var si = 0; si < subList.length; si++) {
            if (P >= subList[si].progresso.p1 && subList[si].alvos) kgAc += Number(subList[si].alvos.kg_modelo || 0);
          }
          ctx.el("h4-ton").textContent = (kgAc / 1000).toFixed(1).replace(".", ",") + " t · " + visibleCount + "/1369 pç";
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

      // Tick de animacao continua (particulas, chuva, agua, betoneira quando parado)
      function tickDynamic(dt) {
        dt = clamp(dt || 0.016, 0.001, 0.06);
        stepParticles(dt);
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
        computeBudgetAt: computeBudgetAt,
        findSubAt: findSubAt,
        toggleSound: function (f) { return SfxEngine.toggle(f); },
        soundState: function () { return { enabled: SfxEngine.enabled, hasCtx: !!SfxEngine.ctx, firedCount: SfxEngine.firedCount }; },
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
