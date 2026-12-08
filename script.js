/**
 * script.js — 画面をつくる・ボタンに反応する・成績を端末に保存する
 *
 * このファイルの役割:
 *   index.html の #main の中に、ホーム・問題・答え合わせ・成績の画面を書き込みます。
 *   計算は logic.js、問題は data/questions-ch1.js のものを使います（ここでは計算しません）。
 *
 * 読み方（上から順に）:
 *   1. 決まり事（章の名前・保存のキー）
 *   2. 保存と読み込み（localStorage＝この端末のブラウザの中）
 *   3. 画面を書く関数（renderHome / renderQuiz / renderStats など）
 *   4. ボタンを押したときの動き（handle〜）
 *   5. 最初の起動
 *
 * 大事な決まり:
 *   保存データが壊れて読めないときは、上書きして消してしまわないよう、保存をやめて知らせます。
 */

/** 章の番号と名前（準備中の章も含む） */
const CHAPTER_NAMES = {
  1: "AIの基礎と歴史",
  2: "生成AI",
  3: "AIエージェント",
  4: "生成AIのリスク予防・AI倫理・ガバナンス",
  5: "生成AIの実践と活用事例"
};

/** 選択肢の記号（ア・イ・ウ・エ） */
const KANA = ["ア", "イ", "ウ", "エ"];

/** 端末に成績を保存するときの名前（基本情報アプリの feAnswers とは別） */
const STORAGE_KEY = "gaAnswers";
/** めあての正答率を保存するときの名前 */
const TARGET_KEY = "gaTarget";
/** 出題の途中（続きから再開するための情報）を保存するときの名前 */
const SESSION_KEY = "gaSession";

/** いま使える問題（章を足したら、ここに足す） */
const QUESTIONS = [...GA_QUESTIONS_CH1, ...GA_QUESTIONS_CH2, ...GA_QUESTIONS_CH3, ...GA_QUESTIONS_CH4, ...GA_QUESTIONS_CH5];
/** 番号から問題を引く表 */
const BY_ID = new Map(QUESTIONS.map((q) => [q.id, q]));

/** アプリの「いまの状態」をまとめて持つ箱 */
const app = {
  records: [],        // 成績の記録（1回答えるごとに1件）
  broken: false,      // 保存データが壊れていたか（true の間は保存しない）
  saveFailed: false,  // 保存に失敗したか
  target: 70,         // めあての正答率（%）
  screen: "home",     // home / quiz / summary / stats
  session: null       // 出題中の情報（下の startSession で作る）。形は startSession の説明を見る
};

/* ───────────────────────── 2. 保存と読み込み ───────────────────────── */

/**
 * 端末から成績を読み込んで、app に入れる。
 * @returns {void}
 */
function loadAll() {
  let text = null;
  try {
    text = localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    app.saveFailed = true; // 保存先が使えない（プライベートブラウズなど）
  }
  const parsed = parseStoredRecords(text);
  app.records = parsed.records;
  app.broken = parsed.broken;
  try {
    const t = Number(localStorage.getItem(TARGET_KEY));
    if (Number.isInteger(t) && t >= 50 && t <= 100) app.target = t;
  } catch (e) {
    /* 読めなければ初期値のまま */
  }
  app.session = loadSession(); // 前回の出題が途中なら、ホームに「続きから」を出す
}

/**
 * 出題の途中の状態を、端末に保存する（続きから再開するため）。
 * 成績の記録とは別のもの。保存できなくてもアプリは動く。
 * @returns {void}
 */
function saveSession() {
  const s = app.session;
  if (!s || s.finished) return;
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ids: s.ids, index: s.index, mode: s.mode, done: s.done }));
  } catch (e) {
    /* 保存できなくても、そのまま続けられる */
  }
}

/**
 * 保存してある「出題の途中」を消す（出題が終わったときに使う）。成績は消えない。
 * @returns {void}
 */
function clearSavedSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch (e) {
    /* 何もしない */
  }
}

/**
 * 端末に保存してある「出題の途中」を読んで、使える形にする。形がおかしければ捨てる。
 * @returns {object|null} 出題中の情報。なければ null
 */
