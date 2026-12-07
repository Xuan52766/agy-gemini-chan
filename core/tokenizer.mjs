/**
 * @fileoverview Zero-dependency multilingual tokenizer powered by Node.js built-in `Intl.Segmenter`
 * (Traditional/Simplified Chinese, English, Japanese), curated multilingual stop-word filtering,
 * bounded OOV proper-noun gluing, adaptive per-session speech ruler (說話尺), and IDF rarity / similarity scoring.
 */

export const REPEAT_CANDIDATE_THRESHOLD = 0.75;
export const TRUE_DUPLICATE_THRESHOLD = 0.85;
export const RECALL_DUPLICATE_THRESHOLD = 0.8;

const SEG_ZH = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('zh-Hant', { granularity: 'word' })
  : null;

const SEG_JA = typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('ja', { granularity: 'word' })
  : null;

const CJK_RE = /^[\u4e00-\u9fff\u3400-\u4dbf]+$/;
const HAS_KANA_RE = /[\u3040-\u30ff]/;
const KATAKANA_RE = /^[\u30a0-\u30ff\u30fc]+$/;
const HIRAGANA_RE = /^[\u3040-\u309f]+$/;
const ASCII_WORD_RE = /^[a-z0-9]+$/;

// Single-character grammatical particles / pronouns / auxiliaries (Traditional + Simplified)
export const SINGLE_STOP_CHARS = new Set([
  ...'的了地得著着過过在是有為为被把給给讓让將将從从到向往對对跟和與与及或也都很太最更就才會会要能可想敢應应須须該该不沒没無无非別别勿我你他她它咱這这那其此某各每誰谁哪啥怎麼么嗎吗呢吧啊喔哦呀啦嘛咧哈嗯呃唉唷呦之於于以而但卻却若如雖虽因所又再已曾剛刚正先還还只僅仅並并既仍個个們们裡里做去來来看說说問问聽听叫讓找用上下前後內外大小多少好真挺蠻蛮超滿满一點点些次件條条種种樣样事兒儿時时候分秒',
]);

// Trailing particles that `Intl.Segmenter` occasionally attaches to a 1-char word (e.g. `她的`, `我的`)
const TRAILING_PARTICLES = new Set([...'的了嗎吗呢吧啊喔哦呀啦嘛咧著着過过']);

// English stop words (lowercase)
export const EN_STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was',
  'one', 'our', 'out', 'has', 'his', 'how', 'new', 'now', 'old', 'see', 'two',
  'way', 'who', 'did', 'its', 'let', 'put', 'say', 'she', 'too', 'use', 'that',
  'with', 'have', 'this', 'will', 'your', 'from', 'they', 'know', 'want', 'been',
  'good', 'much', 'some', 'time', 'very', 'when', 'come', 'here', 'just', 'like',
  'long', 'make', 'many', 'over', 'such', 'take', 'than', 'them', 'well', 'were',
  'what', 'into', 'only', 'then', 'also', 'more', 'about', 'after', 'before',
  'other', 'which', 'their', 'there', 'would', 'could', 'should', 'using', 'used',
  'really', 'still', 'think', 'thing', 'things', 'going', 'doing', 'maybe',
  'actually', 'pretty', 'quite', 'always', 'never', 'often', 'today', 'yesterday',
  'tomorrow', 'tonight', 'morning', 'evening', 'night', 'hello', 'yeah', 'okay',
  'thanks', 'thank', 'please', 'sorry', 'yes', 'nope', 'hmm',
]);

