(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.HangmanEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const LETTER_RE = /^[a-z]$/;
  const WORD_RE = /^[a-z]+$/;
  const MEANING_LINE_RE = /^[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef0-9A-Za-z\s，。、；：:（）()·\-]+$/;
  const DEFAULT_LIVES = 6;
  const DEFAULT_ROUND_SIZE = 5;
  const FALLBACK_MEANING = "自定义词汇（未提供中文释义）";

  function normalizeWord(value) {
    return String(value || "").trim().toLowerCase().replace(/\s+/g, "");
  }

  function cleanMeaning(value) {
    return String(value || "")
      .replace(/^[（(\[,:：;；\-–—\s]+/, "")
      .replace(/[）)\],:：;；\-–—\s]+$/, "")
      .replace(/\s+/g, "")
      .trim();
  }

  function englishWord(value) {
    const word = normalizeWord(value);
    return WORD_RE.test(word) ? word : "";
  }

  function parseCustomLine(line) {
    const raw = String(line || "").trim();
    if (!raw) return { kind: "empty" };

    const enThenZh = raw.match(/^([A-Za-z]+(?:\s+[A-Za-z]+)*)(?:\s*[\(,，:：;；\-–—（]|\s+)([\u4e00-\u9fff].*)$/);
    const gluedEnZh = raw.match(/^([A-Za-z]+)([\u4e00-\u9fff].*)$/);
    const zhThenEn = raw.match(/^([\u4e00-\u9fff][^A-Za-z]*)[,，:：;；\s\-–—]+([A-Za-z]+(?:\s+[A-Za-z]+)*)$/);
    const gluedZhEn = raw.match(/^([\u4e00-\u9fff]+)([A-Za-z]+)$/);
    const pair = enThenZh || gluedEnZh || zhThenEn || gluedZhEn;
    if (pair) {
      const english = enThenZh || gluedEnZh ? pair[1] : pair[2];
      const chinese = enThenZh || gluedEnZh ? pair[2] : pair[1];
      const word = englishWord(english);
      const meaning = cleanMeaning(chinese);
      if (word && /[\u4e00-\u9fff]/.test(meaning)) return { kind: "word", word, meaning };
    }

    if (/[\u4e00-\u9fff]/.test(raw) && MEANING_LINE_RE.test(raw) && !/[A-Za-z]/.test(raw)) {
      const meaning = cleanMeaning(raw);
      if (meaning) return { kind: "meaning", meaning };
    }

    const word = englishWord(raw);
    if (word) return { kind: "word", word, meaning: "" };
    return { kind: "rejected", raw };
  }

  function shuffle(items, randomFn) {
    const copy = items.slice();
    const random = randomFn || Math.random;
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(random() * (index + 1));
      [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
    }
    return copy;
  }

  function createLexicon(wordLists) {
    const map = new Map();
    (wordLists || []).forEach((list) => {
      (list.words || []).forEach((entry) => map.set(entry.word.toLowerCase(), entry));
    });
    return map;
  }

  function parseCustomWords(text, wordLists) {
    const seen = new Set();
    const valid = [];
    const rejected = [];
    const lexicon = createLexicon(wordLists);
    let pendingMeaning = "";

    String(text || "").split(/\r?\n/).forEach((line) => {
      const parsed = parseCustomLine(line);
      if (parsed.kind === "empty") return;

      if (parsed.kind === "meaning") {
        if (valid.length) valid[valid.length - 1].meaning = parsed.meaning;
        else pendingMeaning = parsed.meaning;
        return;
      }

      if (parsed.kind === "rejected") {
        rejected.push(parsed.raw);
        return;
      }

      if (seen.has(parsed.word)) {
        if (parsed.meaning) {
          const existing = valid.find((entry) => entry.word === parsed.word);
          if (existing) existing.meaning = parsed.meaning;
        }
        pendingMeaning = "";
        return;
      }
      seen.add(parsed.word);

      const known = lexicon.get(parsed.word);
      const meaning = parsed.meaning || pendingMeaning || (known ? known.meaning : FALLBACK_MEANING);
      pendingMeaning = "";
      valid.push(known ? {
        ...known,
        id: `custom-${parsed.word}`,
        category: "Custom",
        meaning
      } : {
        id: `custom-${parsed.word}`,
        word: parsed.word,
        pronunciation: "本地词库暂无音标",
        meaning,
        example: `Spell the word “${parsed.word}” aloud.`,
        category: "Custom",
        difficulty: parsed.word.length <= 6 ? "easy" : "medium"
      });
    });

    return { valid, rejected };
  }

  class Game {
    constructor(options) {
      const config = options || {};
      this.maxLives = config.maxLives || DEFAULT_LIVES;
      this.roundSize = config.roundSize || DEFAULT_ROUND_SIZE;
      this.random = config.random || Math.random;
      this.resetAll();
    }

    resetAll() {
      this.sourceWords = [];
      this.words = [];
      this.currentIndex = 0;
      this.results = [];
      this.mode = "system";
      this.listId = "";
      this.listName = "";
      this.status = "idle";
      this.guessedLetters = new Set();
      this.wrongLetters = [];
      this.wrongWords = [];
      this.remainingLives = this.maxLives;
      this.firstHintUsed = false;
      this.meaningHintUsed = false;
    }

    start(sourceWords, options) {
      const config = options || {};
      if (!Array.isArray(sourceWords) || sourceWords.length === 0) {
        throw new Error("A game needs at least one word.");
      }
      this.sourceWords = sourceWords.map((entry) => ({ ...entry, word: normalizeWord(entry.word) }));
      const requestedSize = config.roundSize || this.roundSize;
      this.words = shuffle(this.sourceWords, this.random).slice(0, Math.min(requestedSize, this.sourceWords.length));
      this.mode = config.mode || "system";
      this.listId = config.listId || "";
      this.listName = config.listName || "";
      this.currentIndex = 0;
      this.results = [];
      this.status = "playing";
      this.resetWord();
      return this.getState();
    }

    resetWord() {
      this.guessedLetters = new Set();
      this.wrongLetters = [];
      this.wrongWords = [];
      this.remainingLives = this.maxLives;
      this.firstHintUsed = false;
      this.meaningHintUsed = false;
      if (this.words.length) this.status = "playing";
    }

    get currentWord() {
      return this.words[this.currentIndex] || null;
    }

    get isSolved() {
      const entry = this.currentWord;
      return Boolean(entry) && [...entry.word].every((letter) => this.guessedLetters.has(letter));
    }

    guess(input) {
      const letter = String(input || "").toLowerCase();
      if (this.status !== "playing") return { outcome: "locked", state: this.getState() };
      if (!LETTER_RE.test(letter)) return { outcome: "invalid", state: this.getState() };
      if (this.guessedLetters.has(letter)) return { outcome: "repeat", letter, state: this.getState() };

      this.guessedLetters.add(letter);
      if (this.currentWord.word.includes(letter)) {
        if (this.isSolved) {
          this.recordResult(true);
          this.status = "learning";
          return { outcome: "won", letter, state: this.getState() };
        }
        return { outcome: "correct", letter, state: this.getState() };
      }

      this.wrongLetters.push(letter);
      this.remainingLives -= 1;
      if (this.remainingLives <= 0) {
        this.recordResult(false);
        this.status = "lost";
        return { outcome: "lost", letter, state: this.getState() };
      }
      return { outcome: "wrong", letter, state: this.getState() };
    }

    guessWord(input) {
      if (this.status !== "playing") return { outcome: "locked", state: this.getState() };
      const word = normalizeWord(input);
      if (!word || !WORD_RE.test(word)) {
        return { outcome: "invalid", state: this.getState() };
      }
      if (word === this.currentWord.word) {
        [...word].forEach((letter) => this.guessedLetters.add(letter));
        this.recordResult(true);
        this.status = "learning";
        return { outcome: "won", word, state: this.getState() };
      }
      if (this.wrongWords.includes(word)) {
        return { outcome: "repeat", word, state: this.getState() };
      }
      this.wrongWords.push(word);
      this.remainingLives -= 1;
      if (this.remainingLives <= 0) {
        this.recordResult(false);
        this.status = "lost";
        return { outcome: "lost", word, state: this.getState() };
      }
      return { outcome: "wrong", word, state: this.getState() };
    }

    useFirstLetterHint() {
      if (this.status !== "playing" || this.firstHintUsed) {
        return { outcome: "unavailable", state: this.getState() };
      }
      this.firstHintUsed = true;
      const letter = this.currentWord.word[0];
      const alreadyRevealed = this.guessedLetters.has(letter);
      this.guessedLetters.add(letter);
      if (this.isSolved) {
        this.recordResult(true);
        this.status = "learning";
        return { outcome: "won", letter, viaHint: true, alreadyRevealed, state: this.getState() };
      }
      return { outcome: "hint", letter, alreadyRevealed, state: this.getState() };
    }

    useMeaningHint() {
      if (this.status !== "playing" || this.meaningHintUsed) {
        return { outcome: "unavailable", state: this.getState() };
      }
      this.meaningHintUsed = true;
      return { outcome: "meaning", meaning: this.currentWord.meaning, state: this.getState() };
    }

    recordResult(solved) {
      const exists = this.results.some((result) => result.index === this.currentIndex);
      if (exists) return;
      this.results.push({
        index: this.currentIndex,
        word: this.currentWord,
        solved,
        wrongGuesses: this.wrongLetters.length,
        hintsUsed: Number(this.firstHintUsed) + Number(this.meaningHintUsed)
      });
    }

    showLearningAfterLoss() {
      if (this.status !== "lost") return false;
      this.status = "learning";
      return true;
    }

    nextWord() {
      if (this.status !== "learning" && this.status !== "lost") {
        return { outcome: "locked", state: this.getState() };
      }
      if (this.currentIndex >= this.words.length - 1) {
        this.status = "complete";
        return { outcome: "complete", state: this.getState() };
      }
      this.currentIndex += 1;
      this.resetWord();
      return { outcome: "next", state: this.getState() };
    }

    getMaskedWord() {
      if (!this.currentWord) return [];
      return [...this.currentWord.word].map((letter) => this.guessedLetters.has(letter) ? letter : "_");
    }

    getSummary() {
      const solved = this.results.filter((result) => result.solved);
      const failed = this.results.filter((result) => !result.solved);
      return {
        attempted: this.results.length,
        total: this.words.length,
        solved: solved.length,
        failed: failed.length,
        accuracy: this.results.length ? Math.round((solved.length / this.results.length) * 100) : 0,
        results: this.results.slice(),
        failedWords: failed.map((result) => result.word)
      };
    }

    getState() {
      return {
        status: this.status,
        mode: this.mode,
        listId: this.listId,
        listName: this.listName,
        currentIndex: this.currentIndex,
        totalWords: this.words.length,
        currentWord: this.currentWord,
        maskedWord: this.getMaskedWord(),
        guessedLetters: [...this.guessedLetters],
        wrongLetters: this.wrongLetters.slice(),
        wrongWords: this.wrongWords.slice(),
        remainingLives: this.remainingLives,
        maxLives: this.maxLives,
        firstHintUsed: this.firstHintUsed,
        meaningHintUsed: this.meaningHintUsed,
        summary: this.getSummary()
      };
    }
  }

  return {
    Game,
    DEFAULT_LIVES,
    DEFAULT_ROUND_SIZE,
    normalizeWord,
    parseCustomWords,
    shuffle
  };
});
