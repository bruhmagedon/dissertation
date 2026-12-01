import { diagnose } from "../employees/diagnose.ts";
import type { DependencyGraph, Engine, Frame, GraphVariant, Policy } from "../employees/engine.ts";
import { parseRecording } from "../employees/import.ts";
import type { Recording } from "../employees/recording.ts";
import { architectureConfigs } from "../employees/series.ts";
import type { ArchitectureId } from "../employees/series.ts";

export interface InspectionTrace {
  graph: DependencyGraph;
  variant?: GraphVariant;
  policy: Policy;
  primary: Frame[];
  initial?: Frame;
  title?: string;
}

export interface Inspection extends InspectionTrace {
  recording: Recording;
  engine: Engine;
  compare?: Frame[];
  baseInitial?: Frame;
  alternatives?: InspectionTrace[];
  question?: ComparisonQuestion;
  action: number;
  back: "employees" | "research";
}

export const comparisonQuestions = {
  "result-equality": {
    title: "Помогла ли проверка списка?",
    configurations: ["A0", "A1"],
    labels: ["Без проверки результата", "С проверкой результата"],
  },
  "conditional-dependency": {
    title: "Помогла ли зависимость от активного фильтра?",
    configurations: ["A0", "B0"],
    labels: ["Отдел учитывается всегда", "Отдел учитывается только при активном фильтре"],
  },
} as const satisfies Record<string, {
  title: string; configurations: readonly [ArchitectureId, ArchitectureId]; labels: readonly [string, string];
}>;

export type ComparisonQuestion = keyof typeof comparisonQuestions;
export const comparisonQuestionIds = Object.keys(comparisonQuestions) as ComparisonQuestion[];

export interface ReportInspection {
  question: ComparisonQuestion;
  action?: number;
}

export interface ResearchSource {
  recording: Recording;
  action?: number;
  question?: ComparisonQuestion;
}

export function inspectQuestion(
  recording: Recording, engine: Engine, question: ComparisonQuestion, back: Inspection["back"], action: number,
): Inspection {
  const source = parseRecording(recording);
  if (!source.steps[action]) throw new Error("Выберите записанное действие для сравнения.");
  return {
    ...inspectArchitectures(source, engine, comparisonQuestions[question].configurations, back, action),
    question,
  };
}

export function inspectArchitectures(
  recording: Recording, engine: Engine, ids: readonly ArchitectureId[], back: Inspection["back"], action: number,
): Inspection {
  const [first, ...alternatives] = ids.map((id): InspectionTrace => {
    const { graph: variant, policy } = architectureConfigs[id];
    const { graph, initial, frames, stats } = diagnose(recording, engine, policy, { graph: variant });
    if (!stats.valid) throw new Error(`${architectureNames[id]}: ${stats.error ?? "результат не совпал с эталоном"}`);
    return { graph, variant, policy, primary: frames, initial, title: id };
  });
  return { ...first, alternatives, action, back, recording, engine };
}

export const architectureNames: Record<ArchitectureId, string> = {
  A0: "Пересобрать список",
  A1: "Пересобрать и сверить",
  B0: "Учитывать отдел только с фильтром",
  B1: "Учитывать фильтр и сверять список",
};

const architectureExplanations: Record<ArchitectureId, string> = {
  A0: "При смене отдела заново ищет, кто подходит для таблицы.",
  A1: "Заново ищет подходящих сотрудников. Если люди и порядок те же, оставляет прежний список.",
  B0: "При «Все отделы» использует готовый список, когда меняется отдел сотрудника.",
  B1: "При «Все отделы» берёт готовый список. Если список пришлось собрать заново, сверяет его с прежним.",
};

export function explainArchitecture(title: string) {
  return Object.hasOwn(architectureExplanations, title) ? architectureExplanations[title as ArchitectureId] : undefined;
}

export function inspectionTitle(title: string) {
  return Object.hasOwn(architectureNames, title)
    ? title + " · " + architectureNames[title as ArchitectureId]
    : title;
}