// Japanese stop words / common fillers & particles
export const JA_STOP_WORDS = new Set([
  'これ', 'それ', 'あれ', 'どれ', 'ここ', 'そこ', 'あそこ', 'どこ', 'この', 'その', 'あの', 'どの',
  'こと', 'もの', 'とき', 'ところ', 'ため', 'よう', 'ほう', 'わけ', 'はず', 'まま',
  'わたし', 'ぼく', 'おれ', 'あなた', 'きみ', 'かれ', 'かのじょ', 'みんな', 'じぶん',
  '私', '僕', '俺', '自分', '相手', '今日', '昨日', '明日', '今', '最近', '昨日', '夕方', '朝', '夜',
  'する', 'した', 'して', 'できる', 'ある', 'いる', 'なる', 'ない', 'いい', 'よい', 'すごい',
  'とても', 'すごく', 'ちょっと', 'すこし', 'もっと', 'ずっと', 'いつも', 'たまに', 'たぶん',
  'やっぱり', 'やはり', 'ほんとう', '本当に', 'たぶん', 'みたい', 'らしい', 'かも', 'かな',
  'でも', 'けど', 'けれど', 'しかし', 'だから', 'なので', 'そして', 'それに', 'あと', 'また',
  'から', 'まで', 'より', 'ほど', 'だけ', 'しか', 'など', 'って', 'という', 'です', 'ます',
  'でした', 'ました', 'ません', 'じゃない', 'だけど', 'ですね', 'ですよ', 'ますね',
  'ありがとう', 'おはよう', 'こんにちは', 'こんばんは', 'おやすみ', 'ごめん', 'うん', 'はい', 'ええ',
]);