function loadSession() {
  let data;
  try {
    const text = localStorage.getItem(SESSION_KEY);
    if (!text) return null;
    data = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!data || !Array.isArray(data.ids) || data.ids.length === 0) return null;
  if (!data.ids.every((id) => BY_ID.has(id))) return null; // 問題が見つからなければ捨てる
  if (!Number.isInteger(data.index) || data.index < 0 || data.index >= data.ids.length) return null;
  if (data.mode !== "practice" && data.mode !== "review") return null;
  if (!Array.isArray(data.done) || data.done.length !== data.ids.length) return null;
  const okDone = data.done.every((d) => d === null || (d && Array.isArray(d.chosen) && d.chosen.every((n) => Number.isInteger(n) && n >= 0 && n <= 3) && typeof d.correct === "boolean"));
  if (!okDone) return null;
  return { ids: data.ids, index: data.index, mode: data.mode, done: data.done, drafts: {}, notice: "", finished: false };
}

/**
 * いま表示している問題の「答えたかどうか・選んだ答え・正解したか」をまとめて返す。
 * 答えた問題は記録（done）から、まだの問題は選びかけの内容（drafts）から読む。
 * @param {object} s 出題中の情報
 * @returns {{answered: boolean, chosen: number[], correct: boolean}} 表示用の状態
 */
function sessionView(s) {
  const d = s.done[s.index];
  if (d) return { answered: true, chosen: d.chosen, correct: d.correct };
  return { answered: false, chosen: s.drafts[s.index] || [], correct: false };
}

/**
 * 成績の記録を、端末に保存する。壊れた保存データがあるときは、上書きしない。
 * @returns {boolean} 保存できたら true
 */
function saveRecords() {
  if (app.broken) return false; // 壊れているときは、消してしまわないように何もしない
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(app.records));
    app.saveFailed = false;
    return true;
  } catch (e) {
    app.saveFailed = true;
    return false;
  }
}

/* ───────────────────────── 3. 画面を書く関数 ───────────────────────── */

/**
 * 文字を HTML に入れても安全な形にする（< や & を置きかえる）。
 * @param {string} s 元の文字
 * @returns {string} 安全にした文字
 */
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/**
 * 問題文の「不適切」の語に下線をつける（見落とし防止）。
 * @param {string} text 問題文
 * @returns {string} 下線つきの HTML
 */
function qtextHtml(text) {
  return esc(text).replace(/(不適切なもの|不適切)/, "<u>$1</u>");
}

/**
 * 割合の棒（%）を作る。
 * @param {number} pct 0〜100
 * @param {boolean} [warn] 橙色にするか
 * @returns {string} HTML
 */
function barHtml(pct, warn) {
  return '<div class="bar' + (warn ? " warn" : "") + '" aria-hidden="true"><span style="width:' + pct + '%"></span></div>';
}

/**
 * 画面の外側（メニューの強調・出題中はメニューを隠す）を整える。
 * @returns {void}
 */
function syncChrome() {
  document.getElementById("layout").classList.toggle("in-quiz", app.screen === "quiz" || app.screen === "summary");
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const on = b.dataset.nav === (app.screen === "stats" ? "stats" : "home");
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
}

/**
 * いまの画面を書き直す（どの画面かは app.screen で決まる）。
 * @param {boolean} [keepScroll] true なら、スクロール位置を戻さない
 * @returns {void}
 */
function render(keepScroll) {
  const main = document.getElementById("main");
  // 書き直す前に、いまキーボードで選んでいるボタンを覚えておく（書き直したあと、同じ場所に戻すため）
  const active = document.activeElement;
  const focusKey = active && active.dataset && active.dataset.action ? [active.dataset.action, active.dataset.i || ""] : null;
  if (app.screen === "quiz") main.innerHTML = renderQuiz();
  else if (app.screen === "summary") main.innerHTML = renderSummary();
  else if (app.screen === "stats") main.innerHTML = renderStats();
  else main.innerHTML = renderHome();
  syncChrome();
  if (!keepScroll) window.scrollTo(0, 0);
  if (keepScroll && focusKey) {
    // 選択肢を押したあとも、同じ選択肢にフォーカスを戻す（キーボード操作で迷子にならないように）
    const again = main.querySelector('[data-action="' + focusKey[0] + '"][data-i="' + focusKey[1] + '"]') ||
      (focusKey[1] === "" ? main.querySelector('[data-action="' + focusKey[0] + '"]') : null);
    if (again) again.focus({ preventScroll: true });
  }
}

