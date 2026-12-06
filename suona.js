"use strict";

const $ = selector => document.querySelector(selector);
const instrument = $("#instrument");
const blow = $("#blow");
const audioStart = $("#audio-start");
const status = $("#audio-status");
const intervals = [0, 2, 4, 5, 7, 9, 11, 12];
const degrees = ["1", "2", "3", "4", "5", "6", "7", "1̇"];
const noteNames = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const midiName = midi => noteNames[midi % 12] + (Math.floor(midi / 12) - 1);

const tones = {
  bright: { name: "亮音唢呐", hint: "明亮利落，适合吹旋律", harmonics: [1,.62,.60,.44,.34,.28,.18,.15], formant: 1460, body: 7, cutoff: 4350, wind: .06 },
  soft: { name: "厚音唢呐", hint: "尾音沉稳，声音柔和一些", harmonics: [1,.56,.46,.22,.16,.08,.05], formant: 1110, body: 5, cutoff: 2700, wind: .04 },
  festive: { name: "响音唢呐", hint: "穿透感更强，音头清楚", harmonics: [1,.77,.69,.58,.44,.43,.32,.26,.18,.15,.12], formant: 1950, body: 11, cutoff: 6100, wind: .09 }
};
const songs = [
  { id: "twinkle", title: "小星星", hint: "入门段 · 14 个音", bpm: 96, notes: "1 1 5 5 6 6 5:2 4 4 3 3 2 2 1:2" },
  { id: "ode", title: "欢乐颂", hint: "主旋律前八小节", bpm: 104, notes: "3 3 4 5 5 4 3 2 1 1 2 3 3:1.5 2:.5 2:2 3 3 4 5 5 4 3 2 1 1 2 3 2:1.5 1:.5 1:2" },
  { id: "welcome", title: "迎宾小练习", hint: "五声音阶 · 练短音和长音", bpm: 91, notes: "1 2:.5 3:.5 5 6 5 3 2:2 3 5:.5 6:.5 8 6 5 3 1:2" }
].map(({ notes, ...song }) => ({
  ...song, steps: notes.split(" ").map(token => {
    const [degree, beats = 1] = token.split(":");
    return { degree: Number(degree) - 1, ms: Number(beats) * 60000 / song.bpm };
  })
}));

const storage = "qinfang-suona-v1";
let saved = {};
try { saved = JSON.parse(localStorage.getItem(storage)) || {}; }
catch { /* Private browser storage is optional. */ }
const inRange = (value, min, max, fallback) => Number.isFinite(value) && value >= min && value <= max ? value : fallback;
const prefs = {
  tone: Object.hasOwn(tones, saved.tone) ? saved.tone : "bright",
  key: [60, 62, 65, 67].includes(saved.key) ? saved.key : 62,
  register: [-12, 0, 12].includes(saved.register) ? saved.register : 0,
  volume: inRange(saved.volume, 0, 100, 70),
  strength: inRange(saved.strength, 25, 100, 62),
  vibrato: saved.vibrato !== false,
  bpm: inRange(saved.bpm, 40, 208, 60),
  meter: [2, 3, 4, 6].includes(saved.meter) ? saved.meter : 4
};
function save() {
  try { localStorage.setItem(storage, JSON.stringify(prefs)); }
  catch { /* The controls still work in this session. */ }
}
const midiFor = degree => prefs.key + prefs.register + intervals[degree];

let audio;
let master;
let noise;
let resume;
const waves = new Map();
function showAudioState() {
  audioStart.hidden = audio?.state === "running";
}

async function enableAudio() {
  try {
    if (!audio) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) throw new Error("Web Audio unavailable");
      try { if (navigator.audioSession) navigator.audioSession.type = "playback"; }
      catch { /* Start with the browser's default audio route. */ }
      audio = new Context({ latencyHint: "interactive" });
      audio.addEventListener("statechange", showAudioState);
      master = audio.createGain();
      master.gain.value = prefs.volume / 100;
      const limiter = audio.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.ratio.value = 5;
      master.connect(limiter).connect(audio.destination);
    }
    if (audio.state !== "running") {
      const attempt = audio.resume();
      resume = attempt;
      try { await attempt; }
      catch (error) {
        if (resume && resume !== attempt) await resume;
        else if (audio.state !== "running") throw error;
      } finally {
        if (resume === attempt) resume = null;
      }
    }
    showAudioState();
    if (audio.state !== "running") return false;
    status.textContent = prefs.volume ? "" : "音量是 0，可以在设置里调高。";
    return true;
  } catch {
    status.textContent = "声音暂未启动，可以点「开启声音」重试。";
    return false;
  }
}

