// src/view.ts — 뷰 하나에 홈(종목 목록)·기록 두 모드. 상태의 원본은 tlog.md이고 여기는 그리기와 탭 처리만.
// 홈은 종목 전체 목록이다(A/B 같은 구분 없음). 종목을 누르면 기록 화면: 무게 −/+, 횟수 −/+, 큰 "기록" 버튼.
// 지난번 값이 미리 채워져 있어 보통은 "기록"만 누른다. 가끔 쓰는 기능은 "더보기" 안에 둔다.
import { ItemView, Notice } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";
import type TlogPlugin from "./main.ts";
import {
  LOG_PATH, GAP_DAYS, localDate, localTime, weekday, daysBetween, fmtShort, monthKey, shiftMonth, monthWeeks, modeOf, measure, fmtMeasure, fmtSet, historyOf, hints, weeklyTrend, monthlyTrend,
  todayBlock, sessionAt, visibleExercises, lastEntryId, defaultDoc, newExercise, removeExercise, restoreExercise, renameExercise, stepOf, setStep, dayName, todayDay, setRoutine, setRun, setRunDay, setAnyDay, setHybrid, setCheck, setBand, setDone, stalestFirst, ANY_NAME, HYBRID_NAME, addDay, renameDay, moveDay, removeDay, findByName, sameNameGroups, mergeSameNames, sameKind, mergeExercise, chestBack, splitChestBack, ParseError,
} from "./logic.ts";
import type { Doc, Exercise, Session, SetRec, HistItem, Mode } from "./logic.ts";
import { readDoc, updateDoc, logFile } from "./store.ts";

export const VIEW_TYPE = "tlog-view";
const STEP_CHOICES = [1, 2, 2.5, 5]; // 더보기 → 무게 칸에서 고를 수 있는 값(kg)
const REPEAT_DELAY = 300;    // 길게 누르기 시작(ms)
const REPEAT_EVERY = 200;    // 반복 간격(ms) = 초당 5회
const REPEAT_MAX = 40;       // 한 번 누름당 최대 반복
const RELOAD_DEBOUNCE = 150; // modify 이벤트 디바운스(ms)
const HISTORY_ROWS = 10;     // 기록 보기의 날짜별 줄 수
const DEFAULT_REPS = 8;      // 기록이 전혀 없을 때의 횟수 초기값

type Field = "kg" | "reps";
type Kind = "kg" | "band" | "check"; // 더보기 → 기록 방식

const round2 = (x: number): number => Math.round(x * 100) / 100;
const fmtWhen = (iso: string): string => (iso.length >= 16 ? `${fmtShort(iso)} ${iso.slice(11, 16)}` : iso);
const fmtSets = (sets: SetRec[]): string => sets.map(fmtSet).join("  ");
/** 세트 목록 = 그 종목의 기준 합계(총량 kg, 맨몸이면 총 반복). */
const fmtSetsTotal = (sets: SetRec[], mode: Mode): string => `${fmtSets(sets)} = ${fmtMeasure(measure(sets, mode), mode)}`;
/** 무게 칸·기록 버튼의 무게. 0은 맨몸. 밴드 종목은 밴드에 적힌 숫자 그대로(단위 없음). */
const kgText = (kg: number | null, band: boolean = false): string => (band ? String(kg) : kg === 0 ? "맨몸" : `${kg} kg`);
const fmtDay = (date: string): string => `${fmtShort(date)} (${weekday(date)})`;

/** 그 날짜보다 앞선 기록. 힌트·"지난번"·미리 채움은 이것만 본다(지난 날짜를 고칠 때는 그 날짜 기준). */
function pastOf(doc: Doc, date: string) {
  const past = doc.sessions.filter(s => s.date < date);
  const lastS: Session | null = past.length ? past[past.length - 1] : null;
  const histOf = (id: string): HistItem[] => historyOf(past, id);
  return { lastS, lastDate: lastS ? lastS.date : null, histOf };
}