// Everyday Chinese conversational fillers, pronouns, conjunctions, time adverbs, and vague verbs
// (both Traditional and Simplified forms included directly — no brittle T2S lookup required)
export const COMMON_STOP_WORDS = new Set([
  // Pronouns & generic roles
  '我們', '我们', '你們', '你们', '他們', '他们', '她們', '她们', '它們', '它们',
  '自己', '大家', '對方', '对方', '別人', '别人', '人家', '主人', '本人', '彼此', '互相',
  '這個', '这个', '那個', '那个', '這些', '这些', '那些', '這裡', '这里', '那裡', '那里',
  '這兒', '这儿', '那兒', '那儿', '這樣', '这样', '那樣', '那样', '這麼', '这么', '那麼', '那么',
  '什麼', '什么', '怎麼', '怎么', '怎樣', '怎样', '怎麼樣', '怎么样', '為什麼', '为什么',
  '哪裡', '哪里', '哪兒', '哪儿', '哪個', '哪个', '哪些', '誰的', '谁的', '幾個', '几个', '多少',
  // Modals, auxiliaries, vague verbs
  '可以', '可能', '能夠', '能够', '應該', '应该', '必須', '必须', '需要', '想要', '希望',
  '願意', '愿意', '打算', '準備', '准备', '開始', '开始', '繼續', '继续', '完成', '進行', '进行',
  '使用', '透過', '通过', '成為', '成为', '變成', '变成', '得到', '拿到', '放到', '來到', '来到',
  '覺得', '觉得', '感覺', '感觉', '認為', '认为', '以為', '以为', '知道', '了解', '瞭解',
  '發現', '发现', '看到', '看見', '看见', '聽到', '听到', '聽見', '听见', '想到', '想起',
  '記得', '记得', '忘記', '忘记', '喜歡', '喜欢', '討厭', '讨厌', '害怕', '擔心', '担心',
  '說話', '说话', '講話', '讲话', '告訴', '告诉', '回答', '回覆', '回复', '回應', '回应',
  '問問', '问问', '看看', '聽聽', '听听', '想想', '試試', '试试', '聊聊', '幫我', '帮我',
  '幫忙', '帮忙', '處理', '处理', '解決', '解决', '確認', '确认', '決定', '决定', '選擇', '选择',
  '沒有', '没有', '不是', '就是', '都是', '也是', '還是', '还是', '只是', '不會', '不会',
  '不能', '不要', '不用', '不行', '不可', '不夠', '不够', '不好', '不錯', '不错', '還好', '还好',
  '可以嗎', '可以吗', '好嗎', '好吗', '對吧', '对吧', '是嗎', '是吗', '真的嗎', '真的吗',
  '回來', '回来', '回去', '出來', '出来', '進去', '进去', '起來', '起来', '下來', '下来',
  '過去', '过去', '過來', '过来', '上去', '下去', '再去', '再來', '再来', '先去', '剛去', '刚去',
  // Conjunctions & discourse markers
  '因為', '因为', '所以', '但是', '可是', '不過', '不过', '然而', '雖然', '虽然', '儘管', '尽管',
  '如果', '要是', '假如', '只要', '只有', '除非', '無論', '无论', '不管', '而且', '並且', '并且',
  '以及', '或者', '同時', '同时', '另外', '此外', '其實', '其实', '原來', '原来', '本來', '本来',
  '原本', '結果', '结果', '最後', '最后', '終於', '终于', '總之', '总之', '反正', '甚至',
  '的話', '的话', '否則', '否则', '不然', '要不然', '於是', '于是', '因此', '因而', '接著', '接着',
  '然後', '然后', '順便', '顺便', '難道', '难道', '乾脆', '干脆', '算了', '好吧', '對啊', '对啊',
  '是啊', '嗯嗯', '哈哈', '哈哈哈', '呵呵', '喔喔', '好喔', '好的', '沒事', '没事', '沒關係', '没关系',
  '謝謝', '谢谢', '抱歉', '不好意思', '對不起', '对不起', '早安', '午安', '晚安', '你好', '嗨嗨',
  // Frequency, degree & manner adverbs
  '一直', '總是', '总是', '經常', '经常', '常常', '偶爾', '偶尔', '有時', '有时', '有時候', '有时候',
  '每天', '每次', '平時', '平时', '平常', '通常', '一般', '大概', '也許', '也许', '應該', '应该',
  '確實', '确实', '真的', '非常', '特別', '特别', '比較', '比较', '稍微', '有點', '有点',
  '一點', '一点', '一點點', '一点点', '一些', '很多', '不少', '全部', '所有', '完全', '幾乎', '几乎',
  '差不多', '直接', '馬上', '马上', '立刻', '趕快', '赶快', '慢慢', '輕輕', '轻轻', '悄悄', '偷偷',
  '一起', '單獨', '单独', '突然', '忽然', '剛剛', '刚刚', '剛才', '刚才', '已經', '已经', '正在',
  '快要', '將要', '将要', '仍然', '依然', '還是', '还是', '再度', '再次', '重新', '一樣', '一样',
  '同樣', '同样', '不同', '其他', '其它', '另外', '剩下', '其餘', '其余', '大概', '大約', '大约',
  // Generic time words
  '時候', '时候', '時間', '时间', '今天', '今日', '昨天', '昨日', '昨晚', '明天', '明日', '後天', '后天',
  '前天', '隔天', '現在', '现在', '目前', '以前', '以後', '以后', '之前', '之後', '之后', '最近',
  '後來', '后来', '當時', '当时', '當天', '当天', '那天', '這天', '这天', '這幾天', '这几天',
  '前幾天', '前几天', '前陣子', '前阵子', '上週', '上周', '下週', '下周', '這週', '这周',
  '早上', '上午', '中午', '下午', '傍晚', '晚上', '夜晚', '今晚', '今早', '半夜', '凌晨',
  '一次', '兩次', '两次', '多次', '第一', '第一次', '第二次', '一下', '一會', '一会', '一會兒', '一会儿',
  '等一下', '等會', '等会', '待會', '待会', '一下子',
  // Generic quantifiers & vague nouns
  '一個', '一个', '兩個', '两个', '三個', '三个', '幾個', '几个', '每個', '每个', '某個', '某个',
  '一種', '一种', '一件', '一條', '一条', '一句', '一段', '一份', '一些', '一半', '一堆', '一群',
  '東西', '东西', '事情', '問題', '问题', '情況', '情况', '狀況', '状况', '方式', '方法',
  '地方', '方面', '內容', '内容', '部分', '原因', '理由', '目的', '意思', '意義', '意义',
  '關係', '关系', '狀態', '状态', '模式', '規則', '规则', '細節', '细节', '紀錄', '记录', '記錄',
  '對話', '对话', '聊天', '文字', '訊息', '消息', '名字', '名稱', '名称', '感覺', '感觉',
  '裡面', '里面', '外面', '上面', '下面', '前面', '後面', '后面', '旁邊', '旁边', '附近', '中間', '中间',
  ...EN_STOP_WORDS,
  ...JA_STOP_WORDS,
]);

/**
 * Normalizes punctuation and ASCII casing while preserving CJK, Hiragana, Katakana, ASCII letters, and digits.
 */
export function normalizeText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s，。、！？,.!?;；:："'「」『』（）()【】\[\]<>《》~～\-—_／/\\|@#%^&*+=`]+/g, ' ')
    .trim();
}

