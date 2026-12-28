import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BookHeart,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  LoaderCircle,
  Plus,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import {
  activePatients,
  age,
  birthLine,
  clean,
  dateAt,
  eraYear,
  jp,
  longDate,
  pageSizes,
  parseDate,
  shift,
  type Patient,
  type State,
  type Status,
} from "@shared/schema";

export type Answer = {
  id?: string;
  ids?: string[];
  info?: string;
  code?: string;
  link?: string;
  signedOut?: boolean;
  state?: State;
};
export type Question = { title: string; text: string; action?: string; danger?: boolean };
export type DeskState = {
  s: State;
  status: Map<string, Status>;
  // What the signed-in person may do now, including the plan's read-only period.
  can: boolean;
  canDelete: boolean;
  admin: boolean;
  manage: boolean;
  act: (action: string, data?: any, done?: string) => Promise<Answer>;
  reload: () => Promise<State | undefined>;
  ask: (q: Question) => Promise<boolean>;
  notify: (text: string, bad?: boolean) => void;
  download: (type: string, extra?: object) => Promise<void>;
  leave: (notice?: string) => Promise<void>;
};
export const Context = createContext<DeskState>(null as unknown as DeskState);
export const useDesk = () => useContext(Context);

// Forms with unsaved input ask before the screen is changed.
type Guard = () => Promise<boolean>;
const guards = new Set<Guard>();
export const passGuard = async () => {
  const last = Array.from(guards).at(-1);
  return !last || (await last());
};
// While a form page has unsaved input, one spare history entry sits on top of it, so that the
// browser's back button first arrives at the same page and can ask as well.
let spare = false;
const dropSpare = () =>
  new Promise<void>((resolve) => {
    spare = false;
    window.addEventListener("popstate", () => resolve(), { once: true });
    window.history.back();
  });
export async function go(path: string, { force = false, replace = false } = {}) {
  if (!force && !(await passGuard())) return;
  guards.clear();
  if (spare) await dropSpare();
  const same = path === window.location.pathname + window.location.search;
  navigate(path, { replace: replace || same });
}
export function useGuard(dirty: boolean, page = false) {
  const { ask } = useDesk();
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!dirty) return;
    const here = window.location.href;
    const check: Guard = () =>
      latest.current({
        title: "入力内容を破棄しますか？",
        text: "保存していない入力があります。このまま移動すると、入力した内容は残りません。",
        action: "破棄して移動",
        danger: true,
      });
    const cover = () => {
      window.history.pushState(null, "", here);
      spare = true;
    };
    const back = async () => {
      if (!spare || window.location.href !== here) return;
      spare = false;
      if (await check()) {
        guards.clear();
        window.history.back();
      } else cover();
    };
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    guards.add(check);
    window.addEventListener("beforeunload", warn);
    if (page) {
      cover();
      window.addEventListener("popstate", back);
    }
    return () => {
      guards.delete(check);
      window.removeEventListener("beforeunload", warn);
      if (!page) return;
      window.removeEventListener("popstate", back);
      if (spare && window.location.href === here) dropSpare();
      else spare = false;
    };
  }, [dirty, page]);
}
export function A({
  to,
  children,
  onClick,
  ...rest
}: { to: string; children: React.ReactNode; onClick?: () => void } & Omit<
  React.AnchorHTMLAttributes<HTMLAnchorElement>,
  "href" | "onClick"
>) {
  return (
    <Link
      {...rest}
      href={to}
      onClick={(e: React.MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
        e.preventDefault();
        onClick?.();
        go(to);
      }}
    >
      {children}
    </Link>
  );
}
export function Wordmark({ to = "/", onClick }: { to?: string; onClick?: () => void }) {
  return (
    <A className="wordmark" to={to} aria-label="訪看しおり ホーム" onClick={onClick}>
      <BookHeart strokeWidth={2.2} />
      <span>
        訪看<b>しおり</b>
      </span>
    </A>
  );
}
export const Spinner = () => <LoaderCircle className="spin" size={18} aria-label="処理中" />;
export const Loading = ({ text = "読み込んでいます" }) => (
  <div className="loading-view" aria-live="polite">
    <Spinner />
    {text}
  </div>
);
export function Message({ text, bad = false }: { text?: string; bad?: boolean }) {
  if (!text) return null;
  return (
    <div role={bad ? "alert" : "status"} className={"message " + (bad ? "error" : "")}>
      {bad ? <CircleAlert size={17} /> : <CheckCircle2 size={17} />}
      <span>{text}</span>
    </div>
  );
}
export function Advice({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <div className="advice" role="note">
      <TriangleAlert size={16} />
      <ul>
        {list.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </div>
  );
}
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : "処理に失敗しました。もう一度お試しください。");
export function useWork() {
  const [working, setWorking] = useState(false),
    [error, setError] = useState("");
  const alive = useRef(true),
    active = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function run<T>(f: () => Promise<T>): Promise<T | undefined> {
    if (active.current) return;
    active.current = true;
    setError("");
    setWorking(true);
    try {
      return await f();
    } catch (e) {
      if (alive.current) setError(errMsg(e));
    } finally {
      active.current = false;
      if (alive.current) setWorking(false);
    }
  }
  return { working, error, run, setError };
}

