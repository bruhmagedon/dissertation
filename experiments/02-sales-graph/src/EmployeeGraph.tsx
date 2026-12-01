import { useEffect, useRef, useState } from "react";
import { MarkerType } from "@xyflow/react";
import type { Edge, Viewport } from "@xyflow/react";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { executionDelta } from "../employees/diagnose.ts";
import { engineLabels, graphLabels, labels, policyLabels } from "../employees/engine.ts";
import type { DependencyGraph, Event, Frame, Node, NodeId } from "../employees/engine.ts";
import { FlowCanvas } from "./Graph.tsx";
import type { EmployeeDataNode } from "./Graph.tsx";
import { employeeReadingGraph } from "./employee-reading.ts";
import { explainArchitecture, inspectArchitectures, inspectionTitle } from "./employee-inspection.ts";
import type { Inspection } from "./employee-inspection.ts";
import { actionTitle, graphValue, outputDetails, outputStatus, plainEvent, plainLabels, screenOutputs } from "./employee-explanation.ts";

const layout: NodeId[][] = [
  ["directory", "departments", "query", "filter", "sort", "page", "pageSize", "phones"],
  ["filtered"],
  ["sorted", "pagination", "summary"],
  ["pageIds"],
  ["rows"],
];
const format = (value: unknown) => JSON.stringify(value);

function message(event: Event): string {
  switch (event.kind) {
    case "request": return "Запрос выхода · " + labels[event.node];
    case "read": return "Явное чтение · " + labels[event.node] + " #" + event.id;
    case "execute": return "Выполнена функция · " + labels[event.node];
    case "compare": return "Проверка · " + labels[event.node] + " · " + event.reason + " · просмотрено " + event.inspected;
  }
}

function graphData(
  graph: DependencyGraph, frame: Frame, selected: NodeId | null, onSelect: (node: NodeId) => void,
) {
  const reads = frame.events.flatMap((event) => event.kind === "read" && event.from !== "screen"
    ? [{ source: event.node, target: event.from }] : []);
  const usedEdges = new Set(reads.map(({ source, target }) => source + "-" + target));
  const executed = new Set(frame.evaluations.map(({ node }) => node));
  const reused = new Set<Node>(frame.events.flatMap((event) =>
    event.kind === "compare" && event.equal ? [event.node] : []));
  const related = new Set<NodeId>(selected ? [selected] : [...frame.step.outputs, ...executed]);
  const edges: Edge[] = Object.entries(graph).flatMap(([target, dependencies]) => dependencies.map((source) => {
    const id = source + "-" + target;
    const highlighted = selected ? source === selected || target === selected : usedEdges.has(id);
    if (highlighted) {
      related.add(source);
      related.add(target as Node);
    }
    const color = highlighted
      ? "color-mix(in oklch, var(--primary) 65%, var(--foreground))"
      : "color-mix(in oklch, var(--muted-foreground) 34%, var(--background))";
    return { id, source, target, zIndex: highlighted ? 1 : 0,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: { stroke: color, strokeWidth: highlighted ? 2.5 : 1 },
    };
  }));

  const columns: NodeId[][] = [
    ["departments", "directory", "query", "filter", "sort", "page", "pageSize", "phones"],
    ...(graph.activeDepartments ? [["activeDepartments"]] as NodeId[][] : []),
    ...layout.slice(1),
  ];
  const lanes: Partial<Record<NodeId, number>> = {
    activeDepartments: 145, filtered: 145, summary: 4, sorted: 160, pagination: 292, pageIds: 270, rows: 340,
  };
  const nodes: EmployeeDataNode[] = columns.flatMap((nodes, column) => nodes.map((node, row) => {
    const ran = executed.has(node as Node);
    const output = screenOutputs.find((item) => item === node);
    return {
      id: node, type: "employee-data", zIndex: 2, focusable: false,
      position: { x: column * 212, y: lanes[node] ?? row * 60 },
      data: {
        title: plainLabels[node], horizontal: true, compact: true,
        status: reused.has(node as Node) ? "Вернули прежнее"
          : ran ? "Вычислилось"
          : output && frame.step.outputs.includes(output) ? "Готовое значение" : undefined,
        quiet: !related.has(node), selected: selected === node, onSelect: () => onSelect(node),
      },
    };
  }));
  return { nodes, edges };
}

