import { useMemo, useState } from "react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import type { DiagnosticStats } from "../employees/diagnose.ts";
import { engineLabels, engineVersions } from "../employees/engine.ts";
import { architectureIds, assessPair, outcomeLabel, summarizeTrial } from "../employees/series.ts";
import type { ArchitectureId, ArchitectureSeries } from "../employees/series.ts";
import { architectureNames, comparisonQuestionIds, comparisonQuestions, inspectArchitectures, inspectQuestion } from "./employee-inspection.ts";
import type { ComparisonQuestion, Inspection, ReportInspection } from "./employee-inspection.ts";
import { downloadJson } from "./recording-files.ts";
import { dataLabel, ms, seriesTitle } from "./SeriesResults.tsx";

const contrasts = [
  ...comparisonQuestionIds.map((id) => {
    const { configurations: [from, to], title } = comparisonQuestions[id];
    return { from, to, description: title };
  }),
  { from: "B0", to: "B1", description: "Проверка равенства после изменения графа" },
  { from: "A1", to: "B0", description: "Изменение графа вместо проверки в A" },
] as const;

function oracleStatus(stats: DiagnosticStats | undefined) {
  if (!stats) return "Не проверено";
  return stats.valid ? "Совпало" : <span className="lab-error">Расхождение: {stats.error}</span>;
}

function nodeCount(stats: DiagnosticStats | undefined, node: "filtered" | "sorted" | "summary") {
  return stats?.byNode ? stats.byNode[node] ?? 0 : "—";
}