// ---- Dialogs ----
let openModals = 0,
  priorOverflow = "";
export function Modal({
  title,
  children,
  foot,
  onClose,
  size = "md",
  busy = false,
  keep = false,
}: {
  title: string;
  children: React.ReactNode;
  foot?: React.ReactNode;
  onClose: () => void;
  size?: "sm" | "md" | "lg" | "viewer";
  busy?: boolean;
  // With input in the dialog, only its buttons close it, not a click outside or the Escape key.
  keep?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null),
    key = useId();
  const latest = useRef({ onClose, busy: busy || keep });
  latest.current = { onClose, busy: busy || keep };
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null,
      el = panel.current!;
    if (openModals++ === 0) {
      priorOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    el.focus({ preventScroll: true });
    const press = (e: KeyboardEvent) => {
      if (Array.from(document.querySelectorAll(".modal")).at(-1) !== el) return;
      if (e.key === "Escape" && !e.defaultPrevented && !latest.current.busy) {
        e.preventDefault();
        latest.current.onClose();
      }
      if (e.key !== "Tab") return;
      const targets = Array.from(
        el.querySelectorAll<HTMLElement>(
          "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary,[tabindex='0']",
        ),
      ).filter((t) => t.offsetParent !== null);
      const first = targets[0],
        last = targets.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", press);
    return () => {
      if (--openModals === 0) document.body.style.overflow = priorOverflow;
      document.removeEventListener("keydown", press);
      if (prior?.isConnected) prior.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy && !keep) onClose();
      }}
    >
      <div ref={panel} className={"modal " + size} role="dialog" tabIndex={-1} aria-modal="true" aria-labelledby={key}>
        <div className="modal-heading">
          <h2 id={key}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="閉じる" onClick={onClose} disabled={busy}>
            <X size={21} />
          </button>
        </div>
        <div className="modal-scroll">{children}</div>
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}
export function Confirm({ title, text, action = "OK", danger, answer }: Question & { answer: (ok: boolean) => void }) {
  return (
    <Modal
      title={title}
      size="sm"
      onClose={() => answer(false)}
      foot={
        <div className="inline end">
          <button type="button" className="btn" onClick={() => answer(false)}>
            キャンセル
          </button>
          <button type="button" className={danger ? "btn danger-bg" : "btn primary"} onClick={() => answer(true)}>
            {action}
          </button>
        </div>
      }
    >
      <p className="prose">{text}</p>
    </Modal>
  );
}

// ---- Form parts ----
type FieldProps = {
  title: string;
  wide?: boolean;
  req?: boolean;
  hint?: React.ReactNode;
  error?: string;
};
export const Label = ({ title, req }: { title: string; req?: boolean }) => (
  <>
    {title}
    {req && (
      <em className="req" aria-label="必須">
        *
      </em>
    )}
  </>
);
const Below = ({ hint, error }: { hint?: React.ReactNode; error?: string }) =>
  error ? (
    <small className="danger" role="alert">
      {error}
    </small>
  ) : hint ? (
    <small>{hint}</small>
  ) : null;