/**
 * 保存まわりの注意（壊れている・保存できない）を書く。
 * @returns {string} HTML（問題がなければ空の文字）
 */
function storageNoticeHtml() {
  if (app.broken) return '<div class="notice danger" role="alert">保存データが読めないため、成績は保存しません（いまの記録を消さないためです）。</div>';
  if (app.saveFailed) return '<div class="notice danger" role="alert">成績を保存できませんでした。ブラウザの保存が使えない設定かもしれません。</div>';
  return "";
}

/**
 * 「続きから」のカードを書く（途中の出題があるときだけ）。
 * @returns {string} HTML（なければ空の文字）
 */
function resumeCardHtml() {
  const s = app.session;
  if (!s || s.finished) return "";
  const answered = s.done.filter(Boolean).length;
  return '<section class="card" style="border:2px solid var(--accent)" aria-label="続きから">' +
    "<h2>続きから</h2>" +
    '<div>' + (s.index + 1) + " / " + s.ids.length + "問目（" + answered + "問 答えました）</div>" +
    '<button type="button" class="btn primary" data-action="resume">続きから始める</button>' +
    '<span class="foot">ほかの出題を始めると、この続きは消えます（成績は残ります）。</span></section>';
}

/**
 * ホーム画面を書く。
 * @returns {string} HTML
 */
function renderHome() {
  const now = Date.now();
  const total = QUESTIONS.length;
  const today = todayAnsweredCount(app.records, now);
  const streak = streakDays(app.records, now);
  const queue = reviewQueue(app.records, QUESTIONS, now);
  const pct = Math.min(100, Math.round((today / total) * 100));

  let reviewHtml;
  if (queue.due.length > 0) {
    reviewHtml = '<button type="button" class="btn" data-action="start-review">まちがえた' + queue.due.length + "問を<br>やり直す</button>";
  } else if (queue.pending > 0) {
    reviewHtml = '<button type="button" class="btn" disabled>復習は、あと少しあとで</button>';
  } else {
    reviewHtml = '<button type="button" class="btn" disabled>復習する問題は<br>ありません</button>';
  }

  // 章ごとのカード。問題がある章は「はじめる」ボタン、まだない章は「準備中」にする
  const readyChapters = [];
  const waitingChapters = [];
  const chapters = [1, 2, 3, 4, 5].map((n) => {
    const qs = QUESTIONS.filter((q) => q.chapter === n);
    if (qs.length > 0) {
      readyChapters.push(n);
      const t = tally(app.records, qs);
      const rate = t.rate === null ? "まだ解いていません" : "正答率 " + t.rate + "%";
      return '<button type="button" class="chapter" data-action="start-chapter" data-ch="' + n + '">' +
        '<span class="num">' + n + '</span><span class="name"><b>' + esc(CHAPTER_NAMES[n]) + "</b><small>" + qs.length + '問</small><small class="nowrap">' + rate + "</small></span>" + // 問題数と成績は2行に分ける。nowrap: 言葉の途中で改行させない
        '<span class="go">第' + n + "章をはじめる</span></button>";
    }
    waitingChapters.push(n);
    return '<div class="chapter off"><span class="num">' + n + '</span><span class="name"><b>' + esc(CHAPTER_NAMES[n]) + '</b></span><small>準備中</small></div>';
  }).join("");
  const waitingNote = waitingChapters.length > 0 ? "第" + waitingChapters.join("・") + "章も、あとで足します" : "";
  const readyNote = readyChapters.length === 5 ? "全章から出題します" : "いまは第" + readyChapters.join("・") + "章だけ";

  return '<div class="page">' +
    '<div><h1>生成AIパスポート</h1><p class="sub">模擬問題アプリ（2027年2月試験・新シラバス）</p></div>' +
    storageNoticeHtml() + resumeCardHtml() +
    '<section class="card" aria-label="今日の進み具合"><div class="row"><h2>今日の進み具合</h2><span class="sub">連続 ' + streak + "日</span></div>" +
    '<div class="row"><span><span class="big">' + today + '</span> 問 答えました</span><span class="sub">全' + total + "問のうち</span></div>" + barHtml(pct) + "</section>" +
    '<section aria-label="章をえらぶ"><h2 style="margin:0 0 8px;font-size:16px">章をえらぶ</h2><div class="chapters">' + chapters + "</div>" +
    '<p class="foot" style="margin:8px 0 0">' + waitingNote + '</p></section>' +
    '<div class="buttons"><button type="button" class="btn primary" data-action="start-random">全章からランダムに出題<br><span style="font-size:14px;font-weight:400">' + readyNote + '</span></button>' + reviewHtml + "</div>" +
    '<div class="notice">成績は、この端末の中に保存しています。ブラウザの履歴を消すと、成績も消えます（同期は準備中）。</div>' +
    '<p class="foot">この問題は独自に作ったもので、公式の問題ではありません。<br>問題と解説の無断転載・再配布はご遠慮ください。</p></div>';
}

