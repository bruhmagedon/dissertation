import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { executionDelta } from "../employees/diagnose.ts";
import type { Frame } from "../employees/engine.ts";
import { difference } from "../employees/oracle.ts";
import { comparisonStatus, plainLabels, screenOutputs } from "./employee-explanation.ts";
import { comparisonQuestions } from "./employee-inspection.ts";
import type { ComparisonQuestion } from "./employee-inspection.ts";

export function EmployeeComparison({ question, baseline, candidate, active, onSelect }: {
  question: ComparisonQuestion;
  baseline: Frame;
  candidate: Frame;
  active: number;
  onSelect: (position: number) => void;
}) {
  const { labels, configurations } = comparisonQuestions[question];
  const { omitted, added } = executionDelta(baseline, candidate);
  const sameSequence = baseline.evaluations.length === candidate.evaluations.length &&
    baseline.evaluations.every(({ node }, index) => node === candidate.evaluations[index].node);
  const [leftRequests, rightRequests] = [baseline, candidate].map((frame) =>
    frame.events.flatMap((event) => event.kind === "request" ? [event.node] : []));
  const resultsMatch = screenOutputs.every((output) => {
    const requested = leftRequests.includes(output);
    return requested === rightRequests.includes(output) &&
      (!requested || !difference(baseline.result[output], candidate.result[output], output));
  });

  return <>
    <p>{resultsMatch ? "Оба исполнения прошли эталон. Запрошенные выходы совпали." : "Запрошенные выходы различаются."}</p>
    <div className="employee-variant-options" role="group" aria-label="Исполнение на полотне">
      {[baseline, candidate].map((frame, position) => {
        const nodes = frame.evaluations.map(({ node }) => plainLabels[node]);
        const check = frame.events.find((event) => event.kind === "compare" && event.node === "filtered");
        const checkText = check?.kind === "compare"
          ? check.equal ? comparisonStatus(check.node) : `Список изменился: ${check.reason}`
          : frame.evaluations.some(({ node }) => node === "filtered") ? "Список не сравнивали"
            : "Отбор не выполнялся — список не сравнивали";
        return <div key={configurations[position]} className="employee-comparison-variant">
          <Button variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-left aria-pressed:border-primary aria-pressed:bg-muted aria-pressed:font-semibold"
            aria-pressed={active === position} onClick={() => onSelect(position)}>
            {labels[position]}
          </Button>
          <p><strong>Выполнений: {nodes.length}</strong>{nodes.length > 0 && ` · ${nodes.join(", ")}`}</p>
          <p>{checkText}</p>
        </div>;
      })}
    </div>
    {sameSequence ? <p>{baseline.evaluations.length
      ? "Оба варианта выполнили одни и те же функции в том же порядке."
      : "В обоих вариантах вычисляемые функции не выполнялись."}</p>
      : omitted.length || added.length ? <p>
        {omitted.length > 0 && <>Во втором варианте пропущены: {omitted.map((node) => plainLabels[node]).join(", ")}.</>}
        {omitted.length > 0 && added.length > 0 && " "}
        {added.length > 0 && <>Во втором варианте добавились: {added.map((node) => plainLabels[node]).join(", ")}.</>}
      </p> : <p>Набор функций совпал, но порядок или число выполнений различается.</p>}
    <Accordion type="single" collapsible className="lab-details">
      <AccordionItem value="configurations">
        <AccordionTrigger>Конфигурации исполнений</AccordionTrigger>
        <AccordionContent className="lab-detail-body">
          <p>{configurations[0]} — {labels[0]}; {configurations[1]} — {labels[1]}.</p>
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  </>;
}
