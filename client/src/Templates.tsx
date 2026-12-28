import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { templateInput, type Template } from "@shared/schema";
import { Area, Message, Modal, Panel, problemsOf, showProblem, Spinner, Text, useDesk, useGuard, useWork } from "./ui";

export function useRemoveTemplate() {
  const { s, act, ask, notify } = useDesk();
  return async (t: Template) => {
    if (s.templates.length < 2)
      return notify("テンプレートは1件以上必要です。別のテンプレートを登録してから削除してください。", true);
    if (
      !(await ask({
        title: "「" + t.name + "」を削除しますか？",
        text: "作成済みの依頼文には影響しません。削除したテンプレートは元に戻せません。",
        action: "削除する",
        danger: true,
      }))
    )
      return;
    await act("template.delete", { id: t.id }, "テンプレートを削除しました。").catch((e) => notify(e.message, true));
  };
}
export function TemplateForm({
  old,
  label,
  done,
  cancel,
}: {
  old?: Template;
  label: string;
  done: (id: string) => void;
  cancel?: () => void;
}) {
  const { act } = useDesk();
  const blank = {
    id: old?.id || "",
    name: old?.name || "",
    body: old?.body || "",
    description: old?.description || "",
  };
  const [v, setV] = useState(blank),
    [errors, setErrors] = useState<Record<string, string>>({});
  const { working, error, run } = useWork();
  useGuard(JSON.stringify(v) !== JSON.stringify(blank) && !working);
  const put = (key: "name" | "body" | "description") => ({
    value: v[key],
    change: (text: string) => {
      setV({ ...v, [key]: text });
      if (errors[key]) setErrors({ ...errors, [key]: "" });
    },
    error: errors[key],
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const r = templateInput.safeParse(v);
    setErrors(r.success ? {} : problemsOf(r.error.issues));
    if (!r.success) return showProblem();
    run(async () => {
      const { id } = await act("template.save", { value: r.data }, "テンプレートを保存しました。");
      if (!old) setV({ id: "", name: "", body: "", description: "" });
      done(id!);
    });
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Text title="テンプレート名" req maxLength={100} {...put("name")} />
      <Area title="テンプレート内容" req rows={5} maxLength={3000} {...put("body")} />
      <Text title="説明（任意）" maxLength={300} {...put("description")} />
      <Message text={error} bad />
      <div className="inline end">
        {cancel && (
          <button type="button" className="btn" disabled={working} onClick={cancel}>
            キャンセル
          </button>
        )}
        <button className="btn primary" disabled={working}>
          {working && <Spinner />}
          {label}
        </button>
      </div>
    </form>
  );
}
const Entry = ({ t, children }: { t: Template; children?: React.ReactNode }) => (
  <>
    <span>
      <b>
        {t.name}
        {t.standard && <span className="tag blue">デフォルト</span>}
      </b>
      <span className="prose clamp">{t.body}</span>
      {t.description && <small>{t.description}</small>}
    </span>
    <span className="inline">{children}</span>
  </>
);
// The dialog opened from 依頼文作成.
export function TemplateDialog({ close }: { close: () => void }) {
  const { s, can, canDelete } = useDesk();
  const remove = useRemoveTemplate();
  return (
    <Modal
      title="テンプレート管理"
      size="lg"
      onClose={close}
      foot={
        <button className="btn" onClick={close}>
          閉じる
        </button>
      }
    >
      <div className="stack">
        <h3>テンプレート一覧</h3>
        <ul className="rows flat boxed">
          {s.templates.map((t) => (
            <li key={t.id}>
              <Entry t={t}>
                {canDelete && (
                  <button className="btn sm-btn danger" onClick={() => remove(t)}>
                    <Trash2 size={15} />
                    削除
                  </button>
                )}
              </Entry>
            </li>
          ))}
        </ul>
        {can && (
          <>
            <h3>新規作成</h3>
            <TemplateForm label="テンプレートを保存" done={() => {}} />
          </>
        )}
      </div>
    </Modal>
  );
}
// The section in マスタ設定.
export function TemplatePanel() {
  const { s, can, canDelete } = useDesk();
  const [editing, setEditing] = useState("");
  const remove = useRemoveTemplate();
  const close = () => setEditing("");
  return (
    <Panel
      id="templates"
      title="依頼文テンプレート"
      desc="依頼文を作成するときに使う定型文です。"
      flush
      actions={
        can && (
          <button className="btn outline" disabled={!!editing} onClick={() => setEditing("new")}>
            <Plus size={16} />
            新規テンプレート
          </button>
        )
      }
    >
      <ul className="rows flat">
        {editing === "new" && (
          <li className="editing">
            <TemplateForm label="保存" done={close} cancel={close} />
          </li>
        )}
        {s.templates.map((t) => (
          <li key={t.id} className={editing === t.id ? "editing" : ""}>
            {editing === t.id ? (
              <TemplateForm old={t} label="保存" done={close} cancel={close} />
            ) : (
              <Entry t={t}>
                {can && (
                  <button
                    className="btn sm-btn"
                    disabled={!!editing}
                    aria-label={t.name + "を編集"}
                    onClick={() => setEditing(t.id)}
                  >
                    <Pencil size={14} />
                    編集
                  </button>
                )}
                {canDelete && (
                  <button
                    className="btn sm-btn danger"
                    disabled={!!editing}
                    aria-label={t.name + "を削除"}
                    onClick={() => remove(t)}
                  >
                    <Trash2 size={14} />
                    削除
                  </button>
                )}
              </Entry>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