/**
 * 出題中（問題を解く・答え合わせ）の画面を書く。
 * @returns {string} HTML
 */
function renderQuiz() {
  const s = app.session;
  const q = BY_ID.get(s.ids[s.index]);
  const multi = q.pick > 1;
  const n = s.ids.length;
  const v = sessionView(s);
  const doneCount = s.done.filter(Boolean).length;
  const head =
    '<div class="qtop"><div class="line">' +
    '<button type="button" class="back" data-action="go-home" aria-label="ホームへもどる（解答は保存されます）"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    '<span class="chap">第' + q.chapter + "章 " + esc(CHAPTER_NAMES[q.chapter]) + "</span>" +
    '<span class="count">' + (s.index + 1) + " / " + n + "</span></div>" +
    barHtml(Math.round((doneCount / n) * 100)) + "</div>";

  return head + '<div class="qbody">' + (v.answered ? answeredBody(q, v) : answeringBody(q, s, multi, v)) + "</div>" + quizActionBar(q, s, multi, v);
}

/**
 * 「問題を解いている途中」の本文を書く。
 * @param {object} q 問題
 * @param {object} s 出題中の情報
 * @param {boolean} multi 複数選択の問題か
 * @param {{chosen: number[]}} v いまの問題の表示用の状態（sessionView の結果）
 * @returns {string} HTML
 */
function answeringBody(q, s, multi, v) {
  let banner = "";
  if (q.negative) {
    banner = '<div class="banner"><b>まちがっているものを ' + q.pick + 'つ えらびます</b><span>「正しいもの」ではありません。気をつけて。</span></div>';
  } else if (multi) {
    banner = '<div class="banner multi"><b>' + q.pick + "つ えらんでください（いま " + v.chosen.length + "/" + q.pick + '）</b><span>四角にチェックを入れて選びます。</span></div>';
  }
  const choices = q.choices.map((c, i) => {
    const on = v.chosen.includes(i);
    return '<button type="button" class="choice' + (multi ? " multi" : "") + '" data-action="choose" data-i="' + i + '" aria-pressed="' + on + '">' +
      '<span class="mark" aria-hidden="true"></span><span class="kana">' + KANA[i] + '</span><span class="txt">' + esc(c) + "</span>" +
      (on ? '<span class="tag">選択中</span>' : "") + "</button>";
  }).join("");
  const notice = s.notice ? '<div class="notice" role="status">' + esc(s.notice) + "</div>" : "";
  return banner + '<p class="qtext">' + qtextHtml(q.text) + "</p>" + notice + '<div class="choices">' + choices + "</div>";
}

/**
 * 「答え合わせのあと」の本文（結果・選択肢・解説）を書く。
 * @param {object} q 問題
 * @param {{chosen: number[], correct: boolean}} v いまの問題の表示用の状態（sessionView の結果）
 * @returns {string} HTML
 */
