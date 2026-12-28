import React, { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { BookHeart, CheckCircle2, ChevronDown, CircleAlert, LoaderCircle, Search, X } from "lucide-react";
import { dateValid, jp, nice, parseDate, phase, type Order, type State } from "@shared/schema";

export type Layer = {
  kind:
    | "order"
    | "detail"
    | "patient"
    | "csv"
    | "view"
    | "letter"
    | "memo"
    | "template"
    | "policy"
    | "mail"
    | "sample"
    | "team"
    | "backup";
  id?: string;
  patient?: string;
  next?: boolean;
  letter?: string;
  viewOnly?: boolean;
  ai?: boolean;
  file?: string;
};
export type Answer = { id?: string; ids?: string[]; info?: string; code?: string; state: State };
export type DeskState = {
  s: State;
  can: boolean;
  admin: boolean;
  act: (action: string, data?: any, ok?: string) => Promise<Answer>;
  reload: () => Promise<any>;
  show: (layer: Layer) => void;
  close: () => void;
  clear: () => void;
  ask: (body: string, button?: string, danger?: boolean, title?: string) => Promise<boolean>;
  notify: (msg: string, bad?: boolean) => void;
  download: (type: string, id?: string, extra?: any) => Promise<void>;
};
export const Context = createContext<DeskState>(null as any);
export const useDesk = () => useContext(Context);
export const go = (path: string) => {
  window.location.hash = "#" + path;
};
export function Wordmark({ desk = false, onClick }: { desk?: boolean; onClick?: () => void }) {
  return (
    <a className="wordmark" href={desk ? "#/app" : "#/"} aria-label="訪看しおり ホーム" onClick={onClick}>
      <BookHeart strokeWidth={2.2} />
      <span>
        訪看<b>しおり</b>
      </span>
    </a>
  );
}
export function Spinner() {
  return <LoaderCircle className="spin" size={19} aria-label="処理中" />;
}
export function Message({ text, bad = false }: { text?: string; bad?: boolean }) {
  if (!text) return null;
  return (
    <div role={bad ? "alert" : "status"} className={"message " + (bad ? "error" : "")}>
      {bad ? <CircleAlert size={17} /> : <CheckCircle2 size={17} />}
      <span>{text}</span>
    </div>
  );
}
export const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : "処理に失敗しました。もう一度お試しください。";
export function useWork() {
  const [working, setWorking] = useState(false),
    [error, setError] = useState("");
  const run = async (f: () => Promise<any>) => {
    if (working) return;
    setError("");
    setWorking(true);
    try {
      return await f();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setWorking(false);
    }
  };
  return { working, error, run, setError };
}
let openModals = 0;
let priorOverflow = "";
export function Modal({
  title,
  subtitle,
  children,
  foot,
  onClose,
  size = "md",
  guard = false,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  foot?: React.ReactNode;
  onClose: () => void;
  size?: "sm" | "md" | "lg" | "xl" | "viewer";
  guard?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const key = useId();
  const cb = useRef(onClose);
  cb.current = onClose;
  const blocked = useRef(guard);
  blocked.current = guard;
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    if (openModals++ === 0) {
      priorOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    const el = panel.current;
    el?.focus({ preventScroll: true });
    const keypress = (e: KeyboardEvent) => {
      if (Array.from(document.querySelectorAll(".modal")).at(-1) !== el) return;
      if (e.key === "Escape" && !blocked.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        cb.current();
      }
      if (e.key === "Tab") {
        const targets = Array.from(
          el?.querySelectorAll<HTMLElement>(
            "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex='0']",
          ) || [],
        ).filter((t) => t.offsetParent !== null);
        const a = targets[0],
          b = targets.at(-1);
        if (!a || !b) return;
        if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) {
          e.preventDefault();
          b.focus();
        } else if (!e.shiftKey && document.activeElement === b) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener("keydown", keypress);
    return () => {
      if (--openModals === 0) document.body.style.overflow = priorOverflow;
      document.removeEventListener("keydown", keypress);
      if (prior?.isConnected) prior.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !guard) onClose();
      }}
    >
      <div
        ref={panel}
        className={"modal " + size}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={key}
      >
        <div className="modal-heading">
          <div>
            {subtitle && <div className="muted micro">{subtitle}</div>}
            <h2 id={key}>{title}</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="閉じる" onClick={onClose} disabled={guard}>
            <X size={21} />
          </button>
        </div>
        <div className="modal-scroll">{children}</div>
        {foot && <div className="modal-foot">{foot}</div>}
      </div>
    </div>
  );
}
export function F({
  title,
  children,
  wide = false,
  req = false,
  hint = "",
}: {
  title: string;
  children: React.ReactNode;
  wide?: boolean;
  req?: boolean;
  hint?: string;
}) {
  return (
    <label className={"field " + (wide ? "wide" : "")}>
      <span className="label">
        {title}
        {req && <em className="req">必須</em>}
      </span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Options({ list }: { list: readonly string[] }) {
  return (
    <>
      {list.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </>
  );
}
export function DateField({
  title,
  value,
  change,
  req = false,
  max = "",
  min = "",
  hint = "",
}: {
  title: string;
  value: string;
  change: (v: string) => void;
  req?: boolean;
  max?: string;
  min?: string;
  hint?: string;
}) {
  const [wareki, setWareki] = useState(false);
  const [ey, setEy] = useState("昭和"),
    [year, setYear] = useState(""),
    [month, setMonth] = useState(""),
    [day, setDay] = useState("");
  const id = useId();
  const pieces = (v: string) => {
    const m = jp(v).match(/(明治|大正|昭和|平成|令和)(元|\d+)年(\d+)月(\d+)日/);
    if (m) {
      setEy(m[1]);
      setYear(m[2] === "元" ? "1" : m[2]);
      setMonth(m[3]);
      setDay(m[4]);
    }
  };
  useEffect(() => {
    if (value) pieces(value);
  }, [value]);
  const update = (e: string, y: string, m: string, d: string) => {
    setEy(e);
    setYear(y);
    setMonth(m);
    setDay(d);
    const parsed = parseDate(e + y + "年" + m + "月" + d + "日");
    change(parsed && jp(parsed).startsWith(e) ? parsed : "");
  };
  return (
    <div className="field">
      <div className="line-between">
        <label htmlFor={id} className="label">
          {title}
          {req && <em className="req">必須</em>}
        </label>
        <button type="button" className="link micro" onClick={() => setWareki(!wareki)}>
          {wareki ? "西暦" : "和暦"}で入力
        </button>
      </div>
      {wareki ? (
        <div className="era-row">
          <select id={id} value={ey} onChange={(e) => update(e.target.value, year, month, day)}>
            <Options list={["令和", "平成", "昭和", "大正", "明治"]} />
          </select>
          {[year, month, day].map((v, i) => (
            <input
              aria-label={title + ["年", "月", "日"][i]}
              key={i}
              inputMode="numeric"
              placeholder={["年", "月", "日"][i]}
              value={v}
              maxLength={2}
              onChange={(e) => {
                const w = e.target.value.replace(/\D/g, "");
                update(ey, i === 0 ? w : year, i === 1 ? w : month, i === 2 ? w : day);
              }}
            />
          ))}
        </div>
      ) : (
        <input
          id={id}
          type="date"
          value={value}
          min={min || "1868-01-01"}
          max={max || "2199-12-31"}
          required={req}
          onChange={(e) => change(e.target.value)}
        />
      )}
      {(value || hint || wareki) && (
        <small>
          {dateValid(value)
            ? wareki
              ? nice(value)
              : jp(value)
            : wareki
              ? "和暦の日付を確認してください"
              : ""}{" "}
          {hint}
        </small>
      )}
    </div>
  );
}
export function Find({
  value,
  onChange,
  hint = "患者名・フリガナ・医療機関で検索",
}: {
  value: string;
  onChange: (s: string) => void;
  hint?: string;
}) {
  return (
    <div className="find">
      <Search size={17} />
      <input
        type="search"
        value={value}
        aria-label={hint}
        onChange={(e) => onChange(e.target.value)}
        placeholder={hint}
      />
    </div>
  );
}
export function Filter({
  value,
  change,
  first,
  options,
}: {
  value: string;
  change: (s: string) => void;
  first: string;
  options: readonly string[];
}) {
  return (
    <div className="filter">
      <select aria-label={first} value={value} onChange={(e) => change(e.target.value)}>
        <option value="">{first}</option>
        <Options list={options} />
      </select>
      <ChevronDown size={15} />
    </div>
  );
}
export function Blank({
  title,
  info,
  children,
}: {
  title: string;
  info?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {info && <p>{info}</p>}
      {children}
    </div>
  );
}
export function Status({ order }: { order: Order }) {
  const { s } = useDesk();
  const v = phase(order, s.settings, s.today);
  return <span className={"tag " + v.tone}>{v.label}</span>;
}
export const Step = ({ name }: { name: string }) => (
  <span
    className={"tag " + ({ 不備: "red", 受領: "green", 返送待ち: "blue", 差し替え: "amber" }[name] || "gray")}
  >
    {name}
  </span>
);
export const Row = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="description">
    <dt>{name}</dt>
    <dd>{children || "未登録"}</dd>
  </div>
);
export function PageTitle({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      <div className="inline actions">{children}</div>
    </div>
  );
}
export function Submit({
  text,
  working,
  error,
  onSave,
  cancel,
  children,
}: {
  text: string;
  working: boolean;
  error?: string;
  onSave: () => any;
  cancel: () => void;
  children?: React.ReactNode;
}) {
  return (
    <>
      <Message text={error} bad />
      <div className="inline end form-buttons">
        {children}
        <button type="button" className="btn subtle" disabled={working} onClick={cancel}>
          キャンセル
        </button>
        <button type="button" className="btn primary" disabled={working} onClick={onSave}>
          {working ? <Spinner /> : null}
          {text}
        </button>
      </div>
    </>
  );
}
export function Verify({
  title,
  text,
  action,
  resolve,
  danger,
}: {
  title: string;
  text: string;
  action: string;
  resolve: (a: boolean) => void;
  danger: boolean;
}) {
  return (
    <Modal
      title={title}
      size="sm"
      onClose={() => resolve(false)}
      foot={
        <div className="inline end">
          <button className="btn" onClick={() => resolve(false)}>
            戻る
          </button>
          <button className={danger ? "btn danger-bg" : "btn primary"} onClick={() => resolve(true)}>
            {action}
          </button>
        </div>
      }
    >
      <p className="prose">{text}</p>
    </Modal>
  );
}