function focusedGraph(graph: DependencyGraph, frame: Frame, history: readonly Frame[], compact: boolean) {
  const executed = new Map(frame.events.flatMap((event) => event.kind === "execute" ? [[event.node, event.value] as const] : []));
  const lastValues = new Map<Node, unknown>();
  for (const item of history) {
    for (const event of item.events) if (event.kind === "execute") lastValues.set(event.node, event.value);
  }
  const changedInputs = new Set(frame.evaluations.flatMap(({ changed }) => changed));
  const actual = frame.events.flatMap((event) => event.kind === "read" && event.from !== "screen" &&
    (Object.hasOwn(graph, event.node) || changedInputs.has(event.node))
    ? [{ source: event.node, target: event.from }] : []);
  const seen = new Set<NodeId>([
    ...executed.keys(), ...frame.step.outputs, ...actual.flatMap(({ source, target }) => [source, target]),
  ]);
  const inputsChecked = new Set(actual.map(({ source, target }) => source + "-" + target));
  const stable = new Set<Node>(frame.events.flatMap((event) => event.kind === "compare" && event.equal ? [event.node] : []));
  if (executed.get("activeDepartments") === null && lastValues.get("activeDepartments") === null) stable.add("activeDepartments");
  const needed = new Set<NodeId>(frame.step.outputs);
  for (const node of needed) for (const dependency of graph[node as Node] ?? []) needed.add(dependency);
  const stops = Object.entries(graph).flatMap(([id, dependencies]) => {
    const target = id as Node;
    if (executed.has(target)) return [];
    return dependencies.flatMap((source) => executed.has(source as Node) && !inputsChecked.has(source + "-" + target) &&
      (seen.has(target) || (stable.has(source as Node) && needed.has(target)))
      ? [{ source, target, stopped: true }] : []);
  });
  for (const { target } of stops) seen.add(target);
  const connections = [...actual.map((edge) => ({ ...edge, stopped: false })), ...stops];
  const openingSummary = frame.step.action.type === "summary" && frame.step.action.open;
  if (openingSummary) {
    seen.clear();
    seen.add("summary");
    // Следуем только к данным, которые понадобились открытой сводке.
    for (let size = 0; size !== seen.size;) {
      size = seen.size;
      for (const edge of connections) if (seen.has(edge.target)) seen.add(edge.source);
    }
  }

  function status(node: NodeId) {
    if (!Object.hasOwn(graph, node)) return "Прочитали";
    if (!executed.has(node as Node)) return "Готовое значение";
    if (stable.has(node as Node)) return "Вернули прежнее";
    return "Вычислилось";
  }

  const smallSummary = openingSummary && seen.size <= 3;
  const levels: NodeId[][] = smallSummary
    ? ([[...seen].filter((node) => node !== "summary"), ["summary"]] satisfies NodeId[][]).filter((level) => level.length)
    : [layout[0], ["activeDepartments"], ...layout.slice(1)]
      .map((level) => (level as NodeId[]).filter((node) => seen.has(node))).filter((level) => level.length);
  const horizontal = smallSummary && !compact && seen.size > 1;
  const nodes: EmployeeDataNode[] = levels.flatMap((row, level) => row.map((node, column) => {
    const output = screenOutputs.find((item) => item === node);
    const value = output ? frame.result[output] : executed.has(node as Node) ? executed.get(node as Node) : lastValues.get(node as Node);
    const x = horizontal ? level * 280 : (column - (row.length - 1) / 2) * (compact ? 173 : 226);
    const y = horizontal ? level === 0 ? column * 132 : (levels[0].length - 1) * 66 : level * 140;
    return {
      id: node, type: "employee-data", zIndex: 2, position: { x, y },
      data: {
        title: plainLabels[node], value: graphValue(node, value, frame), status: status(node),
        calculated: executed.has(node as Node), horizontal, compact,
      },
    };
  }));
  const edges: Edge[] = [...new Map(connections.filter(({ source, target }) => seen.has(source) && seen.has(target))
    .map(({ source, target, stopped }): [string, Edge] => {
      const changed = frame.evaluations.some((item) => item.node === target && item.changed.includes(source));
      const id = source + "-" + target;
      const color = changed ? "color-mix(in oklch, var(--primary) 65%, var(--foreground))" : "var(--muted-foreground)";
      return [id, { id, source, target, markerEnd: { type: MarkerType.ArrowClosed, color }, style: {
        stroke: color, strokeWidth: changed ? 2 : 1, strokeDasharray: stopped ? "5 5" : undefined,
      } }];
    })).values()];
  return { nodes, edges };
}

