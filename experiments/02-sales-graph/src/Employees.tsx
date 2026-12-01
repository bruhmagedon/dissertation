import { useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileInput } from "@/components/ui/file-input";
import { Input } from "@/components/ui/input";
import { Select, SelectItem } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { borisRecording } from "../employees/conditions.ts";
import { createEmployeeRun } from "../employees/engine.ts";
import { parseRecording } from "../employees/import.ts";
import {
  demoRecording, departments, initialRecording, makeStep, preset, profileLabels, recordingStepLimit, sizes,
} from "../employees/recording.ts";
import type { Action, Department, Profile, Recording, Size, Sort } from "../employees/recording.ts";
import { actionResult, actionTitle } from "./employee-explanation.ts";
import type { Inspection } from "./employee-inspection.ts";
import { downloadJson, persistRecording, savedRecording } from "./recording-files.ts";

function playback(recording: Recording) {
  const runner = createEmployeeRun(recording, "preact", "baseline");
  const first = runner.capture(runner.initialStep);
  const frames = recording.steps.map((step) => runner.capture(step));
  return { runner, first, frames, recording };
}

export function Employees({ opening, onInspect, onResearch }: {
  opening: ReturnType<typeof playback>;
  onInspect: (inspection: Inspection) => void;
  onResearch: (recording: Recording) => void;
}) {
  const [session, setSession] = useState(opening);
  const [saved, setSaved] = useState(savedRecording);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<Recording>();
  const [profile, setProfile] = useState<Profile | "demo">("demo");
  const [size, setSize] = useState<Size>(100);
  const [seed, setSeed] = useState("42");
  const [search, setSearch] = useState(opening.recording.initial.query);
  const [editor, setEditor] = useState<{ id: number; name: string; phone: string; department: Department } | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const tableViewport = useRef<HTMLDivElement>(null);
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const { runner, first, frames } = session;
  const recording = { ...session.recording, steps: frames.map(({ step }) => step) };
  const latest = frames.at(-1);
  const current = latest ?? first;
  const full = frames.length >= recordingStepLimit;
  const view = runner.view();
  const { rows, pagination, summary } = current.result;

  function example() {
    if (profile === "demo") return demoRecording();
    const number = Number(seed);
    if (!seed.trim() || !Number.isInteger(number) || number < 0 || number > 0xffffffff) {
      throw new Error("Seed должен быть целым числом от 0 до 4294967295.");
    }
    return preset(profile, size, number);
  }
  function load(source: Recording, unsaved = false) {
    const next = playback(source);
    setSession(next);
    setSearch(next.runner.view().query);
    setEditor(null);
    setPending(undefined);
    setDirty(unsaved);
    setFeedback(undefined);
    tableViewport.current?.scrollTo({ top: 0, left: 0 });
    pageHeading.current?.focus();
  }
  function open(source: Recording) {
    if (dirty) {
      setPending(source);
      setFeedback(undefined);
    } else load(source);
  }
  function apply(action: Action) {
    if (full) return;
    const frame = runner.capture(makeStep(action, runner.view().summary));
    setSession({ ...session, frames: [...frames, frame] });
    setDirty(true);
    setFeedback(undefined);
    if (action.type === "search" || action.type === "filter" || action.type === "sort" || action.type === "page") {
      tableViewport.current?.scrollTo({ top: 0 });
    }
  }
  function save(): boolean {
    try {
      persistRecording(recording);
      setSaved(recording);
      setDirty(false);
      setFeedback({ text: "Запись сохранена в браузере." });
      return true;
    } catch {
      setFeedback({ error: true, text: "Локальное хранилище недоступно. Скачайте запись в JSON." });
      return false;
    }
  }
  function openExample() {
    try { open(example()); }
    catch (issue) { setFeedback({ error: true, text: (issue as Error).message }); }
  }
  async function importFile(file: File) {
    try {
      const source = parseRecording(JSON.parse(await file.text()));
      setPending(source);
      setFeedback(undefined);
    } catch (issue) {
      setPending(undefined);
      setFeedback({ error: true, text: "Не удалось импортировать запись: " + (issue as Error).message });
    }
  }
  function inspect(index: number) {
    onInspect({
      recording, engine: "preact", graph: runner.graph, policy: "baseline",
      primary: frames, initial: first, action: index, back: "employees",
    });
  }

  return <main className="lab-page">
    <header className="lab-page-head">
      <div><h1 id="employees-title" ref={pageHeading} tabIndex={-1}>Сотрудники</h1><p>Синтетические данные · {recording.data.kind === "demo"
        ? "3 сотрудника · демонстрационный набор"
        : `${recording.data.size.toLocaleString("ru-RU")} сотрудников · seed ${recording.data.seed}`}</p></div>
      <div className="lab-controls">
        <Button variant="outline" onClick={() => historyHeading.current?.focus()}>К истории</Button>
        {latest && <Button onClick={() => inspect(frames.length - 1)}>Разобрать последнее действие</Button>}
      </div>
    </header>
    {full && <p role="status" className="lab-error">
      В записи {recordingStepLimit} действий. Сохраните её в истории и начните новую, чтобы продолжить работу с таблицей.
    </p>}
    <div className="employee-workspace">
      <section className="lab-card employee-table" aria-label="Таблица сотрудников">
        <form className="lab-controls table-filters" onSubmit={(event) => { event.preventDefault(); apply({ type: "search", query: search }); }}>
          <label>Поиск по имени<Input disabled={full} value={search} maxLength={120} onChange={(event) => setSearch(event.target.value)} /></label>
          <Button type="submit" variant={latest ? "outline" : "default"} disabled={full}>Найти</Button>
          <label>Отдел<Select aria-label="Отдел" disabled={full} value={view.department || "all"} onValueChange={(value) => apply({ type: "filter", department: value === "all" ? "" : value as Department })}>
            <SelectItem value="all">Все отделы</SelectItem>{departments.map((department) => <SelectItem key={department} value={String(department)}>{department}</SelectItem>)}
          </Select></label>
          <label>Сортировка<Select aria-label="Сортировка" disabled={full} value={view.sort} onValueChange={(value) => apply({ type: "sort", sort: value as Sort })}>
            <SelectItem value="name">Имя А–Я</SelectItem><SelectItem value="name-desc">Имя Я–А</SelectItem><SelectItem value="id">ID</SelectItem>
          </Select></label>
          <Button type="button" variant="outline" disabled={full} aria-expanded={view.summary}
            onClick={() => apply({ type: "summary", open: !view.summary })}>
            {view.summary ? "Закрыть сводку" : "Открыть сводку"}
          </Button>
        </form>
        <div ref={tableViewport} className="lab-table-scroll employee-table-scroll"
          role="region" aria-label="Строки сотрудников" tabIndex={0}>
          <table className="lab-table">
            <thead><tr><th>ID</th><th>Имя</th><th>Отдел</th><th>Должность</th><th>Телефон</th><th scope="col" aria-label="Редактирование" /></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.id}>
              <td>{row.id}</td><th scope="row">{row.name}</th><td>{row.department}</td><td>{row.role}</td><td>{row.phone}</td>
              <td>
                <Hint text="Изменить">
                  <Button size="icon-sm" variant="ghost" disabled={full}
                    aria-label={"Редактировать " + row.name + " #" + row.id} aria-haspopup="dialog"
                    onClick={(event) => {
                      editorTrigger.current = event.currentTarget;
                      setEditor(row);
                    }}>
                    <Pencil aria-hidden="true" />
                  </Button>
                </Hint>
              </td>
            </tr>)}</tbody>
          </table>
        </div>
        {!rows.length && <p className="lab-empty">Сотрудники не найдены.</p>}
        <footer className="lab-controls table-footer">
          <span>{pagination.total} сотрудников · {pagination.pages ? "страница " + (pagination.page + 1) + " из " + pagination.pages : "нет страниц"}</span>
          <div className="lab-controls" role="group" aria-label="Страницы сотрудников">
            <Button size="sm" variant="outline" aria-label="Предыдущая страница" disabled={full || pagination.page === 0} onClick={() => apply({ type: "page", page: pagination.page - 1 })}>Назад</Button>
            <Button size="sm" variant="outline" aria-label="Следующая страница" disabled={full || pagination.page + 1 >= pagination.pages} onClick={() => apply({ type: "page", page: pagination.page + 1 })}>Вперёд</Button>
          </div>
        </footer>
      </section>
      {summary && <section className="lab-card lab-summary" aria-labelledby="department-summary">
        <h2 id="department-summary">Сводка по отделам</h2>
        {summary.length ? <dl>{summary.map(([department, count]) => <div key={department}><dt>{department}</dt><dd>{count}</dd></div>)}</dl> : <p>По текущему отбору нет сотрудников.</p>}
      </section>}
    </div>
    <section className="lab-card" aria-labelledby="employee-history">
      <div className="lab-section-head">
        <h2 id="employee-history" ref={historyHeading} tabIndex={-1}>История</h2>
        <span role="status">{recording.name} · Действий: {frames.length}</span>
      </div>
      {frames.length ? <ol className="employee-journal" role="list">
        {frames.map((frame, index) => {
          const previous = frames[index - 1] ?? first;
          const title = actionTitle(frame, previous);
          return <li key={index}>
            <div className="employee-journal-entry">
              <strong>{index + 1}. {title}</strong>
              <p>{actionResult(frame, previous)}</p>
            </div>
            <Button size="sm" variant="outline" aria-label={`Разобрать действие ${index + 1} · ${title}`}
              onClick={() => inspect(index)}>Разобрать</Button>
          </li>;
        })}
      </ol> : <p className="lab-empty">Измените любую строку, чтобы здесь появилось первое действие для разбора.</p>}
      {latest && <div className="lab-controls">
        <Button variant="outline" onClick={save}>Сохранить запись</Button>
        <Button variant="outline" onClick={() => downloadJson("employee-recording.json", recording)}>Скачать запись JSON</Button>
        <Button variant="outline" onClick={() => load(recording, dirty)}>Повторить с начала</Button>
        <Button variant="outline" onClick={() => onResearch(recording)}>В исследование</Button>
      </div>}
      <div className="lab-controls">
        <Button variant="outline" onClick={() => open(initialRecording())}>Начать новую запись</Button>
        {saved && <Button variant="outline" onClick={() => open(saved)}>Открыть сохранённую запись</Button>}
        <FileInput aria-label="Импорт записи" accept=".json,application/json" onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
          event.target.value = "";
        }}>Импорт записи</FileInput>
      </div>
      <Accordion type="single" collapsible className="lab-details">
        <AccordionItem value="examples">
          <AccordionTrigger>Готовые примеры</AccordionTrigger>
          <AccordionContent className="lab-detail-body">
            <div className="lab-controls">
              <label>Профиль<Select aria-label="Профиль" value={profile} onValueChange={(value) => setProfile(value as typeof profile)}>
                <SelectItem value="demo">Разбор по шагам</SelectItem>
                {Object.entries(profileLabels).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
              </Select></label>
              {profile !== "demo" && <>
                <label>Сотрудников<Select aria-label="Сотрудников" value={String(size)} onValueChange={(value) => setSize(Number(value) as Size)}>
                  {sizes.map((item) => <SelectItem key={item} value={String(item)}>{item}</SelectItem>)}
                </Select></label>
                <label>Seed<Input className="w-24" type="number" min="0" step="1" value={seed} onChange={(event) => setSeed(event.target.value)} /></label>
              </>}
              <Button variant="outline" onClick={openExample}>Воспроизвести пример</Button>
            </div>
            <div className="lab-controls">
              <Button variant="outline" onClick={() => open(borisRecording(false))}>Перевод при «Все отделы»</Button>
              <Button variant="outline" onClick={() => open(borisRecording(true))}>Перевод при фильтре «Продажи»</Button>
            </div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      {pending && <div className="employee-recording-prompt">
        <p role="status">{dirty
          ? `Перед открытием «${pending.name}» можно сохранить текущую запись.`
          : `Запись готова к открытию: ${pending.name}.`}</p>
        <div className="lab-controls">
          {dirty && <Button onClick={() => { if (save()) load(pending); }}>Сохранить и открыть</Button>}
          <Button variant={dirty ? "outline" : "default"} onClick={() => load(pending)}>
            {dirty ? "Открыть без сохранения" : "Открыть запись"}
          </Button>
          <Button variant="ghost" onClick={() => setPending(undefined)}>Отмена</Button>
        </div>
      </div>}
      {feedback && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "lab-error" : "lab-footnote"}>{feedback.text}</p>}
    </section>
    <Dialog open={editor !== null} onOpenChange={(open) => { if (!open) setEditor(null); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" onCloseAutoFocus={(event) => {
        event.preventDefault();
        const trigger = editorTrigger.current;
        const target = trigger?.isConnected && !trigger.disabled ? trigger : tableViewport.current;
        target?.focus({ preventScroll: true });
        editorTrigger.current = null;
      }}>
        <DialogHeader>
          <DialogTitle>{editor?.name} · #{editor?.id}</DialogTitle>
          <DialogDescription data-explanation>Телефон и отдел сохраняются отдельными действиями.</DialogDescription>
        </DialogHeader>
        {editor && <div className="employee-edit-fields">
          <form className="lab-controls" onSubmit={(event) => {
            event.preventDefault();
            if (editor.phone.trim()) { apply({ type: "phone", id: editor.id, phone: editor.phone.trim() }); setEditor(null); }
          }}>
            <label>Телефон<Input type="tel" required maxLength={40} value={editor.phone} onChange={(event) => setEditor({ ...editor, phone: event.target.value })} /></label>
            <Button type="submit">Сохранить телефон</Button>
          </form>
          <form className="lab-controls" onSubmit={(event) => {
            event.preventDefault();
            apply({ type: "department", id: editor.id, department: editor.department });
            setEditor(null);
          }}>
            <label>Новый отдел<Select aria-label="Новый отдел" value={editor.department} onValueChange={(value) => setEditor({ ...editor, department: value as Department })}>
              {departments.map((department) => <SelectItem key={department} value={String(department)}>{department}</SelectItem>)}
            </Select></label>
            <Button type="submit">Сохранить отдел</Button>
          </form>
          <DialogClose asChild><Button type="button" variant="outline">Закрыть</Button></DialogClose>
        </div>}
      </DialogContent>
    </Dialog>
  </main>;
}

export function initialEmployeeScreen() {
  return playback(initialRecording());
}