function answeredBody(q, v) {
  const correct = v.correct;
  const ansText = q.answers.map((i) => KANA[i]).join("・");
  const chosenText = v.chosen.map((i) => KANA[i]).join("・");
  const result = correct
    ? '<div class="result ok"><b>正解です！</b><span>あなたの答え: <b>' + chosenText + "</b></span></div>"
    : '<div class="result ng"><b>ちがいました</b><span>あなたの答え: <b>' + chosenText + "</b>　／　正解: <b>" + ansText + "</b></span></div>";
  const kind = q.negative ? '<p class="kind"><b>【不適切なものを選ぶ問題】</b><br>' + qtextHtml(q.text) + "</p>" : '<p class="kind">' + esc(q.text) + "</p>";

  const choices = q.choices.map((c, i) => {
    const isAns = q.answers.includes(i);
    const isMine = v.chosen.includes(i);
    let cls = "choice static plain";
    let tag = q.negative ? "適切" : "";
    if (isAns) {
      cls = "choice static is-answer";
      tag = q.negative ? "◎ 正解<br>（不適切な文）" : "◎ 正解";
    } else if (isMine) {
      cls = "choice static is-wrong";
      tag = "あなたの<br>答え";
    }
    if (isAns && isMine) tag += "<br>（あなた）";
    return '<div class="' + cls + '"><span class="kana">' + KANA[i] + '</span><span class="txt">' + esc(c) + '</span><span class="tag">' + tag + "</span></div>";
  }).join("");

  const lines = q.explain.each.map((t, i) => {
    const isAns = q.answers.includes(i);
    const label = q.negative ? (isAns ? "不適切" : "適切") : (isAns ? "○" : "×");
    return "<li><b>" + KANA[i] + "</b> " + label + "　" + esc(t) + "</li>";
  }).join("");

  const explain = '<section class="explain"><h2>なぜそうなる？</h2><p>' + esc(q.explain.why) + "</p><ul>" + lines + '</ul><div class="tipbox"><b>覚え方:</b> ' + esc(q.explain.tip) + "</div>" + sourceHtml(q) + "</section>";
  return result + kind + '<div class="choices">' + choices + "</div>" + explain + storageNoticeHtml();
}

/**
 * 解説の最後に出す「公式の資料との照合の状態」と、開いて見られる出典を書く。
 * @param {object} q 問題（checked に照合の記録が入っている）
 * @returns {string} HTML
 */
function sourceHtml(q) {
  const c = q.checked;
  if (!c) return '<p class="srcline">公式との照合: まだです</p>';
  const label = c.level === "official"
    ? "公式の資料で確認ずみ（" + c.date + "）"
    : "一部だけ公式で確認（残りは一般的な説明です）";
  const list = c.sources.map((s) => "<li>" + esc(s) + "</li>").join("");
  return '<details class="src"><summary>' + esc(label) + "　出典を見る</summary><p>" + esc(c.note) + "</p><ul>" + list + "</ul></details>";
}

/**
 * 画面の下に固定するボタン（答え合わせ／次の問題へ）を書く。
 * @param {object} q 問題
 * @param {object} s 出題中の情報
 * @param {boolean} multi 複数選択の問題か
 * @param {{answered: boolean, chosen: number[]}} v いまの問題の表示用の状態（sessionView の結果）
 * @returns {string} HTML
 */
function quizActionBar(q, s, multi, v) {
  // 「前の問題」ボタン（1問目では出さない）。前の問題は見返すだけで、答えは変えられない
  const prev = s.index > 0 ? '<button type="button" class="btn prev" data-action="prev">前の問題</button>' : "";
  if (v.answered) {
    const last = s.index + 1 >= s.ids.length;
    // 見返している途中で、後ろの問題がまだなら「次の問題へ」、最後なら「結果を見る」
    const label = last ? "結果を見る" : "次の問題へ";
    return '<div class="qaction"><div class="inner"><div class="buttons">' + prev + '<button type="button" class="btn primary" data-action="next">' + label + "</button></div>" +
      '<button type="button" class="btn link" data-action="go-stats">成績を見る</button></div></div>';
  }
  const ready = v.chosen.length === q.pick;
  const hint = ready ? "" : '<div class="hint">' + (multi ? "あと " + (q.pick - v.chosen.length) + "つ 選んでください" : "答えを1つ選んでください") + "</div>";
  return '<div class="qaction"><div class="inner">' + hint + '<div class="buttons">' + prev + '<button type="button" class="btn primary" data-action="submit"' + (ready ? "" : " disabled") + ">答え合わせ</button></div></div></div>";
}

/**
 * 1回分の出題が終わったあとの「結果」画面を書く。
 * @returns {string} HTML
 */
function renderSummary() {
  const r = app.session.done.filter(Boolean); // 答えた問題の記録（正解したか）
  const ok = r.filter((x) => x.correct).length;
  const rate = percent(ok, r.length);
  return '<div class="page"><h1>おつかれさまでした</h1>' +
    '<section class="card"><div class="row"><span><span class="big">' + ok + '</span> 問 正解</span><span class="sub">' + r.length + " 問中（" + rate + "%）</span></div>" + barHtml(rate) + "</section>" +
    storageNoticeHtml() +
    '<div class="buttons"><button type="button" class="btn primary" data-action="go-home">ホームへ</button><button type="button" class="btn" data-action="go-stats">成績を見る</button></div></div>';
}

