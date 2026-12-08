/**
 * logic.js — 採点・成績・復習の「計算」だけを集めたファイル
 *
 * このファイルの役割:
 *   画面（HTMLやボタン）には一切さわらず、数字の計算だけをします。
 *   だから、画面がなくても `node run-tests-node.js` で自動テストができます。
 *
 * 読み方:
 *   上から順に「採点」「成績の記録」「保存データの読み取り」「集計」「復習」の部品が並んでいます。
 *   画面側（script.js）は、ここの部品を呼び出して使います。
 *
 * 用語メモ:
 *   記録（record） … 「1回答えた」ことを1件として残したもの。成績は、この記録を数えて出す
 *   chosen         … 選んだ答えの番号の配列（0=ア、1=イ、2=ウ、3=エ）
 */

/** 1日のミリ秒（復習の日数計算に使う） */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 復習の間隔（日）。まちがえたあと、翌日→3日後→7日後に出す。3回続けて正解したら卒業 */
const REVIEW_INTERVALS_DAYS = [1, 3, 7];

/**
 * 選んだ答えが正解かどうかを判定する。
 * 選んだ番号の「集まり」と、正解の「集まり」がぴったり同じなら正解（順番は関係ない）。
 * @param {{answers: number[]}} question 問題（answers に正解の番号の配列を持つ）
 * @param {number[]} chosen 選んだ番号の配列
 * @returns {boolean} 正解なら true
 */
function gradeAnswer(question, chosen) {
  if (!Array.isArray(chosen)) return false;
  const a = [...new Set(chosen)].sort();
  const b = [...new Set(question.answers)].sort();
  if (a.length !== chosen.length) return false; // 同じ番号を2回選んでいたら不正解扱い
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * 「1回答えた」記録を1件つくる。
 * @param {object} question 問題
 * @param {number[]} chosen 選んだ番号の配列
 * @param {number} nowMs いまの時刻（ミリ秒）
 * @param {string} mode 'practice'（練習）か 'review'（復習）
 * @param {() => number} [random] 乱数を返す関数（テスト用。ふだんは Math.random）
 * @returns {object} 記録 {id, qid, v, chosen, correct, at, mode}
 */
function makeRecord(question, chosen, nowMs, mode, random) {
  const rnd = random || Math.random;
  const suffix = Math.floor(rnd() * 1679616).toString(36).padStart(4, "0"); // 乱数で番号が重ならないようにする
  return {
    id: nowMs.toString(36) + "-" + suffix,
    qid: question.id,
    v: question.v || 1,
    chosen: [...chosen].sort(),
    correct: gradeAnswer(question, chosen),
    at: new Date(nowMs).toISOString(),
    mode: mode
  };
}

/**
 * 保存されていた記録が、正しい形かどうかを確かめる。
 * @param {*} r 調べるもの
 * @returns {boolean} 正しい形なら true
 */
function isValidRecord(r) {
  if (!r || typeof r !== "object") return false;
  if (typeof r.id !== "string" || typeof r.qid !== "string") return false;
  if (!Number.isInteger(r.v) || r.v < 1) return false;
  if (!Array.isArray(r.chosen) || r.chosen.length > 4) return false;
  if (!r.chosen.every((n) => Number.isInteger(n) && n >= 0 && n <= 3)) return false;
  if (typeof r.correct !== "boolean") return false;
  if (typeof r.at !== "string" || Number.isNaN(Date.parse(r.at))) return false;
  return r.mode === "practice" || r.mode === "review";
}

/**
 * 保存されていた文字（JSON）を読んで、記録の配列にする。
 * 読めないときは broken を true にして返す（画面側は、このとき保存を上書きしない）。
 * @param {string|null} text 保存されていた文字。まだ何もなければ null
 * @returns {{records: object[], broken: boolean}} records=読めた記録、broken=壊れていたか
 */
function parseStoredRecords(text) {
  if (text === null || text === undefined || text === "") return { records: [], broken: false };
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { records: [], broken: true };
  }
  if (!Array.isArray(data)) return { records: [], broken: true };
  const good = data.filter(isValidRecord);
  // 1件でも読めない記録があれば、壊れている扱い（上書きして消さないため）
  return { records: good, broken: good.length !== data.length };
}

/**
 * 時刻から「日付の文字」（例: 2026-11-10）を作る。端末の時刻での日付。
 * @param {number} ms 時刻（ミリ秒）
 * @returns {string} YYYY-MM-DD
 */
function dayKey(ms) {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return d.getFullYear() + "-" + mm + "-" + dd;
}

/**
 * 今日、答えた問題の数（同じ問題を何度答えても1問と数える）。
 * @param {object[]} records 記録の一覧
 * @param {number} nowMs いまの時刻
 * @returns {number} 今日答えた問題の数
 */
function todayAnsweredCount(records, nowMs) {
  const today = dayKey(nowMs);
  const set = new Set();
  for (const r of records) if (dayKey(Date.parse(r.at)) === today) set.add(r.qid);
  return set.size;
}

/**
 * 連続で学習した日数。今日まだ答えていなければ、昨日までの連続を数える。
 * @param {object[]} records 記録の一覧
 * @param {number} nowMs いまの時刻
 * @returns {number} 連続日数（0なら途切れている）
 */
