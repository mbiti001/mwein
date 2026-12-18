import type { SummaryFormCode, SummaryFormDef } from "../summary-forms";
import { MOH711 } from "./moh711";
import { MOH717 } from "./moh717";

/** Forms that can be prepared. */
export const SUMMARY_FORMS: Partial<Record<SummaryFormCode, SummaryFormDef>> = { MOH711, MOH717 };

export function summaryForm(code: string): SummaryFormDef {
  const form = SUMMARY_FORMS[code as SummaryFormCode];
  if (!form) throw Object.assign(new Error("This form is not available"), { status: 404 });
  return form;
}

export const AVAILABLE_SUMMARY_FORMS = Object.values(SUMMARY_FORMS).map(form => ({ code: form!.code, title: form!.title, subtitle: form!.subtitle }));