/**
 * 成績画面を書く。
 * @returns {string} HTML
 */
function renderStats() {
  const now = Date.now();
  const all = tally(app.records, QUESTIONS);
  const neg = tally(app.records, QUESTIONS.filter((q) => q.negative));
  const rows = subStats(app.records, QUESTIONS);
  const queue = reviewQueue(app.records, QUESTIONS, now);
  const rateText = all.rate === null ? "－" : all.rate + "%";
  const deg = all.rate === null ? 0 : all.rate;

  const themes = rows.map((r) => {
    if (r.rate === null) return '<div class="theme"><div class="row"><span>' + esc(r.sub) + '</span><span class="sub">まだ解いていません</span></div></div>';
    const weak = r.rate < app.target;
    return '<div class="theme"><div class="row"><span>' + esc(r.sub) + "</span><b" + (weak ? ' class="weak"' : "") + ">" + r.rate + "%" + (weak ? "　苦手" : "") + "</b></div>" + barHtml(r.rate, weak) + "</div>";
  }).join("");

  const options = [50, 60, 70, 80, 90, 100].map((v) => '<option value="' + v + '"' + (v === app.target ? " selected" : "") + ">" + v + "%</option>").join("");
  let reviewCard = '<section class="card"><b>復習する問題はありません</b><span class="sub">まちがえた問題は、1日あけて、3日後、7日後に出します。</span></section>';
  if (queue.pending > 0) {
    reviewCard = '<section class="card" style="background:var(--warn-soft);border-color:#ecd19a"><b>まちがえた問題が ' + queue.pending + "問</b>" +
      '<span class="sub" style="color:var(--warn-ink)">1日あけて、また出します</span>' +
      (queue.due.length > 0 ? '<button type="button" class="btn primary" data-action="start-review">いま ' + queue.due.length + "問を やり直す</button>" : "") + "</section>";
  }

  return '<div class="page"><h1>成績</h1>' + storageNoticeHtml() +
    '<div class="stat-grid">' +
    '<section class="card"><div class="stat-top"><div class="ring" style="background:conic-gradient(var(--accent) 0 ' + deg + "%,var(--track) " + deg + '% 100%)"><div><b>' + rateText + "</b><small>正答率</small></div></div>" +
    '<div><div><b>' + all.answered + "問</b> に答えました</div><div class=\"sub\">（やり直した分も含む）</div><div>正解 <b style=\"color:var(--ok)\">" + all.correct + "</b>　まちがい <b style=\"color:var(--ng)\">" + (all.answered - all.correct) + "</b></div></div></div></section>" +
    '<section class="card"><div class="row"><h2>テーマごとの正答率</h2><span class="sub">苦手な順</span></div>' + themes + "</section>" +
    '<section class="card"><div class="row"><span>「まちがっているものを選ぶ」問題</span><b>' + (neg.rate === null ? "－" : neg.rate + "%") + "</b></div>" +
    '<div class="row target"><label for="target">めあての正答率（変えられます）</label><select id="target" data-action="set-target">' + options + "</select></div></section>" +
    reviewCard + "</div></div>";
}

/* ───────────────────────── 4. ボタンを押したときの動き ───────────────────────── */

/**
 * 出題を始める。前に途中だった出題があれば、この新しい出題に置きかわる（成績は残る）。
 *
 * 出題中の情報（app.session）の中身:
 *   ids      … 出す問題の番号（出す順）
 *   index    … いま何問目か（0から数える）
 *   mode     … 'practice'（練習）か 'review'（復習）
 *   done     … 問題ごとの「答えた内容」の配列。まだなら null、答えたら {chosen, correct}
 *   drafts   … まだ答えていない問題の「選びかけ」の内容（問題の位置 → 選んだ番号の配列）
 *   notice   … 画面に出す注意の文
 *   finished … 最後まで終わったか
 * @param {string[]} ids 出す問題の番号（出す順）
 * @param {string} mode 'practice'（練習）か 'review'（復習）
 * @returns {void}
 */
function startSession(ids, mode) {
  if (ids.length === 0) return;
  app.session = { ids: ids, index: 0, mode: mode, done: ids.map(() => null), drafts: {}, notice: "", finished: false };
  app.screen = "quiz";
  saveSession();
  render();
}

