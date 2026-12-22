import CircleCheck from "lucide-solid/icons/circle-check";
import Clock from "lucide-solid/icons/clock";
import CircleDashed from "lucide-solid/icons/circle-dashed";
import CircleX from "lucide-solid/icons/circle-x";
import FileIcon from "lucide-solid/icons/file";
import FileCheck from "lucide-solid/icons/file-check";
import FilePenLine from "lucide-solid/icons/file-pen-line";
import GitBranch from "lucide-solid/icons/git-branch";
import GitCommitHorizontal from "lucide-solid/icons/git-commit-horizontal";
import GitMerge from "lucide-solid/icons/git-merge";
import GitPullRequest from "lucide-solid/icons/git-pull-request";
import GitPullRequestClosed from "lucide-solid/icons/git-pull-request-closed";
import GitPullRequestDraft from "lucide-solid/icons/git-pull-request-draft";
import MessageSquareWarning from "lucide-solid/icons/message-square-warning";
import UserCheck from "lucide-solid/icons/user-check";
import { Match, Show, Switch } from "solid-js";
import { Dynamic } from "solid-js/web";
import { t } from "../../../../ui/src/lib/i18n";
import { cn } from "../../../../ui/src/lib/utils";
import { changeNumber, changeShort, checksName } from "../../../../session/src/gitHosts";
import { workLabel } from "../../../../ui/src/lib/workLabel.ts";
import { type CheckState, compactGitKind, type GitStatus, gitReviewSignals, type KnState, type ReviewState } from "../queries/taskGit";

function knLabel(state: KnState) {
  switch (state) {
    case "clean": return t("projects.kn.clean");
    case "draft": return t("projects.kn.draft");
    case "saved": return t("projects.kn.saved");
  }
}

function checkLabel(state: CheckState, gitHost: string | undefined) {
  const checks = checksName(gitHost);
  switch (state) {
    case "unknown": return t("projects.git.checks_unknown", { checks });
    case "none": return t("projects.git.checks_none", { checks });
    case "pending": return t("projects.git.checks_pending", { checks });
    case "success": return t("projects.git.checks_success", { checks });
    case "failure": return t("projects.git.checks_failure", { checks });
  }
}

function reviewLabel(state: ReviewState) {
  switch (state) {
    case "unknown": return t("projects.git.review_unknown");
    case "unreviewed": return t("projects.git.review_unreviewed");
    case "approved": return t("projects.git.review_approved");
    case "changes_requested": return t("projects.git.review_changes_requested");
  }
}

function etiquetasGit(status: GitStatus | undefined, shared: boolean) {
  const stateLabel = () => {
    const s = status;
    if (s?.kind === "kn") return s.kn ? knLabel(s.kn) : "";
    if (!s || !s.pull_known || !s.pull) return "";
    switch (s.pull.state) {
      case "open": return t("projects.git.open");
      case "draft": return t("projects.git.draft");
      case "closed": return t("projects.git.closed");
      case "merged": return s.head === s.pull.head_sha
        ? t("projects.git.merged", { change: changeShort(s.pull.git_host) })
        : t("projects.git.merged_other_head", { change: changeShort(s.pull.git_host) });
    }
  };
  const branch = () => {
    const label = workLabel(status?.branch, status?.alias);
    if (label) return label;
    if (status?.kind === "kn") return status.alias ?? "";
    return status?.kind === "detached"
      ? t("projects.git.detached", { sha: status?.head?.slice(0, 7) ?? "" })
      : t("projects.git.unknown");
  };
  const signalLabels = () => {
    const signals = gitReviewSignals(status);
    if (signals) return [checkLabel(signals.checks, status?.pull?.git_host), reviewLabel(signals.review)].join(" · ");
    return status?.pull_known && status.pull
      && (status.pull.state === "open" || status.pull.state === "draft") && status.head !== status.pull.head_sha
      ? t("projects.git.review_other_head") : "";
  };
  const summary = () => [status?.stale ? t("projects.git.stale") : "", branch(), stateLabel(), signalLabels(), status?.pull ? changeNumber(status.pull.git_host, status.pull.number) : "", shared ? t("projects.git.shared") : ""].filter(Boolean).join(" · ");
  return { branch, summary };
}

