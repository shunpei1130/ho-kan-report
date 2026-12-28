import { useState } from "react";
import { Send } from "lucide-react";
import { feedbackKinds, longDate } from "@shared/schema";
import { rpc } from "@/lib/queryClient";
import {
  Area,
  F,
  Message,
  Options,
  PageTitle,
  Panel,
  Pick,
  showProblem,
  Spinner,
  Text,
  useDesk,
  useGuard,
  useWork,
} from "./ui";

export function Announcements() {
  const { s } = useDesk();
  return (
    <>
      <PageTitle title="お知らせ" desc="運営からのお知らせを確認します。" />
      {s.notices.length ? (
        s.notices.map((n) => (
          <Panel key={n.id} title={n.title} desc={longDate(n.at)}>
            <p className="prose">{n.body}</p>
          </Panel>
        ))
      ) : (
        <Panel>
          <p className="none">お知らせはありません。</p>
        </Panel>
      )}
    </>
  );
}
const labels = {
  kind: "カテゴリを選択してください。",
  subject: "件名を入力してください。",
  body: "内容を入力してください。",
};
export function Feedback() {
  const blank = { kind: "", subject: "", body: "" };
  const [v, setV] = useState(blank),
    [errors, setErrors] = useState<Record<string, string>>({}),
    [number, setNumber] = useState("");
  const { working, error, run } = useWork();
  useGuard(!!(v.kind || v.subject || v.body) && !working, true);
  const put = (key: keyof typeof blank) => ({
    value: v[key],
    change: (text: string) => {
      setV({ ...v, [key]: text });
      setErrors({ ...errors, [key]: "" });
    },
    error: errors[key],
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const found = Object.fromEntries(
      Object.entries(labels).filter(([key]) => !v[key as keyof typeof blank].trim()),
    ) as Record<string, string>;
    setErrors(found);
    setNumber("");
    if (Object.keys(found).length) return showProblem();
    run(async () => {
      const { number } = await rpc<{ number: string }>("/feedback", v);
      setV(blank);
      setNumber(number);
    });
  };
  const kind = put("kind");
  return (
    <>
      <PageTitle title="フィードバック" desc="ご要望や不具合の報告を運営に送ります。" />
      <Panel title="フィードバックの送信" desc="* は必須です。" className="narrow">
        <form className="stack" onSubmit={submit} noValidate>
          {number && <Message text={"フィードバックを受け付けました。ありがとうございます。\n受付番号：" + number} />}
          <F title="カテゴリ" req error={kind.error}>
            <Pick value={kind.value} change={kind.change} label="カテゴリ">
              <option value="" disabled>
                選択してください
              </option>
              <Options list={feedbackKinds} />
            </Pick>
          </F>
          <Text title="件名" req maxLength={150} {...put("subject")} />
          <Area
            title="内容"
            req
            rows={8}
            maxLength={4000}
            placeholder="具体的な内容をご記入ください。"
            hint="患者の氏名などの個人情報は書かないでください。"
            {...put("body")}
          />
          <Message text={error} bad />
          <div className="inline end">
            <button className="btn primary" disabled={working}>
              {working ? <Spinner /> : <Send size={16} />}
              フィードバックを送信
            </button>
          </div>
          <p className="muted micro">
            フィードバックをお送りいただきありがとうございます。いただいた内容は、今後の改善の参考にします。
          </p>
        </form>
      </Panel>
    </>
  );
}