function reedWave(tone) {
  if (!waves.has(tone)) {
    const phase = Float32Array.from([0, ...tones[tone].harmonics.map((_, i) => i % 2 ? .035 : 0)]);
    const harmonic = Float32Array.from([0, ...tones[tone].harmonics]);
    waves.set(tone, audio.createPeriodicWave(phase, harmonic));
  }
  return waves.get(tone);
}

function breathNoise() {
  if (noise) return noise;
  noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
  const channel = noise.getChannelData(0);
  let previous = 0;
  for (let i = 0; i < channel.length; i += 1) {
    const random = Math.random() * 2 - 1;
    channel[i] = (random - previous) * .35;
    previous = random;
  }
  return noise;
}
const hz = midi => 440 * 2 ** ((midi - 69) / 12);

function soundVoice(degree, tone, level = 1) {
  if (audio?.state !== "running") return null;
  const now = audio.currentTime;
  const profile = tones[tone];
  const reed = audio.createOscillator();
  reed.setPeriodicWave(reedWave(tone));
  reed.frequency.value = hz(midiFor(degree));
  const vibrato = audio.createOscillator();
  const depth = audio.createGain();
  vibrato.frequency.value = 5.1;
  depth.gain.value = prefs.vibrato ? 10 : 0;
  vibrato.connect(depth).connect(reed.detune);
  const breath = audio.createBufferSource();
  const air = audio.createGain();
  breath.buffer = breathNoise();
  breath.loop = true;
  air.gain.value = profile.wind;
  breath.connect(air);

  const nasal = audio.createBiquadFilter();
  nasal.type = "peaking";
  nasal.frequency.value = profile.formant;
  nasal.gain.value = profile.body;
  nasal.Q.value = 2.3;
  const brightness = audio.createBiquadFilter();
  brightness.type = "lowpass";
  brightness.frequency.value = profile.cutoff * (.63 + prefs.strength / 215);
  brightness.Q.value = .75;
  const envelope = audio.createGain();
  const amplitude = (.12 + .19 * prefs.strength / 100) * level;
  envelope.gain.setValueAtTime(0, now);
  envelope.gain.linearRampToValueAtTime(amplitude * 1.07, now + .024);
  envelope.gain.setTargetAtTime(amplitude, now + .032, .055);

  reed.connect(nasal);
  air.connect(nasal);
  nasal.connect(brightness).connect(envelope).connect(master);
  const sources = [reed, breath, vibrato];
  sources.forEach(source => source.start(now));
  reed.onended = () => {
    for (const node of [...sources, depth, nasal, brightness, air, envelope]) node.disconnect();
  };
  return { reed, sources, envelope, degree };
}

function stopVoice(voice) {
  if (!voice) return;
  const now = audio.currentTime;
  const gain = voice.envelope.gain;
  if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
  else {
    const value = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(value, now);
  }
  gain.setTargetAtTime(0, now, .014);
  for (const source of voice.sources) source.stop(now + .075);
}

let selected = 0;
let liveVoice;
let pulseVoice;
let pulseTimer;
let generation = 0;
let practice;
let demo;
const contacts = new Map();
const notes = degrees.map((degree, index) => {
  const button = document.createElement("button");
  const number = document.createElement("strong");
  const pitch = document.createElement("small");
  number.textContent = degree;
  button.type = "button";
  button.className = "note";
  button.dataset.degree = index;
  button.append(number, pitch);
  $("#notes").append(button);
  return { button, pitch };
});

function showPlaying() {
  const degree = liveVoice?.degree ?? pulseVoice?.degree ?? demo?.voice?.degree;
  const sounding = degree !== undefined;
  instrument.classList.toggle("is-blowing", sounding);
  blow.classList.toggle("is-playing", sounding);
  $("#playing-note").value = (sounding ? "吹奏 " : "音位 ") + degrees[degree ?? selected] + " · " + midiName(midiFor(degree ?? selected));
  notes.forEach(({ button }, index) => {
    button.setAttribute("aria-pressed", String(index === selected));
    button.classList.toggle("is-playing", index === degree);
  });
}

function showPitches() {
  $("#key-readout").textContent = "1 = " + noteNames[prefs.key % 12];
  notes.forEach(({ button, pitch }, index) => {
    pitch.textContent = midiName(midiFor(index));
    button.setAttribute("aria-label", "音位 " + (index === 7 ? "高音 1" : degrees[index]) + " " + pitch.textContent);
  });
  showPlaying();
}