export function ArchitectureResults({ report, inspection, onInspect }: {
  report: ArchitectureSeries;
  inspection?: ReportInspection;
  onInspect: (item: Inspection) => void;
}) {
  const [pickedQuestion, setPickedQuestion] = useState<ComparisonQuestion>("result-equality");
  const [error, setError] = useState("");
  const question = inspection?.question ?? pickedQuestion;
  const action = inspection?.action ?? 0;
  const { title, configurations: [from, to], labels } = comparisonQuestions[question];
  const baseline = report.diagnostics[from];
  const candidate = report.diagnostics[to];
  const verified = !!baseline?.valid && !!candidate?.valid;
  const allVerified = architectureIds.every((id) => report.diagnostics[id]?.valid);
  const failedValidation = architectureIds.some((id) => report.diagnostics[id]?.valid === false);
  const compatible = report.version === engineVersions[report.engine];
  const assessments = useMemo(() => contrasts.map((contrast) => ({
    ...contrast, result: assessPair(report, contrast.from, contrast.to),
  })), [report]);
  const timing = verified ? assessments.find((assessment) => assessment.from === from && assessment.to === to)?.result : undefined;
  const median = timing ? ms(timing.median) : "—";
  const signedMedian = timing && timing.median > 0 && median !== "0" ? "+" + median : median;
  const steps = report.recording.steps.length;
  const executions = baseline && candidate ? candidate.executions - baseline.executions : undefined;
  const counters = [
    { label: "Всего функций", values: [baseline?.executions ?? "—", candidate?.executions ?? "—"] },
    { label: "Отбор", values: [nodeCount(baseline, "filtered"), nodeCount(candidate, "filtered")] },
    { label: "Сортировка", values: [nodeCount(baseline, "sorted"), nodeCount(candidate, "sorted")] },
    { label: "Проверки равенства", values: [baseline?.comparisons ?? "—", candidate?.comparisons ?? "—"] },
  ];

  function open(id?: ArchitectureId) {
    setError("");
    try {
      if (id) {
        const configurations = [id, ...architectureIds.filter((entry) => entry !== id)];
        onInspect(inspectArchitectures(report.recording, report.engine, configurations, "research", action));
      } else {
        onInspect(inspectQuestion(report.recording, report.engine, question, "research", action));
      }
    } catch (issue) { setError((issue as Error).message); }
  }

  return <section className="lab-card lab-results">
    <div className="lab-section-head">
      <h2>Результат серии</h2>
      <span className="lab-status">{report.status === "partial" ? "Частичная серия" : "Завершена"} · {report.environment.runtime === "node" ? "Node.js" : "Браузер"}</span>
    </div>
    <p className="lab-configuration">{report.recording.name} · {dataLabel(report.recording)} · Действий: {steps} · {engineLabels[report.engine]}</p>
    <h3>{title}</h3>
    {!inspection && <label className="series-picker">Сравнение в отчёте
      <Select aria-label="Сравнение в отчёте" value={question} onValueChange={(value) => {
        setPickedQuestion(value as ComparisonQuestion);
        setError("");
      }}>
        {comparisonQuestionIds.map((id) => <SelectItem key={id} value={id}>{comparisonQuestions[id].title}</SelectItem>)}
      </Select>
    </label>}
    {report.status === "partial" && <p className={failedValidation ? "lab-error" : "lab-footnote"}>{failedValidation
      ? "Измерение остановлено: не все конфигурации прошли эталон."
      : "Серия не завершена. Показаны результаты, полученные до остановки."}</p>}
    <table className="lab-table architecture-pair-table">
      <thead><tr><th scope="col">Показатель</th><th scope="col">{labels[0]}</th><th scope="col">{labels[1]}</th></tr></thead>
      <tbody>
        <tr><th scope="row">Эталон</th><td>{oracleStatus(baseline)}</td><td>{oracleStatus(candidate)}</td></tr>
        {counters.map(({ label, values }) => <tr key={label}>
          <th scope="row">{label}</th><td>{values[0]}</td><td>{values[1]}</td>
        </tr>)}
      </tbody>
    </table>
    {(!baseline?.byNode || !candidate?.byNode) && <p className="lab-footnote">Прочерк означает, что счётчик отсутствует в отчёте.</p>}
    {verified && executions !== undefined && <p>За всю запись: {executions === 0 ? "число выполнений не изменилось"
      : `во втором варианте на ${Math.abs(executions)} ${executions < 0 ? "меньше" : "больше"} выполнений`}.</p>}
    <div className="architecture-time">
      <h3>Время выполнения записи</h3>
      {!timing ? <p>Вывода о скорости нет: эталон должен подтвердить оба варианта.</p>
        : timing.pairs === 0 ? <p>Нет парных замеров для этого сравнения.</p>
          : <>
            <p>Медиана парных разниц «первый − второй»: <strong>{signedMedian} мс на запись</strong></p>
            <p>{timing.interval
              ? `95% интервал: [${timing.interval.map(ms).join("; ")}] мс на запись · ${timing.pairs} пар`
              : "Предварительная оценка без интервала."} {outcomeLabel(timing)}.</p>
            <p className="lab-footnote">Плюс соответствует наблюдавшейся экономии времени второго варианта. Практический порог: {ms(report.parameters.threshold)} мс на запись.</p>
          </>}
    </div>
    <div className="lab-controls">
      <Button variant="outline" disabled={!verified || !compatible} onClick={() => open()}>
        На полотно · действие №{action + 1}
      </Button>
      {!compatible && <p className="lab-footnote">Для восстановления трассы нужна версия движка {report.version}.</p>}
      {compatible && !verified && <p className="lab-footnote">Полотно доступно после проверки обоих вариантов.</p>}
    </div>
    {error && <p role="alert" className="lab-error">{error}</p>}
    <Accordion type="multiple" className="lab-details">
      <AccordionItem value="configurations">
        <AccordionTrigger>Все конфигурации и парные разницы</AccordionTrigger>
        <AccordionContent className="lab-detail-body">
          <div className="lab-table-scroll"><table className="lab-table results-table">
            <thead><tr><th>Конфигурация</th><th>Эталон</th><th>Всего функций</th><th>Отбор</th><th>Сортировка</th><th>Сводка</th><th>Проверки равенства</th><th>Медиана, мс на запись</th><th>Разбор</th></tr></thead>
            <tbody>{architectureIds.map((id) => {
              const stats = report.diagnostics[id];
              return <tr key={id}>
                <th scope="row">{id}<small className="lab-subline">{architectureNames[id]}</small></th>
                <td>{oracleStatus(stats)}</td>
                <td>{stats?.executions ?? "—"}</td><td>{nodeCount(stats, "filtered")}</td><td>{nodeCount(stats, "sorted")}</td><td>{nodeCount(stats, "summary")}</td>
                <td>{stats?.comparisons ?? "—"}</td><td>{ms(summarizeTrial(report, id).median)}</td>
                <td><Button size="sm" variant="outline" disabled={!allVerified || !compatible}
                  aria-label={"На полотно · " + id} onClick={() => open(id)}>На полотно</Button></td>
              </tr>;
            })}</tbody>
          </table></div>
          <div className="lab-table-scroll"><table className="lab-table">
            <thead><tr><th>Разница</th><th>Медиана, мс на запись</th><th>95% интервал</th><th>Вывод</th></tr></thead>
            <tbody>{assessments.map(({ from, to, description, result }) =>
              <tr key={from + to}><th scope="row">{from} − {to}<small className="lab-subline">{description}</small></th>
                <td>{ms(result.median)}</td>
                <td>{result.interval ? "[" + result.interval.map(ms).join("; ") + "]" : "—"}</td>
                <td>{outcomeLabel(result)}{result.outcome !== "insufficient" && " · " + result.pairs + " пар"}</td>
              </tr>)}</tbody>
          </table></div>
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="passport">
        <AccordionTrigger>Паспорт и сырые времена</AccordionTrigger>
        <AccordionContent className="lab-detail-body">
          <Button variant="outline" onClick={() => downloadJson("employee-architectures.json", { ...report, inspection: { question, action } })}>
            Скачать серию JSON
          </Button>
          <p>{seriesTitle(report)}</p>
          <p>{report.environment.details} · {report.environment.build} · {report.created}</p>
          <p>Повторов {report.parameters.repeats}, прогревов {report.parameters.warmup}, воспроизведений в повторе на конфигурацию {report.parameters.blocks}, seed порядка {report.parameters.seed}.</p>
          <p>Практический порог: {ms(report.parameters.threshold)} мс на запись. Вся серия заняла {ms(report.wallMs)} мс.</p>
          <p>Все четыре конфигурации входят в один повтор. Выполнения и проверки посчитаны отдельно от замера времени. Трассу воспроизводит текущая сборка.</p>
          <div className="lab-table-scroll"><table className="lab-table">
            <thead><tr><th>Повтор</th><th>Порядок</th><th>Конфигурация</th><th>Времена, мс на запись</th></tr></thead>
            <tbody>{report.trials.map((trial) => <tr key={trial.pair + trial.policy}>
              <td>{trial.pair}</td><td>{trial.order}</td><td>{trial.policy}</td><td>{trial.timesMs.map(ms).join(" · ")}</td>
            </tr>)}</tbody>
          </table></div>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  </section>;
}