export function F({ title, children, wide, req, hint, error }: FieldProps & { children: React.ReactNode }) {
  return (
    <label className={"field " + (wide ? "wide" : "")}>
      <span className="label">
        <Label title={title} req={req} />
      </span>
      {children}
      <Below hint={hint} error={error} />
    </label>
  );
}
// The messages of a failed check, by field.
export const problemsOf = (issues: { path: PropertyKey[]; message: string }[]) =>
  Object.fromEntries([...issues].reverse().map((i) => [String(i.path[0] ?? ""), i.message])) as Record<string, string>;
export const showProblem = () =>
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>("[aria-invalid='true']");
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "center" });
  });
export const Options = ({ list }: { list: readonly string[] }) => (
  <>
    {list.map((t) => (
      <option key={t} value={t}>
        {t}
      </option>
    ))}
  </>
);
export function Pick({
  value,
  change,
  children,
  label,
  className = "",
  ...rest
}: {
  value: string;
  change: (v: string) => void;
  children: React.ReactNode;
  label?: string;
  className?: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <span className={"pick " + className}>
      <select value={value} aria-label={label} onChange={(e) => change(e.target.value)} {...rest}>
        {children}
      </select>
      <ChevronDown size={15} />
    </span>
  );
}
type Entry<T> = FieldProps & { value: string; change: (v: string) => void } & Omit<T, "value" | "onChange" | "title">;
export function Text({
  value,
  change,
  title,
  req,
  wide,
  hint,
  error,
  ...input
}: Entry<React.InputHTMLAttributes<HTMLInputElement>>) {
  return (
    <F {...{ title, req, wide, hint, error }}>
      <input {...input} value={value} required={req} aria-invalid={!!error} onChange={(e) => change(e.target.value)} />
    </F>
  );
}
export function Area({
  value,
  change,
  title,
  req,
  wide,
  hint,
  error,
  ...input
}: Entry<React.TextareaHTMLAttributes<HTMLTextAreaElement>>) {
  return (
    <F {...{ title, req, wide, hint, error }}>
      <textarea
        {...input}
        value={value}
        required={req}
        aria-invalid={!!error}
        onChange={(e) => change(e.target.value)}
      />
    </F>
  );
}
// Closes a small popup when the person clicks elsewhere or presses Escape.
function usePopup(open: boolean, close: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  // A popup near the bottom of the window is scrolled into view, clear of the save bar.
  useLayoutEffect(() => {
    if (open) box.current?.querySelector(".calendar, .person-menu")?.scrollIntoView({ block: "nearest" });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) latest.current();
    };
    const press = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", press, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", press, true);
    };
  }, [open]);
  return box;
}
const pad = (n: number) => String(n).padStart(2, "0");
const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
// Dates can be typed in Western or Japanese years, or picked from a calendar that shows both.
export function DateInput({
  title,
  value,
  change,
  req = false,
  min = "1900-01-01",
  max = "2099-12-31",
  start,
  hint,
  error,
}: FieldProps & {
  value: string;
  change: (v: string) => void;
  min?: string;
  max?: string;
  // The month shown first while no date has been entered.
  start?: string;
}) {
  const [text, setText] = useState(longDate(value)),
    [bad, setBad] = useState(""),
    [open, setOpen] = useState(false);
  const [month, setMonth] = useState((value || start || dateAt()).slice(0, 7));
  const id = useId(),
    grid = useRef<HTMLDivElement>(null);
  const box = usePopup(open, () => setOpen(false));
  useEffect(() => {
    if (value || !bad) setText(longDate(value));
    if (value) {
      setBad("");
      setMonth(value.slice(0, 7));
    }
  }, [value]);
  const settle = () => {
    if (!text.trim()) {
      setBad("");
      if (value) change("");
      return;
    }
    const date = parseDate(text);
    if (!date) setBad("日付を読み取れません。例：1952年9月12日、昭和27年9月12日、S27.9.12");
    else if (date < min || date > max)
      setBad(
        date > max
          ? longDate(max) + "以前の日付を入力してください。"
          : longDate(min) + "以降の日付を入力してください。",
      );
    else {
      setBad("");
      setText(longDate(date));
      if (date !== value) change(date);
      return;
    }
    if (value) change("");
  };
  const choose = (date: string) => {
    setBad("");
    setText(longDate(date));
    change(date);
    setOpen(false);
  };
  const [y, m] = month.split("-").map(Number);
  const turn = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
    if (d >= min.slice(0, 7) && d <= max.slice(0, 7)) setMonth(d);
  };
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(),
    size = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const years = Array.from({ length: +max.slice(0, 4) - +min.slice(0, 4) + 1 }, (_, i) => +min.slice(0, 4) + i);
  const move = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const from = (e.target as HTMLElement).dataset.date;
    if (!step || !from) return;
    e.preventDefault();
    const next = shift(from, step);
    if (next < min || next > max) return;
    setMonth(next.slice(0, 7));
    requestAnimationFrame(() => grid.current?.querySelector<HTMLElement>(`[data-date="${next}"]`)?.focus());
  };
  return (
    <div className="field date-field" ref={box}>
      <label className="label" htmlFor={id}>
        <Label title={title} req={req} />
      </label>
      <div className="date-entry">
        <input
          id={id}
          value={text}
          required={req}
          autoComplete="off"
          placeholder="例：1952年9月12日、S27.9.12"
          aria-invalid={!!(bad || error)}
          onChange={(e) => {
            setText(e.target.value);
            const date = parseDate(e.target.value);
            // Apply a complete date immediately so that a submit button right after typing works.
            if (date && date >= min && date <= max && date !== value) change(date);
          }}
          onBlur={settle}
          onKeyDown={(e) => {
            if (e.key === "Enter") settle();
          }}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label={title + "をカレンダーから選ぶ"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Calendar size={17} />
        </button>
      </div>
      {open && (
        <div className="calendar" role="dialog" aria-label={title + "のカレンダー"}>
          <div className="calendar-head">
            <button type="button" className="icon-btn" aria-label="前の月" onClick={() => turn(-1)}>
              <ChevronLeft size={17} />
            </button>
            <Pick value={String(y)} change={(v) => setMonth(v + "-" + pad(m))} label="年">
              {years.map((n) => (
                <option key={n} value={n}>
                  {n}年（{eraYear(n)}）
                </option>
              ))}
            </Pick>
            <Pick value={String(m)} change={(v) => setMonth(y + "-" + pad(+v))} label="月">
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}月
                </option>
              ))}
            </Pick>
            <button type="button" className="icon-btn" aria-label="次の月" onClick={() => turn(1)}>
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="calendar-grid" ref={grid} onKeyDown={move}>
            {weekdays.map((w) => (
              <span key={w}>{w}</span>
            ))}
            {Array.from({ length: first }, (_, i) => (
              <i key={i} />
            ))}
            {Array.from({ length: size }, (_, i) => {
              const date = month + "-" + pad(i + 1);
              return (
                <button
                  type="button"
                  key={date}
                  data-date={date}
                  className={date === value ? "on" : ""}
                  disabled={date < min || date > max}
                  aria-label={longDate(date) + "（" + jp(date) + "）"}
                  aria-pressed={date === value}
                  onClick={() => choose(date)}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <Below hint={[jp(value), hint].filter(Boolean).join("・")} error={bad || error} />
    </div>
  );
}
export const personLine = (p: Pick<Patient, "birth">) =>
  birthLine(p.birth) + (p.birth ? "・" + age(p.birth) + "歳" : "");
// Patients can share a name, so the date of birth is always shown next to it.
export function PatientPicker({
  title,
  value,
  change,
  req = false,
  hint,
  error,
  all = false,
  exclude = "",
  keep = "",
}: FieldProps & {
  value: string;
  change: (id: string) => void;
  // Include patients whose care has ended.
  all?: boolean;
  exclude?: string;
  // A patient who stays selectable even after care has ended, such as the one already on a record.
  keep?: string;
}) {
  const { s } = useDesk();
  const [open, setOpen] = useState(false),
    [word, setWord] = useState(""),
    [at, setAt] = useState(0);
  const id = useId(),
    list = useRef<HTMLUListElement>(null);
  const box = usePopup(open, () => setOpen(false));
  const chosen = s.patients.find((p) => p.id === value);
  const people = useMemo(() => {
    const key = clean(word);
    const active = new Set(activePatients(s).map((p) => p.id));
    return s.patients
      .filter((p) => !p.deleted && (all || active.has(p.id) || p.id === keep))
      .filter((p) => p.id !== exclude && (!key || clean(p.name).includes(key) || clean(p.kana).includes(key)))
      .sort((a, b) => (a.kana || a.name).localeCompare(b.kana || b.name, "ja"));
  }, [s.patients, word, all, exclude, keep]);
  useEffect(() => setAt(0), [word, open]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);
  const choose = (p?: Patient) => {
    if (!p) return;
    change(p.id);
    setOpen(false);
    setWord("");
  };
  return (
    <div className="field person-field" ref={box}>
      <span className="label" id={id}>
        <Label title={title} req={req} />
      </span>
      <button
        type="button"
        className={"person-button " + (chosen ? "" : "unset")}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={id + " " + id + "v"}
        aria-invalid={!!error}
        onClick={() => setOpen(!open)}
      >
        <span id={id + "v"}>
          {chosen ? chosen.name : "患者を選択"}
          {chosen && <small>{birthLine(chosen.birth)}</small>}
        </span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div className="person-menu">
          <div className="find">
            <Search size={16} />
            <input
              autoFocus
              type="search"
              value={word}
              placeholder="患者名またはフリガナで検索"
              aria-label="患者名またはフリガナで検索"
              role="combobox"
              aria-expanded="true"
              aria-controls={id + "l"}
              onChange={(e) => setWord(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setAt((n) => Math.max(0, Math.min(people.length - 1, n + (e.key === "ArrowDown" ? 1 : -1))));
                }
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  choose(people[at]);
                }
              }}
            />
          </div>
          <ul role="listbox" id={id + "l"} ref={list}>
            {people.map((p, i) => (
              <li
                key={p.id}
                role="option"
                aria-selected={p.id === value}
                className={i === at ? "at" : ""}
                onPointerMove={() => setAt(i)}
                onClick={() => choose(p)}
              >
                <b>{p.name}</b>
                <small>
                  {p.kana}　{longDate(p.birth) || "生年月日未登録"}
                </small>
                {p.id === value && <Check size={15} />}
              </li>
            ))}
            {!people.length && (
              <li className="none">{word ? "該当する患者がいません。" : "選択できる患者がいません。"}</li>
            )}
          </ul>
        </div>
      )}
      <Below hint={hint} error={error} />
    </div>
  );
}

