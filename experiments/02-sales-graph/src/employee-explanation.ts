import { labels } from "../employees/engine.ts";
import type { Event, Frame, Node, NodeId } from "../employees/engine.ts";
import { difference } from "../employees/oracle.ts";
import { describeAction } from "../employees/recording.ts";
import type { Output } from "../employees/recording.ts";

export const screenOutputs = ["rows", "pagination", "summary"] as const;
export const plainLabels: Record<NodeId, string> = {
  ...labels,
  directory: "Имена и должности", departments: "Кто в каком отделе", phones: "Номера телефонов",
  query: "Строка поиска", filter: "Фильтр по отделу", sort: "Порядок строк", pageSize: "Строк на странице",
  activeDepartments: "Отделы для активного фильтра",
  filtered: "Кто подходит под условия", sorted: "Список в нужном порядке", pageIds: "Кто виден на странице",
  rows: "Строки таблицы", pagination: "Данные о страницах", summary: "Сводка по отделам",
};

export function actionTitle(frame: Frame, previous?: Frame) {
  const action = frame.step.action;
  if (action.type === "phone" || action.type === "department") {
    const person = previous?.result.rows.find(({ id }) => id === action.id)
      ?? frame.result.rows.find(({ id }) => id === action.id);
    const employee = person ? `${person.name} · №${person.id}` : `Сотрудник №${action.id}`;
    return `${action.type === "phone" ? "Сохранили телефон" : "Сохранили отдел"} · ${employee}`;
  }
  if (action.type === "filter") return action.department
    ? `Отфильтровали по отделу «${action.department}»` : "Выбрали «Все отделы»";
  return action.type === "read" ? "Обновить данные на экране" : describeAction(action);
}

export function actionResult(frame: Frame, previous: Frame): string {
  const { action } = frame.step;
  const { pagination, rows } = frame.result;
  switch (action.type) {
    case "phone":
    case "department": {
      const old = previous.result.rows.find(({ id }) => id === action.id);
      const field = action.type;
      const label = field === "phone" ? "Телефон" : "Отдел";
      const next = action.type === "phone" ? action.phone : action.department;
      if (old?.[field] === next) return `${label} без изменений: ${next}`;
      const change = old ? `${old[field]} → ${next}` : next;
      const leftPage = old && !rows.some(({ id }) => id === action.id);
      return `${label}: ${change}${leftPage ? " · Сотрудник больше не виден на странице" : ""}`;
    }
    case "search":
    case "filter":
      return `В отборе: ${previous.result.pagination.total} → ${pagination.total}`;
    case "sort": {
      const before = previous.result.rows;
      const sameOrder = rows.length === before.length && rows.every(({ id }, index) => id === before[index].id);
      return sameOrder ? "Порядок строк на странице прежний" : "Порядок строк на странице изменился";
    }
    case "summary":
      return outputDetails(frame, previous, "summary");
    case "page":
    case "read":
      return outputDetails(frame, undefined, "pagination");
  }
}

export function outputStatus(frame: Frame, previous: Frame | undefined, output: Output) {
  if (!frame.events.some((event) => event.kind === "request" && event.node === output)) return "Экран не запрашивал";
  const { status } = nodeEvidence(frame, output, true);
  if (previous?.result[output] === undefined) return status;
  const changed = difference(previous.result[output], frame.result[output], output);
  return `${status} · ${changed ? "результат изменился" : "результат прежний"}`;
}

export function savedNodeValues(history: readonly Frame[]) {
  const values = new Map<Node, unknown>();
  for (const frame of history) {
    for (const event of frame.events) if (event.kind === "execute") values.set(event.node, event.value);
  }
  return values;
}

export function comparisonStatus(node: Node) {
  return node === "summary" ? "Сравнили, сводка прежняя" : "Сравнили, список прежний";
}

export function nodeEvidence(frame: Frame, node: NodeId, computed: boolean) {
  const evaluations = frame.evaluations.filter((evaluation) => evaluation.node === node);
  const requested = frame.events.some((event) => event.kind === "request" && event.node === node);
  const read = frame.events.some((event) => event.kind === "read" && event.node === node);
  const output = screenOutputs.some((item) => item === node);
  const comparison = frame.events.find((event): event is Extract<Event, { kind: "compare" }> =>
    event.kind === "compare" && event.node === node);
  const status = output && !requested ? "Экран не запрашивал"
    : comparison?.equal ? comparisonStatus(comparison.node)
    : evaluations.length ? "Выполнился"
    : computed && (requested || read) ? "Взяли готовое"
    : computed ? "Не выполнялся" : read ? "Прочитали вход" : "Не читали вход";
  return { evaluations, requested, read, output, comparison, computed, status };
}

export function nodeReason(evidence: ReturnType<typeof nodeEvidence>, hasEarlierValue: boolean) {
  const { evaluations, requested, read, output, comparison, computed } = evidence;
  if (output && !requested) return "В трассе этого действия нет запроса с экрана.";
  if (comparison) return comparison.equal
    ? "Проверка подтвердила равенство, поэтому сохранили прежний результат."
    : `Проверка обнаружила отличие: ${comparison.reason}.`;
  if (evaluations.length) {
    if (!hasEarlierValue) return "Это первое записанное выполнение узла.";
    const changed = [...new Set(evaluations.flatMap((evaluation) => evaluation.changed))];
    if (changed.length) return `С предыдущего выполнения изменились входы: ${changed.map((id) => plainLabels[id]).join(", ")}.`;
    return "Выполнение записано; изменения входов в трассе не отмечены.";
  }
  if (requested || read) return computed ? "Трасса фиксирует обращение к узлу без выполнения функции." : "В трассе записано чтение входа.";
  if (!computed) return "Чтение входа в этом действии не записано.";
  return "Чтение и выполнение узла в этом действии не записаны.";
}