/**
 * Segments a string into clean multilingual tokens using Node.js built-in `Intl.Segmenter`
 * with bounded OOV proper-noun gluing (2..4 adjacent non-stopword single CJK characters, e.g. `星礫`, `拿鐵`)
 * and katakana loanword joining (e.g. `ラテ`).
 */
export function tokenize(s) {
  const out = new Set();
  const clean = normalizeText(s);
  if (!clean) return out;

  const segEngine = HAS_KANA_RE.test(clean) ? (SEG_JA || SEG_ZH) : SEG_ZH;
  const rawSegs = segEngine
    ? [...segEngine.segment(clean)].filter((x) => x.isWordLike)
    : [...clean.matchAll(/[a-z0-9]{2,}|[\u30a0-\u30ff\u30fc]{2,}|[\u3040-\u309f]{2,}|[\u4e00-\u9fff\u3400-\u4dbf]/g)]
        .map((m) => ({ segment: m[0], index: m.index || 0 }));

  // Track adjacent OOV single-char CJK tokens and adjacent Katakana tokens by original character span
  const cjkSingles = [];
  let kataBuf = '';
  let kataEnd = -1;

  const flushKata = () => {
    if (kataBuf.length >= 2 && !JA_STOP_WORDS.has(kataBuf)) {
      out.add(kataBuf);
    }
    kataBuf = '';
    kataEnd = -1;
  };

  for (const item of rawSegs) {
    const tok = item.segment;
    const start = item.index;
    const end = start + tok.length;

    // Contiguous Katakana joining (e.g. `ラ` + `テ` -> `ラテ`)
    if (KATAKANA_RE.test(tok)) {
      if (kataBuf && start === kataEnd) {
        kataBuf += tok;
      } else {
        flushKata();
        kataBuf = tok;
      }
      kataEnd = end;
      continue;
    }
    if (kataBuf) flushKata();

    // ASCII / alphanumeric words
    if (ASCII_WORD_RE.test(tok)) {
      if (tok.length >= 2 && !EN_STOP_WORDS.has(tok)) {
        out.add(tok);
      }
      continue;
    }

    // Pure Hiragana words (drop 1-char particles and common Japanese fillers)
    if (HIRAGANA_RE.test(tok)) {
      if (tok.length >= 2 && !JA_STOP_WORDS.has(tok)) {
        out.add(tok);
      }
      continue;
    }

    // Pure CJK tokens
    if (CJK_RE.test(tok)) {
      if (tok.length === 1) {
        if (!SINGLE_STOP_CHARS.has(tok)) {
          out.add(tok);
          cjkSingles.push({ tok, start, end });
        }
        continue;
      }

      // Strip possessive/particle 2-char combos produced by ICU (e.g. `她的`, `我的`, `是的`, `貓的`)
      if (tok.length === 2 && TRAILING_PARTICLES.has(tok[1])) {
        if (!SINGLE_STOP_CHARS.has(tok[0])) {
          out.add(tok[0]);
        }
        continue;
      }

      out.add(tok);
      continue;
    }

    // Mixed tokens (e.g. Kanji+Hiragana verbs/nouns like `飲み物`, or alphanumeric+CJK)
    if (tok.length >= 2 && !JA_STOP_WORDS.has(tok) && !COMMON_STOP_WORDS.has(tok)) {
      out.add(tok);
    }
  }
  if (kataBuf) flushKata();

  // Bounded OOV proper-noun gluing: ONLY glue strictly adjacent non-stopword single CJK characters
  // (e.g. `星`+`礫` -> `星礫`, `拿`+`鐵` -> `拿鐵`, `團`+`子` -> `團子`) without ever crossing normal words.
  let a = 0;
  while (a < cjkSingles.length) {
    let b = a + 1;
    while (b < cjkSingles.length && cjkSingles[b].start === cjkSingles[b - 1].end) {
      b += 1;
    }
    if (b - a >= 2) {
      for (let p = a; p < b; p++) {
        let glued = cjkSingles[p].tok;
        for (let w = 2; w <= 4 && p + w <= b; w++) {
          glued += cjkSingles[p + w - 1].tok;
          out.add(glued);
        }
      }
    }
    a = b;
  }

  return out;
}

/**
 * Computes memory-bank document frequency map `df` normalized for 0..1 IDF rarity.
 */
