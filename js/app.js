(function () {
  "use strict";

  const wordLists = window.HANGMAN_WORD_LISTS;
  const { Game, parseCustomWords, DEFAULT_ROUND_SIZE } = window.HangmanEngine;
  const wordMemory = window.HangmanWordMemory;
  const game = new Game({ maxLives: 6, roundSize: DEFAULT_ROUND_SIZE });

  const views = [...document.querySelectorAll(".view")];
  const wordListGrid = document.getElementById("word-list-grid");
  const beginSelectedButton = document.getElementById("begin-selected");
  const selectedListLabel = document.getElementById("selected-list-label");
  const customInput = document.getElementById("custom-words");
  const customCount = document.getElementById("custom-count");
  const customMessage = document.getElementById("custom-message");
  const beginCustomButton = document.getElementById("begin-custom");
  const memoryStatus = document.getElementById("memory-status");
  const restoreCustomButton = document.getElementById("restore-custom");
  const forgetCustomButton = document.getElementById("forget-custom");
  const modal = document.getElementById("word-modal");
  const modalPanel = modal.querySelector(".word-modal");
  const modalActions = document.getElementById("modal-actions");
  const savedListModal = document.getElementById("saved-list-modal");
  const savedListPanel = savedListModal.querySelector(".saved-list-modal");
  const audioToggle = document.getElementById("sound-toggle");
  const audioIcon = document.getElementById("sound-icon");

  const HANGMAN_SVG = `
    <svg class="hangman-svg" viewBox="0 0 180 220" aria-hidden="true">
      <g class="gallows" fill="none" stroke="#111111" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
        <line x1="24" y1="208" x2="156" y2="208"/>
        <line x1="48" y1="208" x2="48" y2="20"/>
        <line x1="48" y1="20" x2="122" y2="20"/>
        <line x1="48" y1="52" x2="80" y2="20"/>
        <line x1="122" y1="20" x2="122" y2="46"/>
      </g>
      <g class="hangman-figure" fill="none" stroke="#111111" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
        <circle class="part" cx="122" cy="64" r="16"/>
        <line class="part" x1="122" y1="80" x2="122" y2="136"/>
        <line class="part" x1="122" y1="96" x2="98" y2="120"/>
        <line class="part" x1="122" y1="96" x2="146" y2="120"/>
        <line class="part" x1="122" y1="136" x2="102" y2="174"/>
        <line class="part" x1="122" y1="136" x2="142" y2="174"/>
      </g>
    </svg>
  `;

  let audioCtx = null;
  let isMuted = false;

  function getAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function beep(freq, duration, gain, type, slide) {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const start = ctx.currentTime;
    osc.type = type || "square";
    osc.frequency.setValueAtTime(freq, start);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), start + duration);
    amp.gain.setValueAtTime(gain, start);
    amp.gain.exponentialRampToValueAtTime(0.001, start + duration);
    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration);
  }

  function playTone(name) {
    if (name === "click") {
      beep(880, 0.045, 0.035);
      return;
    }
    if (name === "correct") {
      beep(523, 0.08, 0.05);
      window.setTimeout(() => beep(784, 0.1, 0.05), 70);
      return;
    }
    if (name === "wrong") {
      beep(180, 0.16, 0.05, "sawtooth", -80);
      return;
    }
    if (name === "victory") {
      [523, 659, 784, 1047].forEach((freq, index) => {
        window.setTimeout(() => beep(freq, 0.12, 0.05), index * 90);
      });
      return;
    }
    if (name === "failure") {
      [392, 311, 247].forEach((freq, index) => {
        window.setTimeout(() => beep(freq, 0.18, 0.055, "triangle"), index * 140);
      });
    }
  }
  let selectedList = null;
  let lastConfig = null;
  let currentView = "home";
  let roundSerial = 0;
  let hangmanWrongCount = -1;
  let lossModalTimer = 0;
  let slotWordKey = null;
  let lastFocusedBeforeModal = null;
  let lastFocusedBeforeSavedList = null;
  let savedCustomEntry = null;
  let memorySaveTimer = 0;
  let memoryWriteQueue = Promise.resolve();

  function playSound(name) {
    if (isMuted) return;
    playTone(name);
  }

  function showView(name) {
    currentView = name;
    views.forEach((view) => {
      const active = view.dataset.view === name;
      view.hidden = !active;
      view.classList.toggle("is-active", active);
    });
    window.scrollTo(0, 0);
    const heading = document.querySelector(`[data-view="${name}"] h1, [data-view="${name}"] h2`);
    if (heading) heading.setAttribute("tabindex", "-1");
  }

  function openModal() {
    lastFocusedBeforeModal = document.activeElement;
    modal.hidden = false;
    const primary = modalActions.querySelector("button");
    if (primary) primary.focus();
  }

  function closeModal() {
    stopWordAudio();
    modal.hidden = true;
    modalPanel.classList.remove("is-loss", "is-loss-preview");
    if (lastFocusedBeforeModal && document.contains(lastFocusedBeforeModal)) {
      lastFocusedBeforeModal.focus();
    }
    lastFocusedBeforeModal = null;
  }

  function trapPanelFocus(panel, event) {
    const focusable = [...panel.querySelectorAll("button:not(:disabled)")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (!panel.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  }

  function setMemoryStatus(message, success) {
    memoryStatus.textContent = message;
    memoryStatus.classList.toggle("is-success", Boolean(success));
  }

  function updateMemoryActions() {
    const hasSavedEntry = Boolean(savedCustomEntry && savedCustomEntry.text);
    forgetCustomButton.hidden = !hasSavedEntry;
    restoreCustomButton.hidden = !hasSavedEntry || Boolean(customInput.value.trim());
  }

  function formatSavedTime(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function renderSavedListPrompt() {
    if (!savedCustomEntry) return;
    const parsed = parseCustomWords(savedCustomEntry.text, wordLists);
    const sample = parsed.valid
      .slice(0, 5)
      .map((entry) => entry.word.toUpperCase())
      .join(" · ");
    const extra = parsed.valid.length > 5 ? " …" : "";
    const savedTime = formatSavedTime(savedCustomEntry.updatedAt);
    document.getElementById("saved-list-summary").textContent =
      `已保存 ${savedCustomEntry.validCount} 个有效单词${savedTime ? ` · ${savedTime}` : ""}`;
    document.getElementById("saved-list-sample").textContent = `${sample}${extra}`;
  }

  function openSavedListModal() {
    if (!savedCustomEntry) return;
    renderSavedListPrompt();
    lastFocusedBeforeSavedList = document.activeElement;
    savedListModal.hidden = false;
    document.getElementById("resume-saved-list").focus();
  }

  function closeSavedListModal() {
    savedListModal.hidden = true;
    if (lastFocusedBeforeSavedList && document.contains(lastFocusedBeforeSavedList)) {
      lastFocusedBeforeSavedList.focus();
    }
    lastFocusedBeforeSavedList = null;
  }

  function runMemoryWrite(task) {
    memoryWriteQueue = memoryWriteQueue.catch(() => {}).then(task);
    return memoryWriteQueue;
  }

  function saveCurrentCustomWords(parsedInput) {
    window.clearTimeout(memorySaveTimer);
    memorySaveTimer = 0;
    const text = customInput.value;
    const parsed = parsedInput || parseCustomWords(text, wordLists);
    if (!text.trim() || parsed.valid.length < 1) return Promise.resolve(false);

    setMemoryStatus("正在保存这份词库…", false);
    return runMemoryWrite(() => wordMemory.save(text, parsed.valid.length)).then((saveResult) => {
      if (customInput.value !== text) return saveResult.status === "ok";
      if (saveResult.status === "ok") {
        savedCustomEntry = saveResult.entry;
        setMemoryStatus("已自动保存 · 下次打开可以继续", true);
      } else {
        setMemoryStatus(saveResult.reason || "词库未能保存，请稍后重试", false);
      }
      updateMemoryActions();
      return saveResult.status === "ok";
    });
  }

  function removeSavedCustomWords(options) {
    const config = options || {};
    window.clearTimeout(memorySaveTimer);
    memorySaveTimer = 0;
    setMemoryStatus("正在删除保存记录…", false);
    return runMemoryWrite(() => wordMemory.remove()).then((removeResult) => {
      if (removeResult.status === "ok") {
        savedCustomEntry = null;
        setMemoryStatus(config.message || "已删除保存记录，当前输入仍保留", false);
        if (config.closePrompt) closeSavedListModal();
      } else {
        setMemoryStatus(removeResult.reason || "删除保存记录失败，请稍后重试", false);
      }
      updateMemoryActions();
      return removeResult.status === "ok";
    });
  }

  function restoreSavedCustomWords() {
    if (!savedCustomEntry) return;
    customInput.value = savedCustomEntry.text;
    parseCustomInput();
    setMemoryStatus(`已恢复上次保存的 ${savedCustomEntry.validCount} 个单词`, true);
    updateMemoryActions();
    closeSavedListModal();
    openCustomList();
  }

  function scheduleCustomWordSave(parsed) {
    window.clearTimeout(memorySaveTimer);
    memorySaveTimer = 0;
    updateMemoryActions();
    if (!customInput.value.trim()) {
      if (savedCustomEntry) {
        setMemoryStatus("输入已清空，将删除保存记录…", false);
        memorySaveTimer = window.setTimeout(() => removeSavedCustomWords({ message: "保存记录已删除" }), 500);
      } else {
        setMemoryStatus("输入后会自动保存，下次打开可继续", false);
      }
      return;
    }
    if (parsed.valid.length < 1) {
      setMemoryStatus("识别到有效单词后会自动保存", false);
      return;
    }
    setMemoryStatus("内容有变化，正在等待自动保存…", false);
    memorySaveTimer = window.setTimeout(() => saveCurrentCustomWords(parsed), 500);
  }

  function flushCustomWordSave() {
    if (!memorySaveTimer) return;
    window.clearTimeout(memorySaveTimer);
    memorySaveTimer = 0;
    const parsed = parseCustomInput();
    if (!customInput.value.trim()) {
      if (savedCustomEntry) removeSavedCustomWords({ message: "保存记录已删除" });
      return;
    }
    if (parsed.valid.length) saveCurrentCustomWords(parsed);
  }

  async function initializeWordMemory() {
    if (!wordMemory) {
      setMemoryStatus("当前版本暂不能保存词库", false);
      return;
    }
    const loadResult = await wordMemory.load();
    if (loadResult.status === "ok") {
      savedCustomEntry = loadResult.entry;
      setMemoryStatus(`有上次保存的 ${savedCustomEntry.validCount} 个单词`, true);
      updateMemoryActions();
      if (currentView === "home" && !customInput.value.trim()) openSavedListModal();
      return;
    }
    if (loadResult.status === "empty") {
      setMemoryStatus("输入后会自动保存，下次打开可继续", false);
    } else {
      setMemoryStatus(loadResult.reason || "暂时无法读取保存的词库", false);
    }
    updateMemoryActions();
  }

  function goHome() {
    window.clearTimeout(lossModalTimer);
    flushCustomWordSave();
    closeModal();
    closeSavedListModal();
    showView("home");
  }

  function fillHangmanScene(holder, stage) {
    if (!holder.querySelector(".hangman-svg")) holder.innerHTML = HANGMAN_SVG;
    holder.dataset.stage = String(stage);
  }

  function renderHomeHangman() {
    fillHangmanScene(document.getElementById("home-hangman"), 6);
  }

  function renderWordLists() {
    wordListGrid.innerHTML = "";
    const customCard = document.createElement("button");
    customCard.className = "word-list-card is-custom accent-ink";
    customCard.type = "button";
    customCard.dataset.listId = "custom";
    customCard.setAttribute("role", "option");
    customCard.setAttribute("aria-selected", "false");
    customCard.innerHTML = `
      <span class="card-symbol" aria-hidden="true">C</span>
      <span class="card-count">自定</span>
      <h3>自定义词库</h3>
      <span class="card-en">CUSTOM</span>
      <p>自己输入或粘贴单词，输几个就玩几个；适合课堂复习。</p>
    `;
    customCard.addEventListener("click", openCustomList);
    wordListGrid.appendChild(customCard);

    wordLists.forEach((list) => {
      const symbol = (list.name || "?").trim().charAt(0).toUpperCase() || "?";
      const card = document.createElement("button");
      card.className = `word-list-card accent-${list.accent}`;
      card.type = "button";
      card.dataset.listId = list.id;
      card.setAttribute("role", "option");
      card.setAttribute("aria-selected", "false");
      card.innerHTML = `
        <span class="card-symbol" aria-hidden="true">${symbol}</span>
        <span class="card-count">${list.words.length} 词</span>
        <h3>${list.nameZh}</h3>
        <span class="card-en">${list.name.toUpperCase()}</span>
        <p>${list.description}</p>
      `;
      card.addEventListener("click", () => selectWordList(list));
      wordListGrid.appendChild(card);
    });
  }

  function openCustomList() {
    selectedList = null;
    beginSelectedButton.disabled = true;
    [...wordListGrid.children].forEach((card) => {
      const selected = card.dataset.listId === "custom";
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-selected", String(selected));
    });
    selectedListLabel.textContent = "已选择：自定义词库 · Custom";
    playSound("click");
    showView("custom");
    if (savedCustomEntry && !customInput.value.trim()) {
      setMemoryStatus(`有上次保存的 ${savedCustomEntry.validCount} 个单词，可选择恢复`, true);
    }
    updateMemoryActions();
    window.setTimeout(() => customInput.focus(), 50);
  }

  function selectWordList(list) {
    selectedList = list;
    [...wordListGrid.children].forEach((card) => {
      const selected = card.dataset.listId === list.id;
      card.classList.toggle("is-selected", selected);
      card.setAttribute("aria-selected", String(selected));
    });
    selectedListLabel.textContent = `已选择：${list.nameZh} · ${list.name}`;
    beginSelectedButton.disabled = false;
    playSound("click");
  }

  function startRound(words, config) {
    roundSerial += 1;
    lastConfig = {
      sourceWords: words.map((entry) => ({ ...entry })),
      mode: config.mode,
      listId: config.listId,
      listName: config.listName,
      roundSize: config.roundSize || DEFAULT_ROUND_SIZE,
      allowSpeak: config.mode === "system" || Boolean(config.allowSpeak)
    };
    game.start(lastConfig.sourceWords, lastConfig);
    closeModal();
    document.getElementById("word-guess-input").value = "";
    renderGame("猜字母，或输入完整单词核对", "");
    showView("game");
  }

  function renderHangman(state) {
    const wrongCount = state.maxLives - state.remainingLives;
    if (wrongCount === hangmanWrongCount) return;
    hangmanWrongCount = wrongCount;
    const holder = document.getElementById("life-hangman");
    fillHangmanScene(holder, wrongCount);
    holder.setAttribute("aria-label", wrongCount >= state.maxLives
      ? "火柴人已经画完"
      : `还可以错 ${state.remainingLives} 次`);
  }

  function renderWordSlots(state) {
    const slots = document.getElementById("word-slots");
    const wordKey = `${roundSerial}:${state.currentIndex}:${state.currentWord.word}`;
    if (slotWordKey !== wordKey) {
      slotWordKey = wordKey;
      slots.innerHTML = "";
      state.maskedWord.forEach((letter) => {
        const slot = document.createElement("span");
        slot.className = "word-slot";
        if (letter === "_") {
          slot.setAttribute("aria-label", "未揭示字母");
        } else {
          slot.textContent = letter;
          slot.classList.add("is-revealed");
          slot.setAttribute("aria-label", letter.toUpperCase());
        }
        slots.appendChild(slot);
      });
    }
    state.maskedWord.forEach((letter, index) => {
      const slot = slots.children[index];
      if (!slot || letter === "_" || slot.textContent === letter) return;
      slot.textContent = letter;
      slot.classList.add("is-revealed");
      slot.setAttribute("aria-label", letter.toUpperCase());
    });
    slots.setAttribute("aria-label", state.maskedWord.map((letter) => letter.toUpperCase()).join(" "));
  }

  function renderKeyboard(state) {
    const keyboard = document.getElementById("keyboard");
    keyboard.innerHTML = "";
    "abcdefghijklmnopqrstuvwxyz".split("").forEach((letter) => {
      const key = document.createElement("button");
      const guessed = state.guessedLetters.includes(letter);
      const wrong = state.wrongLetters.includes(letter);
      key.type = "button";
      key.className = "letter-key";
      key.textContent = letter.toUpperCase();
      key.dataset.letter = letter;
      key.disabled = guessed || state.status !== "playing";
      if (guessed && !wrong) key.classList.add("is-correct");
      if (wrong) key.classList.add("is-wrong");
      key.setAttribute("aria-label", wrong ? `${letter.toUpperCase()}，猜错` : guessed ? `${letter.toUpperCase()}，猜对` : `猜字母 ${letter.toUpperCase()}`);
      key.addEventListener("click", () => handleGuess(letter));
      keyboard.appendChild(key);
    });
  }

  function renderGame(feedback, feedbackType) {
    const state = game.getState();
    document.getElementById("game-progress").textContent = `${state.currentIndex + 1} / ${state.totalWords}`;
    document.getElementById("lives-count").textContent = state.remainingLives;
    document.getElementById("wrong-letters").textContent = state.wrongLetters.length
      ? `猜错的字母：${state.wrongLetters.map((letter) => letter.toUpperCase()).join(" · ")}`
      : "猜错的字母：暂无";
    const wrongWordsNode = document.getElementById("wrong-words");
    if (state.wrongWords.length) {
      wrongWordsNode.hidden = false;
      wrongWordsNode.textContent = `猜错的单词：${state.wrongWords.map((word) => word.toUpperCase()).join(" · ")}`;
    } else {
      wrongWordsNode.hidden = true;
      wrongWordsNode.textContent = "猜错的单词：暂无";
    }

    const feedbackNode = document.getElementById("game-feedback");
    feedbackNode.textContent = feedback || "猜字母，或输入完整单词核对";
    feedbackNode.className = `game-feedback${feedbackType ? ` is-${feedbackType}` : ""}`;

    document.getElementById("hint-first").disabled = state.firstHintUsed || state.status !== "playing";
    document.getElementById("hint-meaning").disabled = state.meaningHintUsed || state.status !== "playing";
    const wordGuessInput = document.getElementById("word-guess-input");
    const wordGuessSubmit = document.getElementById("word-guess-submit");
    wordGuessInput.disabled = state.status !== "playing";
    wordGuessSubmit.disabled = state.status !== "playing";
    if (state.status !== "playing") wordGuessInput.blur();
    const meaningPanel = document.getElementById("meaning-hint");
    meaningPanel.hidden = !state.meaningHintUsed;
    meaningPanel.querySelector("span").textContent = "提示";
    document.getElementById("meaning-hint-text").textContent = state.meaningHintUsed ? state.currentWord.meaning : "";

    const gameCategory = document.getElementById("game-category");
    const customWord = isCustomListWord(state.currentWord);
    gameCategory.hidden = customWord;
    gameCategory.textContent = customWord ? "" : `CATEGORY · ${state.currentWord.category.toUpperCase()}`;

    renderHangman(state);
    renderWordSlots(state);
    renderKeyboard(state);
  }

  function handleGuess(letter) {
    const event = game.guess(letter);
    if (event.outcome === "correct") {
      playSound("correct");
      renderGame(`答对了！单词里有 ${letter.toUpperCase()}`, "correct");
    } else if (event.outcome === "wrong") {
      playSound("wrong");
      renderGame(`没有 ${letter.toUpperCase()}，又多画了一笔`, "wrong");
    } else if (event.outcome === "repeat") {
      playSound("click");
      renderGame(`${letter.toUpperCase()} 已经猜过啦`, "repeat");
    } else if (event.outcome === "won") {
      playSound("victory");
      renderGame("YOU GOT IT!", "correct");
      showStudyModal(false);
    } else if (event.outcome === "lost") {
      playSound("failure");
      renderGame("小人画完了", "wrong");
      const serial = roundSerial;
      window.clearTimeout(lossModalTimer);
      lossModalTimer = window.setTimeout(() => {
        if (serial !== roundSerial || game.status !== "lost") return;
        showLossModal();
      }, 400);
    }
  }

  function handleWordGuess(rawValue) {
    const event = game.guessWord(rawValue);
    const input = document.getElementById("word-guess-input");
    if (event.outcome === "invalid") {
      playSound("click");
      renderGame("请输入纯英文字母的完整单词", "repeat");
      input.focus();
      return;
    }
    input.value = "";
    if (event.outcome === "repeat") {
      playSound("click");
      renderGame(`${event.word.toUpperCase()} 已经核对过，不是这个词`, "repeat");
      input.focus();
    } else if (event.outcome === "wrong") {
      playSound("wrong");
      renderGame(`${event.word.toUpperCase()} 不对，又多画了一笔`, "wrong");
      input.focus();
    } else if (event.outcome === "won") {
      playSound("victory");
      renderGame("YOU GOT IT!", "correct");
      showStudyModal(false);
    } else if (event.outcome === "lost") {
      playSound("failure");
      renderGame("小人画完了", "wrong");
      const serial = roundSerial;
      window.clearTimeout(lossModalTimer);
      lossModalTimer = window.setTimeout(() => {
        if (serial !== roundSerial || game.status !== "lost") return;
        showLossModal();
      }, 400);
    }
  }

  const defineCache = new Map();

  function isMissingMeaning(word) {
    const meaning = String((word && word.meaning) || "");
    return !meaning || /未提供中文释义/.test(meaning);
  }

  function isMissingPronunciation(word) {
    const pronunciation = String((word && word.pronunciation) || "");
    return !pronunciation || /暂无音标/.test(pronunciation);
  }

  function lookupCustomDefinition(word) {
    const key = String(word || "").toLowerCase();
    if (defineCache.has(key)) return Promise.resolve(defineCache.get(key));
    return fetch("./api/define?word=" + encodeURIComponent(key))
      .then((response) => {
        if (!response.ok) throw new Error("define");
        return response.json();
      })
      .then((data) => {
        const info = {
          meaning: String((data && data.meaning) || "").trim(),
          pronunciation: String((data && data.pronunciation) || "").trim()
        };
        defineCache.set(key, info);
        return info;
      });
  }

  function isCustomListWord(word) {
    return Boolean(lastConfig && lastConfig.mode === "custom")
      || Boolean(word && String(word.category).toLowerCase() === "custom");
  }

  function applyDefinition(word, info, revealMeaning) {
    if (!word || !info) return;
    if (revealMeaning && info.meaning && isMissingMeaning(word)) word.meaning = info.meaning;
    if (info.pronunciation && isMissingPronunciation(word)) word.pronunciation = info.pronunciation;
  }

  function fillStudyCard() {
    const word = game.currentWord;
    const custom = isCustomListWord(word);
    const meaningNode = document.getElementById("modal-meaning");
    const meaningLine = document.getElementById("modal-meaning-line");
    const categoryNode = document.getElementById("modal-category");
    const exampleBlock = document.getElementById("modal-example-block");
    const studyMeta = document.getElementById("modal-study-meta");
    const speakButton = document.getElementById("speak-word");

    document.getElementById("modal-title").textContent = word.word;
    document.getElementById("modal-pronunciation").textContent = word.pronunciation;
    document.getElementById("modal-example").textContent = word.example;
    categoryNode.textContent = word.category.toUpperCase();

    const allowed = Boolean(lastConfig && lastConfig.allowSpeak);
    speakButton.hidden = !allowed;
    speakButton.disabled = !allowed;
    speakButton.title = allowed ? "播放这个单词的英语发音" : "";

    categoryNode.hidden = custom;
    exampleBlock.hidden = custom;
    studyMeta.hidden = custom;

    const revealMeaning = !custom || Boolean(game.meaningHintUsed);
    if (revealMeaning && !isMissingMeaning(word)) {
      meaningNode.hidden = false;
      meaningNode.textContent = word.meaning;
    } else {
      meaningNode.hidden = true;
      meaningNode.textContent = "";
    }
    meaningLine.hidden = meaningNode.hidden && speakButton.hidden;

    const token = word.word;
    const needMeaning = revealMeaning && isMissingMeaning(word);
    const needPron = isMissingPronunciation(word);
    if (!needMeaning && !needPron) return;

    if (needMeaning) {
      meaningNode.hidden = false;
      meaningNode.textContent = "正在查询中文释义…";
      meaningLine.hidden = false;
    }

    lookupCustomDefinition(token).then((info) => {
      if (!game.currentWord || game.currentWord.word !== token) return;
      applyDefinition(word, info, needMeaning);
      if (needMeaning) {
        meaningNode.hidden = false;
        meaningNode.textContent = info.meaning || "暂无中文释义";
        meaningLine.hidden = meaningNode.hidden && speakButton.hidden;
      }
      if (info.pronunciation) {
        document.getElementById("modal-pronunciation").textContent = word.pronunciation;
      }
    }).catch(() => {
      if (!game.currentWord || game.currentWord.word !== token) return;
      if (needMeaning) {
        meaningNode.hidden = false;
        meaningNode.textContent = "暂无中文释义";
      }
    });
  }

  function createModalButton(label, className, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `btn ${className}`;
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }

  function showStudyModal(fromLoss) {
    fillStudyCard();
    modalPanel.classList.toggle("is-loss", fromLoss);
    modalPanel.classList.remove("is-loss-preview");
    document.getElementById("modal-kicker").textContent = fromLoss ? "LEARN & TRY AGAIN" : "YOU GOT IT!";
    modalActions.innerHTML = "";
    modalActions.appendChild(createModalButton(
      game.currentIndex === game.words.length - 1 ? "查看结果" : "下一个单词",
      "btn-primary",
      advanceFromWord
    ));
    modalActions.appendChild(createModalButton("返回首页", "btn-secondary", goHome));
    openModal();
  }

  function showLossModal() {
    fillStudyCard();
    modalPanel.classList.add("is-loss", "is-loss-preview");
    document.getElementById("modal-kicker").textContent = "GAME OVER · THE WORD WAS";
    modalActions.innerHTML = "";
    modalActions.appendChild(createModalButton("看看这个单词", "btn-primary", () => {
      playSound("click");
      game.showLearningAfterLoss();
      renderGame("把这个单词记下来，下次一定能猜中", "");
      showStudyModal(true);
    }));
    modalActions.appendChild(createModalButton(
      game.currentIndex === game.words.length - 1 ? "查看结果" : "下一题",
      "btn-secondary",
      advanceFromWord
    ));
    openModal();
  }

  function advanceFromWord() {
    playSound("click");
    const event = game.nextWord();
    closeModal();
    if (event.outcome === "complete") {
      showResults();
    } else if (event.outcome === "next") {
      renderGame("新单词来了，猜字母或输入完整单词", "");
      document.getElementById("word-guess-input").value = "";
    }
  }

  function showResults() {
    const summary = game.getSummary();
    document.getElementById("result-solved").textContent = `${summary.solved} / ${summary.total}`;
    document.getElementById("result-accuracy").textContent = `${summary.accuracy}%`;

    let streak = 0;
    let longestStreak = 0;
    summary.results.forEach((result) => {
      streak = result.solved ? streak + 1 : 0;
      longestStreak = Math.max(longestStreak, streak);
    });
    document.getElementById("result-streak").textContent = String(longestStreak);

    document.getElementById("result-copy").textContent = summary.failed === 0
      ? "全对！一个小人都没画完。"
      : summary.solved >= Math.ceil(summary.total / 2)
        ? "很接近满分了，错词值得再猜一次。"
        : "先认识错词，再来一局会更轻松。";

    const list = document.getElementById("result-word-list");
    list.innerHTML = "";
    summary.results.forEach((result) => {
      const item = document.createElement("li");
      const statusClass = result.solved ? "" : " failed";
      const icon = result.solved ? "./assets/icons/check.svg" : "./assets/icons/close.svg";
      item.innerHTML = `
        <span class="result-word-status${statusClass}"><img src="${icon}" alt="">${result.word.word}</span>
        <span>${result.word.meaning}</span>
      `;
      list.appendChild(item);
    });

    const reviewButton = document.getElementById("review-wrong");
    reviewButton.disabled = summary.failedWords.length === 0;
    reviewButton.textContent = summary.failedWords.length ? `复习错词（${summary.failedWords.length}）` : "没有错词";
    showView("result");
  }

  function parseCustomInput() {
    const parsed = parseCustomWords(customInput.value, wordLists);
    customCount.textContent = `${parsed.valid.length} 个有效单词`;
    beginCustomButton.disabled = parsed.valid.length < 1;
    if (parsed.rejected.length) {
      customMessage.textContent = `已忽略无法识别的行：${parsed.rejected.slice(0, 3).join("、")}${parsed.rejected.length > 3 ? "…" : ""}`;
    } else {
      customMessage.textContent = "";
    }
    return parsed;
  }

  function getEnglishVoice() {
    if (!("speechSynthesis" in window)) return null;
    const voices = (window.speechSynthesis.getVoices() || []).filter((voice) => {
      if (/^zh/i.test(voice.lang) || /chinese|中文|普通话|婷婷|晓/i.test(voice.name)) return false;
      return /^en[-_]/i.test(voice.lang) || /english/i.test(voice.name);
    });
    const score = (voice) => {
      const name = voice.name || "";
      if (/google us english/i.test(name)) return 0;
      if (/microsoft (aria|jenny|guy)/i.test(name)) return 1;
      if (/samantha|alex|daniel|karen|moira/i.test(name)) return 2;
      if (/google uk english/i.test(name)) return 3;
      if (/en[-_]US/i.test(voice.lang)) return 4;
      return 5;
    };
    voices.sort((a, b) => score(a) - score(b));
    return voices[0] || null;
  }

  let wordAudio = null;

  function stopWordAudio() {
    if (wordAudio) {
      wordAudio.pause();
      wordAudio.removeAttribute("src");
      wordAudio.load();
      wordAudio = null;
    }
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (err) {}
    }
  }

  function playDictionaryVoice(word) {
    return new Promise((resolve, reject) => {
      stopWordAudio();
      const audio = new Audio("https://dict.youdao.com/dictvoice?type=2&audio=" + encodeURIComponent(word));
      wordAudio = audio;
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        if (wordAudio === audio) wordAudio = null;
        if (error) reject(error);
        else resolve();
      };
      audio.addEventListener("ended", () => finish());
      audio.addEventListener("error", () => finish(new Error("dictionary-audio")));
      const playAttempt = audio.play();
      if (playAttempt && typeof playAttempt.then === "function") {
        playAttempt.catch(() => finish(new Error("dictionary-play")));
      }
    });
  }

  function speakEnglish(text, rate) {
    if (isMuted || !text) return;
    if (!("speechSynthesis" in window)) return;
    const utterance = new SpeechSynthesisUtterance(String(text));
    utterance.lang = "en-US";
    utterance.rate = rate || 0.88;
    const voice = getEnglishVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || "en-US";
    }
    try {
      window.speechSynthesis.cancel();
      window.setTimeout(() => {
        try { window.speechSynthesis.speak(utterance); } catch (err) {}
      }, 40);
    } catch (err) {}
  }

  function speakCurrentWord() {
    if (!lastConfig || !lastConfig.allowSpeak || !game.currentWord || isMuted) return;
    const word = game.currentWord.word;
    playDictionaryVoice(word).catch(() => speakEnglish(word, 0.82));
  }

  function primeSpeech() {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.getVoices();
  }

  document.getElementById("start-system").addEventListener("click", () => {
    primeSpeech();
    playSound("click");
    showView("lists");
  });

  document.getElementById("custom-back").addEventListener("click", () => {
    flushCustomWordSave();
    playSound("click");
    showView("lists");
  });

  document.getElementById("brand-home").addEventListener("click", () => {
    playSound("click");
    goHome();
  });

  document.querySelectorAll("[data-go-home]").forEach((button) => {
    button.addEventListener("click", () => {
      playSound("click");
      goHome();
    });
  });

  beginSelectedButton.addEventListener("click", () => {
    if (!selectedList) return;
    playSound("click");
    startRound(selectedList.words, {
      mode: "system",
      listId: selectedList.id,
      listName: selectedList.nameZh,
      roundSize: DEFAULT_ROUND_SIZE
    });
  });

  customInput.addEventListener("input", () => {
    const parsed = parseCustomInput();
    scheduleCustomWordSave(parsed);
  });
  beginCustomButton.addEventListener("click", () => {
    const parsed = parseCustomInput();
    if (parsed.valid.length < 1) return;
    saveCurrentCustomWords(parsed);
    playSound("click");
    startRound(parsed.valid, {
      mode: "custom",
      listId: "custom",
      listName: "自定义词库",
      roundSize: parsed.valid.length
    });
  });

  restoreCustomButton.addEventListener("click", restoreSavedCustomWords);
  forgetCustomButton.addEventListener("click", () => removeSavedCustomWords());
  document.getElementById("resume-saved-list").addEventListener("click", restoreSavedCustomWords);
  document.getElementById("dismiss-saved-list").addEventListener("click", () => {
    playSound("click");
    closeSavedListModal();
  });
  document.getElementById("delete-saved-list").addEventListener("click", () => {
    playSound("click");
    removeSavedCustomWords({ closePrompt: true, message: "已删除上次保存的词库" });
  });

  document.getElementById("leave-game").addEventListener("click", () => {
    playSound("click");
    goHome();
  });

  document.getElementById("word-guess-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (game.status !== "playing") return;
    handleWordGuess(document.getElementById("word-guess-input").value);
  });

  document.getElementById("hint-first").addEventListener("click", () => {
    const event = game.useFirstLetterHint();
    if (event.outcome === "hint") {
      playSound("correct");
      renderGame(event.alreadyRevealed ? "首字母已经出现过啦" : `首字母是 ${event.letter.toUpperCase()}`, "correct");
    } else if (event.outcome === "won") {
      playSound("victory");
      renderGame("首字母帮你完成了这个词！", "correct");
      showStudyModal(false);
    }
  });

  document.getElementById("hint-meaning").addEventListener("click", () => {
    const event = game.useMeaningHint();
    if (event.outcome !== "meaning") return;
    playSound("click");
    const word = game.currentWord;
    if (!isMissingMeaning(word)) {
      renderGame("中文释义已经出现", "");
      return;
    }
    document.getElementById("meaning-hint").hidden = false;
    document.getElementById("meaning-hint-text").textContent = "正在查询中文释义…";
    lookupCustomDefinition(word.word).then((info) => {
      if (!game.currentWord || game.currentWord.word !== word.word) return;
      applyDefinition(word, info, true);
      renderGame("中文释义已经出现", "");
    }).catch(() => {
      if (!game.currentWord || game.currentWord.word !== word.word) return;
      renderGame("中文释义已经出现", "");
    });
  });

  document.getElementById("play-again").addEventListener("click", () => {
    if (!lastConfig) return;
    playSound("click");
    startRound(lastConfig.sourceWords, lastConfig);
  });

  document.getElementById("review-wrong").addEventListener("click", () => {
    const failedWords = game.getSummary().failedWords;
    if (!failedWords.length) return;
    playSound("click");
    startRound(failedWords, {
      mode: "review",
      listId: "review",
      listName: "错词复习",
      roundSize: failedWords.length,
      allowSpeak: Boolean(lastConfig && lastConfig.allowSpeak)
    });
  });

  audioToggle.addEventListener("click", () => {
    isMuted = !isMuted;
    audioToggle.setAttribute("aria-pressed", String(isMuted));
    audioToggle.setAttribute("aria-label", isMuted ? "打开音效" : "关闭音效");
    audioIcon.src = isMuted ? "./assets/icons/volume-x.svg" : "./assets/icons/volume-3.svg";
    if (isMuted) stopWordAudio();
    else playSound("click");
  });

  document.getElementById("speak-word").addEventListener("click", speakCurrentWord);

  document.addEventListener("keydown", (event) => {
    if (!savedListModal.hidden) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeSavedListModal();
      }
      if (event.key === "Tab") trapPanelFocus(savedListPanel, event);
      return;
    }
    if (!modal.hidden) {
      if (event.key === "Escape") event.preventDefault();
      if (event.key === "Tab") trapPanelFocus(modalPanel, event);
      return;
    }
    if (currentView !== "game" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, textarea")) return;
    if (/^[a-z]$/i.test(event.key)) handleGuess(event.key.toLowerCase());
  });

  if ("speechSynthesis" in window) {
    window.speechSynthesis.addEventListener("voiceschanged", () => {
      if (!modal.hidden) fillStudyCard();
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushCustomWordSave();
  });

  renderWordLists();
  renderHomeHangman();
  parseCustomInput();
  showView("home");
  initializeWordMemory();
})();
