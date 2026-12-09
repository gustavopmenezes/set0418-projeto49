/* SET0418 Projeto 49 - Micro 4D V7.2
   4 subcenas close-up sobre o Engine 4D V6: bloco B1 + gabarito, 1o pilar + flambagem em balanco,
   encaixes L5/L6 e solda de fabrica x soldador. Unidades em mm, Z para cima. Sem dependencias alem do THREE do visualizador. */
(function () {
  "use strict";

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ss(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function seg(u, a, b) { return clamp((u - a) / (b - a), 0, 1); }
  function sseg(u, a, b) { return ss(seg(u, a, b)); }
  function fmt(v, d) { return Number(v).toFixed(d === undefined ? 1 : d).replace(".", ","); }
  function noRay() {}

  // ---------- 1. Dimensoes (fonte unica; valores do MODELO, ver tabela de divergencias da spec) ----------
  var DIM = {
    bloco: { bx: 650, by: 1100, bz: 1100, zTop: -117 },
    vala: { px: 1450, py: 1900, lastro: 50 },
    placa: { bx: 390, by: 760, t: 57.15, furo: 50 },
    graute: 60,
    chumb: { d: 32, xs: [-130, 0, 130], ys: [-315, 315], z0: -642, z1: 108, arr: 75, arrT: 9.5 },
    pilar: { H: 11800, bf: 250, tf: 19, d: 500, tw: 6.3, kN: 12.87, NSd: 159.0 },
    cons: { bx: 200, y0: 250, y1: 680, z0: 7380, z1: 7880, tf: 12.5, tw: 8 },
    zEsc: [3940, 7880, 10800],
    zLong: [2200, 4200, 6200, 8200, 10200, 11700],
    gusset: { t: 9.5, esc: [254, 175], diag: [330, 260] },
    l5: { d: 19, furo: 20.5, passo: 68, d0: 205, aba: 76.2, tL: 6.35, vao: 7500 },
    l6: { aba: 76.2, tL: 6.35, larg: 130, d: 12.7, furo: 14.5, oblongo: 22, zAba: -31, zAlma: -64 },
    u152: { h: 152, bf: 52, tw: 8, tf: 8.7 },
    flamb: { K: 2.0, E: 20000, Iy: 4949, ry: 6.31, lbTrav: 3940 }
  };
  var FL = (function () {
    var f = DIM.flamb, L = DIM.pilar.H / 10, Lfl = f.K * L, Lb = f.lbTrav / 10;
    var Ne = Math.PI * Math.PI * f.E * f.Iy / (Lfl * Lfl), NeT = Math.PI * Math.PI * f.E * f.Iy / (Lb * Lb);
    return { Lfl: Lfl / 100, lam: Lfl / f.ry, Ne: Ne, lamT: Lb / f.ry, NeT: NeT, B2: 1 / (1 - DIM.pilar.kN / Ne), razao: NeT / Ne };
  })();

  // ---------- 2. Clipes: P ancora, duracao, passos [u0, vista] ----------
  var CLIPS = {
    "m4d-b1": { p: 0.35, dur: 46, poster: 0.56, ico: "brick-wall", n: "a", back: "m4d-1",
      steps: [[0.00, "m4d-b1"], [0.16, "m4d-b1"], [0.24, "m4d-b1"], [0.32, "m4d-b1-gab"], [0.39, "m4d-b1-conc"],
              [0.61, "m4d-b1"], [0.68, "m4d-b1"], [0.75, "m4d-b1-gab"], [0.83, "m4d-b1-gab"]] },
    "m4d-pilar1": { p: 1.0, dur: 56, poster: 0.55, ico: "construction", n: "b", back: "m4d-2",
      steps: [[0.00, "m4d-pilar1"], [0.06, "m4d-pilar1"], [0.11, "m4d-pilar1"], [0.16, "m4d-pilar1-base"], [0.19, "m4d-pilar1-base"],
              [0.22, "m4d-pilar1-base"], [0.25, "m4d-pilar1-flamb"], [0.72, "m4d-pilar1-flamb"]] },
    "m4d-encaixe": { p: 1.2903, dur: 30, poster: 0.50, ico: "bolt", n: "c", back: "m4d-2", loop: true,
      steps: [[0.00, "m4d-encaixe"], [0.10, "m4d-encaixe"], [0.22, "m4d-encaixe"], [0.46, "m4d-encaixe"], [0.54, "m4d-encaixe"], [0.58, "m4d-encaixe-l6"]] },
    "m4d-solda": { p: 1.0, dur: 34, poster: 0.55, ico: "zap", n: "d", back: "m4d-2",
      steps: [[0.00, "m4d-solda"], [0.18, "m4d-solda"], [0.42, "m4d-solda-arco"], [0.72, "m4d-solda"]] }
  };
  (function () {                                                   // ancoras exatas lidas do cronograma, quando ele ja esta carregado
    var sc = (typeof window !== "undefined" && window.CRONOGRAMA_4D_V6 && window.CRONOGRAMA_4D_V6.subetapas) || [];
    sc.forEach(function (s) {
      var p0 = s.progresso && Number(s.progresso.p0);
      if (s.id === "F1.PILAR-A1" && isFinite(p0)) CLIPS["m4d-pilar1"].p = CLIPS["m4d-solda"].p = p0;
      if (s.id === "F1.ESC-A" && isFinite(p0)) CLIPS["m4d-encaixe"].p = p0;
    });
  })();
  var SHOT2CLIP = {};
  Object.keys(CLIPS).forEach(function (k) { CLIPS[k].steps.forEach(function (s) { SHOT2CLIP[s[1]] = k; }); });

  // Presets de camera (registrar em VISTAS, fora de VISTAS_TOUR). cam/alvo em mm; fit = caixa p/ layout compacto.
  function V(k, clip, tit, short, cam, alvo, fit, r) {
    return { k: k, cat: "MONTAGEM 4D", catKey: "m4d", tit: tit, short: short, is4D: true, isMicro: true,
             fase4d: CLIPS[clip].p, cam: cam, alvo: alvo, fit: fit, dMax: 26000, r: r || undefined };
  }
  var VISTAS = [
    V("m4d-b1", "m4d-b1", "Micro 4D · Bloco B1 (eixo 1 / fila A): vala, fôrma, armadura e concreto", "4D micro · Bloco B1",
      [-3300, -4100, 2500], [0, 0, -420], [-1400, -1500, -1300, 1400, 1400, 600], { cam: [-2600, -5200, 3400], alvo: [0, 0, -420] }),
    V("m4d-b1-gab", "m4d-b1", "Micro 4D · Gabarito e 6 chumbadores Ø32 (±3 mm)", "4D micro · Gabarito",
      [900, -1500, 1150], [0, 0, -40], [-420, -520, -200, 420, 520, 180]),
    V("m4d-b1-conc", "m4d-b1", "Micro 4D · Concretagem do bloco B1 com vibrador", "4D micro · Concretagem",
      [-6800, -12400, 5200], [3200, -1100, 1150], [-1600, -3400, -1200, 6600, 1600, 3600]),
    V("m4d-pilar1", "m4d-pilar1", "Micro 4D · 1º pilar P-A1 (VS 500×97, 11,80 m): carreta, pega e verticalização", "4D micro · 1º Pilar",
      [-8500, -19500, 7400], [6800, -2400, 4400], [-2000, -8000, 0, 13500, 2000, 13500], { cam: [-4000, -26000, 9000], alvo: [5200, -3200, 5200] }),
    V("m4d-pilar1-base", "m4d-pilar1", "Micro 4D · Encaixe: 6 furos Ø50 da placa nos 6 chumbadores Ø32", "4D micro · Encaixe na base",
      [1450, -1750, 620], [160, -40, 20], [-420, -560, -220, 420, 560, 420]),
    V("m4d-pilar1-flamb", "m4d-pilar1", "Micro 4D · Pilar isolado em balanço: K = 2,0 e estais provisórios", "4D micro · Flambagem",
      [-5200, -12500, 5200], [600, 0, 5200], [-4200, -400, 0, 5200, 400, 11800]),
    V("m4d-encaixe", "m4d-encaixe", "Micro 4D · O que encaixa no quê: 2L na chapa de nó L5 (corte duplo)", "4D micro · Encaixe L5",
      [2050, -1750, 4420], [380, -40, 3930], [-150, -420, 3600, 720, 120, 4330]),
    V("m4d-encaixe-l6", "m4d-encaixe", "Micro 4D · Clipe L6 recebendo a longarina U 152", "4D micro · Clipe L6",
      [1150, -1500, 4560], [330, -310, 4205], [-100, -440, 4080, 760, -220, 4300]),
    V("m4d-solda", "m4d-solda", "Micro 4D · Soldado de fábrica × soldador em ação", "4D micro · Solda",
      [1300, -8900, 3850], [-2750, -15600, 1050], [-3700, -22800, 0, -2300, -10700, 1800]),
    V("m4d-solda-arco", "m4d-solda", "Micro 4D · Soldador: arco elétrico no cordão da chapa de nó", "4D micro · Arco",
      [-900, -13150, 1950], [-2960, -14720, 1080], [-3300, -15300, 700, -2200, -14200, 1900])
  ];

  var VISTAS_RU = {
    "m4d-b1": ["Микро 4D · Блок B1 (ось 1 / ряд A): котлован, опалубка, арматура и бетон", "4D микро · Блок B1"],
    "m4d-b1-gab": ["Микро 4D · Кондуктор и 6 анкерных болтов Ø32 (±3 мм)", "4D микро · Кондуктор"],
    "m4d-b1-conc": ["Микро 4D · Бетонирование блока B1 с вибратором", "4D микро · Бетонирование"],
    "m4d-pilar1": ["Микро 4D · 1-я колонна P-A1 (VS 500×97, 11,80 м): трал, строповка и кантование", "4D микро · 1-я колонна"],
    "m4d-pilar1-base": ["Микро 4D · Посадка: 6 отверстий Ø50 плиты на 6 анкеров Ø32", "4D микро · Посадка на базу"],
    "m4d-pilar1-flamb": ["Микро 4D · Одиночная колонна-консоль: K = 2,0 и временные расчалки", "4D микро · Устойчивость"],
    "m4d-encaixe": ["Микро 4D · Что с чем соединяется: 2L на фасонке L5 (двойной срез)", "4D микро · Узел L5"],
    "m4d-encaixe-l6": ["Микро 4D · Уголок L6 принимает прогон U 152", "4D микро · Уголок L6"],
    "m4d-solda": ["Микро 4D · Заводская сварка × сварщик за работой", "4D микро · Сварка"],
    "m4d-solda-arco": ["Микро 4D · Сварщик: электрическая дуга на шве фасонки", "4D микро · Дуга"]
  };
  VISTAS.forEach(function (v) { v.i18n = { pt: [v.tit, v.short], ru: VISTAS_RU[v.k] }; });

  // ---------- 3. Textos PT/RU (data-i18n) ----------
  var I18N = { pt: {}, ru: {} };
  function T2(k, pt, ru) { I18N.pt[k] = pt; I18N.ru[k] = ru; }
  T2("bar.lbl", "Ver de perto", "Крупным планом");
  T2("chip.a", "Bloco B1", "Блок B1");
  T2("chip.b", "1º Pilar", "1-я колонна");
  T2("chip.c", "Encaixes", "Узлы");
  T2("chip.d", "Solda", "Сварка");
  T2("ui.play", "Reproduzir", "Воспроизвести");
  T2("ui.pause", "Pausar", "Пауза");
  T2("ui.restart", "Recomeçar", "Сначала");
  T2("ui.cam", "Câmera guiada", "Ведомая камера");
  T2("ui.close", "Fechar detalhe", "Закрыть");
  T2("ui.exag", "Deformada exagerada para leitura", "Деформация показана преувеличенно");
  T2("a.kick", "Fase 1 · Fundações · eixo 1 / fila A", "Этап 1 · Фундаменты · ось 1 / ряд A");
  T2("a.tit", "Bloco B1 sendo concretado", "Бетонирование блока B1");
  T2("a.s0.t", "Vala e lastro de concreto magro (5 cm)", "Котлован и подготовка из тощего бетона (5 см)");
  T2("a.s0.d", "A cava é aberta com folga de trabalho e recebe 5 cm de concreto magro: uma base limpa e nivelada para armar o bloco sem contato com o solo.", "Котлован открывают с рабочим зазором и укладывают 5 см тощего бетона: чистое ровное основание, чтобы арматура не касалась грунта.");
  T2("a.s1.t", "Fôrma de compensado resinado", "Опалубка из ламинированной фанеры");
  T2("a.s1.d", "Quatro painéis de 18 mm, travados por gravatas e escoras, fecham o volume de 650 × 1100 × 1100 mm do bloco.", "Четыре щита толщиной 18 мм со схватками и подкосами замыкают объём блока 650 × 1100 × 1100 мм.");
  T2("a.s2.t", "Gaiola de armadura CA-50", "Арматурный каркас CA-50");
  T2("a.s2.d", "A gaiola desce pronta; os espaçadores garantem o cobrimento em todas as faces.", "Каркас опускают готовым; фиксаторы обеспечивают защитный слой со всех сторон.");
  T2("a.s3.t", "Gabarito e 6 chumbadores Ø32", "Кондуктор и 6 анкерных болтов Ø32");
  T2("a.s3.d", "O gabarito metálico repete a furação da placa de base e prende os 6 chumbadores Ø32 ASTM A36 (750 mm, com porca e arruela de ancoragem na ponta) dentro de ±3 mm. As roscas ficam protegidas. Eles entram antes do concreto: não há como colocá-los depois.", "Металлический кондуктор повторяет разметку опорной плиты и удерживает 6 анкеров Ø32 ASTM A36 (750 мм, с гайкой и шайбой на конце) с допуском ±3 мм. Резьба защищена. Анкеры ставят до бетона: позже их установить невозможно.");
  T2("a.s4.t", "Concretagem e vibração", "Бетонирование и вибрирование");
  T2("a.s4.d", "A bica da betoneira lança o concreto em camadas e o mangote vibrador expulsa o ar, sem encostar no gabarito nem nos chumbadores.", "Бетон подают по лотку слоями; глубинный вибратор удаляет воздух, не касаясь кондуктора и анкеров.");
  T2("a.s5.t", "Cura úmida", "Влажный уход за бетоном");
  T2("a.s5.d", "O bloco fica úmido até ganhar resistência. O içamento dos pilares espera pelo menos 75% do fck.", "Блок выдерживают влажным до набора прочности. Монтаж колонн начинают не раньше 75% fck.");
  T2("a.s6.t", "Desforma, retirada do gabarito e reaterro", "Распалубка, снятие кондуктора и обратная засыпка");
  T2("a.s6.d", "Saem os painéis e o gabarito; o bloco curado aparece com as seis roscas no lugar exato e a cava é reaterrada.", "Щиты и кондуктор снимают; готовый блок остаётся с шестью резьбовыми концами точно на месте, котлован засыпают.");
  T2("a.s7.t", "Porcas de nivelamento", "Установочные гайки");
  T2("a.s7.d", "Uma porca e uma arruela em cada rosca definem o plano da placa: o pilar pousa sobre elas, não sobre o concreto.", "Гайка и шайба на каждом анкере задают плоскость плиты: колонна опирается на них, а не на бетон.");
  T2("a.s8.t", "Graute de 60 mm (depois do prumo do pilar)", "Подливка 60 мм (после выверки колонны)");
  T2("a.s8.d", "Antecipação: só com o pilar aprumado (sub-etapa F1.GRAUTE) o vão de 60 mm sob a placa recebe graute estrutural não retrátil.", "Забегая вперёд: только после выверки колонны (подэтап F1.GRAUTE) зазор 60 мм под плитой заполняют безусадочным раствором.");
  T2("b.kick", "Fase 2 · Núcleo estável · pilar P-A1", "Этап 2 · Устойчивое ядро · колонна P-A1");
  T2("b.tit", "O primeiro pilar chega, sobe e encaixa", "Первая колонна: доставка, подъём, посадка");
  T2("b.s0.t", "Carreta prancha no corredor logístico", "Трал на логистическом проезде");
  T2("b.s0.d", "O pilar VS 500×97 de 11,80 m chega deitado, já com console, chapas de nó, clipes e placa de base soldados de fábrica (1.312 kg).", "Колонна VS 500×97 длиной 11,80 м прибывает лёжа, с консолью, фасонками, уголками и опорной плитой заводской сварки (1 312 кг).");
  T2("b.s1.t", "Amarração: lingas e balancim no topo", "Строповка: стропы и траверса у верха");
  T2("b.s1.d", "Dois montadores prendem as lingas nos olhais do topo. O pilar ainda está deitado.", "Два монтажника крепят стропы к проушинам у верха. Колонна ещё лежит.");
  T2("b.s2.t", "Verticalização de 0° a 90°", "Кантование от 0° до 90°");
  T2("b.s2.d", "O guindaste iça pelo topo e o pé gira sobre o calço até o pilar ficar em pé.", "Кран поднимает за верх, низ поворачивается на подкладке, пока колонна не встанет вертикально.");
  T2("b.s3.t", "Giro da lança até o eixo 1 / fila A", "Поворот стрелы к оси 1 / ряду A");
  T2("b.s3.d", "A peça viaja suspensa, com o pé 1,5 m acima das roscas dos chumbadores.", "Колонна переносится на весу, низ на 1,5 м выше резьбы анкеров.");
  T2("b.s4.t", "Descida guiada: 6 furos Ø50 nos 6 chumbadores Ø32", "Направляемое опускание: 6 отверстий Ø50 на 6 анкеров Ø32");
  T2("b.s4.d", "Dois montadores com cabo-guia alinham a placa de 760 × 390 × 57 mm. A folga de 18 mm no diâmetro absorve a tolerância do gabarito.", "Два монтажника оттяжками наводят плиту 760 × 390 × 57 мм. Зазор 18 мм по диаметру компенсирует допуск кондуктора.");
  T2("b.s5.t", "Pouso, arruelas 75 × 75, porcas e contraporcas", "Посадка, шайбы 75 × 75, гайки и контргайки");
  T2("b.s5.d", "A placa pousa sobre as porcas de nivelamento. Só então entram arruelas, porcas e contraporcas, e o prumo é ajustado girando as porcas de baixo.", "Плита садится на установочные гайки. Только после этого ставят шайбы, гайки и контргайки; вертикаль выверяют нижними гайками.");
  T2("b.s6.t", "Pilar sozinho: balanço com K = 2,0", "Одиночная колонна: консоль, K = 2,0");
  T2("b.s7.t", "Estais provisórios e travamento do vão 1–2", "Временные расчалки и раскрепление пролёта 1–2");
  T2("b.f.1", "Topo livre, base engastada: o comprimento de flambagem dobra.", "Верх свободен, низ защемлён: расчётная длина удваивается.");
  T2("b.f.2", "Eixo fraco y (o pilar verga ao longo da fila):", "Слабая ось y (колонна изгибается вдоль ряда):");
  T2("b.f.3", "passa do limite 200 da NBR 8800", "выше предела 200 по NBR 8800");
  T2("b.f.4", "O peso próprio ({kN} kN) é só {pct}% disso, então o pilar não cai sozinho. O risco é vento, desaprumo ou um toque do guindaste: cada deslocamento Δ no topo gera o momento P·Δ, que aumenta o próprio Δ.", "Собственный вес ({kN} кН) составляет лишь {pct}% от этого, сама колонна не упадёт. Опасны ветер, отклонение от вертикали или касание краном: каждое смещение Δ верха даёт момент P·Δ, который увеличивает само Δ.");
  T2("b.f.5", "Comparação: a força de projeto do pilar pronto é", "Для сравнения: расчётное усилие в готовой колонне");
  T2("b.f.6", "Por isso ele só recebe carga depois de travado.", "Поэтому нагружать её можно только после раскрепления.");
  T2("b.g.1", "Três medidas, nesta ordem: porcas e contraporcas apertadas, estais provisórios tensionados e, logo em seguida, escoras e X do vão 1–2.", "Три меры по порядку: затянуть гайки и контргайки, натянуть временные расчалки и сразу поставить распорки и связи X пролёта 1–2.");
  T2("b.g.2", "Travado a cada 3,94 m (K = 1,0):", "С раскреплением через 3,94 м (K = 1,0):");
  T2("b.g.3", "vezes mais reserva", "раз больше запаса");
  T2("c.kick", "Fase 2 · Ligações L5 e L6 · nó +3,94 m do pilar P-A1", "Этап 2 · Узлы L5 и L6 · отметка +3,94 м колонны P-A1");
  T2("c.tit", "O que encaixa no quê", "Что с чем соединяется");
  T2("c.s0.t", "Já veio soldado: chapa de nó CH 9,5 na alma", "Заводская сварка: фасонка CH 9,5 на стенке");
  T2("c.s0.d", "A chapa de nó (gusset) chega da fábrica soldada com filete na alma do pilar e com os furos Ø20,5 prontos.", "Фасонка приходит с завода приваренной угловым швом к стенке колонны, отверстия Ø20,5 уже готовы.");
  T2("c.s1.t", "O par de cantoneiras abraça as duas faces", "Пара уголков охватывает обе грани");
  T2("c.s1.d", "A diagonal do X é feita de duas cantoneiras 2L 76 × 6,35 costas com costas. Cada uma encosta em uma face da chapa.", "Раскос связи X состоит из двух уголков 2L 76 × 6,35, обращённых спинками друг к другу. Каждый прилегает к своей грани фасонки.");
  T2("c.s2.t", "3 parafusos Ø19 A325 em furos Ø20,5", "3 болта Ø19 A325 в отверстиях Ø20,5");
  T2("c.s2.d", "O parafuso atravessa cantoneira, chapa e cantoneira.", "Болт проходит через уголок, фасонку и второй уголок.");
  T2("c.s3.t", "Arruelas F436, porcas A563 e chave de impacto", "Шайбы F436, гайки A563 и ударный гайковёрт");
  T2("c.s3.d", "Arruela temperada dos dois lados, porca pesada e aperto com chave pneumática de impacto.", "Закалённые шайбы с обеих сторон, тяжёлая гайка и затяжка пневматическим гайковёртом.");
  T2("c.s4.t", "Corte duplo: 2 planos por parafuso", "Двойной срез: 2 плоскости на болт");
  T2("c.s4.d", "Como a chapa fica no meio, cada parafuso é cortado em dois planos e resiste ao dobro de um parafuso em corte simples.", "Фасонка находится посередине, поэтому каждый болт работает на срез по двум плоскостям и несёт вдвое больше, чем при одиночном срезе.");
  T2("c.s5.t", "Clipe L6 recebe a longarina U 152", "Уголок L6 принимает прогон U 152");
  T2("c.s5.d", "O clipe L 76 × 6,35 já vem soldado na mesa do pilar. A alma da longarina U 152 × 15,6 apoia nele e recebe 2 parafusos Ø12,7 A307 em corte simples; o furo oblongo deixa a longarina dilatar.", "Уголок L 76 × 6,35 приварен к полке колонны на заводе. Стенка прогона U 152 × 15,6 ложится на него и крепится 2 болтами Ø12,7 A307 на одиночный срез; овальное отверстие допускает температурное удлинение.");
  T2("d.kick", "Fábrica × canteiro · pilar P-A1 na bancada", "Завод × площадка · колонна P-A1 на стенде");
  T2("d.tit", "O que vem soldado de fábrica", "Что сваривают на заводе");
  T2("d.s0.t", "Azul: tudo isto chega soldado", "Синий: всё это приходит сваренным");
  T2("d.s0.d", "Os 4 cordões contínuos que unem a alma às duas mesas do VS 500×97, a placa de base, o console da ponte rolante com suas chapas de continuidade, as chapas de nó e os clipes das longarinas.", "4 непрерывных шва между стенкой и двумя полками VS 500×97, опорная плита, консоль подкранового пути с рёбрами, фасонки и уголки прогонов.");
  T2("d.s1.t", "Por que na fábrica", "Почему на заводе");
  T2("d.s1.d", "Peça deitada, posição plana, arco submerso ou MIG, gabarito dimensional e inspeção do cordão. Na obra isso seria solda em altura, com vento e sem bancada.", "Деталь лежит, сварка в нижнем положении, под флюсом или MIG, с кондуктором и контролем шва. На площадке это была бы сварка на высоте, на ветру и без стенда.");
  T2("d.s2.t", "Âmbar: soldador em ação", "Янтарный: сварщик за работой");
  T2("d.s2.d", "O último cordão da chapa de nó, mostrado na bancada: máscara abaixada, arco elétrico, cordão ainda incandescente, respingos e fumos.", "Последний шов фасонки, показанный на стенде: маска опущена, дуга, шов ещё раскалён, брызги и дым.");
  T2("d.s3.t", "No alto, só parafuso", "Наверху только болты");
  T2("d.s3.d", "Com tudo soldado antes do içamento, a montagem em altura é 100% parafusada.", "Всё сварено до подъёма, поэтому монтаж на высоте выполняется только на болтах.");
  T2("d.leg.fab", "Soldado de fábrica (arco submerso / MIG, E70XX)", "Заводская сварка (под флюсом / MIG, E70XX)");
  T2("d.leg.arc", "Soldador em ação (E7018 / MIG)", "Сварщик за работой (E7018 / MIG)");

  window.Micro4DV72 = {
    DIM: DIM, CLIPS: CLIPS, VISTAS: VISTAS, I18N: I18N, FL: FL,

    init: function (ctx, ext) {
      var T = ctx.THREE, isMob = !!(ctx.isMobile && ctx.isMobile());
      var root = new T.Group(); root.visible = false; ext.root.add(root);
      var gBox = new T.BoxGeometry(1, 1, 1), gCyl = new T.CylinderGeometry(1, 1, 1, 14), gHex = new T.CylinderGeometry(1, 1, 1, 6);
      var gSph = new T.SphereGeometry(1, 10, 8);
      function lam(hex, o) { o = o || {}; o.color = hex; return new T.MeshLambertMaterial(o); }
      function bas(hex, o) { o = o || {}; o.color = hex; return new T.MeshBasicMaterial(o); }
      function box(par, sx, sy, sz, px, py, pz, m) {
        var b = new T.Mesh(gBox, m); b.scale.set(sx, sy, sz); b.position.set(px, py, pz); b.raycast = noRay; par.add(b); return b;
      }
      function cylZ(par, r, h, px, py, pz, m, geo) {
        var c = new T.Mesh(geo || gCyl, m); c.rotation.x = Math.PI / 2; c.scale.set(r, h, r); c.position.set(px, py, pz); c.raycast = noRay; par.add(c); return c;
      }
      function rod(par, m) { var c = new T.Mesh(gCyl, m); c.raycast = noRay; par.add(c); return c; }
      var _d = new T.Vector3(), _up = new T.Vector3(0, 1, 0), _v1 = new T.Vector3(), _v2 = new T.Vector3(), _v3 = new T.Vector3();
      function link(mesh, a, b, r) {
        _d.subVectors(b, a); var len = _d.length();
        if (len < 1) { mesh.visible = false; return; }
        mesh.visible = true; mesh.position.addVectors(a, b).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(_up, _d.multiplyScalar(1 / len)); mesh.scale.set(r, len, r);
      }
      function label(par, txt, x, y, z, w, cor) {
        var c = document.createElement("canvas"); c.width = 512; c.height = 96;
        var k = c.getContext("2d");
        k.fillStyle = "rgba(15,23,42,0.88)"; k.fillRect(0, 0, 512, 96);
        k.strokeStyle = cor || "#38bdf8"; k.lineWidth = 5; k.strokeRect(3, 3, 506, 90);
        k.font = "700 40px Segoe UI, Arial, sans-serif"; k.fillStyle = "#f8fafc"; k.textAlign = "center"; k.textBaseline = "middle";
        k.fillText(txt, 256, 50);
        var s = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(c), transparent: true, depthTest: false }));
        s.position.set(x, y, z); s.scale.set(w, w * 96 / 512, 1); s.renderOrder = 30; s.raycast = noRay; par.add(s); return s;
      }
      function arrow(par, cor) {
        var a = new T.ArrowHelper(new T.Vector3(1, 0, 0), new T.Vector3(), 1000, cor, 380, 220);
        a.traverse(function (o) { o.raycast = noRay; }); par.add(a); return a;
      }

      var M = {
        soil: lam(0x8b5a2b), soilDk: lam(0x5b3a1c), lastro: lam(0x9ca3af), ply: lam(0xc98a3c, { transparent: true }),
        sarrafo: lam(0x92400e, { transparent: true }), rebar: lam(0x7c2d12), gab: lam(0x2563eb), bolt: lam(0x334155),
        cap: lam(0xfacc15), nut: lam(0x94a3b8), conc: lam(0x6b7280), grout: lam(0x64748b, { transparent: true, opacity: 0.92 }),
        ghost: bas(0x22d3ee, { transparent: true, opacity: 0.30, depthWrite: false }), pour: bas(0x94a3b8, { transparent: true, opacity: 0.9 }),
        steel: lam(0x33548c), att: lam(0x51709c), weld: bas(0xd97706), hole: bas(0x0f172a), truck: lam(0x1e293b), cab: lam(0xb91c1c),
        wood: lam(0x92400e), sling: lam(0xfacc15), rope: lam(0xf8fafc), guy: lam(0xf97316), a325: lam(0x1f2937), washer: lam(0xcbd5e1),
        angle: lam(0xd97706), angleB: lam(0xf59e0b), uPerf: lam(0x409959), shear: bas(0xef4444, { transparent: true, opacity: 0.0, depthWrite: false, side: T.DoubleSide }),
        tool: lam(0xf59e0b), buck: bas(0xf59e0b, { transparent: true, opacity: 0.38, depthWrite: false, side: T.DoubleSide }),
        hot: bas(0xfbbf24), bead: lam(0x7c2d12), mask: lam(0x111827), lens: bas(0x38bdf8), leather: lam(0x8b5e34), machine: lam(0xdc2626)
      };

      // ================= 4. Subetapa A: bloco B1 =================
      var A = (function () {
        var g = new T.Group(); root.add(g);
        var B = DIM.bloco, VL = DIM.vala, C = DIM.chumb, zBot = B.zTop - B.bz, zPit = zBot - VL.lastro;
        var rx = (36000 - VL.px) / 2, ry = (36000 - VL.py) / 2;
        box(g, 36000, ry, 60, 0, VL.py / 2 + ry / 2, -30, M.soil); box(g, 36000, ry, 60, 0, -(VL.py / 2 + ry / 2), -30, M.soil);
        box(g, rx, VL.py, 60, VL.px / 2 + rx / 2, 0, -30, M.soil); box(g, rx, VL.py, 60, -(VL.px / 2 + rx / 2), 0, -30, M.soil);
        box(g, VL.px, 20, -zPit, 0, VL.py / 2 + 10, zPit / 2, M.soilDk); box(g, VL.px, 20, -zPit, 0, -(VL.py / 2 + 10), zPit / 2, M.soilDk);
        box(g, 20, VL.py, -zPit, VL.px / 2 + 10, 0, zPit / 2, M.soilDk); box(g, 20, VL.py, -zPit, -(VL.px / 2 + 10), 0, zPit / 2, M.soilDk);
        box(g, VL.px, VL.py, 20, 0, 0, zPit - 10, M.soilDk);
        var lastro = box(g, VL.px - 200, VL.py - 200, VL.lastro, 0, 0, zPit + VL.lastro / 2, M.lastro);

        var form = new T.Group(); g.add(form);
        var zc = B.zTop - B.bz / 2, panels = [];
        [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(function (n) {
          var pg = new T.Group(); form.add(pg);
          if (n[1]) {
            box(pg, B.bx + 36, 18, B.bz, 0, n[1] * (B.by / 2 + 9), zc, M.ply);
            [-380, 0, 380].forEach(function (dz) { box(pg, B.bx + 240, 50, 75, 0, n[1] * (B.by / 2 + 43), zc + dz, M.sarrafo); });
          } else {
            box(pg, 18, B.by, B.bz, n[0] * (B.bx / 2 + 9), 0, zc, M.ply);
            [-380, 0, 380].forEach(function (dz) { box(pg, 50, B.by + 240, 75, n[0] * (B.bx / 2 + 43), 0, zc + dz, M.sarrafo); });
          }
          var esc = rod(pg, M.sarrafo);                                   // escora inclinada ate a parede da cava
          link(esc, _v1.set(n[0] * (B.bx / 2 + 70), n[1] * (B.by / 2 + 70), zc + 200), _v2.set(n[0] * (VL.px / 2 - 20), n[1] * (VL.py / 2 - 20), zBot + 40), 28);
          panels.push({ g: pg, n: n });
        });

        var cage = new T.Group(); g.add(cage);
        var cx = B.bx / 2 - 60, cy = B.by / 2 - 60;
        [[-cx, -cy], [cx, -cy], [-cx, cy], [cx, cy], [0, -cy], [0, cy], [-cx, -cy / 3], [-cx, cy / 3], [cx, -cy / 3], [cx, cy / 3]].forEach(function (p) {
          box(cage, 12.5, 12.5, B.bz - 100, p[0], p[1], zc, M.rebar);
        });
        for (var ie = 0; ie < 6; ie++) {
          var ze = zBot + 90 + ie * (B.bz - 180) / 5;
          box(cage, 2 * cx + 12, 10, 10, 0, cy, ze, M.rebar); box(cage, 2 * cx + 12, 10, 10, 0, -cy, ze, M.rebar);
          box(cage, 10, 2 * cy + 12, 10, cx, 0, ze, M.rebar); box(cage, 10, 2 * cy + 12, 10, -cx, 0, ze, M.rebar);
        }

        var anch = new T.Group(); g.add(anch);                            // gabarito + 6 chumbadores (descem juntos)
        var gab = new T.Group(); anch.add(gab);
        C.ys.forEach(function (y) { box(gab, B.bx + 150, 60, 8, 0, y, -56, M.gab); });
        C.xs.forEach(function (x) { box(gab, 40, C.ys[1] - C.ys[0] + 60, 8, x, 0, -48, M.gab); });
        var caps = [], lvl = [];
        C.xs.forEach(function (x) {
          C.ys.forEach(function (y) {
            cylZ(anch, C.d / 2, C.z1 - C.z0, x, y, (C.z0 + C.z1) / 2, M.bolt);
            box(anch, C.arr, C.arr, C.arrT, x, y, C.z0 + 20, M.nut); cylZ(anch, 27, 28, x, y, C.z0 + 4, M.nut, gHex);
            cylZ(gab, 27, 16, x, y, -66, M.nut, gHex); cylZ(gab, 27, 16, x, y, -38, M.nut, gHex);
            caps.push(cylZ(anch, 21, 130, x, y, C.z1 - 55, M.cap));
            var ln = new T.Group(); ln.position.set(x, y, 0); g.add(ln);
            cylZ(ln, 27, 26, 0, 0, 0, M.nut, gHex); box(ln, C.arr, C.arr, C.arrT, 0, 0, 18, M.washer);
            lvl.push(ln);
          });
        });
        var conc = box(g, B.bx, B.by, 1, 0, 0, zBot, M.conc);
        var stream = box(g, 170, 170, 1, 0, -200, 0, M.pour), splash = box(g, 420, 420, 30, 0, -200, zBot, M.pour);
        var hose = rod(g, lam(0x111827)), hoseTip = cylZ(g, 28, 420, -140, 60, zBot, M.nut);
        var fill = [];
        [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(function (n) {
          var sx = n[0] ? (VL.px - B.bx) / 2 : VL.px, sy = n[1] ? (VL.py - B.by) / 2 : B.by;
          fill.push(box(g, sx, sy, 1, n[0] * (B.bx / 2 + sx / 2), n[1] * (B.by / 2 + sy / 2), zBot, M.soil));
        });
        var P = DIM.placa, ghost = box(g, P.bx, P.by, P.t, 0, 0, 600, M.ghost);
        var grout = box(g, P.bx, P.by, 1, 0, 0, B.zTop, M.grout);
        var tags = [label(g, "650 × 1100 × 1100", 0, -1250, 260, 1500), label(g, "6 × Ø32 · ±3 mm", 0, 0, 420, 1250, "#facc15"),
                    label(g, "60 mm", 520, 0, -87, 560, "#22d3ee"), label(g, "5 cm", 900, -900, zPit + 200, 480, "#94a3b8")];
        var vib = ext.buildWorker(301, ext.wkMats, false), sig = ext.buildWorker(302, ext.wkMats, false);
        g.add(vib.grp, sig.grp);
        vib.grp.position.set(-980, -120, 0); vib.pose = { mode: "pe", task: "parado", base: 0 };
        sig.grp.position.set(750, 1850, 0); sig.grp.rotation.z = -1.20; sig.pose = { mode: "pe", task: "sinal", base: 0 };
        var cFresh = new T.Color(0x6b7280), cCured = new T.Color(0xc2c7cf);

        function pose(u, t) {
          var e;
          e = sseg(u, 0.02, 0.08); lastro.visible = e > 0; lastro.scale.z = Math.max(1, VL.lastro * e); lastro.position.z = zPit + lastro.scale.z / 2;
          var fIn = sseg(u, 0.08, 0.20), fOut = sseg(u, 0.80, 0.86);
          form.visible = fIn > 0 && fOut < 1;
          panels.forEach(function (p, i) {
            var k = sseg(fIn, i * 0.18, 0.46 + i * 0.18);
            p.g.position.set(p.n[0] * 330 * fOut, p.n[1] * 330 * fOut, (1 - k) * 1500 + 260 * fOut);
            p.g.visible = k > 0;
          });
          M.ply.opacity = M.sarrafo.opacity = 1 - 0.85 * fOut;
          e = sseg(u, 0.20, 0.33); cage.visible = e > 0; cage.position.z = (1 - e) * 1700;
          e = sseg(u, 0.34, 0.45); anch.visible = e > 0; anch.position.z = (1 - e) * 1300;
          var gOut = sseg(u, 0.82, 0.87); gab.visible = gOut < 1; gab.position.z = gOut * 900;
          caps.forEach(function (c) { c.visible = u < 0.885; });
          tags[1].visible = u >= 0.40 && u < 0.49;
          var cu = seg(u, 0.39, 0.60), h = Math.max(1, B.bz * ss(cu));
          conc.visible = cu > 0; conc.scale.z = h; conc.position.z = zBot + h / 2;
          conc.material.color.copy(cFresh).lerp(cCured, sseg(u, 0.62, 0.70));
          var pouring = cu > 0 && cu < 1;
          ext.actors.mixer.visible = u >= 0.38 && u < 0.605;
          if (ext.actors.mixer.visible) { ext.actors.mixer.position.set(3150, -1750, 0); ext.actors.mixer.rotation.z = -0.46; }
          ext.actors.mixerStream.visible = pouring;
          var zs = zBot + h; stream.visible = splash.visible = pouring;
          stream.scale.z = Math.max(1, 950 - zs); stream.position.z = (950 + zs) / 2;
          stream.scale.x = stream.scale.y = 170 * (0.9 + 0.1 * Math.sin(t * 23));
          splash.position.z = zs + 12; splash.scale.x = splash.scale.y = 380 + 60 * Math.sin(t * 9);
          ext.animateWorker(sig, t); ext.animateWorker(vib, t);
          var vOn = u >= 0.40 && u < 0.605;
          vib.grp.visible = sig.grp.visible = u >= 0.38 && u < 0.63;
          hose.visible = hoseTip.visible = vOn;
          if (vOn) {
            vib.rArm.rotation.y = vib.lArm.rotation.y = -0.85; vib.rEl.rotation.y = vib.lEl.rotation.y = -0.35 + 0.03 * Math.sin(t * 46);
            var hx = -140 + 120 * Math.sin(t * 0.7), hy = 60 + 330 * Math.sin(t * 0.43);
            hoseTip.position.set(hx, hy, Math.max(zBot + 230, zs - 190) + 14 * Math.sin(t * 46));
            vib.hand.getWorldPosition(_v1); g.worldToLocal(_v1);
            link(hose, _v1, _v2.copy(hoseTip.position).setZ(hoseTip.position.z + 200), 19);
          }
          tags[0].visible = u >= 0.66 && u < 0.78; tags[3].visible = u >= 0.03 && u < 0.14;
          e = sseg(u, 0.64, 0.70);
          fill.forEach(function (f) { f.visible = e > 0; f.scale.z = Math.max(1, (B.bz + VL.lastro) * e); f.position.z = zPit + f.scale.z / 2; });
          lvl.forEach(function (ln, i) {
            var k = sseg(u, 0.705 + i * 0.005, 0.735 + i * 0.005);
            ln.visible = k > 0; ln.position.z = lerp(C.z1 + 60, -72, k); ln.rotation.z = k * 14;
          });
          e = sseg(u, 0.75, 0.79); ghost.visible = e > 0; ghost.position.z = lerp(700, -P.t / 2, e);
          e = sseg(u, 0.80, 0.96); grout.visible = e > 0; grout.scale.z = Math.max(1, DIM.graute * e); grout.position.z = B.zTop + grout.scale.z / 2;
          tags[2].visible = e > 0.25;
        }
        return { g: g, pose: pose, hideWorkers: true, noPiso: function () { return true; } };
      })();

      // ================= 5. Pilar-heroi (proxy do P-A1 com tudo o que vem soldado) =================
      function buildHero() {
        var g = new T.Group(), P = DIM.pilar, welds = [], mSteel = lam(0x33548c), mAtt = lam(0x51709c), mWeld = bas(0xd97706);
        function s(sx, sy, sz, px, py, pz, m) { return box(g, sx, sy, sz, px, py, pz, m || mSteel); }
        function w(sx, sy, sz, px, py, pz) { var b = box(g, sx, sy, sz, px, py, pz, mWeld); b.userData.s0 = [sx, sy, sz]; welds.push(b); return b; }
        var yf = P.d / 2 - P.tf / 2, hw = P.d - 2 * P.tf;
        s(P.bf, P.tf, P.H, 0, yf, P.H / 2); s(P.bf, P.tf, P.H, 0, -yf, P.H / 2); s(P.tw, hw, P.H, 0, 0, P.H / 2);
        [1, -1].forEach(function (sy) { [1, -1].forEach(function (sx) { w(7, 7, P.H, sx * (P.tw / 2 + 3.5), sy * (hw / 2 - 3.5), P.H / 2); }); });
        var PL = DIM.placa; s(PL.bx, PL.by, PL.t, 0, 0, -PL.t / 2, mAtt);
        DIM.chumb.xs.forEach(function (x) { DIM.chumb.ys.forEach(function (y) { cylZ(g, PL.furo / 2, PL.t + 2, x, y, -PL.t / 2, M.hole); }); });
        w(255, 14, 14, 0, 245, 7); w(255, 14, 14, 0, -245, 7); w(10, 445, 8, 9, 0, 4); w(10, 445, 8, -9, 0, 4);
        var K = DIM.cons, ky = (K.y0 + K.y1) / 2, kl = K.y1 - K.y0;
        s(K.bx, kl, K.tf, 0, ky, K.z1 - K.tf / 2, mAtt); s(K.bx, kl, K.tf, 0, ky, K.z0 + K.tf / 2, mAtt); s(K.tw, kl, K.z1 - K.z0 - 2 * K.tf, 0, ky, (K.z0 + K.z1) / 2, mAtt);
        [K.z1 - K.tf / 2, K.z0 + K.tf / 2].forEach(function (z) { [1, -1].forEach(function (sx) { s((P.bf - P.tw) / 2, hw, 12.5, sx * (P.bf + P.tw) / 4, 0, z, mAtt); }); });
        w(12, 12, 480, -102, 255, K.z1 - 245); w(12, 12, 480, 102, 255, K.z1 - 245); w(210, 12, 12, 0, 255, K.z1 - 4);
        var G = DIM.gusset;
        DIM.zEsc.forEach(function (zn) { s(G.esc[0], G.t, G.esc[1], 135, 0, zn + 8, mAtt); w(10, 16, 160, 8, 0, zn + 8); });
        [255, DIM.zEsc[0] - 125, DIM.zEsc[0] + 125, DIM.zEsc[1] - 125, DIM.zEsc[1] + 125, DIM.zEsc[2] - 125].forEach(function (gz) {
          s(G.diag[0], G.t, G.diag[1], 210, 0, gz, mAtt); w(10, 16, 230, 8, 0, gz);
        });
        var L6 = DIM.l6;
        DIM.zLong.forEach(function (zl) {
          s(L6.larg, L6.tL, L6.aba, 0, -(P.d / 2 + L6.tL / 2), zl + L6.zAlma, mAtt);
          s(L6.larg, L6.aba, L6.tL, 0, -(P.d / 2 + L6.aba / 2), zl + L6.zAba, mAtt);
          w(136, 8, 8, 0, -(P.d / 2 + 4), zl + L6.zAlma - L6.aba / 2);
        });
        return {
          g: g, welds: welds,
          setLegend: function (on) {
            on = !!on; if (on === this._leg) return; this._leg = on;
            mSteel.color.setHex(on ? 0x64748b : 0x33548c); mAtt.color.setHex(on ? 0x0e7490 : 0x51709c); mWeld.color.setHex(on ? 0x22d3ee : 0xd97706);
            welds.forEach(function (b) {
              var s0 = b.userData.s0, mx = Math.max(s0[0], s0[1], s0[2]), k = on ? 3.5 : 1;
              b.scale.set(s0[0] === mx ? mx : s0[0] * k, s0[1] === mx ? mx : s0[1] * k, s0[2] === mx ? mx : s0[2] * k);
            });
          }
        };
      }
      var hero = buildHero(); root.add(hero.g);

      // ================= 6. Subetapa B: 1o pilar + flambagem =================
      var Bc = (function () {
        var g = new T.Group(); root.add(g);
        var H = DIM.pilar.H, PICK = [-900, -5500], BED = 1100, ZL = BED + 210, CR = [11250, 8310], C = DIM.chumb;
        var truck = new T.Group(); g.add(truck);
        box(truck, 13000, 2600, 180, 5000, -5500, BED - 90, M.truck); box(truck, 2400, 2500, 2300, 12900, -5500, 1650, M.cab);
        box(truck, 3200, 2300, 300, 12600, -5500, 700, M.truck);
        [-600, 800, 2200, 9000, 10400, 12300].forEach(function (x) {
          [-1150, 1150].forEach(function (dy) { var wl = new T.Mesh(gCyl, M.truck); wl.scale.set(500, 300, 500); wl.position.set(x, -5500 + dy, 500); wl.raycast = noRay; truck.add(wl); });
        });
        [300, 4800, 9600].forEach(function (x) { box(truck, 160, 900, 200, x, -5500, BED + 100, M.wood); });
        var slings = [rod(g, M.sling), rod(g, M.sling), rod(g, M.sling), rod(g, M.sling)], bal = box(g, 70, 640, 70, 0, 0, 0, M.cab);
        var tagL = [rod(g, M.rope), rod(g, M.rope)];
        var m1 = ext.buildWorker(311, ext.wkMats, false), m2 = ext.buildWorker(312, ext.wkMats, false); g.add(m1.grp, m2.grp);
        var B_b = DIM.bloco, VL_b = DIM.vala, zBotB = B_b.zTop - B_b.bz, zPitB = zBotB - VL_b.lastro;
        var rxB = (36000 - VL_b.px) / 2, ryB = (36000 - VL_b.py) / 2;
        box(g, 36000, ryB, 120, 0, VL_b.py / 2 + ryB / 2, -60, M.soil); box(g, 36000, ryB, 120, 0, -(VL_b.py / 2 + ryB / 2), -60, M.soil);
        box(g, rxB, VL_b.py, 120, VL_b.px / 2 + rxB / 2, 0, -60, M.soil); box(g, rxB, VL_b.py, 120, -(VL_b.px / 2 + rxB / 2), 0, -60, M.soil);
        box(g, VL_b.px, VL_b.py, 40, 0, 0, B_b.zTop - 20, M.soilDk);
        box(g, B_b.bx, B_b.by, B_b.bz, 0, 0, B_b.zTop - B_b.bz / 2, M.lastro);
        var groutB = box(g, DIM.placa.bx, DIM.placa.by, DIM.graute, 0, 0, B_b.zTop + DIM.graute / 2, M.grout);
        var sets = [];
        C.xs.forEach(function (x) {
          C.ys.forEach(function (y) {
            cylZ(g, C.d / 2, C.z1 - B_b.zTop + 40, x, y, (C.z1 + B_b.zTop - 40) / 2, M.bolt); // haste Ø32 no bloco B1
            cylZ(g, 27, 26, x, y, -72, M.nut, gHex);                       // porca de nivelamento (ja instalada)
            var st = new T.Group(); st.position.set(x, y, 0); g.add(st);
            box(st, C.arr, C.arr, C.arrT, 0, 0, C.arrT / 2, M.washer); cylZ(st, 27, 28, 0, 0, C.arrT + 14, M.nut, gHex); cylZ(st, 27, 20, 0, 0, C.arrT + 40, M.nut, gHex);
            sets.push(st);
          });
        });
        // Flambagem: silhueta deformada (modo fundamental do balanco), vento, delta, P-delta, estais
        var gBuck = new T.BoxGeometry(DIM.pilar.bf, DIM.pilar.d, H, 1, 1, 24), pb = gBuck.attributes.position, p0 = new Float32Array(pb.array);
        var buck = new T.Mesh(gBuck, M.buck); buck.position.z = H / 2; buck.raycast = noRay; buck.frustumCulled = false; buck.renderOrder = 6; g.add(buck);
        var wind = [3000, 6000, 9000, 11500].map(function () { return arrow(g, 0x0ea5e9); });
        var aDel = arrow(g, 0xf59e0b), aP = arrow(g, 0xef4444), aM = arrow(g, 0xef4444);
        var tDel = label(g, "Δ", 0, 0, H + 700, 520, "#f59e0b"), tPD = label(g, "M = P · Δ", 1700, 0, 900, 1500, "#ef4444"),
            tK = label(g, "K = 2,0 · Lfl = " + fmt(FL.Lfl, 2) + " m", -3300, 0, 7800, 2300, "#f59e0b"), tQ = label(g, "qw", -3400, 0, 11500, 620, "#0ea5e9");
        var GA = [[-5889, -3400, 0], [5889, -3400, 0], [0, 6800, 0]], guys = GA.map(function () { return [rod(g, M.guy), rod(g, M.guy)]; });
        var gBlocks = GA.map(function (a) { return box(g, 420, 420, 260, a[0], a[1], 130, M.truck); });
        var cAmb = new T.Color(0xf59e0b), cOk = new T.Color(0x22c55e);
        var st = { top: new T.Vector3(), delta: 0 };

        function walk(wk, pts, u, t) {
          var i = 0; while (i < pts.length - 2 && u >= pts[i + 1][0]) i++;
          var a = pts[i], b = pts[i + 1], k = ss(seg(u, a[0], b[0]));
          wk.grp.position.set(lerp(a[1], b[1], k), lerp(a[2], b[2], k), 0);
          var mov = k > 0.02 && k < 0.98 && (Math.abs(b[1] - a[1]) + Math.abs(b[2] - a[2])) > 300;
          wk.pose = { mode: mov ? "andar" : "pe", task: mov ? "parado" : (b[3] || "parado"), base: 0, ringHz: 520 };
          wk.grp.rotation.z = mov ? Math.atan2(b[2] - a[2], b[1] - a[1]) : Math.atan2((b[5] !== undefined ? b[5] : 0) - wk.grp.position.y, (b[4] !== undefined ? b[4] : 0) - wk.grp.position.x);
          ext.animateWorker(wk, t);
        }
        var W1 = [[0, 2600, -3400, "sinal", 1200, -5500], [0.05, 2600, -3400, "sinal", 1200, -5500], [0.07, 10100, -4000, "cabo", 10900, -5500], [0.10, 10100, -4000, "cabo", 10900, -5500],
                  [0.16, -1300, -1100, "cabo", 0, 0], [0.21, -1300, -1100, "cabo", 0, 0], [0.22, -720, -760, "chave", -130, -315], [0.24, -720, -760, "chave", -130, -315], [0.27, -2600, -2300, "parado", 0, 0], [1.01, -2600, -2300, "parado", 0, 0]];
        var W2 = [[0, 4200, -3300, "parado", 5000, -5500], [0.05, 4200, -3300, "parado", 5000, -5500], [0.07, 11400, -4000, "cabo", 10900, -5500], [0.10, 11400, -4000, "cabo", 10900, -5500],
                  [0.16, 1300, 1100, "cabo", 0, 0], [0.21, 1300, 1100, "cabo", 0, 0], [0.22, 1900, -1500, "sinal", 0, 0], [0.24, 1900, -1500, "sinal", 0, 0], [0.27, 2900, -2600, "parado", 0, 0], [1.01, 2900, -2600, "parado", 0, 0]];

        function pose(u, t) {
          var arr = sseg(u, 0, 0.06), v = sseg(u, 0.07, 0.12), up = sseg(u, 0.12, 0.15), sw = sseg(u, 0.15, 0.18);
          var d1 = sseg(u, 0.17, 0.19), dn = sseg(u, 0.19, 0.215), land = seg(u, 0.215, 0.23);
          truck.position.x = lerp(-26000, 0, arr) + 34000 * sseg(u, 0.14, 0.20); truck.visible = u < 0.20;
          var a0 = Math.atan2(PICK[1] - CR[1], PICK[0] - CR[0]), a1 = Math.atan2(-CR[1], -CR[0]);
          var r0 = Math.hypot(PICK[0] - CR[0], PICK[1] - CR[1]), r1 = Math.hypot(CR[0], CR[1]);
          var ang = lerp(a0, a1, sw), rr = lerp(r0, r1, sw);
          var hz = ZL + (3000 - ZL) * up - (3000 - 1665) * d1 - (1665 - 300) * dn - 300 * land * land;
          hero.g.visible = true; hero.setLegend(false);
          hero.g.position.set(CR[0] + Math.cos(ang) * rr + lerp(-26000, 0, arr), CR[1] + Math.sin(ang) * rr, hz);
          var fly = up > 0 && land < 1;
          hero.g.rotation.set(fly ? 0.012 * Math.sin(t * 1.3) : 0, (1 - v) * Math.PI / 2 + (fly ? 0.010 * Math.sin(t * 1.7 + 1) : 0), 0);
          hero.g.updateMatrixWorld(true);
          st.top.set(0, 0, H); hero.g.localToWorld(st.top); root.worldToLocal(st.top);
          var hooked = u >= 0.07 && u < 0.25, hk = _v3.set(st.top.x, st.top.y, st.top.z + 1500);
          if (ext.aimCrane) ext.aimCrane(CR, hooked ? [hk.x, hk.y, hk.z] : (u < 0.07 ? [PICK[0] + H, PICK[1], 7000] : [1500, 800, 14500]));
          bal.visible = hooked; slings.forEach(function (s) { s.visible = hooked; });
          if (hooked) {
            bal.position.set(hk.x, hk.y, hk.z - 600);
            [1, -1].forEach(function (sy, i) {
              var e = _v1.set(hk.x, hk.y + sy * 300, hk.z - 600);
              link(slings[i], hk, e, 11);
              _v2.set(0, sy * 210, H - 80); hero.g.localToWorld(_v2); root.worldToLocal(_v2);
              link(slings[2 + i], e, _v2, 11);
            });
          }
          walk(m1, W1, u, t); walk(m2, W2, u, t);
          var tagOn = u >= 0.12 && u < 0.225;
          [m1, m2].forEach(function (wk, i) {
            tagL[i].visible = tagOn;
            if (!tagOn) return;
            _v1.set(i ? 150 : -150, i ? 330 : -330, 60); hero.g.localToWorld(_v1); root.worldToLocal(_v1);
            wk.hand.getWorldPosition(_v2); root.worldToLocal(_v2);
            link(tagL[i], _v1, _v2, 7);
          });
          sets.forEach(function (sg, i) {
            var k = sseg(u, 0.228 + i * 0.0025, 0.242 + i * 0.0025);
            sg.visible = k > 0; sg.position.z = lerp(C.z1 + 260, 0, k); sg.rotation.z = k * 16;
          });
          groutB.visible = u >= 0.238;
          gBlocks.forEach(function (gb) { gb.visible = u >= 0.70; });
          // --- flambagem didatica (ativa durante toda a explicacao K=2,0 e P-Delta, u=0.25..0.99) ---
          var f = u >= 0.25, tie = sseg(u, 0.74, 0.88);
          var amp = 950 * sseg(u, 0.26, 0.34) * (1 - 0.94 * tie), del = amp * (0.62 + 0.38 * Math.sin(t * 2.8));
          st.delta = del;
          buck.visible = f && amp > 2;
          if (buck.visible) {
            for (var i = 0; i < pb.count; i++) {
              var z = p0[i * 3 + 2] + H / 2;
              pb.array[i * 3] = p0[i * 3] + del * (1 - Math.cos(Math.PI * z / (2 * H)));
            }
            pb.needsUpdate = true; M.buck.color.copy(cAmb).lerp(cOk, tie); M.buck.opacity = 0.38 - 0.16 * tie;
          }
          var wOn = sseg(u, 0.25, 0.31) * (1 - 0.6 * tie);
          wind.forEach(function (a, i) {
            a.visible = f && wOn > 0.02; if (!a.visible) return;
            var z = [3000, 6000, 9000, 11500][i];
            a.position.set(-3000, 0, z); a.setLength(Math.max(500, (1500 + 500 * i / 3) * wOn * (0.8 + 0.2 * Math.sin(t * 5 - i))), 420, 240);
          });
          tQ.visible = f && wOn > 0.3; tK.visible = f && tie < 0.5;
          var dOn = f && del > 120;
          aDel.visible = tDel.visible = aP.visible = aM.visible = tPD.visible = dOn;
          if (dOn) {
            aDel.position.set(0, 0, H + 320); aDel.setLength(del, Math.min(300, del * 0.4), 170);
            tDel.position.set(del * 0.5, 0, H + 760);
            aP.setDirection(_v1.set(0, 0, -1)); aP.position.set(del, 0, H + 1900); aP.setLength(1500, 420, 240);
            aM.setDirection(_v1.set(-1, 0, 0)); aM.position.set(del + 900, 0, 380); aM.setLength(900 + del, 320, 190);
          }
          var gy = sseg(u, 0.72, 0.80);
          guys.forEach(function (pair, i) {
            pair[0].visible = pair[1].visible = f && gy > 0;
            if (!pair[0].visible) return;
            var top = _v1.set(del, 0, H - 100);
            var end = _v2.set(lerp(del, GA[i][0], gy), lerp(0, GA[i][1], gy), lerp(H - 100, 260, gy));   // cabo desce ate a ancoragem
            var mid = _v3.addVectors(top, end).multiplyScalar(0.5); mid.z -= 700 * gy * (1 - tie);        // barriga some ao tensionar
            link(pair[0], top, mid, 13); link(pair[1], mid, end, 13);
          });
        }
        return { g: g, pose: pose, noPiso: function () { return true; }, hideWorkers: true, hideMunck: true, st: st };
      })();

      // ================= 7. Subetapa C: encaixes L5 (corte duplo) e L6 =================
      var Cc = (function () {
        var g = new T.Group(); root.add(g);
        var L5 = DIM.l5, G = DIM.gusset, zn = DIM.zEsc[0], ang = Math.atan2(zn, L5.vao), ca = Math.cos(ang), sa = Math.sin(ang);
        var mFab = lam(0x22d3ee), mFabW = bas(0x67e8f9);
        box(g, G.esc[0], G.t + 0.6, G.esc[1], 135, 0, zn + 8, mFab); box(g, G.diag[0], G.t + 0.6, G.diag[1], 210, 0, zn - 125, mFab);
        box(g, 12, 18, 420, 9, 0, zn - 45, mFabW);
        var LEN = 1150, half = G.t / 2, bolts = [];
        function angleBar(sy, m) {
          var a = new T.Group(); g.add(a); a.rotation.y = ang;
          box(a, LEN, L5.tL, L5.aba, 0, sy * (half + L5.tL / 2), 0, m);
          box(a, LEN, L5.aba, L5.tL, 0, sy * (half + L5.aba / 2), -L5.aba / 2 + L5.tL / 2, m);
          for (var k = 0; k < 3; k++) {
            var hl = new T.Mesh(gCyl, M.hole); hl.scale.set(L5.furo / 2, L5.tL + 1.5, L5.furo / 2); hl.raycast = noRay;
            hl.position.set(L5.d0 + k * L5.passo - (150 + LEN / 2), sy * (half + L5.tL / 2), 0); a.add(hl);
          }
          return a;
        }
        var barA = angleBar(1, M.angle), barB = angleBar(-1, M.angleB), dC = 150 + LEN / 2;
        var shear = [1, -1].map(function (sy) {
          var s = box(g, 300, 1.2, 150, 0, 0, 0, M.shear); s.rotation.y = ang;
          s.position.set(ca * (L5.d0 + L5.passo), sy * half, zn - sa * (L5.d0 + L5.passo)); s.renderOrder = 9; return s;
        });
        for (var k = 0; k < 3; k++) {
          var dd = L5.d0 + k * L5.passo, bx = ca * dd, bz = zn - sa * dd, yo = half + L5.tL;
          var b = { x: bx, z: bz,
            sh: new T.Group(), nut: new T.Group(), w2: null };
          b.sh.position.set(bx, 0, bz); b.nut.position.set(bx, 0, bz); g.add(b.sh, b.nut);
          var shank = new T.Mesh(gCyl, M.a325); shank.scale.set(L5.d / 2, 2 * yo + 46, L5.d / 2); shank.position.y = -8; shank.raycast = noRay; b.sh.add(shank);
          var head = new T.Mesh(gHex, M.a325); head.scale.set(16.5, 12, 16.5); head.position.y = yo + 4 + 6; head.raycast = noRay; b.sh.add(head);
          var w1 = new T.Mesh(gCyl, M.washer); w1.scale.set(18.5, 4, 18.5); w1.position.y = yo + 2; w1.raycast = noRay; b.sh.add(w1);
          var w2 = new T.Mesh(gCyl, M.washer); w2.scale.set(18.5, 4, 18.5); w2.position.y = -(yo + 2); w2.raycast = noRay; b.nut.add(w2);
          var nt = new T.Mesh(gHex, M.nut); nt.scale.set(16.5, 19, 16.5); nt.position.y = -(yo + 4 + 9.5); nt.raycast = noRay; b.nut.add(nt);
          b.nt = nt; bolts.push(b);
        }
        var gun = new T.Group(); g.add(gun);
        box(gun, 90, 240, 95, 0, -150, 0, M.tool); box(gun, 60, 70, 190, 0, -235, -130, M.truck);
        var sock = new T.Mesh(gHex, M.truck); sock.scale.set(20, 60, 20); sock.position.y = -10; sock.raycast = noRay; gun.add(sock);
        var tg5 = label(g, "3 × Ø19 A325 · Ø20,5", 180, -160, zn + 340, 620, "#f59e0b"), tgS = label(g, "2 ×", 430, 0, zn - 330, 360, "#ef4444");

        // L6 na cota +4,20 m
        var L6 = DIM.l6, U = DIM.u152, zl = DIM.zLong[1], zw = zl + L6.zAba + L6.tL / 2, yc = -(DIM.pilar.d / 2 + U.h / 2);
        box(g, L6.larg, L6.tL + 0.6, L6.aba, 0, -(DIM.pilar.d / 2 + L6.tL / 2), zl + L6.zAlma, mFab);
        box(g, L6.larg, L6.aba, L6.tL + 0.6, 0, -(DIM.pilar.d / 2 + L6.aba / 2), zl + L6.zAba, mFab);
        box(g, 138, 9, 9, 0, -(DIM.pilar.d / 2 + 4), zl + L6.zAlma - L6.aba / 2, mFabW);
        var uG = new T.Group(); g.add(uG);
        box(uG, 1400, U.h, U.tw, 635, yc, zw + U.tw / 2, M.uPerf);                                   // alma apoiada na aba do clipe
        box(uG, 1400, U.tf, U.bf - U.tw, 635, yc - U.h / 2 + U.tf / 2, zw + U.tw + (U.bf - U.tw) / 2, M.uPerf);
        box(uG, 1400, U.tf, U.bf - U.tw, 635, yc + U.h / 2 - U.tf / 2, zw + U.tw + (U.bf - U.tw) / 2, M.uPerf);
        var b6 = [-34, 34].map(function (x) {
          box(uG, L6.oblongo, L6.furo, U.tw + 1.5, x, -(DIM.pilar.d / 2 + 50), zw + U.tw / 2, M.hole);
          var bg = new T.Group(); bg.position.set(x, -(DIM.pilar.d / 2 + 50), zw); g.add(bg);
          cylZ(bg, L6.d / 2, 44, 0, 0, 2, M.a325); cylZ(bg, 11, 8, 0, 0, U.tw + 5, M.a325, gHex); cylZ(bg, 13, 3, 0, 0, U.tw + 1.5, M.washer);
          var ng = new T.Group(); ng.position.copy(bg.position); g.add(ng); cylZ(ng, 11, 11, 0, 0, -L6.tL - 6, M.nut, gHex);
          return { b: bg, n: ng };
        });
        var tg6 = label(g, "2 × Ø12,7 A307 · 14,5 × 22", 620, -420, zl + 250, 1250, "#22d3ee");

        function pose(u, t) {
          var e = 1 - sseg(u, 0.12, 0.36);                                   // 1 = explodido
          [[barA, 1], [barB, -1]].forEach(function (p) {
            p[0].position.set(ca * (dC + 240 * e), p[1] * 300 * e, zn - sa * (dC + 240 * e));
          });
          bolts.forEach(function (b, i) {
            var k = sseg(u, 0.38 + i * 0.04, 0.47 + i * 0.04), n = sseg(u, 0.52 + i * 0.03, 0.60 + i * 0.03);
            b.sh.position.y = (1 - k) * 420; b.sh.rotation.y = 0;
            b.nut.position.y = -(1 - n) * 320; b.nt.rotation.y = n * 18;
          });
          var gk = seg(u, 0.62, 0.74), gi = Math.min(2, Math.floor(gk * 3)), on = gk > 0 && gk < 1;
          gun.visible = on;
          if (on) { gun.position.set(bolts[gi].x, -(half + L5.tL + 26), bolts[gi].z); sock.rotation.y = t * 40; gun.position.y -= 3 * Math.abs(Math.sin(t * 38)); }
          var sh = sseg(u, 0.66, 0.70) * (1 - sseg(u, 0.93, 0.98));
          M.shear.opacity = sh * (0.45 + 0.25 * Math.sin(t * 6)); shear[0].visible = shear[1].visible = sh > 0.01;
          tgS.visible = sh > 0.4; tg5.visible = u >= 0.40 && u < 0.66;
          var e6 = 1 - sseg(u, 0.30, 0.60);
          uG.position.set(0, -380 * e6, 150 * e6);
          b6.forEach(function (o, i) {
            var k = sseg(u, 0.76 + i * 0.03, 0.84 + i * 0.03), n = sseg(u, 0.84 + i * 0.02, 0.90 + i * 0.02);
            o.b.position.z = zw + (1 - k) * 260; o.b.visible = u >= 0.30; o.n.position.z = zw - (1 - n) * 220; o.n.rotation.z = n * 14;
          });
          tg6.visible = u >= 0.76;
        }
        return { g: g, pose: pose };
      })();

      // ================= 8. Subetapa D: solda de fabrica x soldador =================
      var MAXS = isMob ? 110 : 260, NF = isMob ? 6 : 12;
      var Dc = (function () {
        var g = new T.Group(); root.add(g);
        var BX = -3000, BY = -10800, BZ = 1050, H = DIM.pilar.H, zA = DIM.zEsc[0] - 255, zB = DIM.zEsc[0] + 255;   // cordao de 510 mm
        [1500, 5900, 10300].forEach(function (z) {
          box(g, 950, 130, 110, BX, BY - z, BZ - 250 - 55, M.wood);
          [[-400, 0], [400, 0]].forEach(function (o) { box(g, 90, 90, BZ - 360, BX + o[0], BY - z, (BZ - 360) / 2, M.truck); });
        });
        var bead = box(g, 13, 1, 13, BX + 11, BY - zA, BZ + 9, M.bead), hot = box(g, 17, 70, 17, BX + 11, BY - zA, BZ + 10, M.hot);
        var core = new T.Mesh(gSph, bas(0xe0f2fe)); core.raycast = noRay; g.add(core);
        var haloTex = (function () {
          var c = document.createElement("canvas"); c.width = 64; c.height = 64; var k = c.getContext("2d");
          var gr = k.createRadialGradient(32, 32, 1, 32, 32, 31);
          gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.25, "rgba(186,230,253,0.85)"); gr.addColorStop(1, "rgba(56,189,248,0)");
          k.fillStyle = gr; k.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c);
        })();
        var halo = new T.Sprite(new T.SpriteMaterial({ map: haloTex, transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
        halo.raycast = noRay; halo.renderOrder = 12; g.add(halo);
        var light = new T.PointLight(0xbae6fd, 0, 5200, 0); g.add(light);       // fica sempre na cena; intensidade 0 quando apagado
        var machine = box(g, 420, 620, 520, BX + 1500, BY - 3300, 260, M.machine), cable = rod(g, lam(0x111827));
        // Soldador: buildWorker do engine + mascara, visor, avental e mangas de raspa
        function buildWelder() {
          var mats = {}; Object.keys(ext.wkMats).forEach(function (k) { mats[k] = ext.wkMats[k]; });
          mats.vest = M.leather; mats.reflect = M.leather; mats.glove = M.leather;
          var w = ext.buildWorker(320, mats, false);
          box(w.upper, 70, 250, 300, 128, 0, 640, M.mask);                       // mascara de solda abaixada
          w.lens = box(w.upper, 8, 150, 62, 166, 0, 662, M.lens);                // visor retangular emissivo
          box(w.upper, 22, 330, 640, 127, 0, 110, M.leather);                    // avental de raspa
          w.pose = { mode: "pe", task: "tocha", base: 0 };
          return w;
        }
        var wd = buildWelder(), lens = wd.lens; g.add(wd.grp);
        function bend(armY) {
          wd.legL.yaw.rotation.z = 0.12; wd.legR.yaw.rotation.z = -0.12;
          wd.legL.th.rotation.y = wd.legR.th.rotation.y = -0.55; wd.legL.sn.rotation.y = wd.legR.sn.rotation.y = 0.95;
          wd.upper.rotation.y = 0.62; wd.rArm.rotation.y = armY; wd.rEl.rotation.y = -0.55; wd.lArm.rotation.y = -0.45; wd.lEl.rotation.y = -1.05;
          for (var tk in wd.tools) wd.tools[tk].visible = tk === "tocha";
          wd.visor.visible = false;
        }
        function tipOf(out) { wd.grp.updateMatrixWorld(true); return wd.hand.localToWorld(out.set(300, 0, 0)); }
        var tip = new T.Vector3(), Sp = new T.Vector3(), armY = -1.0;
        wd.grp.position.set(BX + 700, BY - zA, -90); wd.grp.rotation.z = Math.PI;
        (function calibra() {                                                    // varredura do ombro: ponta da tocha na altura do cordao
          var best = 1e9;
          function varre(a0, a1, da) { for (var a = a0; a <= a1; a += da) { bend(a); tipOf(tip); var er = Math.abs(tip.z - (BZ + 22)); if (er < best) { best = er; armY = a; } } }
          varre(-2.0, -0.15, 0.05); varre(armY - 0.05, armY + 0.05, 0.004);
          bend(armY);
        })();
        // Fagulhas com gravidade e quique + pluma de fumos
        var sp = new T.InstancedMesh(gBox, bas(0xffffff), MAXS); sp.frustumCulled = false; sp.raycast = noRay; g.add(sp);
        var sps = [], spi = 0, _m4 = new T.Matrix4(), _q = new T.Quaternion(), _sc = new T.Vector3(), _c = new T.Color(), _z = new T.Matrix4().makeScale(0, 0, 0);
        for (var i = 0; i < MAXS; i++) { sps.push({ on: false, age: 0, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, nb: 0 }); sp.setMatrixAt(i, _z); sp.setColorAt(i, _c.setHex(0xffffff)); }
        var fum = []; for (var j = 0; j < NF; j++) {
          var fs = new T.Sprite(new T.SpriteMaterial({ map: haloTex, color: 0xcbd5e1, transparent: true, opacity: 0, depthWrite: false }));
          fs.raycast = noRay; fs.visible = false; g.add(fs); fum.push({ s: fs, age: 9, life: 1 });
        }
        var cWhite = new T.Color(0xfff7d6), cOr = new T.Color(0xff6b00), cRed = new T.Color(0x7f1d1d);
        var stt = { arc: false, fl: 0, acc: 0, facc: 0, live: 0, tipErr: 0, sweep: 0 };

        function emit(n) {
          for (var k = 0; k < n; k++) {
            var s = sps[spi]; spi = (spi + 1) % MAXS;
            var a = Math.random() * Math.PI * 2, v = 900 + Math.random() * 3300, el = 0.15 + Math.random() * 1.1;
            s.on = true; s.age = 0; s.life = 0.45 + Math.random() * 0.95; s.nb = 0;
            s.x = Sp.x; s.y = Sp.y; s.z = Sp.z;
            s.vx = Math.abs(Math.cos(a)) * v * Math.cos(el) * 0.9 + 200; s.vy = Math.sin(a) * v * Math.cos(el) * 0.7; s.vz = Math.sin(el) * v;
          }
        }
        function step(dt) {
          var live = 0;
          for (var i = 0; i < MAXS; i++) {
            var s = sps[i]; if (!s.on) continue;
            s.age += dt; if (s.age >= s.life) { s.on = false; sp.setMatrixAt(i, _z); continue; }
            s.vz -= 9810 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
            if (s.z < 8 && s.vz < 0) { s.z = 8; s.vz = -s.vz * 0.32; s.vx *= 0.6; s.vy *= 0.6; if (++s.nb > 2) s.vz = 0; }
            var q = s.age / s.life, r = (isMob ? 15 : 11) * (1 - 0.6 * q);
            _m4.compose(_v1.set(s.x, s.y, s.z), _q, _sc.set(r, r, r)); sp.setMatrixAt(i, _m4);
            if (q < 0.35) _c.copy(cWhite).lerp(cOr, q / 0.35); else _c.copy(cOr).lerp(cRed, (q - 0.35) / 0.65);
            sp.setColorAt(i, _c); live++;
          }
          sp.instanceMatrix.needsUpdate = true; if (sp.instanceColor) sp.instanceColor.needsUpdate = true;
          for (var j = 0; j < NF; j++) {
            var f = fum[j]; if (f.age >= f.life) { f.s.visible = false; continue; }
            f.age += dt; var k = f.age / f.life;
            f.s.position.z += 360 * dt; f.s.position.x += 70 * dt; f.s.scale.setScalar(70 + 360 * k); f.s.material.opacity = 0.22 * (1 - k);
          }
          stt.live = live;
        }
        function flicker(t) {
          if (ext.automacao) return 0.8;
          var fm = 18.5 + 6.5 * Math.sin(t * 4.4), s = Math.sin(t * 2 * Math.PI * fm);   // 12 a 25 Hz
          var f = 0.55 + 0.45 * s * s; f *= 0.72 + 0.28 * Math.random();
          return Math.random() < 0.04 ? f * 0.15 : f;
        }
        function pose(u, t) {
          hero.g.visible = true; hero.g.position.set(BX, BY, BZ); hero.g.rotation.set(Math.PI / 2, 0, 0);
          hero.setLegend(u >= 0.02);
          var k = seg(u, 0.42, 0.84), L = (zB - zA) * k;
          stt.arc = k > 0 && k < 1; stt.sweep = k;
          bead.visible = hot.visible = k > 0;
          bead.scale.y = Math.max(1, L); bead.position.y = BY - zA - L / 2;
          Sp.set(BX + 12, BY - zA - L, BZ + 22);
          hot.position.set(BX + 11, Sp.y + 35, BZ + 10); hot.material.color.copy(cOr).lerp(cWhite, stt.arc ? 0.5 + 0.5 * stt.fl : 0);
          hot.visible = k > 0 && u < 0.90;
          wd.grp.visible = machine.visible = cable.visible = u >= 0.40;
          bend(armY); wd.rArm.rotation.y = armY + (stt.arc ? 0.012 * Math.sin(t * 31) : 0.18);
          wd.grp.position.z = -90;
          tipOf(tip); g.worldToLocal(tip);                                    // trava XY: a ponta da tocha anda sobre o cordao
          wd.grp.position.x += Sp.x - tip.x; wd.grp.position.y += Sp.y - tip.y;
          tipOf(tip); g.worldToLocal(tip); stt.tipErr = tip.distanceTo(Sp);
          if (cable.visible) { _v1.set(BX + 1500, BY - 3300, 520); wd.hand.getWorldPosition(_v2); g.worldToLocal(_v2); link(cable, _v2, _v1, 12); } else { cable.scale.set(0.001, 0.001, 0.001); }
          core.visible = halo.visible = stt.arc;
          core.position.copy(Sp); halo.position.copy(Sp); light.position.set(Sp.x + 60, Sp.y, Sp.z + 90);
        }
        function tick(dt, t, active) {
          var fl = (active && stt.arc) ? flicker(t) : 0; stt.fl = fl;
          light.intensity = 3.4 * fl; lens.material.color.setRGB(0.10 + 0.55 * fl, 0.35 + 0.55 * fl, 0.55 + 0.45 * fl);
          core.scale.setScalar(10 + 16 * fl); halo.scale.setScalar(220 + 420 * fl);
          if (active && stt.arc && !ext.automacao) {
            stt.acc += dt * (isMob ? 55 : 130); var n = Math.floor(stt.acc); stt.acc -= n; if (n) emit(Math.min(n, 12));
            stt.facc += dt;
            if (stt.facc > 0.22) {
              stt.facc = 0;
              for (var j = 0; j < NF; j++) if (fum[j].age >= fum[j].life) { var f = fum[j]; f.age = 0; f.life = 1.6 + Math.random(); f.s.visible = true; f.s.position.set(Sp.x, Sp.y, Sp.z + 60); break; }
            }
          }
          step(dt);
          crackle(active && stt.arc, fl);
        }
        // Som procedural: crepitar do arco (ruido filtrado modulado pela cintilacao) no barramento ambiente do engine
        var cr = null;
        function crackle(on, fl) {
          var S2 = ext.sfx, ac = S2 && S2.ctx;
          if (!ac || ext.automacao) return;
          var want = on && S2.enabled && ext.alive();
          if (!cr) {
            if (!want) return;
            var src = ac.createBufferSource(); src.buffer = S2.noiseBuf; src.loop = true;
            var bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 4200; bp.Q.value = 0.9;
            var hp = ac.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1800;
            var gn = ac.createGain(); gn.gain.value = 0.0001;
            var hum = ac.createOscillator(); hum.type = "sawtooth"; hum.frequency.value = 120;
            var lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900;
            var hg = ac.createGain(); hg.gain.value = 0.10;
            src.connect(bp); bp.connect(hp); hp.connect(gn); hum.connect(lp); lp.connect(hg); hg.connect(gn);
            gn.connect(S2.ambGain || S2.dryBus);
            src.start(); hum.start();
            cr = { gn: gn, bp: bp };
          }
          var lvl = want ? 0.16 * ext.distGain(Sp) * (0.35 + 0.65 * fl) : 0.0001;
          cr.gn.gain.setTargetAtTime(lvl, ac.currentTime, want ? 0.012 : 0.08);
          if (want) cr.bp.frequency.setTargetAtTime(3400 + 2400 * Math.random(), ac.currentTime, 0.02);
        }
        return { g: g, pose: pose, tick: tick, st: stt, off: function () { light.intensity = 0; crackle(false, 0); } };
      })();

      var SC = { "m4d-b1": A, "m4d-pilar1": Bc, "m4d-encaixe": Cc, "m4d-solda": Dc };

      // ================= 9. Estado, relogio local e integracao com o engine =================
      var S = { k: null, u: 0, playing: false, autoCam: true, t: 0, shot: "", idle: 0, inVista: false, step: -1 };
      function stepOf(k, u) { var st = CLIPS[k].steps, i = 0; while (i < st.length - 1 && u >= st[i + 1][0]) i++; return i; }
      function showOnly(k) {
        Object.keys(SC).forEach(function (q) { SC[q].g.visible = q === k; });
        hero.g.visible = false; root.visible = !!k;
      }
      function reassert() {
        if (!S.k) return;
        var sc = SC[S.k], f = ext.foundAt ? ext.foundAt(0, 0) : null;
        if (f && (S.k === "m4d-b1" || S.k === "m4d-pilar1")) { f.pit.visible = f.form.visible = f.stems.visible = false; }
        if (sc.hideWorkers) ext.actors.workers.visible = false;
        if (sc.hideMunck) ext.actors.munck.visible = false;
        var hidePiso = !!(sc.noPiso && sc.noPiso(S.u));
        if (ext.actors.lotMesh) ext.actors.lotMesh.visible = !hidePiso;
        if (ext.actors.lotBackfill) ext.actors.lotBackfill.visible = !hidePiso && CLIPS[S.k].p >= 0.85;
        if (ctx.setOverlay) ctx.setOverlay({ piso: !hidePiso, cargas: false });
      }
      function render() {
        if (!S.k) return;
        showOnly(S.k); SC[S.k].pose(S.u, S.t); reassert(); ui.sync();
      }
      function activate(k, u, play) {
        if (S.k !== k) { if (S.k === "m4d-solda") Dc.off(); S.k = k; S.step = -1; }
        S.u = clamp(u, 0, 1); S.playing = !!play; S.idle = 0; render();
      }
      function deactivate() {
        if (!S.k) return;
        Dc.off(); S.k = null; S.playing = false; showOnly(null);
        if (ext.actors.lotMesh) ext.actors.lotMesh.visible = true;
        if (ctx.setOverlay) ctx.setOverlay(null);
        ui.sync();
      }
      function goShot(key) {
        if (!S.autoCam || S.inVista || ctx.getVista() === key) return;
        S.inVista = true; try { ctx.vista(key, true); } finally { S.inVista = false; }
      }
      function play(k, u0) {
        if (ctx.pausar4D) ctx.pausar4D();
        var c = CLIPS[k], u = u0 === undefined ? 0 : u0;
        if (S.k && S.k !== k) Dc.off();
        S.autoCam = true; S.k = k; S.u = u; S.playing = true; S.step = -1; S.idle = 0;
        S.inVista = true; try { ctx.vista(c.steps[stepOf(k, u)][1], true); } finally { S.inVista = false; }
        activate(k, u, true);
        if (ctx.pushUrl) ctx.pushUrl();
        if (ctx.kick) ctx.kick();
      }

      var _curP = 0;
      ext.hooks.afterApply = function (P) {
        if (typeof P === "number") _curP = P;
        var vk = P === null ? null : ctx.getVista(), k = vk ? SHOT2CLIP[vk] : null;
        if (!k || Math.abs(P - CLIPS[k].p) > 0.004) { deactivate(); ui.sync(); return; }
        if (S.k !== k) activate(k, CLIPS[k].poster, false); else render();
        if (typeof queueMicrotask === "function") queueMicrotask(function () { if (S.k) { reassert(); if (ctx.desenhar) ctx.desenhar(); } });
      };
      ext.hooks.tick = function (dt) {
        if (!S.k) return;
        S.t += dt;
        var c = CLIPS[S.k];
        if (S.playing) {
          S.u += dt / c.dur; S.idle += dt;
          if (S.u >= 1) {
            if (c.loop && S.idle < 90) S.u = 0;                    // ciclo continuo; para sozinho apos 90 s sem interacao
            else { S.u = c.loop ? c.poster : 1; S.playing = false; }
          }
          var i = stepOf(S.k, S.u);
          if (i !== S.step) { S.step = i; goShot(c.steps[i][1]); }
        }
        SC[S.k].pose(S.u, S.t);
        if (S.k === "m4d-solda") Dc.tick(dt, S.t, true);
        reassert(); ui.sync();
      };
      ext.hooks.needsTick = function () {
        if (!S.k || (typeof document !== "undefined" && document.hidden)) return 0;
        return (S.playing || (S.k === "m4d-solda" && (Dc.st.arc || Dc.st.live > 0))) ? 2 : 0;
      };

      // ================= 10. UI: barra #m4d-bar + cartao #m72-card =================
      var ui = (function () {
        var doc = document, lang = "pt";
        function tr(k) { return (I18N[lang] && I18N[lang][k]) || I18N.pt[k] || k; }
        function h(tag, cls, par) { var e = doc.createElement(tag); if (cls) e.className = cls; if (par) par.appendChild(e); return e; }
        function i18n(e, key) { e.setAttribute("data-i18n", "m72." + key); e.textContent = tr(key); return e; }
        var css = doc.createElement("style"); css.id = "m72-css"; css.textContent = window.Micro4DV72.CSS; doc.head.appendChild(css);
        var host = (ctx.el("hud-4d-rail") && ctx.el("hud-4d-rail").parentNode) || doc.body;
        var bar = h("div", "", host); bar.id = "m4d-bar"; bar.hidden = true; bar.setAttribute("role", "toolbar");
        i18n(h("span", "m72-lbl", bar), "bar.lbl");
        var chips = {};
        Object.keys(CLIPS).forEach(function (k) {
          var b = h("button", "m72-chip has-ico", bar); b.type = "button"; b.id = k + "-chip"; b.setAttribute("data-m72", k);
          if (window.setBtn) window.setBtn(b, CLIPS[k].ico, tr("chip." + CLIPS[k].n)); else b.textContent = tr("chip." + CLIPS[k].n);
          b.onclick = function () { if (S.k === k && S.playing) { S.playing = false; ui.sync(); } else play(k, S.k === k && S.u < 1 ? S.u : 0); };
          chips[k] = b;
        });
        var card = h("aside", "", host); card.id = "m72-card"; card.hidden = true; card.setAttribute("aria-live", "polite");
        var head = h("header", "m72-head", card), kick = h("span", "m72-kick", head), x = h("button", "m72-x has-ico ico-only", head);
        x.type = "button"; if (window.setBtn) window.setBtn(x, "x", ""); x.onclick = function () { if (S.k && ctx.vista) ctx.vista(CLIPS[S.k].back); };
        var tit = h("h3", "m72-tit", card);
        var tp = h("div", "m72-tp", card), bPlay = h("button", "has-ico ico-only", tp), bRe = h("button", "has-ico ico-only", tp);
        var rng = h("input", "", tp); rng.type = "range"; rng.min = 0; rng.max = 1000; rng.value = 0; rng.id = "m72-u";
        var bCam = h("button", "m72-cam has-ico ico-only", tp);
        bPlay.type = bRe.type = bCam.type = "button";
        if (window.setBtn) window.setBtn(bRe, "rotate-ccw", "");
        bPlay.onclick = function () { if (!S.k) return; if (S.u >= 1) S.u = 0; S.playing = !S.playing; S.autoCam = true; S.idle = 0; if (ctx.kick) ctx.kick(); ui.sync(); };
        bRe.onclick = function () { if (S.k) play(S.k, 0); };
        bCam.onclick = function () { S.autoCam = !S.autoCam; ui.sync(); };
        rng.oninput = function () { if (!S.k) return; S.playing = false; S.idle = 0; S.u = Number(rng.value) / 1000; S.step = stepOf(S.k, S.u); goShot(CLIPS[S.k].steps[S.step][1]); render(); if (ctx.desenhar) ctx.desenhar(); };
        var ol = h("ol", "m72-steps", card), body = h("div", "m72-body", card);
        var cur = { k: "", step: -2, lang: "", play: null, cam: null };
        if (ctx.cena) ctx.cena.addEventListener("pointerdown", function () { S.idle = 0; if (S.k && S.playing && S.autoCam) { S.autoCam = false; ui.sync(); } }, { passive: true });

        function flambHtml(tied) {
          var e = function (k) {
            var tx = tr(k).replace("{kN}", fmt(DIM.pilar.kN, 1)).replace("{pct}", fmt(100 * DIM.pilar.kN / FL.Ne, 0));
            return "<span data-i18n='m72." + k + "'>" + tx + "</span>";
          };
          var Hm = DIM.pilar.H / 1000, ry = fmt(DIM.flamb.ry, 2);
          if (!tied) return "<p>" + e("b.f.1") + "</p>"
            + "<p class='m72-f'><i>L</i><sub>fl</sub> = <i>K</i>·<i>L</i> = " + fmt(DIM.flamb.K, 1) + " × " + fmt(Hm, 2) + " = <b>" + fmt(FL.Lfl, 2) + " m</b></p>"
            + "<p>" + e("b.f.2") + "</p>"
            + "<p class='m72-f'>λ<sub>y</sub> = <i>L</i><sub>fl</sub>/<i>r</i><sub>y</sub> = " + fmt(FL.Lfl * 100, 0) + "/" + ry + " = <b>" + fmt(FL.lam, 0) + "</b> &gt; 200 <em>(" + e("b.f.3") + ")</em></p>"
            + "<p class='m72-f'><i>N</i><sub>e,y</sub> = π²<i>E</i><i>I</i><sub>y</sub>/<i>L</i><sub>fl</sub>² = <b>" + fmt(FL.Ne, 0) + " kN</b></p>"
            + "<p>" + e("b.f.4") + "</p><p>" + e("b.f.5") + " <b><i>N</i><sub>Sd</sub> = " + fmt(DIM.pilar.NSd, 0) + " kN</b>. " + e("b.f.6") + "</p>"
            + "<p class='m72-note'>" + e("ui.exag") + "</p>";
          return "<p>" + e("b.g.1") + "</p><p>" + e("b.g.2") + "</p>"
            + "<p class='m72-f'>λ<sub>y</sub> = " + fmt(DIM.flamb.lbTrav / 10, 0) + "/" + ry + " = <b>" + fmt(FL.lamT, 0) + "</b> · <i>N</i><sub>e,y</sub> = <b>" + fmt(FL.NeT, 0) + " kN</b> (" + fmt(FL.razao, 0) + " " + e("b.g.3") + ")</p>";
        }
        function build(k) {
          var c = CLIPS[k], n = c.n;
          i18n(kick, n + ".kick"); i18n(tit, n + ".tit");
          ol.innerHTML = "";
          c.steps.forEach(function (s, i) {
            var li = h("li", "", ol); i18n(h("button", "", li), n + ".s" + i + ".t").type = "button";
            li.firstChild.onclick = function () { S.playing = false; S.idle = 0; S.u = s[0] + 0.0005; S.step = i; goShot(s[1]); render(); if (ctx.desenhar) ctx.desenhar(); };
          });
        }
        function sync() {
          var L = (ctx.getLang && ctx.getLang()) || "pt"; L = I18N[L] ? L : "pt";
          var rail = ctx.el("hud-4d-rail");
          var pNow = (typeof _curP === "number") ? _curP : ((window.__v3d && window.__v3d.prog4D) ? window.__v3d.prog4D() : 0);
          bar.hidden = !rail || rail.hidden || (!S.k && typeof pNow === "number" && pNow < 0);
          if (L !== lang) {
            lang = L; cur.k = ""; cur.step = -2;
            VISTAS.forEach(function (v) { var p = v.i18n[lang] || v.i18n.pt; v.tit = p[0]; v.short = p[1]; });
            bar.querySelector(".m72-lbl").textContent = tr("bar.lbl");
            Object.keys(chips).forEach(function (k) { if (window.setBtn) window.setBtn(chips[k], CLIPS[k].ico, tr("chip." + CLIPS[k].n)); else chips[k].textContent = tr("chip." + CLIPS[k].n); });
          }
          Object.keys(chips).forEach(function (k) { chips[k].classList.toggle("ativo", S.k === k); chips[k].setAttribute("aria-pressed", S.k === k ? "true" : "false"); });
          card.hidden = !S.k || bar.hidden;
          doc.body.classList.toggle("m72-on", !card.hidden);
          if (!S.k) { cur.k = ""; return; }
          if (cur.k !== S.k) { cur.k = S.k; cur.step = -2; build(S.k); card.setAttribute("data-clip", CLIPS[S.k].n); }
          var i = stepOf(S.k, S.u), n = CLIPS[S.k].n;
          if (i !== cur.step) {
            cur.step = i;
            for (var q = 0; q < ol.children.length; q++) {
              var clsQ = q === i ? "on" : (q < i ? "done" : "");
              if ((S.k === "m4d-pilar1" && i >= 6) ? (q === i) : (Math.abs(q - i) <= 1)) clsQ = (clsQ ? clsQ + " " : "") + "m72-near";
              ol.children[q].className = clsQ;
            }
            if (S.k === "m4d-pilar1" && i >= 6) body.innerHTML = flambHtml(i === 7);
            else { body.innerHTML = ""; i18n(h("p", "", body), n + ".s" + i + ".d"); }
            if (S.k === "m4d-solda") {
              var lg = h("ul", "m72-leg", body);
              i18n(h("li", "fab", lg), "d.leg.fab"); i18n(h("li", "arc", lg), "d.leg.arc");
            }
          }
          if (cur.play !== S.playing) { cur.play = S.playing; if (window.setBtn) window.setBtn(bPlay, S.playing ? "pause" : "play", ""); bPlay.setAttribute("aria-label", tr(S.playing ? "ui.pause" : "ui.play")); }
          if (cur.cam !== S.autoCam) { cur.cam = S.autoCam; if (window.setBtn) window.setBtn(bCam, "clapperboard", ""); bCam.classList.toggle("ativo", S.autoCam); bCam.setAttribute("aria-label", tr("ui.cam")); bCam.setAttribute("aria-pressed", S.autoCam ? "true" : "false"); }
          bRe.setAttribute("aria-label", tr("ui.restart")); x.setAttribute("aria-label", tr("ui.close"));
          if (doc.activeElement !== rng) rng.value = Math.round(S.u * 1000);
        }
        if (typeof MutationObserver !== "undefined") {
          if (ctx.el("hud-4d-rail")) new MutationObserver(sync).observe(ctx.el("hud-4d-rail"), { attributes: true, attributeFilter: ["hidden"] });
          new MutationObserver(sync).observe(doc.documentElement, { attributes: true, attributeFilter: ["lang"] });
        }
        return { sync: sync, bar: bar, card: card };
      })();
      showOnly(null); ui.sync();

      return {
        play: play,
        stop: function () { var b = S.k ? CLIPS[S.k].back : null; if (b && ctx.vista) ctx.vista(b); else deactivate(); },
        isActive: function () { return !!S.k; },
        setClip: function (k, u) { if (ctx.pausar4D) ctx.pausar4D(); S.inVista = true; try { ctx.vista(CLIPS[k].steps[stepOf(k, u)][1], true); } finally { S.inVista = false; } activate(k, u, false); },
        state: function () {
          return { clip: S.k, u: S.u, playing: S.playing, autoCam: S.autoCam, step: S.k ? stepOf(S.k, S.u) : -1,
                   arc: Dc.st.arc, sparks: Dc.st.live, tipErrMm: Dc.st.tipErr, delta: Bc.st.delta, heroVisible: hero.g.visible };
        }
      };
    }
  };

  window.Micro4DV72.CSS = [
    "#m4d-bar{position:absolute;left:50%;transform:translateX(-50%);bottom:102px;z-index:31;display:flex;align-items:center;gap:6px;padding:5px 8px;",
    "background:rgba(15,23,42,.92);border:1px solid #334155;border-radius:999px;box-shadow:0 6px 18px rgba(2,6,23,.35);max-width:calc(100% - 24px);overflow-x:auto;scrollbar-width:none}",
    "body.subs-on #m4d-bar,body.ctrl-on #m4d-bar{bottom:calc(var(--subs-h,0px) + var(--ctrl-h,64px) + 54px)}",
    "body.m72-on:not(.is-mobile) #m4d-bar{left:auto;right:346px;transform:none}",
    "#m4d-bar[hidden],#m72-card[hidden]{display:none!important}",
    "#m4d-bar .m72-lbl{font:800 10px/1 'Segoe UI',system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#c4b5fd;padding:0 4px 0 6px;white-space:nowrap}",
    ".m72-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 11px;border-radius:999px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;",
    "font:700 12px/1 'Segoe UI',system-ui,sans-serif;white-space:nowrap;cursor:pointer}",
    ".m72-chip .ui-ico{width:15px;height:15px}",
    ".m72-chip:hover{border-color:#a78bfa;background:#312e81}",
    ".m72-chip.ativo{background:#7c3aed;border-color:#c4b5fd;color:#fff}",
    ".m72-chip:focus-visible,#m72-card button:focus-visible,#m72-u:focus-visible{outline:2px solid #facc15;outline-offset:2px}",
    "#m72-card{position:absolute;right:14px;top:154px;bottom:auto;z-index:31;width:320px;max-height:calc(100% - 248px);overflow:auto;padding:8px 11px;",
    "background:rgba(15,23,42,.95);color:#e2e8f0;border:1px solid #334155;border-left:4px solid #7c3aed;border-radius:12px;",
    "font:500 11.8px/1.32 'Segoe UI',system-ui,sans-serif;box-shadow:0 12px 32px rgba(2,6,23,.45)}",
    "body.subs-on:not(.ctrl-on) #m72-card{max-height:calc(100% - var(--subs-h,0px) - 188px)}",
    "body.ctrl-on #m72-card{max-height:calc(100% - var(--subs-h,0px) - var(--ctrl-h,64px) - 208px)}",
    "body.m72-on #viewcube,body.m72-on #nav-next{opacity:0!important;pointer-events:none!important}",
    "#m72-card .m72-steps li:not(.on):not(.m72-near){display:none}",
    "#m72-card[data-clip='d']{border-left-color:#f59e0b}#m72-card[data-clip='c']{border-left-color:#22d3ee}",
    ".m72-head{display:flex;align-items:center;justify-content:space-between;gap:8px}",
    ".m72-kick{font-weight:800;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#a5b4fc}",
    ".m72-x,.m72-tp button{width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;cursor:pointer}",
    ".m72-x .ui-ico,.m72-tp .ui-ico{width:14px;height:14px}",
    ".m72-tp button.ativo{background:#7c3aed;border-color:#c4b5fd}",
    ".m72-tit{margin:2px 0 5px;font-size:15px;line-height:1.2;font-weight:800;color:#f8fafc}",
    ".m72-tp{display:flex;align-items:center;gap:6px;margin-bottom:5px}",
    "#m72-u{flex:1;min-width:0;accent-color:#a78bfa}",
    ".m72-steps{list-style:none;margin:0 0 5px;padding:0;counter-reset:m72}",
    ".m72-steps li{counter-increment:m72;display:flex;gap:7px;align-items:baseline;padding:1.5px 0}",
    ".m72-steps li::before{content:counter(m72);flex:none;width:17px;height:17px;border-radius:50%;background:#334155;color:#cbd5e1;font-weight:800;font-size:10px;line-height:17px;text-align:center}",
    ".m72-steps button{all:unset;cursor:pointer;color:#94a3b8;font-size:11.8px;line-height:1.26}",
    ".m72-steps li.done button{color:#cbd5e1}.m72-steps li.done::before{background:#166534;color:#dcfce7}",
    ".m72-steps li.on button{color:#fff;font-weight:800}.m72-steps li.on::before{background:#7c3aed;color:#fff}",
    ".m72-body{border-top:1px solid #334155;padding-top:6px}.m72-body p{margin:0 0 4px;font-size:11.6px;line-height:1.3}",
    ".m72-f{font-family:Cambria,'Times New Roman',serif;font-size:12px;background:#0b1220;border:1px solid #1e293b;border-radius:7px;padding:4px 7px;color:#fde68a}",
    ".m72-f em{font-style:normal;font-family:'Segoe UI',system-ui,sans-serif;font-size:10.5px;color:#fca5a5}",
    ".m72-note{font-size:11px;color:#94a3b8}",
    ".m72-leg{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:4px}",
    ".m72-leg li{display:flex;align-items:center;gap:8px;font-weight:700;font-size:11.5px}",
    ".m72-leg li::before{content:'';width:22px;height:6px;border-radius:3px;flex:none}",
    ".m72-leg .fab::before{background:#22d3ee}.m72-leg .arc::before{background:linear-gradient(90deg,#ff6b00,#fbbf24)}",
    "body.is-mobile #m4d-bar{bottom:calc(var(--subs-h,0px) + var(--ctrl-h,56px) + 52px);left:8px;right:8px;transform:none;border-radius:14px}",
    "body.is-mobile #m72-card{left:8px;right:8px;width:auto;bottom:calc(var(--subs-h,0px) + var(--ctrl-h,56px) + 96px);max-height:38vh}",
    "body.is-mobile .m72-chip{height:40px;padding:0 14px}body.is-mobile .m72-x,body.is-mobile .m72-tp button{width:40px;height:40px}",
    "body.semui #m4d-bar,body.semui #m72-card,html.is-embed #m4d-bar,html.is-embed #m72-card,body.hook-on #m4d-bar,body.hook-on #m72-card{display:none!important}",
    "@media (prefers-reduced-motion:reduce){.m72-chip{transition:none}}"
  ].join("");
})();