export function buildRarityTable(memories) {
  const df = new Map();
  let count = 0;
  for (const m of memories) {
    if (!m || m.replacedBy || m.已被取代 || m.superseded) continue;
    count += 1;
    const surface =
      String(m.text || '') +
      ' ' +
      (Array.isArray(m.tags) ? m.tags.join(' ') : '') +
      ' ' +
      (Array.isArray(m.related) ? m.related.join(' ') : '') +
      ' ' +
      (Array.isArray(m.keywords) ? m.keywords.join(' ') : '');
    for (const k of tokenize(surface)) {
      df.set(k, (df.get(k) || 0) + 1);
    }
  }
  df.totalCount = count;
  df.top = Math.log((count + 1) / 2);
  return df;
}

/**
 * Normalized 0..1 rarity inside the memory bank (`<=1` clamped so absent terms score 0).
 */
export function wordRarity(df, word) {
  if (!(df.totalCount > 1)) return df.get(word) ? 1 : 0;
  if (!(df.top > 0)) return 0;
  const count = df.get(word);
  if (!count) return 0;
  const v = Math.log((df.totalCount + 1) / (count + 1)) / df.top;
  return v > 1 ? 1 : v > 0 ? v : 0;
}

/**
 * Returns true if `word` is a substantive topic clue rather than a common conversational filler
 * or grammatical stop-word across Traditional/Simplified Chinese, English, and Japanese.
 */
export function isSubstantiveClue(word) {
  const w = String(word || '').trim().toLowerCase();
  if (!w) return false;
  if (COMMON_STOP_WORDS.has(w)) return false;
  if (/^\d{1,2}$/.test(w)) return false;
  if (w.length === 1) {
    if (ASCII_WORD_RE.test(w)) return false;
    if (HIRAGANA_RE.test(w) || KATAKANA_RE.test(w)) return false;
    return !SINGLE_STOP_CHARS.has(w);
  }
  if (w.length === 2 && CJK_RE.test(w)) {
    if (SINGLE_STOP_CHARS.has(w[0]) && SINGLE_STOP_CHARS.has(w[1])) return false;
  }
  return true;
}

/**
 * Inverse convenience helper used by star-graph bridge filtering.
 */
export function isCommonWord(word) {
  return !isSubstantiveClue(word);
}

/**
 * Word overlap ratio measured against the SHORTER set (`|A ∩ B| / min(|A|, |B|)`).
 * Requires at least 3 tokens on the shorter side to reject coincidental 1-word hits.
 */
export function textSimilarity(setA, setB) {
  if (!setA || !setB || !setA.size || !setB.size) return 0;
  const small = setA.size <= setB.size ? setA : setB;
  const large = small === setA ? setB : setA;
  if (small.size < 3) return 0;
  let intersect = 0;
  for (const token of small) {
    if (large.has(token)) intersect++;
  }
  return intersect / small.size;
}

/**
 * Computes query informativeness against user's personal speech frequency ruler (`說話尺`).
 * Returns `Infinity` until at least 20 user utterances have been observed so small
 * sessions are never over-filtered.
 */
export function queryInformationScore(ruler, query, df) {
  const n = Number(ruler?.n || 0);
  if (n < 20) return Infinity;
  const top = Math.log(n + 1);
  if (!(top > 0)) return Infinity;
  const dfMap = ruler?.df || {};
  const rawTokens = [...tokenize(query)].filter((k) => isSubstantiveClue(k));
  const multiTokens = rawTokens.filter((k) => String(k).length > 1);
  const tokens = multiTokens.length ? multiTokens : rawTokens;
  if (!tokens.length) return 0;
  let sum = 0;
  for (const k of tokens) {
    if (!df.get(k)) continue;
    sum += Math.log((n + 1) / ((Number(dfMap[k]) || 0) + 1));
  }
  return sum / top;
}

/**
 * Updates persisted user speech ruler (`n`, `df`) with one genuine human utterance.
 */
export function recordSpeechSample(ruler, text) {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 1000) return ruler;
  const next = ruler && typeof ruler === 'object' ? ruler : { n: 0, df: {} };
  if (!next.df || typeof next.df !== 'object') next.df = {};
  next.n = (Number(next.n) || 0) + 1;
  for (const k of tokenize(clean)) {
    next.df[k] = (Number(next.df[k]) || 0) + 1;
  }
  return next;
}