export class TlogView extends ItemView {
  plugin: TlogPlugin;
  doc: Doc | null = null;        // null = 파일 없음
  error: string | null = null;   // 파싱 오류·덮어쓰기 감지 → 홈 + 잠금
  overwrite = false;             // error가 덮어쓰기 감지인지
  lastWrittenAt = "";            // 마지막으로 보거나 쓴 헤더 시각
  day = "";                      // 아래 상태가 유효한 날짜
  logMode = false;               // 기록 화면인가
  exId = "";                     // 기록 화면의 종목
  homeChosen = false;            // 오늘 "‹ 목록"을 눌렀으면 다시 열어도 홈에 머문다
  kg: number | null = null;
  reps: number | null = null;
  valFor = "";                   // kg·reps 값이 어느 종목 것인지
  editing: Field | null = null;  // 숫자를 눌러 직접 입력 중인 칸
  editSet: number | null = null; // 그날 세트 중 수정 중인 것(인덱스)
  editDate: string | null = null; // 지난 날짜를 고치는 중이면 그 날짜. null = 오늘
  menuOpen = false;
  showHistory = false;
  calMonth = "";                 // 기록 보기 달력에 보이는 달(YYYY-MM)
  calDay: string | null = null;  // 달력에서 누른 날짜
  calAdd: string | null = null;  // 홈 달력: "이 날에 운동 추가" 목록을 펼친 날짜
  dayPick: string | null = null; // 오늘 루틴을 칩으로 바꿨으면 그 날 key(그날만 유효)
  editingDays = false;           // 더보기: 루틴 날 편집
  showOthers = false;            // 홈: 그 밖의 종목 펼침
  homeCal = false;               // 홈: 달력 펼침
  pickDate = false;              // 더보기: 지난 날짜 목록
  renaming = false;              // 더보기: 이름 입력칸
  merging = false;               // 더보기: 합칠 종목 목록
  mergeTo: string | null = null; // 합칠 상대로 고른 종목 id(확인 전)
  adding = false;                // 홈: 새 종목 입력칸
  showHidden = false;            // 홈: 숨긴 종목 목록
  confirmDelete = false;
  busy = false;
  private valueEl: Partial<Record<Field, HTMLElement>> = {};
  private recEl: HTMLElement | null = null;
  private recLabel = "기록";
  private band = false;          // 지금 기록 화면의 종목이 밴드 방식인지
  private repeatTimer: number | null = null;
  private repeatInterval: number | null = null;
  private loadTimer: number | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: TlogPlugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return "운동 일지"; }
  getIcon(): string { return "dumbbell"; }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("tlog-view");
    this.contentEl.setText("불러오는 중…");
    // tlog.md 자체와 "tlog (충돌하는 사본).md" 같은 사본 생성·삭제에 반응한다.
    const onFile = (path: string) => { if (path === LOG_PATH || path.startsWith("tlog")) this.scheduleLoad(); };
    this.registerEvent(this.app.vault.on("modify", f => onFile(f.path)));
    this.registerEvent(this.app.vault.on("create", f => onFile(f.path)));
    this.registerEvent(this.app.vault.on("delete", f => onFile(f.path)));
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => { if (leaf === this.leaf) this.scheduleLoad(); }));
    // 앱을 벗어나면 지난 날짜 고치기 모드를 끝낸다 — 다음에 열었을 때 오늘 기록이 지난 날짜로 들어가지 않도록.
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState !== "hidden") return;
      this.stopRepeat();
      if (this.editDate) { this.editDate = null; this.valFor = ""; this.resetPanels(); this.render(); }
    });
    // 복원된 리프의 onOpen은 볼트 인덱스보다 먼저 불릴 수 있으므로 파일 접근은 여기서만.
    this.app.workspace.onLayoutReady(() => void this.load());
  }

  async onClose(): Promise<void> {
    this.stopRepeat();
    if (this.loadTimer) window.clearTimeout(this.loadTimer);
  }

  // ---------- 읽기 ----------

  scheduleLoad(): void {
    if (this.loadTimer) window.clearTimeout(this.loadTimer);
    this.loadTimer = window.setTimeout(() => void this.load(), RELOAD_DEBOUNCE);
  }

  async load(): Promise<void> {
    try {
      const doc = await readDoc(this.app);
      if (doc && this.lastWrittenAt && doc.writtenAt < this.lastWrittenAt) {
        this.error = `동기화가 폰 기록을 덮어씀 (${fmtWhen(this.lastWrittenAt)} → ${fmtWhen(doc.writtenAt)}). 설정 → 파일 복구에서 되돌리기`;
        this.overwrite = true;
      } else {
        this.error = null;
        this.overwrite = false;
        if (doc) this.lastWrittenAt = doc.writtenAt;
      }
      this.doc = doc;
    } catch (e) {
      this.overwrite = false;
      this.error = e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `읽기 실패: ${String(e)}`;
    }
    this.render();
  }

  // ---------- 그리기 ----------

  render(): void {
    this.stopRepeat();
    this.contentEl.empty();
    const el = this.contentEl.createDiv({ cls: "tlog-content" });
    this.valueEl = {};
    this.recEl = null;
    const doc = this.doc ?? defaultDoc("");
    const today = localDate();
    if (this.day !== today) { this.day = today; this.logMode = false; this.homeChosen = false; this.editDate = null; this.dayPick = null; this.resetPanels(); }
    const block = todayBlock(doc, today);
    // 0탭 복구: 오늘 기록이 있고 아직 홈을 고르지 않았으면 마지막으로 찍던 종목의 기록 화면으로.
    if (!this.error && !this.logMode && !this.homeChosen) {
      const id = lastEntryId(block);
      if (id && doc.exercises.some(e => e.id === id && !e.hidden)) { this.logMode = true; this.exId = id; }
    }
    const ex = doc.exercises.find(e => e.id === this.exId && !e.hidden) ?? null;
    if (this.logMode && !this.error && ex) this.renderLog(el, doc, today, ex, block);
    else { this.logMode = false; this.renderHome(el, doc, today, block); }
  }

  private renderBanners(el: HTMLElement): void {
    if (this.error) {
      const b = el.createDiv({ cls: "tlog-banner is-error" });
      b.createSpan({ text: this.error });
      const file = logFile(this.app);
      if (file && !this.overwrite) {
        const open = b.createEl("button", { text: "파일 열기" });
        open.onclick = () => void this.app.workspace.getLeaf(true).openFile(file);
      }
      if (this.overwrite) {
        const ok = b.createEl("button", { text: "확인(현재 파일 유지)" });
        ok.onclick = () => { this.error = null; this.overwrite = false; this.lastWrittenAt = this.doc?.writtenAt ?? ""; this.render(); };
      }
    }
    const copies = this.app.vault.getFiles().filter(f => f.path !== LOG_PATH && f.extension === "md" && f.basename.startsWith("tlog"));
    if (copies.length) el.createDiv({ cls: "tlog-banner is-warn", text: `충돌 사본 발견 (${copies[0].name}): PC에서 병합 후 삭제` });
    if (!this.doc && !this.error) el.createDiv({ cls: "tlog-note", text: "첫 기록을 하면 tlog.md 파일이 생깁니다" });
  }

  /** 정리할 것이 있을 때만 홈 위에 나오는 배너: 같은 이름 종목 합치기, 가슴·등 나누기. 한 번 누르면 끝나고 사라진다. */
  private renderTidy(el: HTMLElement, doc: Doc): void {
    const dup = sameNameGroups(doc);
    if (dup.length) {
      const b = el.createDiv({ cls: "tlog-banner is-warn" });
      b.createSpan({ text: `같은 이름으로 두 번 등록된 종목: ${dup.map(g => g[0].name).join(", ")}. 지난 기록까지 하나로 합칩니다.` });
      const go = b.createEl("button", { text: "하나로 합치기" });
      go.disabled = this.busy;
      go.onclick = () => void this.editDays(mergeSameNames, "합치기");
    }
    const cb = chestBack(doc);
    if (cb) {
      const names = (list: Exercise[]): string => list.map(e => e.name).join(", ") || "없음";
      const b = el.createDiv({ cls: "tlog-banner is-warn" });
      b.createDiv({ text: "루틴의 가슴·등을 가슴과 등으로 나눕니다." });
      b.createDiv({ cls: "tlog-note", text: `가슴: ${names(cb.chest)}` });
      b.createDiv({ cls: "tlog-note", text: `등: ${names(cb.back)}` });
      const go = b.createEl("button", { text: "가슴 / 등 나누기" });
      go.disabled = this.busy;
      go.onclick = () => void this.editDays(splitChestBack, "나누기");
    }
  }

  /** 같은 이름의 종목이 이미 있으면 알리고 true. exceptId = 이름을 바꾸는 중인 종목 자신. */
  private nameTaken(name: string, exceptId?: string): boolean {
    const same = findByName(this.doc ?? defaultDoc(""), name, exceptId);
    if (same) new Notice(`이미 있는 종목입니다: ${same.name}${same.hidden ? " (홈의 \"숨긴 종목\"에서 복원)" : ""}`);
    return !!same;
  }

  private renderHome(el: HTMLElement, doc: Doc, today: string, block: Session | null): void {
    this.renderBanners(el);
    if (!this.error) this.renderTidy(el, doc);
    const { lastS, histOf } = pastOf(doc, today);
    const list = visibleExercises(doc);
    const hidden = doc.exercises.filter(e => e.hidden);
    const checkIds = new Set(doc.exercises.filter(e => e.check).map(e => e.id)); // 했다만 기록하는 종목은 세트로 세지 않는다
    const sets = block ? block.entries.reduce((n, e) => n + (checkIds.has(e.id) ? 0 : e.sets.length), 0) : 0;

    const header = el.createDiv({ cls: "tlog-home-head" });
    header.createDiv({ cls: "tlog-date", text: fmtDay(today) });
    header.createEl("h1", { cls: "tlog-title", text: "오늘의 운동" });
    const summary = header.createDiv({ cls: "tlog-summary" });
    summary.createSpan({ text: `${block?.entries.filter(e => e.sets.length).length ?? 0}종목` });
    summary.createSpan({ text: `${sets}세트 기록` });
    if (block?.run) summary.createSpan({ text: "러닝 완료" });
    if (block?.time) header.createDiv({ cls: "tlog-sub", text: `${block.time} 시작` });
    else if (lastS) header.createDiv({ cls: "tlog-sub", text: `지난 운동 ${fmtShort(lastS.date)} · ${daysBetween(lastS.date, today)}일 전` });
    else header.createDiv({ cls: "tlog-sub", text: "종목을 선택해 첫 세트를 기록하세요" });
    if (lastS && daysBetween(lastS.date, today) >= GAP_DAYS) el.createDiv({ cls: "tlog-hint", text: `${daysBetween(lastS.date, today)}일 만의 운동` });
    // 루틴: 오늘 할 날(순서대로 자동, 칩을 눌러 바꿀 수 있음)과 러닝 체크.
    const day = this.shownDay(doc, today);
    if (day) {
      const bar = el.createDiv({ cls: "tlog-today tlog-routines" });
      bar.createSpan({ cls: "tlog-today-label", text: "루틴" });
      for (const d of doc.days) {
        const b = bar.createEl("button", { cls: "tlog-setbtn", text: d.name });
        if (d.key === day) b.addClass("is-selected");
        b.setAttribute("aria-pressed", String(d.key === day));
        b.onclick = () => { this.dayPick = d.key; this.render(); };
      }
    }
    const ran = !!block?.run;
    const runFor = doc.runDay && doc.days.some(d => d.key === doc.runDay) ? ` · ${dayName(doc, doc.runDay)} 칸` : "";
    const runBtn = el.createEl("button", { cls: ran ? "tlog-run is-on" : "tlog-run", text: `${ran ? "오늘 러닝 ✓" : "오늘 러닝 ☐"}${runFor}` });
    runBtn.setAttribute("aria-pressed", String(ran));
    runBtn.disabled = this.busy || !!this.error;
    runBtn.onclick = () => void this.toggleRun(today, !ran, day);

    // 홈 묶음: 오늘 한 운동(맨 위) / 오늘 루틴 중 아직 안 한 종목 / 기타·종합·하이브리드(아무 날) / 그 밖의 종목(접힘).
    // 오늘 한 종목은 맨 위에만 나오고 아래에서는 빠진다.
    const done = block?.entries.filter(e => e.sets.length) ?? [];
    const doneIds = new Set(done.map(e => e.id));
    const section = (title: string, detail: string = "") => {
      const box = el.createDiv({ cls: "tlog-list" });
      const heading = box.createDiv({ cls: "tlog-section-head" });
      heading.createEl("h2", { cls: "tlog-section-title", text: title });
      if (detail) heading.createSpan({ cls: "tlog-section-detail", text: detail });
      return box;
    };
    const row = (box: HTMLElement, ex: Exercise) => {
      const last = histOf(ex.id)[0];
      const mode = modeOf(historyOf(doc.sessions, ex.id), ex);
      this.renderExerciseCard(box, ex.name, ex.check ? [] : last?.sets ?? [], mode,
        last ? `지난번 ${fmtShort(last.date)}` : "아직 기록 없음", !this.error ? () => this.enterLog(ex.id) : null);
    };

    // 1. 오늘 한 운동: 기록한 순서대로 세트와 합계. 누르면 그 종목 화면(숨긴 종목은 보기만).
    if (done.length) {
      const box = section("오늘 한 운동", `${done.length}종목 · ${sets}세트`);
      for (const en of done) {
        const exOf = doc.exercises.find(e => e.id === en.id);
        const mode = modeOf(historyOf(doc.sessions, en.id), exOf);
        const open = !!exOf && !exOf.hidden && !this.error;
        this.renderExerciseCard(box, exOf?.name ?? en.id, exOf?.check ? [] : en.sets, mode,
          exOf?.check ? "오늘 했다 ✓" : `오늘 ${en.sets.length}세트`, open ? () => this.enterLog(en.id) : null, true);
      }
    }
    if (!list.length) el.createDiv({ cls: "tlog-note", text: "종목이 없습니다. 아래에서 추가하세요." });
    const rest = list.filter(e => !doneIds.has(e.id));

    if (day) {
      // 2. 오늘 루틴 중 아직 안 한 종목. 최근에 안 한 순(한 번도 안 한 종목 먼저).
      const mine = list.filter(e => e.routine === day);
      const todo = stalestFirst(doc, mine.filter(e => !doneIds.has(e.id)), today);
      const box = section(`오늘 루틴 · ${dayName(doc, day)}`, mine.length ? `${mine.length - todo.length}/${mine.length}종목` : "");
      if (!mine.length) box.createDiv({ cls: "tlog-note", text: "이 루틴에 넣은 종목이 없습니다. 러닝만 하는 날이면 위에서 러닝을 체크하세요." });
      else if (!todo.length) box.createDiv({ cls: "tlog-note", text: "오늘 루틴 종목을 모두 기록했습니다" });
      todo.forEach(ex => row(box, ex));
      // 3. 기타·종합, 하이브리드: 어느 날에나 하는 종목 중 오늘 아직 안 한 것. 역시 최근에 안 한 순.
      for (const [name, exs] of [[ANY_NAME, rest.filter(e => e.any)], [HYBRID_NAME, rest.filter(e => e.hybrid)]] as [string, Exercise[]][]) {
        if (!exs.length) continue;
        const ab = section(name, "아무 날");
        stalestFirst(doc, exs, today).forEach(ex => row(ab, ex));
      }
      // 4. 그 밖의 종목: 접어 두고 누르면 펼친다.
      const others = rest.filter(e => e.routine !== day && !e.any && !e.hybrid);
      if (others.length) {
        const toggle = el.createEl("button", { cls: "tlog-link tlog-disclosure", text: this.showOthers ? "그 밖의 종목 접기 ⌃" : `그 밖의 종목 ${others.length}개 ›` });
        toggle.setAttribute("aria-expanded", String(this.showOthers));
        toggle.onclick = () => { this.showOthers = !this.showOthers; this.render(); };
        if (this.showOthers) { const ob = el.createDiv({ cls: "tlog-list" }); others.forEach(ex => row(ob, ex)); }
      }
    } else if (rest.length) {
      // 루틴을 아직 정하지 않았으면 남은 종목을 펼쳐 두고 안내만.
      const box = section(done.length ? "다른 종목" : "종목");
      rest.forEach(ex => row(box, ex));
      el.createDiv({ cls: "tlog-note", text: "종목 화면 더보기에서 루틴을 정하면 오늘 할 종목만 묶어서 보여 줍니다" });
    }

    // 달력 · 종목 추가 · 숨긴 종목 · 동기화
    const links = el.createDiv({ cls: "tlog-links" });
    const calLink = links.createEl("button", { cls: "tlog-link", text: this.homeCal ? "달력 닫기" : "달력" });
    calLink.onclick = () => { this.homeCal = !this.homeCal; this.calMonth = monthKey(today); this.calDay = null; this.render(); };
    const addLink = links.createEl("button", { cls: "tlog-link", text: this.adding ? "추가 취소" : "+ 종목 추가" });
    addLink.disabled = !!this.error;
    addLink.onclick = () => { this.adding = !this.adding; this.showHidden = false; this.render(); };
    if (hidden.length) {
      const hl = links.createEl("button", { cls: "tlog-link", text: this.showHidden ? "숨긴 종목 닫기" : `숨긴 종목 ${hidden.length}개` });
      hl.onclick = () => { this.showHidden = !this.showHidden; this.adding = false; this.render(); };
    }
    const sync = links.createEl("button", { cls: "tlog-link", text: "동기화" });
    sync.disabled = !!this.error;
    sync.onclick = () => { this.plugin.sync(); };
    if (this.homeCal) this.renderCalendar(el, doc, null, today);
    if (this.adding) {
      const form = el.createDiv({ cls: "tlog-newex" });
      const nameIn = form.createEl("input", { cls: "tlog-nameinput", type: "text", placeholder: "종목 이름 (예: 레그프레스)" });
      const addBtn = form.createEl("button", { text: "추가" });
      addBtn.disabled = this.busy;
      addBtn.onclick = () => void this.addExercise(nameIn.value);
      nameIn.onkeydown = (e: KeyboardEvent) => { if (e.key === "Enter") void this.addExercise(nameIn.value); };
      window.setTimeout(() => nameIn.focus(), 0);
    }
    if (this.showHidden) {
      const box = el.createDiv({ cls: "tlog-add" });
      box.createDiv({ cls: "tlog-note", text: "숨긴 종목 (누르면 목록에 복원)" });
      for (const hx of hidden) {
        const b = box.createEl("button", { cls: "tlog-pick", text: hx.name });
        b.disabled = this.busy;
        b.onclick = () => void this.restoreHidden(hx.id);
      }
    }

    el.createDiv({ cls: "tlog-footer", text: `tlog ${this.plugin.manifest.version} · 마지막 기록 ${doc.writtenAt ? fmtWhen(doc.writtenAt) : "없음"}` });
  }

  private renderExerciseCard(el: HTMLElement, name: string, sets: SetRec[], mode: Mode, label: string, open: (() => void) | null, done: boolean = false): void {
    const card = el.createEl(open ? "button" : "div", { cls: `tlog-item${done ? " is-done" : ""}` });
    const head = card.createSpan({ cls: "tlog-item-head" });
    head.createSpan({ cls: "tlog-item-main", text: name });
    if (open) {
      head.createSpan({ cls: "tlog-item-arrow", text: "›", attr: { "aria-hidden": "true" } });
      card.onclick = open;
    }
    card.createSpan({ cls: "tlog-item-label", text: label });
    if (sets.length) {
      card.createSpan({ cls: "tlog-item-sets", text: fmtSets(sets) });
      card.createSpan({ cls: "tlog-item-total", text: `${mode === "reps" ? "총 반복" : "총량"} ${fmtMeasure(measure(sets, mode), mode)}` });
    }
  }

  private enterLog(id: string): void {
    this.logMode = true;
    this.exId = id;
    this.homeChosen = false;
    this.valFor = "";
    this.resetPanels();
    this.render();
    this.contentEl.scrollTop = 0;
  }

  private goHome(): void {
    const past = this.editDate;
    this.logMode = false;
    this.homeChosen = true;
    this.editDate = null;
    this.resetPanels();
    // 홈 달력에서 지난 날짜를 채우던 중이면 그 날짜를 다시 펼쳐 다음 종목을 바로 고르게 한다.
    const backToCal = !!past && this.homeCal;
    if (backToCal) { this.calDay = past; this.calMonth = monthKey(past!); }
    this.render();
    if (backToCal) this.contentEl.querySelector(".tlog-cal")?.scrollIntoView();
    else this.contentEl.scrollTop = 0;
  }

  private resetPanels(): void {
    this.editing = null;
    this.editSet = null;
    this.menuOpen = false;
    this.showHistory = false;
    this.calDay = null;
    this.calAdd = null;
    this.pickDate = false;
    this.renaming = false;
    this.merging = false;
    this.mergeTo = null;
    this.editingDays = false;
    this.adding = false;
    this.showHidden = false;
    this.confirmDelete = false;
  }

  /** 기록 화면. editDate가 있으면 그 날짜의 세트를 보여 주고 거기에 쓴다(세트 추가·수정·삭제가 모두 그 날짜로). */
  private renderLog(el: HTMLElement, doc: Doc, today: string, ex: Exercise, todayBlk: Session | null): void {
    const date = this.editDate ?? today;
    const editingPast = date !== today;
    const block = editingPast ? doc.sessions.find(s => s.date === date) ?? null : todayBlk;
    const { lastDate, histOf } = pastOf(doc, date);
    // "다음 ›"과 n/N: 루틴 종목이면 같은 루틴 안에서, 기타·종합·하이브리드면 그 안에서(모두 홈과 같은 최근에 안 한 순), 아니면 전체 목록(파일 순서).
    const all = visibleExercises(doc);
    const list = ex.any ? stalestFirst(doc, all.filter(e => e.any), date)
      : ex.hybrid ? stalestFirst(doc, all.filter(e => e.hybrid), date)
      : ex.routine ? stalestFirst(doc, all.filter(e => e.routine === ex.routine), date)
      : all;
    const idx = list.findIndex(e => e.id === ex.id);
    const nextEx: Exercise | null = idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
    const sets = block?.entries.find(e => e.id === ex.id)?.sets ?? [];
    const hist = histOf(ex.id);                       // 그 날짜 이전만: 힌트·지난번·미리 채움용
    const allHist = historyOf(doc.sessions, ex.id);    // 오늘 포함: 기록 보기용
    const mode = modeOf(allHist, ex);                 // 밴드 종목이면 밴드 기준, 가장 최근 세션이 맨몸이면 총 반복 기준
    const last = hist[0] ?? null;
    if (this.editSet != null && this.editSet >= sets.length) this.editSet = null; // 수정 중이던 세트가 사라짐
    if (this.editSet == null && (this.valFor !== ex.id || this.kg == null || this.reps == null)) {
      const src = sets.length ? sets[sets.length - 1] : last ? last.sets[last.sets.length - 1] : null;
      this.kg = src ? src.kg : 0;
      this.reps = src ? src.reps : DEFAULT_REPS;
      this.valFor = ex.id;
    }

    if (editingPast) {
      const b = el.createDiv({ cls: "tlog-banner is-warn" });
      b.createSpan({ text: `${fmtDay(date)} 기록 고치는 중${block?.time ? ` · ${block.time} 시작` : ""}` });
      const back = b.createEl("button", { text: "오늘로 돌아가기" });
      back.onclick = () => { this.editDate = null; this.valFor = ""; this.resetPanels(); this.render(); };
    } else {
      el.createDiv({ cls: "tlog-date", text: `${fmtDay(today)} · ${block?.time ? `${block.time} 시작` : "오늘 첫 기록 전"}` });
    }
    const head = el.createDiv({ cls: "tlog-head" });
    head.createEl("h1", { cls: "tlog-exname", text: ex.name });
    head.createSpan({ cls: "tlog-position", text: idx >= 0 ? `${idx + 1} / ${list.length}` : "" });
    const step = stepOf(ex); // 이 기계의 무게 칸: 무게 −/+ 의 단위
    this.band = !!ex.band;
    const dayWord = editingPast ? fmtShort(date) : "오늘";
    if (ex.check) {
      // 했다만 기록하는 종목: 무게·횟수 없이 큰 버튼 하나. 다시 누르면 취소.
      const previous = el.createDiv({ cls: "tlog-last" });
      previous.createDiv({ cls: "tlog-item-label", text: last ? `지난번 · ${fmtShort(last.date)}` : "첫 기록" });
      const isDone = sets.length > 0;
      const controls = el.createDiv({ cls: "tlog-controls" });
      const chk = controls.createEl("button", { cls: isDone ? "tlog-main tlog-check is-on" : "tlog-main tlog-check", text: `${dayWord} 했다 ${isDone ? "✓" : "☐"}` });
      chk.setAttribute("aria-pressed", String(isDone));
      chk.disabled = this.busy;
      chk.onclick = () => void this.toggleDone(!isDone);
      if (isDone) controls.createDiv({ cls: "tlog-note", text: "다시 누르면 취소됩니다" });
    } else {
      const previous = el.createDiv({ cls: "tlog-last" });
      previous.createDiv({ cls: "tlog-item-label", text: last ? `지난번 · ${fmtShort(last.date)}` : "첫 기록" });
      if (last) {
        previous.createDiv({ cls: "tlog-item-sets", text: fmtSets(last.sets) });
        previous.createDiv({ cls: "tlog-item-total", text: `${mode === "reps" ? "총 반복" : "총량"} ${fmtMeasure(measure(last.sets, mode), mode)}` });
      } else previous.createDiv({ cls: "tlog-sub", text: ex.band ? "밴드 숫자와 횟수를 정해 기록하세요" : "무게와 횟수를 정해 기록하세요" });
      if (!editingPast) for (const h of hints(hist, lastDate, today, mode)) previous.createDiv({ cls: "tlog-hint", text: h });

      // 무게·횟수 −/+ (숫자를 누르면 직접 입력), 그리고 기록 버튼. 세트를 수정 중이면 "n세트 수정"이 된다.
      const controls = el.createDiv({ cls: "tlog-controls" });
      this.renderStepper(controls, ex.band ? "밴드" : "무게", "kg", step);
      this.renderStepper(controls, "횟수", "reps", 1);
      const editIdx = this.editSet;
      this.recLabel = editIdx != null ? `${editIdx + 1}세트 수정` : "기록";
      const rec = controls.createEl("button", { cls: "tlog-main", text: this.recText() });
      rec.disabled = this.busy || this.editing !== null;
      rec.onclick = () => void (editIdx != null ? this.updateSet(editIdx) : this.logSet());
      this.recEl = rec;
      if (editIdx != null) {
        const links = el.createDiv({ cls: "tlog-links" });
        const del = links.createEl("button", { cls: "tlog-link", text: `${editIdx + 1}세트 삭제` });
        del.disabled = this.busy;
        del.onclick = () => void this.deleteSet(editIdx);
        const cancel = links.createEl("button", { cls: "tlog-link", text: "취소" });
        cancel.onclick = () => { this.editSet = null; this.valFor = ""; this.render(); };
      }

      // 그날 찍은 세트. 세트를 누르면 값이 위로 올라오고 수정·삭제할 수 있다.
      const recorded = el.createDiv({ cls: "tlog-recorded" });
      const recordedHead = recorded.createDiv({ cls: "tlog-section-head" });
      recordedHead.createEl("h2", { cls: "tlog-section-title", text: `${dayWord} 기록` });
      recordedHead.createSpan({ cls: "tlog-section-detail", text: `${sets.length}세트` });
      const todayRow = recorded.createDiv({ cls: "tlog-today" });
      if (!sets.length) todayRow.createSpan({ cls: "tlog-sub", text: "아직 기록한 세트가 없습니다" });
      sets.forEach((s, i) => {
        const b = todayRow.createEl("button", { cls: "tlog-setbtn" });
        b.createSpan({ cls: "tlog-set-number", text: String(i + 1), attr: { "aria-hidden": "true" } });
        b.createSpan({ text: fmtSet(s) });
        b.setAttribute("aria-label", `${i + 1}세트: ${fmtSet(s)}, 수정`);
        b.setAttribute("aria-pressed", String(i === editIdx));
        if (i === editIdx) b.addClass("is-selected");
        b.disabled = this.busy;
        b.onclick = () => {
          if (this.editSet === i) { this.editSet = null; this.valFor = ""; }
          else { this.editSet = i; this.kg = s.kg; this.reps = s.reps; this.valFor = ex.id; this.editing = null; }
          this.render();
        };
      });
      if (sets.length) recorded.createDiv({ cls: "tlog-today-vol", text: `${mode === "reps" ? "총 반복" : "총량"} ${fmtMeasure(measure(sets, mode), mode)}` });
      if (sets.length && editIdx == null) recorded.createDiv({ cls: "tlog-note", text: "세트를 누르면 수정·삭제할 수 있습니다" });
    }

    // 이동: 목록으로, 또는 목록 순서상 다음 종목으로
    const nav = el.createDiv({ cls: "tlog-row" });
    const home = nav.createEl("button", { text: "‹ 목록" });
    home.onclick = () => this.goHome();
    const next = nav.createEl("button", { cls: "tlog-next", text: nextEx ? `다음: ${nextEx.name} ›` : "다음 ›" });
    next.disabled = !nextEx;
    next.onclick = () => { if (nextEx) this.enterLog(nextEx.id); };

    // 더보기
    const more = el.createEl("button", { cls: "tlog-more", text: this.menuOpen ? "닫기" : "더보기 ⋯" });
    more.setAttribute("aria-expanded", String(this.menuOpen));
    more.onclick = () => { this.menuOpen = !this.menuOpen; this.showHistory = false; this.confirmDelete = false; this.render(); };
    if (this.menuOpen) {
      const menu = el.createDiv({ cls: "tlog-menu" });
      const hb = menu.createEl("button", { text: this.showHistory ? "기록 닫기" : `기록 보기 (${allHist.length}회)` });
      hb.onclick = () => {
        this.showHistory = !this.showHistory; this.pickDate = false; this.renaming = false;
        this.calMonth = monthKey(this.editDate ?? today); this.calDay = null;
        this.render();
      };
      if (this.showHistory) {
        this.renderCalendar(menu, doc, ex, today);
        this.renderHistory(menu, allHist, ex);
      }
      const pb = menu.createEl("button", { text: this.pickDate ? "날짜 고르기 닫기" : "지난 기록 고치기" });
      pb.onclick = () => { this.pickDate = !this.pickDate; this.showHistory = false; this.renaming = false; this.render(); };
      if (this.pickDate) this.renderDatePicker(menu, doc, ex, today);
      const rb = menu.createEl("button", { text: this.renaming ? "이름 바꾸기 취소" : "이름 바꾸기" });
      rb.onclick = () => { this.renaming = !this.renaming; this.showHistory = false; this.pickDate = false; this.render(); };
      if (this.renaming) {
        const form = menu.createDiv({ cls: "tlog-newex" });
        const nameIn = form.createEl("input", { cls: "tlog-nameinput", type: "text" });
        nameIn.value = ex.name;
        const save = form.createEl("button", { text: "저장" });
        save.disabled = this.busy;
        save.onclick = () => void this.renameExercise(ex.id, nameIn.value);
        nameIn.onkeydown = (e: KeyboardEvent) => { if (e.key === "Enter") void this.renameExercise(ex.id, nameIn.value); };
        window.setTimeout(() => nameIn.focus(), 0);
      }
      const mb = menu.createEl("button", { text: this.merging ? "합치기 취소" : "다른 종목과 합치기" });
      mb.onclick = () => { this.merging = !this.merging; this.mergeTo = null; this.render(); };
      if (this.merging) this.renderMerge(menu, doc, ex, allHist.length);
      // 루틴: 이 종목을 어느 날에 할지. 누르면 바로 저장되고 홈의 "오늘" 묶음이 따라간다.
      const routineRow = menu.createDiv({ cls: "tlog-today" });
      routineRow.createSpan({ cls: "tlog-today-label", text: "루틴" });
      for (const d of doc.days) {
        const b = routineRow.createEl("button", { cls: "tlog-setbtn", text: d.name });
        if (ex.routine === d.key) b.addClass("is-selected");
        b.disabled = this.busy;
        b.onclick = () => void this.setRoutine(ex.id, d.key);
      }
      // 기타·종합, 하이브리드: 어느 날에나 하는 종목(순환에 끼지 않음). 없음: 어느 묶음에도 넣지 않음.
      for (const [key, name, on] of [["any", ANY_NAME, !!ex.any], ["hybrid", HYBRID_NAME, !!ex.hybrid]] as [string, string, boolean][]) {
        const b = routineRow.createEl("button", { cls: "tlog-setbtn", text: name });
        if (on) b.addClass("is-selected");
        b.disabled = this.busy;
        b.onclick = () => void this.setRoutine(ex.id, key);
      }
      const noneBtn = routineRow.createEl("button", { cls: "tlog-setbtn", text: "없음" });
      if (!ex.any && !ex.hybrid && !ex.routine) noneBtn.addClass("is-selected");
      noneBtn.disabled = this.busy;
      noneBtn.onclick = () => void this.setRoutine(ex.id, null);
      const editBtn = routineRow.createEl("button", { cls: "tlog-link", text: this.editingDays ? "편집 닫기" : "날 편집" });
      editBtn.onclick = () => { this.editingDays = !this.editingDays; this.render(); };
      if (this.editingDays) this.renderDayEditor(menu, doc);
      // 무게 칸: 이 기계가 몇 kg씩 올라가는지. 누르면 바로 저장되고 무게 −/+ 가 따라간다.
      if (!ex.check) {
        const stepRow = menu.createDiv({ cls: "tlog-today" });
        stepRow.createSpan({ cls: "tlog-today-label", text: ex.band ? "밴드 칸" : "무게 칸" });
        for (const v of STEP_CHOICES) {
          const b = stepRow.createEl("button", { cls: "tlog-setbtn", text: ex.band ? String(v) : `${v} kg` });
          if (v === step) b.addClass("is-selected");
          b.disabled = this.busy;
          b.onclick = () => void this.setStep(ex.id, v);
        }
      }
      // 기록 방식: 무게·횟수를 적을지, 밴드 숫자·횟수를 적을지, 했다·안 했다만 표시할지. 누르면 바로 저장된다(지난 기록은 그대로).
      const kindRow = menu.createDiv({ cls: "tlog-today" });
      kindRow.createSpan({ cls: "tlog-today-label", text: "기록 방식" });
      const kind: Kind = ex.check ? "check" : ex.band ? "band" : "kg";
      for (const [label, k] of [["무게·횟수", "kg"], ["밴드", "band"], ["했다만", "check"]] as [string, Kind][]) {
        const b = kindRow.createEl("button", { cls: "tlog-setbtn", text: label });
        if (kind === k) b.addClass("is-selected");
        b.disabled = this.busy;
        b.onclick = () => void this.setKind(ex.id, k);
      }
      const syncBtn = menu.createEl("button", { text: "동기화" });
      syncBtn.onclick = () => { this.plugin.sync(); };
      const delBtn = menu.createEl("button", { cls: "tlog-danger", text: this.confirmDelete ? "정말 삭제? (다시 누르면 삭제)" : `"${ex.name}" 삭제` });
      delBtn.disabled = this.busy;
      delBtn.onclick = () => {
        if (sets.length) { new Notice(ex.check ? "오늘 했다 표시를 먼저 취소하세요" : "오늘 기록이 있는 종목은 세트를 먼저 지우세요"); return; }
        if (!this.confirmDelete) {
          this.confirmDelete = true;
          this.render();
          window.setTimeout(() => { if (this.confirmDelete) { this.confirmDelete = false; this.render(); } }, 4000);
          return;
        }
        this.confirmDelete = false;
        void this.removeExercise(ex.id);
      };
    }
  }

  /** 한 줄: 라벨 [−] 값 [+]. 값을 누르면 입력칸으로 바뀐다. step = 한 번 누를 때 바뀌는 양. */
  private renderStepper(el: HTMLElement, label: string, field: Field, step: number): void {
    const row = el.createDiv({ cls: "tlog-stepper" });
    row.createSpan({ cls: "tlog-stepper-label", text: label });
    const unit = field === "reps" ? "회" : this.band ? "" : "kg";
    const minus = row.createEl("button", { cls: "tlog-step", text: "−" });
    minus.setAttribute("aria-label", `${label} ${step}${unit} 줄이기`);
    if (this.editing === field) {
      const inp = row.createEl("input", { cls: "tlog-valinput", type: "text" });
      inp.inputMode = field === "kg" ? "decimal" : "numeric";
      inp.setAttribute("aria-label", `${label} 직접 입력`);
      inp.value = String(this[field]);
      let done = false;
      const apply = () => {
        if (done) return;
        done = true;
        const raw = inp.value.trim().replace(",", ".");
        const v = Number(raw);
        if (raw !== "" && Number.isFinite(v) && v >= 0) {
          if (field === "kg") this.kg = round2(v);
          else this.reps = Math.max(1, Math.round(v));
        }
        this.editing = null;
        this.render();
      };
      inp.onkeydown = (e: KeyboardEvent) => {
        if (e.key === "Enter") apply();
        if (e.key === "Escape") { done = true; this.editing = null; this.render(); }
      };
      inp.onblur = apply;
      window.setTimeout(() => inp.focus(), 0);
    } else {
      const valBtn = row.createEl("button", { cls: "tlog-value", text: field === "kg" ? kgText(this.kg, this.band) : `${this.reps}회` });
      valBtn.setAttribute("aria-label", `${label} 직접 입력`);
      valBtn.onclick = () => { this.editing = field; this.render(); };
      this.valueEl[field] = valBtn;
    }
    const plus = row.createEl("button", { cls: "tlog-step", text: "+" });
    plus.setAttribute("aria-label", `${label} ${step}${unit} 늘리기`);
    this.bindRepeat(minus, field, -step);
    this.bindRepeat(plus, field, step);
  }

  private renderHistory(el: HTMLElement, hist: HistItem[], ex: Exercise): void {
    const box = el.createDiv({ cls: "tlog-hist" });
    if (!hist.length) { box.createDiv({ cls: "tlog-note", text: "아직 기록이 없습니다" }); return; }
    if (ex.check) { // 했다만 기록하는 종목: 한 날짜만
      box.createDiv({ cls: "tlog-hist-title", text: `한 날 (${hist.length}번)` });
      for (const h of hist.slice(0, HISTORY_ROWS)) box.createDiv({ cls: "tlog-hist-row", text: `${fmtDay(h.date)}  ✓` });
      if (hist.length > HISTORY_ROWS) box.createDiv({ cls: "tlog-note", text: `… 이전 ${hist.length - HISTORY_ROWS}번은 tlog.md에` });
      return;
    }
    const mode = modeOf(hist, ex);
    const word = mode === "reps" ? "총 반복" : "총량";
    box.createDiv({ cls: "tlog-hist-title", text: `날짜별 (세트 = ${word})` });
    for (const h of hist.slice(0, HISTORY_ROWS)) box.createDiv({ cls: "tlog-hist-row", text: `${h.date}  ${fmtSetsTotal(h.sets, mode)}` });
    if (hist.length > HISTORY_ROWS) box.createDiv({ cls: "tlog-note", text: `… 이전 ${hist.length - HISTORY_ROWS}회는 tlog.md에` });
    const period = (p: { label: string; total: number; best: SetRec; sessions: number }) =>
      `${p.label}  ${fmtMeasure(p.total, mode)}  (최고 세트 ${fmtSet(p.best)}, ${p.sessions}세션)`;
    box.createDiv({ cls: "tlog-hist-title", text: `주간 최고 ${word}` });
    for (const p of weeklyTrend(hist, 8, mode)) box.createDiv({ cls: "tlog-hist-row", text: period(p) });
    box.createDiv({ cls: "tlog-hist-title", text: `월간 최고 ${word}` });
    for (const p of monthlyTrend(hist, 6, mode)) box.createDiv({ cls: "tlog-hist-row", text: period(p) });
  }

  // ---------- 쓰기 ----------

  /** 세트 하나를 오늘(또는 고치는 중인 지난 날짜)에 붙인다. 지난 날짜에 새로 만드는 세션은 시각 없음. */
  private async logSet(): Promise<void> {
    if (this.busy) return;
    const exId = this.exId;
    const kg = this.kg ?? 0;
    const reps = this.reps ?? DEFAULT_REPS;
    const today = localDate();
    const date = this.editDate ?? today;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => {
        const s = sessionAt(doc, date, date === today ? localTime() : null);
        let e = s.entries.find(x => x.id === exId);
        if (!e) { e = { id: exId, sets: [] }; s.entries.push(e); }
        e.sets.push({ kg, reps });
      });
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `기록 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 했다만 기록하는 종목: 오늘(또는 고치는 중인 지난 날짜)에 했다·안 했다를 표시한다. */
  private async toggleDone(on: boolean): Promise<void> {
    if (this.busy) return;
    const exId = this.exId;
    const today = localDate();
    const date = this.editDate ?? today;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => setDone(doc, exId, date, on, date === today ? localTime() : null));
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `기록 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 기록 버튼 글자: "기록   60 kg × 8회", 밴드 종목은 "기록   밴드 50 × 12회". */
  private recText(): string {
    return `${this.recLabel}   ${this.band ? "밴드 " : ""}${kgText(this.kg, this.band)} × ${this.reps}회`;
  }

  /** 더보기 → 기록 방식: 무게·횟수, 밴드, 했다만 중 하나. */
  private async setKind(id: string, kind: Kind): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => {
        const ok = kind === "check" ? setCheck(doc, id, true) : setCheck(doc, id, false) && setBand(doc, id, kind === "band");
        if (!ok) throw new Error("그 종목이 이미 없습니다");
      });
      this.plugin.lastWriteAt = Date.now();
      this.editSet = null;
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `기록 방식 저장 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 그날의 i번째 세트를 현재 무게·횟수로 바꾼다. */
  private async updateSet(i: number): Promise<void> {
    if (this.busy) return;
    const exId = this.exId;
    const kg = this.kg ?? 0;
    const reps = this.reps ?? DEFAULT_REPS;
    const date = this.editDate ?? localDate();
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => {
        const e = doc.sessions.find(x => x.date === date)?.entries.find(x => x.id === exId);
        if (!e || i >= e.sets.length) throw new Error("그 세트가 이미 없습니다");
        e.sets[i] = { kg, reps };
      });
      this.plugin.lastWriteAt = Date.now();
      this.editSet = null;
      this.valFor = "";
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `수정 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 그날의 i번째 세트를 지운다. 종목·블록이 비면 그 줄도 지운다. */
  private async deleteSet(i: number): Promise<void> {
    if (this.busy) return;
    const exId = this.exId;
    const date = this.editDate ?? localDate();
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => {
        const s = doc.sessions.find(x => x.date === date);
        const e = s?.entries.find(x => x.id === exId);
        if (!s || !e || i >= e.sets.length) return;
        e.sets.splice(i, 1);
        if (!e.sets.length) s.entries.splice(s.entries.indexOf(e), 1);
        if (!s.entries.length && !s.run) doc.sessions.splice(doc.sessions.indexOf(s), 1); // 러닝 체크가 있으면 그날은 남긴다
      });
      this.plugin.lastWriteAt = Date.now();
      this.editSet = null;
      this.valFor = "";
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `지우기 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 새 종목을 파일에 저장하고 그 종목의 기록 화면으로 간다. */
  private async addExercise(name: string): Promise<void> {
    if (this.busy) return;
    if (!name.trim()) { new Notice("종목 이름을 입력하세요"); return; }
    if (this.nameTaken(name)) return;
    let newId = "";
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => {
        const ex = newExercise(doc, name);
        doc.exercises.push(ex);
        newId = ex.id;
      });
      this.plugin.lastWriteAt = Date.now();
      // 파일을 다시 읽은 뒤 그려야 새 종목이 보이므로 상태만 바꾸고 load()에 맡긴다.
      this.logMode = true;
      this.exId = newId;
      this.homeChosen = false;
      this.valFor = "";
      this.resetPanels();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `종목 추가 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 종목을 파일에서 삭제(기록 없음) 또는 숨김(기록 있음)하고 목록으로 간다. */
  private async removeExercise(id: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    const out = { result: "missing" as "deleted" | "hidden" | "missing" };
    try {
      await updateDoc(this.app, (doc) => { out.result = removeExercise(doc, id); });
      this.plugin.lastWriteAt = Date.now();
      new Notice(out.result === "hidden" ? "지난 기록이 있어 목록에서만 숨겼습니다 (홈의 \"숨긴 종목\"에서 복원)" : "종목을 삭제했습니다");
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `삭제 실패: ${String(e)}`);
    }
    this.busy = false;
    this.goHome();
    await this.load();
  }

  /** 숨긴 종목을 목록에 되돌린다. */
  private async restoreHidden(id: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => { restoreExercise(doc, id); });
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `복원 실패: ${String(e)}`);
    }
    this.busy = false;
    this.showHidden = false;
    this.homeChosen = true; // 홈에서 관리 중이므로 오늘 기록 화면으로 튀지 않게
    await this.load();
  }

  /** 종목의 표시 이름을 바꾼다. id는 그대로. */
  private async renameExercise(id: string, name: string): Promise<void> {
    if (this.busy) return;
    if (!name.trim()) { new Notice("종목 이름을 입력하세요"); return; }
    if (this.nameTaken(name, id)) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => { if (!renameExercise(doc, id, name)) throw new Error("그 종목이 이미 없습니다"); });
      this.plugin.lastWriteAt = Date.now();
      this.resetPanels(); // 더보기를 닫고 기록 화면으로
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `이름 바꾸기 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 홈에 보일 오늘의 루틴 날: 칩으로 바꿨으면 그것, 아니면 순서대로 자동. 루틴에 넣은 종목이 없으면 null. */
  private shownDay(doc: Doc, today: string): string | null {
    const auto = todayDay(doc, today);
    const pick = this.dayPick && doc.days.some(d => d.key === this.dayPick) ? this.dayPick : null; // 지운 날을 골라 뒀으면 무시
    return auto && (pick ?? auto);
  }

  /** 더보기 → 루틴 → 날 편집: 날마다 이름 칸·↑·삭제, 맨 아래 새 날 추가. 고칠 때마다 바로 저장되고 편집은 열린 채로. */
  private renderDayEditor(el: HTMLElement, doc: Doc): void {
    const box = el.createDiv({ cls: "tlog-add" });
    box.createDiv({ cls: "tlog-note", text: "위에서부터 순서대로 돕니다. 이름을 고치고 저장, ↑로 순서를 바꾸고, 날을 지우면 그 날에 넣은 종목은 루틴에서 빠집니다(기록은 그대로). \"러닝\"을 켠 날은 러닝한 날 함께 채운 것으로 쳐서 순서에서 건너뜁니다." });
    doc.days.forEach((d, i) => {
      const row = box.createDiv({ cls: "tlog-newex" });
      const inp = row.createEl("input", { cls: "tlog-nameinput", type: "text" });
      inp.value = d.name;
      const save = () => { if (inp.value.trim() && inp.value.trim() !== d.name) void this.editDays(x => { renameDay(x, d.key, inp.value); }); };
      inp.onkeydown = (e: KeyboardEvent) => { if (e.key === "Enter") save(); };
      const ok = row.createEl("button", { text: "저장" });
      ok.disabled = this.busy;
      ok.onclick = save;
      const up = row.createEl("button", { text: "↑" });
      up.disabled = this.busy || i === 0;
      up.onclick = () => void this.editDays(x => moveDay(x, d.key, -1));
      const run = row.createEl("button", { cls: "tlog-setbtn", text: "러닝" });
      if (doc.runDay === d.key) run.addClass("is-selected");
      run.disabled = this.busy;
      run.onclick = () => void this.editDays(x => { setRunDay(x, x.runDay === d.key ? null : d.key); });
      const del = row.createEl("button", { cls: "tlog-danger", text: "삭제" });
      del.disabled = this.busy;
      del.onclick = () => void this.editDays(x => {
        const n = removeDay(x, d.key);
        new Notice(n ? `"${d.name}" 삭제 · 종목 ${n}개가 루틴에서 빠졌습니다` : `"${d.name}" 삭제`);
      });
    });
    const add = box.createDiv({ cls: "tlog-newex" });
    const addIn = add.createEl("input", { cls: "tlog-nameinput", type: "text", placeholder: "새 날 이름 (예: 팔)" });
    const addBtn = add.createEl("button", { text: "+ 추가" });
    addBtn.disabled = this.busy;
    const doAdd = () => { if (addIn.value.trim()) void this.editDays(x => { addDay(x, addIn.value); }); };
    addBtn.onclick = doAdd;
    addIn.onkeydown = (e: KeyboardEvent) => { if (e.key === "Enter") doAdd(); };
  }

  /** 루틴 날 목록을 고쳐(또는 홈 배너의 정리를) 저장한다. 더보기·편집은 열어 둔 채로. */
  private async editDays(mutate: (doc: Doc) => void, what: string = "루틴 날 저장"): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, mutate);
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `${what} 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 종목의 묶음을 저장한다. 날 key면 그 루틴 날, "any"면 기타·종합, "hybrid"면 하이브리드, null이면 어느 묶음에도 넣지 않는다. */
  private async setRoutine(id: string, key: string | null): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => {
        const ok = key === "any" ? setAnyDay(doc, id, true) : key === "hybrid" ? setHybrid(doc, id, true)
          : setAnyDay(doc, id, false) && setHybrid(doc, id, false) && setRoutine(doc, id, key);
        if (!ok) throw new Error("그 종목이 이미 없습니다");
      });
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `루틴 저장 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 그 날짜의 러닝 체크를 켜거나 끈다. 오늘이면 지금 시각과 홈에 보이는 루틴 날을 함께 적는다(러닝만 한 날도 순환이 넘어가도록). */
  private async toggleRun(date: string, on: boolean, day: string | null): Promise<void> {
    if (this.busy) return;
    const isToday = date === localDate();
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => setRun(doc, date, on, isToday ? localTime() : null, isToday ? day : null));
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `러닝 저장 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 종목의 무게 칸을 저장한다. 더보기는 열어 둔 채로(선택이 바뀐 걸 바로 보이게). */
  private async setStep(id: string, kg: number): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => { if (!setStep(doc, id, kg)) throw new Error("그 종목이 이미 없습니다"); });
      this.plugin.lastWriteAt = Date.now();
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `무게 칸 저장 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /**
   * 달력(홈의 "달력", 또는 종목 화면의 기록 보기). 운동한 날은 점, 러닝한 날은 밑줄, 종목 화면에서 열면 그 종목을 한 날은 강조.
   * 날짜를 누르면 그날 종목·합계와 러닝 체크가 아래에 나오고, 종목을 누르면 그 날짜의 기록 화면(오늘이면 평소 화면)으로 간다.
   * 종목 화면에서 열었으면 안 한 날에도 그 종목을 넣을 수 있고, 홈에서 열었으면 "+ 이 날에 운동 추가"로 아무 종목이나 넣는다. 미래 날짜는 못 누른다.
   */
  private renderCalendar(el: HTMLElement, doc: Doc, ex: Exercise | null, today: string): void {
    const month = this.calMonth || monthKey(today);
    const byDate = new Map(doc.sessions.map(s => [s.date, s] as [string, Session]));
    const box = el.createDiv({ cls: "tlog-cal" });
    const head = box.createDiv({ cls: "tlog-cal-head" });
    const prev = head.createEl("button", { cls: "tlog-link", text: "‹" });
    prev.onclick = () => { this.calMonth = shiftMonth(month, -1); this.calDay = null; this.render(); };
    head.createSpan({ text: `${month.slice(0, 4)}년 ${Number(month.slice(5, 7))}월` });
    const next = head.createEl("button", { cls: "tlog-link", text: "›" });
    next.disabled = month >= monthKey(today);
    next.onclick = () => { this.calMonth = shiftMonth(month, 1); this.calDay = null; this.render(); };
    const grid = box.createDiv({ cls: "tlog-cal-grid" });
    for (const w of "월화수목금토일") grid.createSpan({ cls: "tlog-cal-wd", text: w });
    for (const week of monthWeeks(month)) {
      for (const d of week) {
        const s = byDate.get(d);
        const cell = grid.createEl("button", { cls: "tlog-cal-day", text: String(Number(d.slice(8, 10))) });
        if (monthKey(d) !== month) cell.addClass("is-other");
        if (s) cell.addClass("has-session");
        if (ex && s?.entries.some(e => e.id === ex.id)) cell.addClass("has-ex");
        if (s?.run) cell.addClass("has-run");
        if (d === today) cell.addClass("is-today");
        if (d === this.calDay) cell.addClass("is-selected");
        cell.disabled = d > today;
        cell.onclick = () => { this.calDay = this.calDay === d ? null : d; this.render(); };
      }
    }
    box.createDiv({ cls: "tlog-note", text: ex ? `● 운동한 날 · 굵게 = ${ex.name} · 밑줄 = 러닝` : "● 운동한 날 · 밑줄 = 러닝 · 날짜를 누르면 그날 기록과 러닝 체크" });
    if (!this.calDay) return;

    // 누른 날짜: 그날 종목과 합계. 누르면 그 날짜·그 종목의 기록 화면으로.
    const day = this.calDay;
    const s = byDate.get(day);
    const panel = box.createDiv({ cls: "tlog-add" });
    panel.createDiv({ cls: "tlog-hist-title", text: `${fmtDay(day)}${s?.time ? ` · ${s.time} 시작` : ""}` });
    const go = (id: string) => { this.editDate = day === today ? null : day; this.enterLog(id); };
    for (const en of s?.entries ?? []) {
      const exOf = doc.exercises.find(e => e.id === en.id);
      const mode = modeOf(historyOf(doc.sessions, en.id), exOf);
      const b = panel.createEl("button", { cls: "tlog-pick", text: `${exOf?.name ?? en.id}  ${exOf?.check ? "✓" : fmtSetsTotal(en.sets, mode)}` });
      b.disabled = this.busy || !exOf || exOf.hidden; // 숨긴 종목은 기록 화면을 열 수 없다
      b.onclick = () => go(en.id);
    }
    if (!s) panel.createDiv({ cls: "tlog-note", text: "이 날은 기록이 없습니다" });
    const ran = !!s?.run;
    const runBtn = panel.createEl("button", { cls: ran ? "tlog-run is-on" : "tlog-run", text: ran ? "러닝 ✓" : "러닝 ☐" });
    runBtn.disabled = this.busy;
    runBtn.onclick = () => void this.toggleRun(day, !ran, day === today ? this.shownDay(doc, today) : null);
    if (ex && !s?.entries.some(e => e.id === ex.id)) {
      const add = panel.createEl("button", { cls: "tlog-link", text: `+ 이 날에 ${ex.name} 기록` });
      add.disabled = this.busy;
      add.onclick = () => go(ex.id);
    }
    if (ex) return;

    // 홈 달력: 그날 안 한 종목을 골라 넣는다(기록을 까먹은 날 채우기). 루틴 날별로 묶어서.
    const doneIds = new Set((s?.entries ?? []).map(e => e.id));
    const addable = visibleExercises(doc).filter(e => !doneIds.has(e.id));
    if (!addable.length) return;
    const open = this.calAdd === day;
    const toggle = panel.createEl("button", { cls: "tlog-link", text: open ? "운동 추가 닫기" : "+ 이 날에 운동 추가" });
    toggle.setAttribute("aria-expanded", String(open));
    toggle.onclick = () => { this.calAdd = open ? null : day; this.render(); };
    if (!open) return;
    const groups: [string, Exercise[]][] = [
      ...doc.days.map(d => [d.name, addable.filter(e => e.routine === d.key)] as [string, Exercise[]]),
      [ANY_NAME, addable.filter(e => e.any)],
      [HYBRID_NAME, addable.filter(e => e.hybrid)],
      ["그 밖의 종목", addable.filter(e => !e.any && !e.hybrid && !doc.days.some(d => d.key === e.routine))],
    ];
    for (const [name, exs] of groups) {
      if (!exs.length) continue;
      panel.createDiv({ cls: "tlog-hist-title", text: name });
      for (const e of exs) {
        const b = panel.createEl("button", { cls: "tlog-pick", text: e.name });
        b.disabled = this.busy;
        b.onclick = () => go(e.id);
      }
    }
  }

  /** 더보기 → 다른 종목과 합치기: 상대를 고르고(같은 묶음 먼저), 무엇이 바뀌는지 확인한 뒤 합친다. */
  private renderMerge(el: HTMLElement, doc: Doc, ex: Exercise, days: number): void {
    const box = el.createDiv({ cls: "tlog-add" });
    const to = doc.exercises.find(e => e.id === this.mergeTo);
    if (to) {
      box.createDiv({ cls: "tlog-note", text: `"${ex.name}"의 기록 ${days}일치를 "${to.name}"(으)로 옮기고 "${ex.name}"은(는) 목록에서 없앱니다. 되돌릴 수 없습니다.` });
      const go = box.createEl("button", { cls: "tlog-main", text: "합치기" });
      go.disabled = this.busy;
      go.onclick = () => void this.mergeInto(ex.id, to.id);
      return;
    }
    const near = (e: Exercise): boolean => !!ex.routine && e.routine === ex.routine;
    const list = visibleExercises(doc).filter(e => e.id !== ex.id && sameKind(e, ex));
    box.createDiv({ cls: "tlog-note", text: "어느 종목으로 합칠까요? 고른 종목의 이름이 남습니다." });
    for (const e of [...list.filter(near), ...list.filter(x => !near(x))]) {
      const b = box.createEl("button", { cls: "tlog-pick", text: e.name });
      b.disabled = this.busy;
      b.onclick = () => { this.mergeTo = e.id; this.render(); };
    }
  }

  /** 종목을 다른 종목으로 합치고 남은 종목의 화면으로 간다. */
  private async mergeInto(from: string, to: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await updateDoc(this.app, (doc) => { if (!mergeExercise(doc, from, to)) throw new Error("합칠 수 없는 종목입니다"); });
      this.plugin.lastWriteAt = Date.now();
      this.exId = to;
      this.valFor = "";
      this.resetPanels();
      new Notice("하나로 합쳤습니다");
    } catch (e) {
      new Notice(e instanceof ParseError ? `${LOG_PATH} ${e.message}` : `합치기 실패: ${String(e)}`);
    }
    this.busy = false;
    await this.load();
  }

  /** 더보기 → 지난 기록 고치기: 이 종목을 한 지난 날짜 전부(최신 우선). 누르면 그 날짜의 기록 화면이 된다. */
  private renderDatePicker(el: HTMLElement, doc: Doc, ex: Exercise, today: string): void {
    const box = el.createDiv({ cls: "tlog-add" });
    const hist = historyOf(doc.sessions, ex.id);
    const mode = modeOf(hist, ex);
    const past = hist.filter(h => h.date !== today);
    if (!past.length) { box.createDiv({ cls: "tlog-note", text: "이 종목의 지난 기록이 없습니다" }); return; }
    box.createDiv({ cls: "tlog-note", text: ex.check ? "이 종목을 한 날짜입니다. 누르면 그 날짜의 화면이 열리고, 했다 표시를 취소할 수 있습니다." : "이 종목을 한 날짜입니다. 누르면 그 날짜의 기록 화면이 열리고, 세트를 추가·수정·삭제하면 그 날짜로 저장됩니다." });
    for (const h of past) {
      const b = box.createEl("button", { cls: "tlog-pick", text: `${fmtDay(h.date)}  ${ex.check ? "✓" : fmtSetsTotal(h.sets, mode)}` });
      b.disabled = this.busy;
      b.onclick = () => { this.editDate = h.date; this.valFor = ""; this.resetPanels(); this.render(); };
    }
  }

  // ---------- −/+ 길게 누르기 ----------

  /** delta = 한 번에 더할 양(무게는 그 종목의 칸, 횟수는 ±1). */
  private bindRepeat(btn: HTMLElement, field: Field, delta: number): void {
    const step = () => {
      if (field === "kg") this.kg = Math.max(0, round2((this.kg ?? 0) + delta));
      else this.reps = Math.max(1, (this.reps ?? DEFAULT_REPS) + delta);
      const v = this.valueEl[field];
      if (v) v.setText(field === "kg" ? kgText(this.kg, this.band) : `${this.reps}회`);
      if (this.recEl) this.recEl.setText(this.recText());
    };
    this.registerDomEvent(btn, "pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      this.stopRepeat();
      try { btn.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
      step();
      let count = 0;
      this.repeatTimer = window.setTimeout(() => {
        this.repeatInterval = window.setInterval(() => {
          if (++count > REPEAT_MAX) { this.stopRepeat(); return; }
          step();
        }, REPEAT_EVERY);
      }, REPEAT_DELAY);
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"] as const) {
      this.registerDomEvent(btn, ev, () => this.stopRepeat());
    }
  }

  private stopRepeat(): void {
    if (this.repeatTimer) { window.clearTimeout(this.repeatTimer); this.repeatTimer = null; }
    if (this.repeatInterval) { window.clearInterval(this.repeatInterval); this.repeatInterval = null; }
  }
}
