import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { DETECTION_CRON, DETECTION_ENABLE_VARIABLE, DETECTION_WORKFLOW_FILE, SCHEDULE_POLICY, decideDetectionRun, decideDetectionTrigger } from "./update-schedule";
import { CONCURRENCY_GROUPS } from "./update-contract";

const WORKFLOWS = path.resolve(__dirname, "..", "..", "..", "..", ".github", "workflows");
const readWf = (f: string) => readFileSync(path.join(WORKFLOWS, f), "utf8");
/** `#`コメントを除いたYAML本文。 */
const code = (yaml: string) => yaml.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "")).join("\n");

describe("定期実行の判定(fail-closed)", () => {
  it("明示の'true'と承認済み実transportの両方が無ければ実行しない", () => {
    expect(decideDetectionRun({ stage: "detection", enableVariable: undefined })).toEqual({ run: false, reason: "not_enabled" });
    for (const v of ["TRUE", "True", "false", "1", "yes", "", " true"]) expect(decideDetectionRun({ stage: "detection", enableVariable: v, realNetworkApproved: true }).run).toBe(false);
    expect(decideDetectionRun({ stage: "detection", enableVariable: "true" })).toEqual({ run: false, reason: "real_network_not_approved" });
    expect(decideDetectionRun({ stage: "detection", enableVariable: "true", realNetworkApproved: true })).toEqual({ run: true });
  });

  it("Backup・apply・rollback・Restoreは決してscheduleしない", () => {
    for (const stage of SCHEDULE_POLICY.neverScheduledStages) {
      expect(decideDetectionRun({ stage, enableVariable: "true", realNetworkApproved: true })).toEqual({ run: false, reason: "stage_not_schedulable" });
    }
    expect(SCHEDULE_POLICY.schedulableStages).toEqual(["detection"]);
    expect(SCHEDULE_POLICY.scheduleTriggerPresent).toBe(true);
  });

  it("手動の再試行: 'detect-force' でも起動できる（それ以外の語は不可）", () => {
    expect(decideDetectionTrigger({ eventName: "workflow_dispatch", confirm: "detect-force" })).toEqual({ run: true });
    expect(decideDetectionTrigger({ eventName: "workflow_dispatch", confirm: "force" })).toEqual({ run: false, reason: "confirmation_missing" });
  });

  it("起動元: scheduleは確認入力なしで可、手動は確認入力'detect'が必須、その他のeventは不可", () => {
    expect(decideDetectionTrigger({ eventName: "schedule", confirm: undefined })).toEqual({ run: true });
    expect(decideDetectionTrigger({ eventName: "schedule", confirm: "" })).toEqual({ run: true });
    expect(decideDetectionTrigger({ eventName: "workflow_dispatch", confirm: "detect" })).toEqual({ run: true });
    for (const c of [undefined, "", "Detect", "DETECT", "detect ", "yes"]) {
      expect(decideDetectionTrigger({ eventName: "workflow_dispatch", confirm: c })).toEqual({ run: false, reason: "confirmation_missing" });
    }
    for (const e of [undefined, "", "push", "pull_request", "pull_request_target", "workflow_run", "repository_dispatch"]) {
      expect(decideDetectionTrigger({ eventName: e, confirm: "detect" })).toEqual({ run: false, reason: "trigger_not_allowed" });
    }
  });
});