function advancePractice(degree) {
  if (practice?.song.steps[practice.index]?.degree !== degree) return;
  practice.index += 1;
  showPractice();
}
function selectDegree(degree, count = true) {
  selected = degree;
  showPlaying();
  if (count) advancePractice(degree);
}
function stopPulse() {
  clearTimeout(pulseTimer);
  stopVoice(pulseVoice);
  pulseVoice = null;
}
function pulse(degree) {
  stopPulse();
  pulseVoice = soundVoice(degree, prefs.tone, .78);
  pulseTimer = setTimeout(() => {
    stopPulse();
    showPlaying();
  }, 280);
  showPlaying();
}

function updateLive() {
  const ready = [...contacts.values()].filter(entry => !entry.wait);
  if (audio?.state !== "running" || !ready.length) {
    stopVoice(liveVoice);
    liveVoice = null;
    showPlaying();
    return;
  }
  for (const entry of ready) entry.sounded = true;
  stopPulse();
  if (!liveVoice) liveVoice = soundVoice(selected, prefs.tone);
  if (liveVoice && liveVoice.degree !== selected) {
    liveVoice.degree = selected;
    liveVoice.reed.frequency.setTargetAtTime(hz(midiFor(selected)), audio.currentTime, .012);
  }
  showPlaying();
}

function press(id, degree, wait = false) {
  if (contacts.has(id)) return;
  stopDemo();
  const entry = { wait, degree, sounded: false };
  contacts.set(id, entry);
  if (degree !== null) selectDegree(degree);
  else advancePractice(selected);
  if (wait) return; // Touch activation occurs on release on mobile browsers.
  void enableAudio().then(ready => {
    if (ready && contacts.get(id) === entry) updateLive();
  });
}

function release(id, cancelled = false) {
  const entry = contacts.get(id);
  if (!entry) return;
  contacts.delete(id);
  const firstAttack = !entry.sounded && !cancelled;
  const degree = entry.degree ?? selected;
  updateLive();
  if (!firstAttack) return;
  const ticket = generation;
  void enableAudio().then(ready => {
    if (!ready || generation !== ticket || document.hidden) return;
    for (const other of contacts.values()) other.wait = false;
    if (contacts.size) updateLive();
    else pulse(degree);
  });
}

function tap(degree, practiceNote) {
  stopDemo();
  if (practiceNote) {
    selectDegree(degree);
  }
  const ticket = generation;
  void enableAudio().then(ready => {
    if (ready && ticket === generation && !document.hidden) pulse(degree);
  });
}

instrument.addEventListener("pointerdown", event => {
  const control = event.target.closest(".note, [data-blow]");
  if (event.button !== 0 || !control) return;
  event.preventDefault();
  instrument.setPointerCapture(event.pointerId);
  const degree = control.dataset.degree === undefined ? null : Number(control.dataset.degree);
  const wait = event.pointerType !== "mouse" && audio?.state !== "running";
  press("p" + event.pointerId, degree, wait);
});
instrument.addEventListener("pointermove", event => {
  const entry = contacts.get("p" + event.pointerId);
  if (!entry || entry.degree === null) return;
  const note = document.elementFromPoint(event.clientX, event.clientY)?.closest(".note");
  if (!note) return;
  const degree = Number(note.dataset.degree);
  if (degree === entry.degree) return;
  entry.degree = degree;
  selectDegree(degree);
  updateLive();
});
instrument.addEventListener("pointerup", event => release("p" + event.pointerId));
for (const event of ["pointercancel", "lostpointercapture"]) {
  instrument.addEventListener(event, pointer => release("p" + pointer.pointerId, true));
}
instrument.addEventListener("touchend", () => {
  if (audio && audio.state !== "running" && resume) void enableAudio();
}, { passive: true });
instrument.addEventListener("click", event => {
  if (event.detail !== 0) return;
  const control = event.target.closest(".note, [data-blow]");
  if (control) tap(control.dataset.degree === undefined ? selected : Number(control.dataset.degree), true);
});
audioStart.addEventListener("click", () => tap(selected, false));
document.addEventListener("keydown", event => {
  if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.target.closest("dialog, input, select, button")) return;
  const degree = /^[1-8]$/.test(event.key) ? Number(event.key) - 1 : null;
  if (degree === null && event.code !== "Space") return;
  event.preventDefault();
  press("k" + event.code, degree);
});
document.addEventListener("keyup", event => release("k" + event.code));

function showPractice() {
  const step = practice?.song.steps[practice.index];
  for (const [index, { button }] of notes.entries()) button.classList.toggle("is-target", index === step?.degree);
  $("#practice-again").hidden = Boolean(step);
  if (!practice) return;
  $("#practice-step").textContent = step
    ? "下一音 " + degrees[step.degree] + " · " + (practice.index + 1) + " / " + practice.song.steps.length
    : "吹完啦！";
}