export function gitAppearance(status?: GitStatus) {
  if (status?.kind === "kn") {
    switch (status.kn) {
      case "draft": return { icon: FilePenLine, color: "text-neutral-500" };
      case "saved": return { icon: FileCheck, color: "text-brand-purple" };
      default: return { icon: FileIcon, color: "text-neutral-500" };
    }
  }
  if (status?.kind === "detached") {
    return { icon: GitCommitHorizontal, color: "text-warning-strong" };
  }
  if (status?.pull_known && status.pull) {
    switch (status.pull.state) {
      case "open": return { icon: GitPullRequest, color: "text-success-strong" };
      case "draft": return { icon: GitPullRequestDraft, color: "text-neutral-500" };
      case "closed": return { icon: GitPullRequestClosed, color: "text-error-strong" };
      case "merged":
        if (status.head && status.head === status.pull.head_sha) return { icon: GitMerge, color: "text-brand-purple" };
    }
  }
  return { icon: GitBranch, color: "text-neutral-500" };
}

/** La única señal del PR en la tarjeta del riel. */
export type RailPullSignal = "changes_requested" | "failure" | "pending" | "approved" | "success" | "stale";

/**
 * Qué señal lleva el PR en la tarjeta del riel: una sola, por orden de lo que
 * pide hacer algo — cambios pedidos, checks que fallan, checks en curso,
 * aprobado, checks en verde—. Fusionado, cerrado y borrador no llevan ninguna:
 * su ícono ya lo dice. Con git desactualizado la señal es solo el reloj, y solo
 * en un PR que todavía puede cambiar.
 */
function railPullSignal(status?: GitStatus): RailPullSignal | null {
  const pull = status?.pull;
  if (!status || !pull || !status.pull_known) return null;
  if (status.stale) return pull.state === "open" || pull.state === "draft" ? "stale" : null;
  if (pull.state !== "open") return null;
  const signals = gitReviewSignals(status);
  if (!signals) return null;
  if (signals.review === "changes_requested") return "changes_requested";
  if (signals.checks === "failure") return "failure";
  if (signals.checks === "pending") return "pending";
  if (signals.review === "approved") return "approved";
  if (signals.checks === "success") return "success";
  return null;
}

/**
 * El PR de la tarjeta del riel: su ícono de estado, el número y una sola señal
 * (`railPullSignal`). El número va en rojo si los checks fallan; con git
 * desactualizado el chip entero va en gris. La rama y el resto, en el `title`
 * y en la tarjeta flotante.
 */
export function RailPull(props: { status: GitStatus }) {
  const pull = () => props.status.pull;
  const stale = () => !!props.status.stale;
  const appearance = () => gitAppearance(props.status);
  const signal = () => railPullSignal(props.status);
  const failing = () => !stale() && gitReviewSignals(props.status)?.checks === "failure";
  const host = () => pull()?.git_host;
  const signalLabel = () => {
    const s = signal();
    switch (s) {
      case "stale": return t("projects.git.stale");
      case "changes_requested":
      case "approved": return reviewLabel(s);
      case "failure":
      case "pending":
      case "success": return checkLabel(s, host());
      default: return "";
    }
  };
  // Un PR sin confirmar no se afirma en la tarjeta, como en la flotante.
  return (
    <Show when={props.status.pull_known ? pull() : undefined}>
      {(pr) => (
        <span data-session-pr class={cn("inline-flex shrink-0 items-center gap-1", stale() && "text-neutral-500")} title={sessionGitDescription(props.status)}>
          <span class={cn("inline-flex", stale() ? "text-neutral-500" : appearance().color)}>
            <Dynamic component={appearance().icon} size={12} aria-hidden="true" />
          </span>
          <span data-pr-number class={cn("tabular-nums", failing() && "text-error-strong")}>{changeNumber(pr().git_host, pr().number)}</span>
          <Show when={signal()}>
            {(s) => (
              <span data-git-signal={s()} data-git-stale={stale() || undefined} class="inline-flex shrink-0" aria-label={signalLabel()}>
                <Switch>
                  <Match when={s() === "pending"}><CircleDashed size={12} class="text-warning-strong" aria-hidden="true" /></Match>
                  <Match when={s() === "stale"}><Clock size={12} class="text-neutral-500" aria-hidden="true" /></Match>
                  <Match when={s() === "failure"}><CircleX size={12} class="text-error-strong" aria-hidden="true" /></Match>
                  <Match when={s() === "changes_requested"}><MessageSquareWarning size={12} class="text-warning-strong" aria-hidden="true" /></Match>
                  <Match when={s() === "approved"}><UserCheck size={12} class="text-success-strong" aria-hidden="true" /></Match>
                  <Match when={s() === "success"}><CircleCheck size={12} class="text-success-strong" aria-hidden="true" /></Match>
                </Switch>
              </span>
            )}
          </Show>
        </span>
      )}
    </Show>
  );
}

export function sessionGitDescription(status?: GitStatus) {
  return compactGitKind(status) ? etiquetasGit(status, !!status?.shared_with).summary() : "";
}