describe("検出workflowの静的監査", () => {
  const yaml = readWf(DETECTION_WORKFLOW_FILE);
  const body = code(yaml);

  it("トリガーは週1回のscheduleと確認入力付きworkflow_dispatchだけ(push・pull_request等を持たない)", () => {
    expect(body).toMatch(/^on:\s*\n\s+schedule:\s*\n\s+- cron: "17 18 \* \* 0"\s*\n\s+workflow_dispatch:\s*\n\s+inputs:/m);
    expect(body.match(/- cron:/g)).toHaveLength(1);
    expect(body).not.toMatch(/^\s*(push|pull_request|pull_request_target|workflow_run|repository_dispatch|workflow_call)\s*:/m);
  });

  it("cronは週1回・日本時間の月曜 03:17(本人の決定 2026-12-13: 毎時の間に World が 429 を返し続けたため、9 月と同じ週 1 回へ戻す)", () => {
    expect(DETECTION_CRON).toBe("17 18 * * 0");
    const [min, hour, dom, mon, dow] = DETECTION_CRON.split(" ");
    expect([min, hour, dom, mon, dow]).toEqual(["17", "18", "*", "*", "0"]);
    expect(body).toContain(`- cron: "${DETECTION_CRON}"`);
  });

  it("毎時の検出の状態は Actions cache（restore → 検出 → save）。重い段階は起動しない・進行中を取り消さない", () => {
    expect(body).toMatch(/uses: actions\/cache\/restore@v4[\s\S]*key: reference-data-detection-state-\$\{\{ github\.run_id \}\}[\s\S]*restore-keys: \|\s*\n\s*reference-data-detection-state-/);
    expect(body).toMatch(/uses: actions\/cache\/save@v4/);
    // 状態は workspace の中（hashFiles() は workspace の外のファイルを見ないため。2026-10-05: runner.temp だと保存されなかった）。
    expect(body).toContain("path: .detection-state");
    expect(body).toContain("hashFiles('.detection-state/*.json')");
    expect(body).not.toMatch(/runner\.temp \}\}\/detection-state/);
    expect(body).toContain("REFERENCE_DATA_DETECTION_STATE_PATH:");
    expect(body).toContain("REFERENCE_DATA_DETECTION_CANDIDATES_PATH:");
    expect(body.indexOf("actions/cache/restore@v4")).toBeLessThan(body.indexOf("name: Detect upstream changes"));
    expect(body.indexOf("actions/cache/save@v4")).toBeGreaterThan(body.indexOf("name: Detect upstream changes"));
    expect(body).not.toMatch(/reference-data-production-(apply|backup)\.yml/);
    expect(body).toMatch(/cancel-in-progress: false/);
  });

  it("read-only権限・Secretなし・Environmentなし・検出用concurrency group", () => {
    expect(body).toMatch(/^permissions:\s*\n\s+contents: read\s*$/m);
    expect(body.match(/^permissions:/gm)).toHaveLength(1);
    expect(body).not.toMatch(/:\s*write\b/);
    expect(body).not.toMatch(/secrets\./);
    expect(body).not.toMatch(/^\s*environment\s*:/m);
    expect(body).toMatch(new RegExp(`group: ${CONCURRENCY_GROUPS.detection}$`, "m"));
  });

  it("重なる実行を防ぐ(同じconcurrency group・実行中のrunは取り消さず次を待たせる)・timeoutあり", () => {
    expect(body).toMatch(/^concurrency:\s*\n\s+group: reference-data-update-detection\s*\n\s+cancel-in-progress: false\s*$/m);
    const t = /timeout-minutes: (\d+)/.exec(body);
    expect(Number(t?.[1])).toBeGreaterThan(0);
    expect(Number(t?.[1])).toBeLessThanOrEqual(60);
  });

  it("scheduleとmanualは同じ安全Gateを通る(変数'true'が必須。scheduleは確認入力不要、manualは'detect'必須)。CLIも同じ判定をする", () => {
    const gates = [...body.matchAll(/^\s+if: (.+)$/gm)].map((m) => m[1].trim()).filter((x) => x.includes("vars."));
    expect(gates).toEqual([`\${{ vars.${DETECTION_ENABLE_VARIABLE} == 'true' && (github.event_name == 'schedule' || inputs.confirm == 'detect' || inputs.confirm == 'detect-force') }}`]);
    const confirmBlock = body.slice(body.indexOf("      confirm:"), body.indexOf("permissions:"));
    expect(confirmBlock).toContain("'detect'");
    expect(confirmBlock).toContain("required: true");
    expect(body).toContain("REFERENCE_DATA_DETECTION_CONFIRM: ${{ inputs.confirm }}");
  });

  it("実行するのは検出CLIだけ(Production・Backup・applyのentryを呼ばない)、要約artifactだけを残す", () => {
    expect(body).toContain("npx tsc -p tsconfig.update-detection.json");
    expect(body).toContain("node scripts/run-update-detection-entry.mjs");
    expect(body).not.toMatch(/run-production-apply-entry|run-production-backup-entry|tsconfig\.production-apply|tsconfig\.backup-execution/);
    expect(body).not.toMatch(/\bcurl\b|\bwget\b|gh (workflow|run|pr) |git (commit|push)/);
    // 変数なしのsmoke testで、upstreamへ1件も送らずに止まることを毎回確認する。
    expect(body).toMatch(/Runtime smoke test[\s\S]*REFERENCE_DATA_AUTO_UPDATE_DETECTION_ENABLED: ""[\s\S]*"not_enabled"[\s\S]*"upstreamRequests": 0/);
    const uploads = [...body.matchAll(/uses: actions\/upload-artifact@v4\s*\n\s+with:\s*\n\s+name: ([^\n]+)/g)].map((m) => m[1].trim());
    // 要約と、F-071 の分布の候補（能力値ごとの件数だけ。行データなし）の2つだけ。
    expect(uploads).toEqual(["reference-data-detection-summary", "world-base-distribution-candidate"]);
    expect(body).toMatch(/REFERENCE_DATA_DISTRIBUTION_PATH: \$\{\{ runner\.temp \}\}\/world-base-distribution\.candidate\.json/);
  });

  it("取得はWorld・managers.jsonの2 sourceだけ(検出CLIの上限設定)", () => {
    const cli = readFileSync(path.resolve(__dirname, "update-detection-cli.ts"), "utf8");
    expect(cli).toMatch(/maxRequests: \{ "efootball-world": WORLD_LIMITS\.maxRequests, "managers-json": 1 \}/);
  });
});