export function EmployeeGraph({ inspection, index, theme, onAction, onBack, onInspect, onResearch }: {
  inspection: Inspection; index: number; theme: "light" | "dark";
  onAction: (index: number) => void; onBack: () => void;
  onInspect: (item: Inspection) => void;
  onResearch: (recording: Inspection["recording"], index: number) => void;
}) {
  const [mode, setMode] = useState<"focus" | "dependencies" | "reading">("reading");
  const [error, setError] = useState("");
  const [step, setStep] = useState<number | null>(null);
  const [showBase, setShowBase] = useState(false);
  const [selectedDependency, setSelectedDependency] = useState<NodeId | null>(null);
  const [compactGraph, setCompactGraph] = useState(() => window.matchMedia("(max-width: 700px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 700px)");
    function update() { setCompactGraph(query.matches); }
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const [traceIndex, setTraceIndex] = useState(0);
  const traces = [inspection, ...(inspection.alternatives ?? [])];
  const active = traces[traceIndex] ?? inspection;
  const viewport = useRef<Viewport | null>(null);
  const frame = active.primary[index];
  const reference = traces.find(({ title }) => title === "A0") ?? inspection;
  const base = inspection.compare?.[index] ?? (active !== reference ? reference.primary[index] : undefined);
  const current = showBase && base ? base : frame;
  const diff = base ? executionDelta(base, frame) : undefined;
  const currentFrames = showBase ? inspection.compare ?? active.primary : active.primary;
  const previous = index ? currentFrames[index - 1] : showBase ? inspection.baseInitial ?? active.initial : active.initial;
  const history = [...(showBase ? inspection.baseInitial ? [inspection.baseInitial] : [] : active.initial ? [active.initial] : []), ...currentFrames.slice(0, index)];
  const data = mode === "focus" ? focusedGraph(active.graph, current, history, compactGraph) : mode === "dependencies"
    ? graphData(active.graph, current, selectedDependency,
      (node) => setSelectedDependency((selected) => selected === node ? null : node)) : employeeReadingGraph(current, history, step, compactGraph ? 14 : 86);
  const total = currentFrames.reduce((sum, item) => sum + item.evaluations.length, 0);
  const title = actionTitle(current, previous);

  function compareAction() {
    try {
      onInspect(inspectArchitectures(inspection.recording, inspection.engine, ["A0", "A1", "B0"], inspection.back, index));
    } catch (issue) {
      setError((issue as Error).message);
    }
  }

  function modeChange(next: typeof mode) {
    viewport.current = null;
    setStep(null);
    setSelectedDependency(null);
    setMode(next);
  }

  return <main className="lab-page employee-graph-page">
    <header className="lab-page-head">
      <div><h1>Полотно сотрудников</h1><p>{inspection.recording.name} · {engineLabels[inspection.engine]} · {active.title ? inspectionTitle(active.title) : `граф ${active.variant ?? "A"} · ${graphLabels[active.variant ?? "A"]} · ${policyLabels[showBase ? "baseline" : active.policy]}`}</p></div>
      <Button variant="outline" onClick={onBack}>{inspection.back === "research" ? "К исследованию" : "К сотрудникам"}</Button>
    </header>
    <section className="lab-card employee-action" aria-labelledby="current-action">
      <div className="lab-section-head">
        <h2 id="current-action">{title}</h2>
        <label className="series-picker">Действие<Select aria-label="Действие" value={String(index)} onValueChange={(value) => {
          viewport.current = null; setStep(null); setSelectedDependency(null); onAction(Number(value));
        }}>
          {active.primary.map((item, i) => <SelectItem value={String(i)} key={i}>{i + 1} · {actionTitle(item, active.primary[i - 1] ?? active.initial)}</SelectItem>)}
        </Select></label>
      </div>
      <div className="employee-output-cards">
        {screenOutputs.map((output) => <article key={output} aria-label={plainLabels[output]}>
          <h3>{plainLabels[output]}</h3>
          <strong>{outputStatus(current, previous, output)}</strong>
          <p>{outputDetails(current, previous, output)}</p>
        </article>)}
      </div>
      <div className="lab-controls">
        {traces.length === 1 && inspection.back === "employees" && <Button variant="outline" onClick={compareAction}>Сравнить варианты этого действия</Button>}
        {inspection.back === "employees" && <Button variant="outline" onClick={() => onResearch(inspection.recording, index)}>Замерить запись в исследовании</Button>}
      </div>
      {error && <p role="alert" className="lab-error">{error}</p>}
    </section>
    {traces.length > 1 && <section className="lab-card employee-trace-comparison">
      <h2>Как выполнили действие {index + 1}</h2>
      <div className="employee-variant-options" role="group" aria-label="Вариант выполнения">
        {traces.map((trace, position) => {
          const explanation = explainArchitecture(trace.title ?? "");
          return <Button key={trace.title} variant="outline"
            className="h-auto min-h-11 min-w-0 flex-col items-start justify-start gap-1 rounded-xl px-3 py-2.5 text-left whitespace-normal aria-pressed:border-primary aria-pressed:bg-muted"
            aria-pressed={position === traceIndex} onClick={() => {
              viewport.current = null; setStep(null); setShowBase(false); setSelectedDependency(null); setTraceIndex(position);
            }}>
            <strong>{inspectionTitle(trace.title ?? "")}</strong>
            {explanation && <span data-explanation className="text-xs font-normal text-muted-foreground">{explanation}</span>}
          </Button>;
        })}
      </div>
      <details className="lab-details"><summary>Подробная таблица выполнений</summary>
      <div className="lab-table-scroll"><table className="lab-table results-table">
        <thead><tr><th>Исполнение</th><th>Запрошено</th><th>Отбор</th><th>Сортировка</th><th>Сравнение ID отбора</th><th>Сводка</th></tr></thead>
        <tbody>{traces.map((trace) => {
          const frame = trace.primary[index];
          const executed = (node: NodeId) => frame.evaluations.some((entry) => entry.node === node);
          const comparison = frame.events.find((event) => event.kind === "compare" && event.node === "filtered");
          return <tr key={trace.title}>
            <th scope="row">{trace.title}</th>
            <td>{frame.events.flatMap((event) => event.kind === "request" ? [labels[event.node]] : []).join(", ")}</td>
            <td>{executed("filtered") ? "Выполнился" : "Пропущен"}</td>
            <td>{executed("sorted") ? "Выполнилась" : "Пропущена"}</td>
            <td>{comparison?.kind === "compare" ? comparison.equal ? "Прежний результат" : "Результат изменился" : "Не выполнялось"}</td>
            <td>{!frame.step.outputs.includes("summary") ? "Не запрошена" : executed("summary") ? "Пересчитана" : "Из кеша"}
              {frame.result.summary && <small className="lab-subline">
                {frame.result.summary.map(([department, count]) => department + " " + count).join(", ") || "Пустая"}
              </small>}
            </td>
          </tr>;
        })}</tbody>
      </table></div></details>
    </section>}
    <section className="lab-card employee-flow">
      <div className="lab-controls employee-flow-toolbar">
        <div className="lab-controls" role="group" aria-label="Вид полотна">
          <Button variant={mode === "focus" ? "default" : "outline"} aria-pressed={mode === "focus"} onClick={() => modeChange("focus")}>Что понадобилось</Button>
          <Button variant={mode === "dependencies" ? "default" : "outline"} aria-pressed={mode === "dependencies"} onClick={() => modeChange("dependencies")}>Все зависимости</Button>
          <Button variant={mode === "reading" ? "default" : "outline"} aria-pressed={mode === "reading"} onClick={() => modeChange("reading")}>Порядок чтения</Button>
        </div>
        {inspection.compare && <Button variant="outline" aria-pressed={showBase} onClick={() => { setShowBase(!showBase); setStep(null); }}>Базовая трасса</Button>}
      </div>
      {mode === "focus" && <p data-explanation className="employee-flow-caption employee-dependency-legend">
        <span><i aria-hidden="true" className="employee-edge-key" />Новый или изменившийся вход</span>
        <span><i aria-hidden="true" className="employee-edge-key employee-edge-key-dashed" />Дальше взяли готовое</span>
      </p>}
      {mode === "dependencies" && <p data-explanation className="employee-flow-caption employee-dependency-legend">
        <strong>Данные → результат</strong>
        <span><i aria-hidden="true" className="employee-edge-key" />{selectedDependency ? "Связи выбранной карточки" : "Прочитали в этом действии"}</span>
        <span>{selectedDependency ? "Нажмите ещё раз, чтобы снять выделение." : "Нажмите на карточку, чтобы выделить её связи."}</span>
      </p>}
      <FlowCanvas key={mode + "-" + traceIndex + "-" + index + "-" + showBase} {...data} viewport={viewport} theme={theme} reading={mode === "reading"} />
      {mode === "reading" && <div className="lab-controls employee-flow-toolbar">
        <Button variant="outline" disabled={step === null} onClick={() => setStep(step !== null && step > 0 ? step - 1 : null)}>Назад</Button>
        <Button variant="outline" disabled={step === current.events.length - 1} onClick={() => setStep(step === null ? 0 : step + 1)}>Вперёд</Button>
        <Button variant="outline" onClick={() => setStep(null)}>Вся операция</Button>
        {step !== null && <span>Шаг {step + 1} из {current.events.length}</span>}
      </div>}
      {mode === "reading" && step !== null && <details key={step} className="employee-flow-toolbar employee-step-details">
        <summary>Технические данные шага</summary>
        <p>{message(current.events[step])}</p>
        <pre>{JSON.stringify(current.events[step], null, 2)}</pre>
      </details>}
    </section>
    <section className="lab-card employee-result">
      <h2>Подробности действия</h2>
      <p data-testid="employee-counts">{current.evaluations.length} выполнений за действие · {total} за прогон · {current.events.length} событий</p>
      <p>ID страницы [{current.result.rows.map(({ id }) => id).join(", ")}] · {current.result.pagination.total} строк в отборе ·
        {" "}{current.result.summary ? "Сводка: " + current.result.summary.map(([key, count]) => key + " " + count).join(", ") : "Сводка не запрошена"}</p>
      {current.step.action.type === "department" && (() => {
        const { id } = current.step.action;
        const row = current.result.rows.find((employee) => employee.id === id);
        return <p>{row ? row.name + " #" + id + " · " + row.department : "Сотрудник #" + id + " отсутствует на странице"}</p>;
      })()}
      {diff && <p>Пропущено: {diff.omitted.map((node) => labels[node]).join(", ") || "нет"} · Добавилось: {diff.added.map((node) => labels[node]).join(", ") || "нет"}</p>}
      <details><summary>Значения выходов</summary><pre>{JSON.stringify(current.result, null, 2)}</pre>{base && !showBase && <><h3>Базовые значения</h3><pre>{JSON.stringify(base.result, null, 2)}</pre></>}</details>
      <details><summary>Все события действия</summary><ol>{current.events.map((event, i) => <li key={i}>
        {plainEvent(event)}<details><summary>Технические данные</summary>{message(event)}{event.kind === "execute" && " · " + format(event.value)}
        {event.kind === "compare" && event.equal && " · возвращён прежний результат"}<pre>{JSON.stringify(event, null, 2)}</pre></details>
      </li>)}</ol></details>
    </section>
  </main>;
}
