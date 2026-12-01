import { diagnose } from "../employees/diagnose.ts";
import type { DependencyGraph, Engine, Frame, GraphVariant, Policy } from "../employees/engine.ts";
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
  action: number;
  back: "employees" | "research";
}

export function inspectArchitectures(
  recording: Recording, engine: Engine, ids: readonly ArchitectureId[], back: Inspection["back"], action: number,
): Inspection {
  const [first, ...alternatives] = ids.map((id): InspectionTrace => {
    const { graph: variant, policy } = architectureConfigs[id];
    const { graph, initial, frames, stats } = diagnose(recording, engine, policy, { graph: variant });
    if (!stats.valid) throw new Error(stats.error);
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