function startPractice(song) {
  stopDemo();
  if ($("#songs").open) $("#songs").close();
  practice = { song, index: 0 };
  $("#practice-title").textContent = "《" + song.title + "》";
  $("#practice").hidden = false;
  $(".app").classList.add("in-practice");
  showPractice();
  $("#practice").scrollIntoView({ block: "nearest" });
}
$("#quick-practice").addEventListener("click", () => startPractice(songs[0]));
$("#practice-again").addEventListener("click", () => startPractice(practice.song));
$("#practice-exit").addEventListener("click", () => {
  practice = null;
  $("#practice").hidden = true;
  $(".app").classList.remove("in-practice");
  showPractice();
  $("#quick-practice").focus({ preventScroll: true });
});

function control(text, style = "control") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = style;
  button.textContent = text;
  return button;
}

function addEntry(list, title, hint, ...buttons) {
  const row = document.createElement("article");
  const copy = document.createElement("div");
  const name = document.createElement("strong");
  const description = document.createElement("p");
  const actions = document.createElement("div");
  row.className = "entry";
  actions.className = "actions";
  name.textContent = title;
  description.textContent = hint;
  copy.append(name, description);
  actions.append(...buttons);
  row.append(copy, actions);
  list.append(row);
}

function preview(id, label, steps, tone) {
  const button = control("试听");
  button.dataset.preview = id;
  button.dataset.title = label;
  button.setAttribute("aria-pressed", "false");
  button.setAttribute("aria-label", "试听" + label);
  button.addEventListener("click", () => startDemo(id, steps, tone || prefs.tone));
  return button;
}
function syncDemo() {
  for (const button of document.querySelectorAll("[data-preview]")) {
    const active = button.dataset.preview === demo?.id;
    button.textContent = active ? "停止" : "试听";
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", (active ? "停止试听" : "试听") + button.dataset.title);
  }
  showPlaying();
}
function stopDemo() {
  if (!demo) return;
  clearTimeout(demo.next);
  clearTimeout(demo.off);
  stopVoice(demo.voice);
  demo = null;
  syncDemo();
}

async function startDemo(id, steps, tone) {
  const wasPlaying = demo?.id === id;
  stopDemo();
  if (wasPlaying) return;
  stopPulse();
  const state = { id, voice: null, next: null, off: null };
  demo = state;
  syncDemo();
  const ready = await enableAudio();
  if (demo !== state) return;
  if (!ready || document.hidden) {
    stopDemo();
    return;
  }
  let index = 0;
  let nextAt = performance.now();
  function play() {
    if (demo !== state) return;
    const step = steps[index++];
    if (!step) {
      stopDemo();
      return;
    }
    stopVoice(state.voice);
    state.voice = soundVoice(step.degree, tone, .82);
    showPlaying();
    state.off = setTimeout(() => {
      stopVoice(state.voice);
      state.voice = null;
      showPlaying();
    }, step.ms * .82);
    nextAt = Math.max(nextAt + step.ms, performance.now() + step.ms * .72);
    state.next = setTimeout(play, nextAt - performance.now());
  }
  play();
}

const toneButtons = new Map();
const audition = [
  { degree: 0, ms: 260 }, { degree: 2, ms: 260 }, { degree: 4, ms: 340 }, { degree: 7, ms: 730 }
];
for (const [id, tone] of Object.entries(tones)) {
  const choose = control("使用", "gold");
  choose.addEventListener("click", () => {
    prefs.tone = id;
    save();
    showTone();
    $("#tones").close();
  });
  toneButtons.set(id, choose);
  addEntry($("#tone-list"), tone.name, tone.hint, preview("tone:" + id, tone.name, audition, id), choose);
}
function showTone() {
  $("#current-tone").textContent = tones[prefs.tone].name;
  for (const [id, button] of toneButtons) {
    button.disabled = prefs.tone === id;
    button.textContent = button.disabled ? "使用中" : "使用";
    button.setAttribute("aria-label", button.textContent + tones[id].name);
  }
}
for (const song of songs) {
  const follow = control("跟着吹", "gold");
  follow.setAttribute("aria-label", "跟着吹" + song.title);
  follow.addEventListener("click", () => startPractice(song));
  addEntry($("#song-list"), "《" + song.title + "》", song.hint, preview("song:" + song.id, song.title, song.steps), follow);
}