/**
 * ホームの「続きから始める」を押したとき。保存してある出題の続きを開く。
 * @returns {void}
 */
function handleResume() {
  if (!app.session || app.session.finished) return;
  app.screen = "quiz";
  render();
}

/**
 * 「前の問題」を押したとき。ひとつ前の問題を見返す（答えた問題は、答えを変えられない）。
 * @returns {void}
 */
function handlePrev() {
  const s = app.session;
  if (s.index === 0) return;
  s.index -= 1;
  s.notice = "";
  saveSession();
  render();
}

/**
 * 選択肢を押したとき。1つ選ぶ問題は選びなおし、複数選ぶ問題は入り切り（上限あり）。
 * @param {number} i 押した選択肢の番号（0=ア）
 * @returns {void}
 */
function handleChoose(i) {
  const s = app.session;
  const q = BY_ID.get(s.ids[s.index]);
  const v = sessionView(s);
  if (v.answered) return; // 答えた問題は、選びなおせない
  s.notice = "";
  let chosen = v.chosen;
  if (q.pick === 1) {
    chosen = [i];
  } else if (chosen.includes(i)) {
    chosen = chosen.filter((x) => x !== i);
  } else if (chosen.length >= q.pick) {
    s.notice = q.pick + "つまでです。選びなおすときは、選んだものをもう一度押してください。";
  } else {
    chosen = [...chosen, i].sort();
  }
  s.drafts[s.index] = chosen;
  render(true);
}

/**
 * 「答え合わせ」を押したとき。記録を1件足して、端末に保存する。
 * @returns {void}
 */
function handleSubmit() {
  const s = app.session;
  const q = BY_ID.get(s.ids[s.index]);
  const v = sessionView(s);
  if (v.answered || v.chosen.length !== q.pick) return; // 答えずみ・選び足りないときは何もしない（二重に記録しない）
  const rec = makeRecord(q, v.chosen, Date.now(), s.mode);
  app.records.push(rec);
  saveRecords();
  s.done[s.index] = { chosen: rec.chosen, correct: rec.correct };
  saveSession();
  render();
}

/**
 * 「次の問題へ」を押したとき。最後なら結果画面へ。
 * @returns {void}
 */
function handleNext() {
  const s = app.session;
  if (s.index + 1 >= s.ids.length) {
    s.finished = true;       // 最後まで終わったので、「続きから」は出さない
    clearSavedSession();
    app.screen = "summary";
  } else {
    s.index += 1;
    s.notice = "";
    saveSession();
  }
  render();
}

/**
 * 画面の中のクリックをまとめて受けて、data-action の名前で動きを振り分ける。
 * @param {MouseEvent} ev クリックの情報
 * @returns {void}
 */
function onClick(ev) {
  const el = ev.target.closest("[data-action]");
  if (!el || el.tagName === "SELECT") return;
  const act = el.dataset.action;
  if (act === "go-home") {
    if (app.session && app.session.finished) app.session = null; // 終わった出題は片づける
    app.screen = "home";
    render();
  }
  else if (act === "go-stats") { app.screen = "stats"; render(); }
  else if (act === "start-chapter") startSession(QUESTIONS.filter((q) => q.chapter === Number(el.dataset.ch)).map((q) => q.id), "practice");
  else if (act === "start-random") startSession(shuffle(QUESTIONS).map((q) => q.id), "practice");
  else if (act === "start-review") startSession(reviewQueue(app.records, QUESTIONS, Date.now()).due.map((q) => q.id), "review");
  else if (act === "choose") handleChoose(Number(el.dataset.i));
  else if (act === "submit") handleSubmit();
  else if (act === "next") handleNext();
  else if (act === "prev") handlePrev();
  else if (act === "resume") handleResume();
}

/**
 * めあての正答率を変えたとき。
 * @param {Event} ev 変更の情報
 * @returns {void}
 */
function onChange(ev) {
  const el = ev.target;
  if (el.dataset && el.dataset.action === "set-target") {
    app.target = Number(el.value);
    try { localStorage.setItem(TARGET_KEY, String(app.target)); } catch (e) { /* 保存できなくても動く */ }
    render(true);
  }
}

/* ───────────────────────── 5. 最初の起動 ───────────────────────── */
document.addEventListener("click", onClick);
document.addEventListener("change", onChange);
loadAll();
render();