// ---- Lists ----
export function Find({ value, change, hint }: { value: string; change: (s: string) => void; hint: string }) {
  return (
    <div className="find">
      <Search size={17} />
      <input
        type="search"
        value={value}
        aria-label={hint}
        placeholder={hint}
        onChange={(e) => change(e.target.value)}
      />
    </div>
  );
}
export function Chips<T extends string>({
  label,
  value,
  change,
  list,
}: {
  label: string;
  value: T;
  change: (v: T) => void;
  list: readonly T[];
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {list.map((t) => (
        <button type="button" key={t} aria-pressed={value === t} onClick={() => change(t)}>
          {t}
        </button>
      ))}
    </div>
  );
}
export function usePages<T>(rows: T[], reset: unknown, first: number = pageSizes[1]) {
  const [size, setSize] = useState(first),
    [page, setPage] = useState(1);
  useEffect(() => setPage(1), [reset, size]);
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    at = Math.min(page, pages);
  return { rows: rows.slice((at - 1) * size, at * size), size, setSize, page: at, pages, setPage, count: rows.length };
}
export function Pager({
  page,
  pages,
  count,
  setPage,
}: {
  page: number;
  pages: number;
  count: number;
  setPage: (n: number) => void;
}) {
  return (
    <div className="pager">
      <span>件数：{count.toLocaleString("ja-JP")}</span>
      <div className="inline">
        <button type="button" className="btn sm-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          前へ
        </button>
        <span aria-label={`${pages}ページ中${page}ページ目`}>
          {page} / {pages}
        </span>
        <button type="button" className="btn sm-btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>
          次へ
        </button>
      </div>
    </div>
  );
}
export function Blank({ title, info, children }: { title: string; info?: string; children?: React.ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {info && <p>{info}</p>}
      {children}
    </div>
  );
}
export const NewButton = ({ to, text }: { to: string; text: string }) => (
  <A className="btn primary" to={to}>
    <Plus size={17} />
    {text}
  </A>
);
export const StatusTag = ({ status, rest = false }: { status?: Status; rest?: boolean }) =>
  status ? (
    <span className="status">
      <span className={"tag " + status.key}>{status.label}</span>
      {rest && status.rest && <small>{status.rest}</small>}
    </span>
  ) : null;