function clearInputs() {
  generation += 1;
  contacts.clear();
  stopPulse();
  updateLive();
}
for (const button of document.querySelectorAll("[data-panel]")) {
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => {
    clearInputs();
    document.getElementById(button.dataset.panel).showModal();
  });
}
$("#tones").addEventListener("close", () => { if (demo?.id.startsWith("tone:")) stopDemo(); });
$("#songs").addEventListener("close", () => { if (demo?.id.startsWith("song:")) stopDemo(); });

for (const key of ["key", "register", "strength", "volume", "vibrato"]) {
  const field = document.getElementById(key);
  if (key === "vibrato") field.checked = prefs.vibrato;
  else field.value = prefs[key];
  field.addEventListener("input", () => {
    prefs[key] = key === "vibrato" ? field.checked : Number(field.value);
    if (key === "volume" && master) master.gain.setTargetAtTime(prefs.volume / 100, audio.currentTime, .026);
    showPitches();
    if (key === "volume" && prefs.volume) status.textContent = "";
    save();
  });
}

const beatDisplay = $("#beats");
const metroToggle = $("#metro-toggle");
let metronome;
function tempo(value) {
  prefs.bpm = Math.min(208, Math.max(40, Number(value)));
  $("#tempo-value").value = prefs.bpm;
  $("#tempo-range").value = prefs.bpm;
}
function showMeter() {
  $("#meter").value = prefs.meter;
  beatDisplay.replaceChildren(...Array.from({ length: prefs.meter }, (_, i) => {
    const beat = document.createElement("span");
    beat.textContent = i + 1;
    return beat;
  }));
}
function showMetronome() {
  const active = Boolean(metronome);
  metroToggle.textContent = active ? "停止节拍" : "开始节拍";
  metroToggle.setAttribute("aria-pressed", String(active));
  $("#metro-open").classList.toggle("is-running", active);
  $("#metro-open").setAttribute("aria-label", active ? "节拍器，运行中" : "节拍器");
}
function stopMetronome() {
  if (!metronome) return;
  clearInterval(metronome.clock);
  for (const timer of metronome.cues) clearTimeout(timer);
  for (const click of metronome.clicks) click.stop();
  for (const beat of beatDisplay.children) beat.classList.remove("active");
  metronome = null;
  showMetronome();
}
function scheduleBeat(state, when, index) {
  const click = audio.createOscillator();
  const envelope = audio.createGain();
  click.frequency.value = index ? 920 : 1370;
  envelope.gain.setValueAtTime(.0001, when);
  envelope.gain.linearRampToValueAtTime(index ? .12 : .2, when + .003);
  envelope.gain.exponentialRampToValueAtTime(.0001, when + .058);
  click.connect(envelope).connect(master);
  click.start(when);
  click.stop(when + .07);
  state.clicks.add(click);
  click.onended = () => {
    state.clicks.delete(click);
    click.disconnect();
    envelope.disconnect();
  };
  const timer = setTimeout(() => {
    state.cues.delete(timer);
    [...beatDisplay.children].forEach((beat, i) => beat.classList.toggle("active", i === index));
  }, (when - audio.currentTime) * 1000);
  state.cues.add(timer);
}
async function toggleMetronome() {
  if (metronome) {
    stopMetronome();
    return;
  }
  const state = { clock: null, next: 0, beat: 0, cues: new Set(), clicks: new Set() };
  metronome = state;
  showMetronome();
  const ready = await enableAudio();
  if (metronome !== state) return;
  if (!ready || document.hidden) {
    stopMetronome();
    return;
  }
  state.next = audio.currentTime + .055;
  function tick() {
    if (audio.state !== "running") return;
    const now = audio.currentTime;
    if (state.next < now) state.next = now + .02;
    while (state.next < now + .12) {
      scheduleBeat(state, state.next, state.beat % prefs.meter);
      state.next += 60 / prefs.bpm;
      state.beat += 1;
    }
  }
  tick();
  state.clock = setInterval(tick, 25);
}

metroToggle.addEventListener("click", toggleMetronome);
$("#tempo-range").addEventListener("input", event => { tempo(event.target.value); save(); });
$("#tempo-down").addEventListener("click", () => { tempo(prefs.bpm - 1); save(); });
$("#tempo-up").addEventListener("click", () => { tempo(prefs.bpm + 1); save(); });
$("#meter").addEventListener("change", event => {
  prefs.meter = Number(event.target.value);
  if (metronome) metronome.beat = 0;
  showMeter();
  save();
});

function stopAll() {
  clearInputs();
  stopDemo();
  stopMetronome();
}
$("#stop-all").addEventListener("click", stopAll);
window.addEventListener("blur", clearInputs);
document.addEventListener("visibilitychange", () => { if (document.hidden) stopAll(); });

showTone();
showPitches();
tempo(prefs.bpm);
showMeter();
showMetronome();