const WATCHDOG_WORKFLOW_FILE = "reference-data-detection-watchdog.yml";
/** 公式のお知らせの合図（2026-10-15・本人の承認）。読み取りと Issue へのコメントだけ（Secret・Environment・Production なし）。 */
const OFFICIAL_NEWS_WORKFLOW_FILE = "reference-data-official-news-signal.yml";
/** 暫定のカードの同期（2026-10-15・本人の承認）。PES Master と公開 API を読み、JSON を main へ commit するだけ（Secret・Environment・Production なし）。 */
const PROVISIONAL_WORKFLOW_FILE = "reference-data-provisional-cards.yml";

describe("リポジトリ内の全workflow: scheduleは検出workflow・検出のwatchdog・公式のお知らせの合図だけ", () => {
  it("公式のお知らせの合図: 6 時間ごと・Secrets/Environment なし・権限は contents: read と issues: write だけ・実行するのは合図の script だけ", () => {
    const body = code(readWf(OFFICIAL_NEWS_WORKFLOW_FILE));
    expect(body).toMatch(/- cron: "29 \*\/6 \* \* \*"/);
    expect(body).not.toMatch(/secrets\./);
    expect(body).not.toMatch(/^\s*environment\s*:/m);
    expect(body).toMatch(/permissions:\s*\n\s+contents: read\s*\n\s+issues: write\s*\n\s+actions: write/);
    // 検出の起動は、検出そのものと同じ変数が "true" のときだけ
    expect(body).toMatch(/DETECTION_ENABLED: \$\{\{ vars\.REFERENCE_DATA_AUTO_UPDATE_DETECTION_ENABLED \}\}/);
    expect(body.match(/^\s+run: .*/gm)).toEqual(["        run: node scripts/official-news-signal.mjs"]);
  });

  it("暫定のカードの同期: Secrets/Environment なし・停止の変数の Gate（検出の変数には連動しない・2026-12-13）・書くのは暫定のカードの JSON だけ・push の前にテスト", () => {
    const body = code(readWf(PROVISIONAL_WORKFLOW_FILE));
    expect(body).not.toMatch(/secrets\./);
    expect(body).not.toMatch(/^\s*environment\s*:/m);
    expect(body).toMatch(/if: \$\{\{ vars\.REFERENCE_DATA_PROVISIONAL_CARDS_DISABLED != 'true' \}\}/);
    expect(body).not.toMatch(/REFERENCE_DATA_AUTO_UPDATE_DETECTION_ENABLED/);
    expect(body).toMatch(/provisional-cards-sync\.mjs --state \.provisional-fetch-state\.json/);
    expect(body).toMatch(/git add src\/lib\/reference-data\/provisional\/data\/provisional-cards\.json\n/);
    expect(body).toMatch(/npx vitest run src\/lib\/reference-data\/provisional/);
    expect(body).toMatch(/reference-data-production-apply\.yml/); // 実行中の Apply があれば何もしない
  });

  it("検出workflow・watchdog・公式のお知らせの合図以外は`schedule:`トリガーを持たない(Backup・apply・rollbackは特に禁止)", () => {
    const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const f of files) {
      if (f === DETECTION_WORKFLOW_FILE || f === WATCHDOG_WORKFLOW_FILE || f === OFFICIAL_NEWS_WORKFLOW_FILE || f === PROVISIONAL_WORKFLOW_FILE) expect(code(readWf(f)).match(/^\s*schedule\s*:/gm), f).toHaveLength(1);
      else expect(code(readWf(f)), f).not.toMatch(/^\s*schedule\s*:/m);
    }
  });

  it("watchdog(2026-10-10): 起動するのは検出workflowと暫定のカードの同期だけ・Secrets/Environmentなし・検出の変数と停止の変数のGate・3時間ごと", () => {
    const body = code(readWf(WATCHDOG_WORKFLOW_FILE));
    expect(body).toMatch(/- cron: "43 \*\/3 \* \* \*"/);
    expect(body).not.toMatch(/secrets\./);
    expect(body).not.toMatch(/environment\s*:/);
    // workflow の起動は検出の workflow_dispatch（confirm detect）の 1 か所だけ
    const dispatches = body.match(/gh workflow run [^\n]+/g) ?? [];
    // 2026-10-25: 暫定のカードの同期（Secrets・Production なし）の起動を追加（schedule の遅れ・欠落の補い）
    expect(dispatches).toEqual([`gh workflow run ${DETECTION_WORKFLOW_FILE} --repo "$REPO" --ref main -f confirm=detect`, `gh workflow run ${PROVISIONAL_WORKFLOW_FILE} --repo "$REPO" --ref main`]);
    expect(body).not.toMatch(/gh (api|run rerun|variable|secret)/);
    // 取り消しは、古い承認待ちの Production Apply の run だけ（数字の ID を確かめてから・2026-10-11）
    const cancels = body.match(/gh run cancel [^\n]+/g) ?? [];
    expect(cancels).toEqual([`gh run cancel "$id" --repo "$REPO"`]);
    expect(body).toContain("--workflow reference-data-production-apply.yml");
    expect(body).toMatch(/\[\[ "\$id" =~ \^\[0-9\]\{1,20\}\$ \]\]/);
    expect(body).toContain("staleApprovalRunsToCancel");
    // 2026-12-13: job は見張りの停止の変数だけで決め、検出に関わる 2 つの段階は検出の変数・暫定のカードの段階はその停止の変数で決める
    expect(body).toContain("if: ${{ vars.REFERENCE_DATA_DETECTION_WATCHDOG_DISABLED != 'true' && (github.event_name == 'schedule' || inputs.confirm == 'watchdog') }}");
    expect(body.match(new RegExp(`if: \\$\\{\\{ vars\\.${DETECTION_ENABLE_VARIABLE} == 'true' \\}\\}`, "g"))).toHaveLength(2);
    expect(body).toMatch(/- name: Decide and dispatch provisional cards sync\n\s+if: \$\{\{ vars\.REFERENCE_DATA_PROVISIONAL_CARDS_DISABLED != 'true' \}\}/);
    // 書き込みの権限は job の actions: write だけ（workflow 全体は contents: read）
    expect(body.match(/:\s*write/g)).toEqual([": write"]);
    expect(body).toMatch(/permissions:\s*\n\s+contents: read\s*\n\s+actions: write/);
    expect(body).toMatch(/concurrency:\s*\n\s+group: reference-data-detection-watchdog\s*\n\s+cancel-in-progress: false/);
  });
});
