import { dollars, type BudgetWarning } from "../core/run-budget.js";
import { tr } from "./i18n.js";

export function budgetWarningText({ kind, used, limit }: BudgetWarning): string {
  const amount = (value: number): string => kind === "costUsd" ? dollars(value) : String(value);
  const values = { percent: Math.floor(used / limit * 100), used: amount(used), limit: amount(limit) };
  if (kind === "turns") return tr("Sei al {percent}% dei turni: {used} su {limit}. Al tetto mi fermo.", "You are at {percent}% of the turns: {used} of {limit}. I stop at the limit.", values);
  if (kind === "tokens") return tr("Sei al {percent}% dei token: {used} su {limit}. Al tetto mi fermo.", "You are at {percent}% of the tokens: {used} of {limit}. I stop at the limit.", values);
  return tr("Sei al {percent}% della spesa: {used} $ su {limit} $. Al tetto mi fermo.", "You are at {percent}% of the spending: ${used} of ${limit}. I stop at the limit.", values);
}