export const PatientTag = ({ status }: { status: Patient["status"] }) => (
  <span
    className={
      "tag " + ({ 介入中: "valid", 一時休止: "soon", 入院中: "blue", 死亡: "open", 終了: "open" }[status] || "open")
    }
  >
    {status}
  </span>
);
// Keeps each date and each name in one piece when a line has to wrap.
export const Units = ({ text }: { text: string }) => (
  <>
    {(text.match(/[^〜　（]*[〜　]|（?[^〜　（]+/g) || []).map((part, i) => (
      <span key={i} className="unit">
        {part}
      </span>
    ))}
  </>
);
export const Row = ({ name, children, wide }: { name: string; children: React.ReactNode; wide?: boolean }) => (
  <div className={wide ? "wide" : ""}>
    <dt>{name}</dt>
    <dd>{children || <span className="muted">未登録</span>}</dd>
  </div>
);
export function PageTitle({
  title,
  desc,
  badge,
  back,
  children,
}: {
  title: string;
  desc?: string;
  badge?: string;
  back?: [string, string];
  children?: React.ReactNode;
}) {
  return (
    <header className="page-title">
      <div>
        {back && (
          <A className="crumb" to={back[0]}>
            <ChevronLeft size={15} />
            {back[1]}
          </A>
        )}
        <h1>
          {title}
          {badge && <span className="tag blue">{badge}</span>}
        </h1>
        {desc && <p>{desc}</p>}
      </div>
      {children && <div className="inline actions">{children}</div>}
    </header>
  );
}
export function Panel({
  title,
  desc,
  actions,
  children,
  id,
  className = "",
  flush = false,
}: {
  title?: string;
  desc?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  id?: string;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={"panel " + className} id={id}>
      {(title || actions) && (
        <div className="panel-head">
          <div>
            {title && <h2>{title}</h2>}
            {desc && <p>{desc}</p>}
          </div>
          {actions && <div className="inline">{actions}</div>}
        </div>
      )}
      <div className={flush ? "panel-flush" : "panel-body"}>{children}</div>
    </section>
  );
}
export function CopyButton({ text, label = "コピー" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard access can be refused, for example in an embedded browser.
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 2200);
  };
  return (
    <button type="button" className="btn sm-btn copy" onClick={copy}>
      {done ? <Check size={15} /> : <Copy size={15} />}
      {label}
      <span role="status">{done && "コピーしました"}</span>
    </button>
  );
}
// A record can be changed by a colleague while its form is open.
export function useOriginal<T>(current: T) {
  const { ask } = useDesk();
  const base = useRef(JSON.stringify(current));
  return async () =>
    JSON.stringify(current) === base.current ||
    (await ask({
      title: "ほかのスタッフが更新しています",
      text: "この画面を開いたあとに、同じ記録が変更されました。このまま保存すると、相手の変更を上書きします。",
      action: "上書きして保存",
      danger: true,
    }));
}