function streakDays(records, nowMs) {
  const days = new Set(records.map((r) => dayKey(Date.parse(r.at))));
  let t = nowMs;
  if (!days.has(dayKey(t))) t -= DAY_MS; // 今日がまだなら昨日から数える
  let count = 0;
  while (days.has(dayKey(t))) {
    count += 1;
    t -= DAY_MS;
  }
  return count;
}

/**
 * 正答率（%の整数）を出す。答えた数が0のときは null。
 * @param {number} correct 正解の数
 * @param {number} total 答えた数
 * @returns {number|null} 0〜100 の整数、または null
 */
function percent(correct, total) {
  return total === 0 ? null : Math.round((correct / total) * 100);
}

/**
 * 記録の中から、指定した問題たちの分だけを集計する。
 * @param {object[]} records 記録の一覧
 * @param {object[]} questions 数えたい問題の一覧
 * @returns {{answered: number, correct: number, rate: number|null}} 答えた回数・正解の回数・正答率
 */
function tally(records, questions) {
  const ids = new Set(questions.map((q) => q.id));
  const mine = records.filter((r) => ids.has(r.qid));
  const correct = mine.filter((r) => r.correct).length;
  return { answered: mine.length, correct: correct, rate: percent(correct, mine.length) };
}

/**
 * 中項目（テーマ）ごとの正答率を出す。苦手な順（正答率が低い順）に並べる。
 * まだ解いていないテーマは、いちばん後ろに置く。
 * @param {object[]} records 記録の一覧
 * @param {object[]} questions 問題の一覧
 * @returns {{sub: string, answered: number, correct: number, rate: number|null}[]} テーマごとの集計
 */
function subStats(records, questions) {
  const subs = [...new Set(questions.map((q) => q.sub))];
  const rows = subs.map((sub) => {
    const t = tally(records, questions.filter((q) => q.sub === sub));
    return { sub: sub, answered: t.answered, correct: t.correct, rate: t.rate };
  });
  rows.sort((a, b) => {
    if (a.rate === null && b.rate === null) return 0;
    if (a.rate === null) return 1;
    if (b.rate === null) return -1;
    return a.rate - b.rate;
  });
  return rows;
}

/**
 * ある1問の「復習の状態」を調べる。
 *   none     … まちがえたことがない（復習は要らない）
 *   learning … まちがえて、まだ卒業していない（dueAt の時刻から復習できる）
 *   graduated… まちがえたが、そのあと3回続けて正解した（卒業）
 * @param {object[]} records 記録の一覧
 * @param {string} qid 問題の番号
 * @param {number} nowMs いまの時刻（いまは使わないが、形をそろえるために受け取る）
 * @returns {{state: string, stage: number, dueAt: number|null}} 状態・正解が続いた回数・復習できる時刻
 */
function reviewInfo(records, qid, nowMs) {
  const mine = records
    .filter((r) => r.qid === qid)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let lastWrong = -1;
  mine.forEach((r, i) => {
    if (!r.correct) lastWrong = i;
  });
  if (lastWrong === -1) return { state: "none", stage: 0, dueAt: null };
  const streak = mine.length - 1 - lastWrong; // まちがえたあと、続けて正解した回数
  if (streak >= REVIEW_INTERVALS_DAYS.length) return { state: "graduated", stage: streak, dueAt: null };
  const lastAt = Date.parse(mine[mine.length - 1].at);
  return { state: "learning", stage: streak, dueAt: lastAt + REVIEW_INTERVALS_DAYS[streak] * DAY_MS };
}

/**
 * 復習する問題の一覧を作る。
 * @param {object[]} records 記録の一覧
 * @param {object[]} questions 問題の一覧
 * @param {number} nowMs いまの時刻
 * @returns {{due: object[], pending: number, nextDueAt: number|null}}
 *   due=いま復習できる問題、pending=復習中の問題の総数、nextDueAt=次に復習できる時刻（なければ null）
 */
function reviewQueue(records, questions, nowMs) {
  const due = [];
  let pending = 0;
  let nextDueAt = null;
  for (const q of questions) {
    const info = reviewInfo(records, q.id, nowMs);
    if (info.state !== "learning") continue;
    pending += 1;
    if (info.dueAt <= nowMs) due.push(q);
    else if (nextDueAt === null || info.dueAt < nextDueAt) nextDueAt = info.dueAt;
  }
  return { due: due, pending: pending, nextDueAt: nextDueAt };
}

/**
 * 配列を並べ替える（ランダム出題用）。元の配列は変えない。
 * @param {any[]} list 並べ替えたい配列
 * @param {() => number} [random] 乱数を返す関数（テスト用。ふだんは Math.random）
 * @returns {any[]} 並べ替えた新しい配列
 */
function shuffle(list, random) {
  const rnd = random || Math.random;
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Node.js（自動テスト）から読めるようにする。ブラウザでは何も起きない
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    DAY_MS, REVIEW_INTERVALS_DAYS, gradeAnswer, makeRecord, isValidRecord, parseStoredRecords,
    dayKey, todayAnsweredCount, streakDays, percent, tally, subStats, reviewInfo, reviewQueue, shuffle
  };
}
