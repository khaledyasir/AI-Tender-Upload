import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import { Download, Plus, Upload, Clock, CheckCircle2, AlertCircle } from "lucide-react";
import { Select } from "./Select";
import { countries, text, SourceRow, problemText, friendlyError } from "./lib";

/* Admin-only (Profile → Sources). Add sources the live list is missing, upload a CSV of
   them, and finish the "pending" ones that reviewers created by giving them their live id. */

type ImportResult = {
  added: number; updated: number; adopted: number; exists: number; skipped: number;
  errors: { row: number; error: string }[];
};

const REGIONS = [...countries.filter((c) => c.code !== "WW"), { code: "WW", name: "Global (all countries)", arabicName: "عالمي (كل الدول)", flag: "🌐" }];

export function SourcesAdmin({ language, onChanged }: { language: "en" | "ar"; onChanged: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<SourceRow[]>([]);
  const [live, setLive] = useState<Record<number, string>>({});
  const [form, setForm] = useState({ name_en: "", name_ar: "", region: "JO", live_id: "" });

  const loadPending = useCallback(() => {
    fetch("/api/sources?pending=1&limit=100")
      .then((r) => r.json())
      .then((d) => Array.isArray(d) && setPending(d))
      .catch(() => setPending([]));
  }, []);
  useEffect(loadPending, [loadPending]);

  const send = async (body: object) => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch("/api/sources/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as ImportResult & { error?: string };
      if (!res.ok) throw new Error(problemText(res.status, data.error, language));
      setResult(data);
      loadPending();
      onChanged();
      return data;
    } catch (err) {
      setError(friendlyError(err, language));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await send({ csv: await file.text() });
  };

  const addOne = async () => {
    if (!form.name_en.trim() && !form.name_ar.trim()) return;
    const r = await send({ rows: [form] });
    if (r && !r.skipped) setForm({ ...form, name_en: "", name_ar: "", live_id: "" });
  };

  const finish = (s: SourceRow) => {
    const id = (live[s.id] || "").trim();
    if (!/^\d+$/.test(id) || Number(id) <= 0) return setError(text(language, "Enter the live id (a number) for this source.", "أدخل المعرّف الرقمي المباشر لهذا المصدر."));
    send({ rows: [{ name_en: s.name_en, name_ar: s.name_ar, region: s.region, live_id: id }] });
  };

  const downloadTemplate = () => {
    const csv =
      "﻿name_en,name_ar,region,live_id\n" +
      "Example Daily Newspaper,صحيفة المثال اليومية,JO,\n" +
      "Example Procurement Portal,بوابة المشتريات المثال,SA,\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = "sources-template.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const regionName = (code: string) => {
    const c = REGIONS.find((r) => r.code === code);
    return c ? `${c.flag} ${language === "ar" ? c.arabicName : c.name}` : code;
  };

  return (
    <section className="table-panel src-admin">
      <div className="wl-head">
        <h2>{text(language, "Sources (admin)", "المصادر (للمسؤول)")}</h2>
      </div>
      <div className="src-admin-body">
        <p className="profile-note" style={{ margin: 0 }}>
          {text(
            language,
            "Add sources that are missing from the live list. Leave live id empty to add a source as pending; fill it when the live TenderJo list has it, tenders already using the pending source are linked automatically. Tenders with a pending source can be approved but are held back from the TenderJo handoff until it has a live id.",
            "أضف المصادر الناقصة في القائمة المباشرة. اترك المعرّف المباشر فارغاً لإضافة المصدر كمعلّق، واملأه عندما يصبح موجوداً في قائمة تندرجو، فتُربط العطاءات التي تستخدمه تلقائياً. يمكن اعتماد العطاءات ذات المصدر المعلّق لكنها تبقى خارج التسليم إلى تندرجو حتى يحصل على معرّف مباشر.",
          )}
        </p>

        <div className="src-admin-form">
          <label>
            <span>{text(language, "Name (English)", "الاسم (إنجليزي)")}</span>
            <input value={form.name_en} onChange={(e) => setForm({ ...form, name_en: e.target.value })} />
          </label>
          <label dir="rtl">
            <span>الاسم (عربي)</span>
            <input value={form.name_ar} onChange={(e) => setForm({ ...form, name_ar: e.target.value })} />
          </label>
          <label>
            <span>{text(language, "Country", "الدولة")}</span>
            <Select value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })}>
              {REGIONS.map((r) => (
                <option key={r.code} value={r.code}>{r.flag} {language === "ar" ? r.arabicName : r.name}</option>
              ))}
            </Select>
          </label>
          <label>
            <span>{text(language, "Live id (optional)", "المعرّف المباشر (اختياري)")}</span>
            <input inputMode="numeric" value={form.live_id} onChange={(e) => setForm({ ...form, live_id: e.target.value.replace(/\D/g, "") })} />
          </label>
          <button type="button" className="primary-button" onClick={addOne} disabled={busy}>
            <Plus size={14} /> {text(language, "Add source", "إضافة مصدر")}
          </button>
        </div>

        <div className="src-admin-actions">
          <button type="button" className="primary-button" onClick={() => fileRef.current?.click()} disabled={busy}>
            <Upload size={14} /> {text(language, "Upload CSV", "رفع ملف CSV")}
          </button>
          <button type="button" className="ghost-button" onClick={downloadTemplate}>
            <Download size={14} /> {text(language, "Download template", "تحميل القالب")}
          </button>
          <input ref={fileRef} type="file" accept=".csv,.txt,text/csv" hidden onChange={onFile} />
          <span className="profile-note" style={{ margin: 0 }}>
            {text(language, "Columns: name_en, name_ar, region (JO, SA… or WW), live_id (optional). Excel: Save As → CSV UTF-8.", "الأعمدة: name_en وname_ar وregion (JO أو SA… أو WW) وlive_id (اختياري). من Excel: حفظ باسم ← CSV UTF-8.")}
          </span>
        </div>

        {error && (
          <div className="api-error"><AlertCircle size={16} /><span>{error}</span></div>
        )}
        {result && (
          <div className="src-admin-result">
            <strong><CheckCircle2 size={14} /> {text(language, "Done", "تم")}</strong>
            <span>
              {text(language, "Added", "أُضيف")} {result.added} · {text(language, "Updated", "حُدّث")} {result.updated} ·{" "}
              {text(language, "Pending → live", "من معلّق إلى مباشر")} {result.adopted} · {text(language, "Already there", "موجود مسبقاً")} {result.exists} ·{" "}
              {text(language, "Skipped", "تم تخطيه")} {result.skipped}
            </span>
            {result.errors.length > 0 && (
              <ul>
                {result.errors.slice(0, 20).map((er) => (
                  <li key={er.row}>{text(language, "Row", "السطر")} {er.row}: {er.error}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        <h3 className="src-admin-sub"><Clock size={14} /> {text(language, "Pending sources", "المصادر المعلّقة")} ({pending.length})</h3>
        {pending.length === 0 ? (
          <p className="profile-note" style={{ margin: 0 }}>{text(language, "No pending sources.", "لا توجد مصادر معلّقة.")}</p>
        ) : (
          <ul className="src-admin-pending">
            {pending.map((s) => (
              <li key={s.id}>
                <div className="src-admin-pending-name">
                  <strong dir="auto">{s.name_en || s.name_ar}</strong>
                  {s.name_ar && s.name_ar !== s.name_en && <span dir="rtl">{s.name_ar}</span>}
                  <em>{regionName(s.region)}</em>
                </div>
                <input
                  inputMode="numeric"
                  placeholder={text(language, "live id", "المعرّف المباشر")}
                  value={live[s.id] ?? ""}
                  onChange={(e) => setLive({ ...live, [s.id]: e.target.value.replace(/\D/g, "") })}
                />
                <button type="button" className="ghost-button" onClick={() => finish(s)} disabled={busy}>
                  {text(language, "Set live id", "تعيين المعرّف")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