export function outputDetails(frame: Frame, previous: Frame | undefined, output: Output) {
  const current = frame.result;
  const before = previous?.result;
  if (output === "summary") {
    if (!current.summary) return before?.summary ? "Сводку закрыли." : "Сводка закрыта.";
    return current.summary.length || before?.summary?.length
      ? [...new Set([...current.summary, ...(before?.summary ?? [])].map(([department]) => department))]
        .map((department) => {
          const next = current.summary!.find(([key]) => key === department)?.[1] ?? 0;
          const old = before?.summary?.find(([key]) => key === department)?.[1] ?? 0;
          return department + " " + (before?.summary && old !== next ? old + " → " : "") + next;
        }).join(" · ")
      : "В сводке нет сотрудников.";
  }
  if (output === "pagination") {
    const { page, pages, total } = current.pagination;
    if (!pages) return oldPaginationText(before?.pagination.pages);
    const old = before?.pagination;
    if (!old || !difference(old, current.pagination, output)) return `Страница ${page + 1} из ${pages} · в отборе ${total}`;
    return [
      old.page !== page ? `Страница ${old.page + 1} → ${page + 1}` : `Страница ${page + 1}`,
      old.pages !== pages ? `страниц ${old.pages} → ${pages}` : `из ${pages}`,
      `в отборе ${old.total !== total ? old.total + " → " : ""}${total}`,
    ].join(" · ");
  }

  const nextIds = current.rows.map(({ id }) => id);
  const oldIds = before?.rows.map(({ id }) => id);
  const people = (rows: Frame["result"]["rows"]) => rows.length
    ? rows.slice(0, 4).map(({ name }) => name).join(", ") + (rows.length > 4 ? ` и ещё ${rows.length - 4}` : "")
    : "никого";
  if (oldIds && difference(oldIds, nextIds, "rows")) {
    const afterLabel = people(current.rows);
    const beforeLabel = people(before!.rows);
    return `Было: ${beforeLabel}. Стало: ${afterLabel}.`;
  }
  const action = frame.step.action;
  if (action.type === "phone" || action.type === "department") {
    const person = current.rows.find(({ id }) => id === action.id);
    const old = before?.rows.find(({ id }) => id === action.id);
    const field = action.type === "phone" ? "phone" : "department";
    if (person && old && person[field] !== old[field]) {
      return `Те же сотрудники на странице. ${person.name}: ${old[field]} → ${person[field]}.`;
    }
  }
  if (before && !difference(before.rows, current.rows, output)) return `Без изменений. На странице: ${people(current.rows)}.`;
  return `На странице: ${people(current.rows)}.`;
}

function oldPaginationText(previousPages: number | undefined) {
  return previousPages ? `Список опустел · страниц ${previousPages} → 0` : "Список пуст · страниц нет";
}

export function plainEvent(event: Event) {
  switch (event.kind) {
    case "request": return `Экрану нужны данные: ${plainLabels[event.node].toLocaleLowerCase("ru-RU")}`;
    case "read": return event.node === "departments" ? "Прочитали, кто в каком отделе" : `Прочитали данные «${plainLabels[event.node]}»`;
    case "execute": return `Посчитали «${plainLabels[event.node]}»`;
    case "compare": return event.equal ? "Сравнили и вернули прежний результат" : "Сравнили и передали новый результат";
  }
}

export function graphValue(node: NodeId, value: unknown, frame: Frame) {
  if (node === "activeDepartments" && value === null) return "Все отделы";
  if (node === "pagination" && value && typeof value === "object" && "page" in value && "pages" in value) {
    return Number(value.pages) ? `Страница ${Number(value.page) + 1} из ${value.pages}${"total" in value ? ` · в отборе ${value.total}` : ""}` : "Страниц нет";
  }
  if (node === "summary" && Array.isArray(value)) {
    return value.map(([department, count]) => `${department} ${count}`).join(" · ") || "Сотрудников нет";
  }
  if (node === "rows" && Array.isArray(value)) {
    const rows: Frame["result"]["rows"] = value;
    const action = frame.step.action;
    if (action.type === "phone" || action.type === "department") {
      const person = rows.find(({ id }) => id === action.id);
      if (person) return `${person.name} · №${person.id} · ${person[action.type]}`;
      return `Сотрудника №${action.id} нет на странице · строк: ${rows.length}`;
    }
    const names = rows.slice(0, 3).map(({ name, id }) => `${name} №${id}`).join(", ");
    return names ? names + (rows.length > 3 ? ` и ещё ${rows.length - 3}` : "") : "Строк нет";
  }
  if (Array.isArray(value)) return `${value.length} ID${value.length ? ` · ${value.slice(0, 6).join(", ")}${value.length > 6 ? "…" : ""}` : ""}`;
  if (value && typeof value === "object") {
    if ("length" in value) {
      if (node !== "rows" && "first" in value && Array.isArray(value.first)) return `${value.length} ID · ${value.first.join(", ")}…`;
      return `Строк: ${value.length}`;
    }
    if ("entries" in value) return `Записей · ${value.entries}`;
  }
}
