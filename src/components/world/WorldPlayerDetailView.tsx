"use client";

import "@/lib/i18n/dictionaries/ja-ns/playerDetailPage";
import type { ProgressionCard } from "@/lib/progression/types";
import type { PlayerAnalysis } from "@/lib/world/player-analysis";
import { WorldStatGrid } from "@/components/world/WorldStatGrid";
import { WorldBasePercentilePanel } from "@/components/world/WorldBasePercentilePanel";
import { PlayerTitles } from "@/components/titles/PlayerTitles";
import { WorldPlayerHero, type SafeWorldPlayerDetail } from "@/components/world/WorldPlayerHero";
import { ProvisionalCardNotice } from "@/components/world/ProvisionalCardNotice";
import { SamePlayerOtherCards } from "@/components/world/SamePlayerOtherCards";
import { SimilarCards } from "@/components/world/SimilarCards";
import { MyTeamFitPanel } from "@/components/world/MyTeamFitPanel";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { playersFilterHref } from "@/lib/world/filter-patterns";
import { usePreferredFootText } from "@/components/world/use-preferred-foot";
import dynamic from "next/dynamic";
import { LoadingState } from "@/components/ui/LoadingState";
import { PageContainer } from "@/components/ui/PageContainer";
import { Surface } from "@/components/ui/Surface";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Tabs } from "@/components/ui/Tabs";
import { Badge } from "@/components/ui/Badge";
import { useT, useLocale } from "@/lib/i18n/LocaleContext";
import type { Dictionary } from "@/lib/i18n/dictionaries/ja";
import { formatDateTime } from "@/lib/i18n/format";
import { areInternalPagesVisible } from "@/lib/public-info/internal-pages";

const NOT_YET_FIXED_KEYS = ["Weak Foot Usage", "Weak Foot Accuracy", "Form", "Injury Resistance", "Tier"];

/**
 * 育成タブ（育成の計算・ブースター・保存）は重いため、タブを開いたときに読み込む（2026-10-05: 選手詳細の初回の JS を減らす）。
 * ?tab=progression で開いた場合はサーバーで描画される（next/dynamic の ssr は既定で有効）。
 */
// 保存スカッドを読む欄はブラウザーの中だけ（サーバーでは常に空）。最初の JS から外す（2026-10-28）
// 開発用の現実の今季成績（内部ページを有効にしたビルドだけ・本番のビルドには読み込まない・2026-10-31）
const RealFormPanel = dynamic(() => import("@/components/world/RealFormPanel").then((m) => m.RealFormPanel), { ssr: false });
const SHOW_REAL_FORM = areInternalPagesVisible();

// 開発用の外部ソース（このPCのクローラーのデータ・2026-11-04）。`next dev` のときだけ（isSourceRatingsEnabled と同じ条件）。
// 条件を `process.env.NODE_ENV` の直接の比較にして、本番のビルドでは import ごと取り除かれるようにする（内部ページの上書きでも有効にしない）。
const SourceRatingsBadges =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("@/components/world/source-ratings/SourceRatingsBadges").then((m) => m.SourceRatingsBadges), { ssr: false })
    : null;
const SourceRatingsTab =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("@/components/world/source-ratings/SourceRatingsTab").then((m) => m.SourceRatingsTab), { ssr: false })
    : null;
const SourceRatingsTabLabel =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("@/components/world/source-ratings/SourceRatingsTab").then((m) => m.SourceRatingsTabLabel), { ssr: false, loading: () => <>…</> })
    : null;

const SquadUsagePanel = dynamic(() => import("@/components/world/SquadUsagePanel").then((m) => m.SquadUsagePanel), { ssr: false });
const SquadFitPanel = dynamic(() => import("@/components/world/SquadFitPanel").then((m) => m.SquadFitPanel), { ssr: false });

const ProgressionPanel = dynamic(() => import("@/components/world/progression/ProgressionPanel").then((m) => m.ProgressionPanel), {
  loading: () => <LoadingState variant="cards" />,
});

export function WorldPlayerDetailView({
  player,
  progressionCard,
  progressionImageSources,
  heroImageSources,
  playerAnalysis,
  hasEfhubAnalysis,
  initialTab,
}: {
  player: SafeWorldPlayerDetail;
  progressionCard: ProgressionCard;
  progressionImageSources: string[];
  heroImageSources: string[];
  playerAnalysis: PlayerAnalysis;
  hasEfhubAnalysis: boolean;
  initialTab?: string;
}) {
  const t = useT();
  const { locale, displayLocale } = useLocale();
  // ?tab= は画面を開いた後にブラウザで読む。サーバーで読むとページ全体が毎回のサーバー処理になり、
  // 1 時間ごとの作り置き（ISR）が効かなくなる（2026-12-09: Vercel の CPU 上限対策）。
  const [urlTab, setUrlTab] = useState<string | undefined>(initialTab);
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab) setUrlTab(tab);
  }, []);
  const tp = (k: keyof Dictionary["playerDetailPage"]) => t("playerDetailPage", k);
  const footText = usePreferredFootText();
  const analysisScope = hasEfhubAnalysis ? tp("analysisScopeWorldEfhub") : tp("analysisScopeWorld");
  const notYetKeys = [tp("notYetSecondaryPosition"), ...NOT_YET_FIXED_KEYS];

  const fmtDate = (iso: string | null) => {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : formatDateTime(d, displayLocale);
  };

  // 国籍・リーグ・チーム・プレースタイルは、選手一覧をその値で絞り込むリンクにする（2026-10-11）
  const basicInfo: { label: string; value: string; href?: string | null }[] = [
    { label: tp("nationalityLabel"), value: player.nationality ?? "—", href: playersFilterHref("nationality", player.nationality) },
    { label: tp("regionLabel"), value: player.region ?? "—" },
    { label: tp("leagueLabel"), value: player.league ?? "—", href: playersFilterHref("league", player.league) },
    { label: tp("teamLabel"), value: player.team ?? "—", href: playersFilterHref("team", player.team) },
    { label: tp("ageLabel"), value: player.age != null ? `${player.age}` : "—" },
    { label: tp("heightLabel"), value: player.height != null ? `${player.height} cm` : "—" },
    { label: tp("weightLabel"), value: player.weight != null ? `${player.weight} kg` : "—" },
    { label: tp("preferredFootLabel"), value: footText(player.preferredFoot) ?? "—" },
    { label: tp("playingStyleLabel"), value: player.playingStyle ?? "—", href: playersFilterHref("playingStyle", player.playingStyle) },
    { label: tp("playingStyleDefLabel"), value: player.playingStyleDefensive ?? "—", href: playersFilterHref("playingStyleDef", player.playingStyleDefensive) },
    { label: tp("booster1Label"), value: player.boost1 != null ? `${player.boost1}` : "—" },
    { label: tp("booster2Label"), value: player.boost2 != null ? `${player.boost2}` : "—" },
  ];

  const overviewTab = (
    <Surface>
      <SectionHeader title={tp("basicInfoHeading")} as="h2" />
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-3">
        {basicInfo.map((row) => (
          <div key={row.label}>
            <dt className="text-2xs text-text-muted">{row.label}</dt>
            <dd className="mt-0.5 font-medium">
              {row.href ? (
                <Link href={row.href} className="text-accent hover:underline" data-testid="player-detail-filter-link">
                  {row.value}
                </Link>
              ) : (
                row.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Surface>
  );

  const statsTab = (
    <Surface>
      <SectionHeader title={tp("statsHeading")} as="h2" hint={tp("statsHint")} />
      <PlayerTitles stats={player.stats} registeredPosition={player.registeredPosition ?? null} />
      <WorldStatGrid stats={player.stats} />
      <WorldBasePercentilePanel stats={player.stats} registeredPosition={player.registeredPosition ?? null} placement="stats" />
    </Surface>
  );

  const skillsTab = (
    <div className="grid gap-4 lg:grid-cols-2">
      <Surface>
        <SectionHeader title={tp("playerSkillsHeading")} as="h2" hint={`${player.playerSkills.length}`} />
        {player.playerSkills.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {player.playerSkills.map((s) => (
              <li key={s}>
                <Badge tone="neutral">{s}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-dim">{tp("noSkills")}</p>
        )}
      </Surface>
      <Surface>
        <SectionHeader title={tp("aiStylesHeading")} as="h2" hint={`${player.aiStyles.length}`} />
        {player.aiStyles.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5">
            {player.aiStyles.map((s) => (
              <li key={s}>
                <Badge tone="accent">{s}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-dim">{tp("noAiStyles")}</p>
        )}
      </Surface>
    </div>
  );

  const progressionTab = (
    <Surface>
      <SectionHeader title={tp("progressionHeading")} as="h2" />
      <ProgressionPanel
        card={progressionCard}
        imageSources={progressionImageSources}
        analysis={playerAnalysis}
        analysisScope={analysisScope}
        worldStats={player.stats}
        registeredPosition={player.registeredPosition ?? null}
      />
    </Surface>
  );

  const dataTab = (
    <div className="flex flex-col gap-4">
      <Surface>
        <SectionHeader title={tp("dataProvenanceHeading")} as="h2" />
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-2xs text-text-muted">{tp("dataSourceLabel")}</dt>
            <dd className="mt-0.5 font-medium">{player.source === "world" ? "eFootball World" : player.source}</dd>
          </div>
          <div>
            <dt className="text-2xs text-text-muted">{tp("sourceUrlLabel")}</dt>
            <dd className="mt-0.5 break-all font-medium">{player.sourceUrl}</dd>
          </div>
          <div>
            <dt className="text-2xs text-text-muted">{tp("appearanceUpdatedLabel")}</dt>
            <dd className="mt-0.5 font-medium">{fmtDate(player.appearanceUpdatedAt)}</dd>
          </div>
          <div>
            <dt className="text-2xs text-text-muted">{tp("fetchedAtLabel")}</dt>
            <dd className="mt-0.5 font-medium">{fmtDate(player.fetchedAt)}</dd>
          </div>
        </dl>
      </Surface>

      {player.efhubConflicts.length > 0 ? (
        <Surface>
          <SectionHeader title={tp("efhubDiffHeading")} as="h2" />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead className="text-start [:where(&)_th]:text-start text-text-dim">
                <tr>
                  <th className="py-1 pe-3 font-medium">{tp("tableItemHeader")}</th>
                  <th className="py-1 pe-3 font-medium">{tp("tableWorldHeader")}</th>
                  <th className="py-1 font-medium">{tp("tableEfhubHeader")}</th>
                </tr>
              </thead>
              <tbody>
                {player.efhubConflicts.map((c) => (
                  <tr key={c.fieldName} className="border-t border-border">
                    <td className="py-1 pe-3">{c.fieldName}</td>
                    <td className="py-1 pe-3 font-medium">{c.worldValue ?? "—"}</td>
                    <td className="py-1 text-text-dim">{c.efhubValue ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Surface>
      ) : null}

      <SamePlayerOtherCards worldCardId={player.worldCardId} nameEn={player.nameEn} />
      <SimilarCards worldCardId={player.worldCardId} registeredPosition={player.registeredPosition} playingStyle={player.playingStyle} ovrMax={player.ovrMax} />

      <Surface tone="outline">
        <SectionHeader title={tp("notYetHeading")} as="h2" hint={tp("notYetHint")} />
        <p className="mb-3 text-2xs text-text-muted">{tp("notYetZeroNote")}</p>
        <ul className="flex flex-wrap gap-1.5">
          {notYetKeys.map((k) => (
            <li key={k}>
              <Badge tone="outline">{`${k}${tp("notYetBadgeSuffix")}`}</Badge>
            </li>
          ))}
        </ul>
      </Surface>
    </div>
  );

  // 比べるカード（毎回のレンダーで新しい物を作らない・2026-10-18）
  const fitCard = useMemo(
    () => ({ worldCardId: player.worldCardId, nameJa: player.nameJa, nameEn: player.nameEn, registeredPosition: player.registeredPosition ?? null, ovrBase: player.ovrBase ?? null, ovrMax: player.ovrMax ?? null, maximumLevel: player.maximumLevel ?? null }),
    [player.worldCardId, player.nameJa, player.nameEn, player.registeredPosition, player.ovrBase, player.ovrMax, player.maximumLevel],
  );

  return (
    <PageContainer width="full">
      <div className="flex flex-col gap-4">
        <WorldPlayerHero player={player} imageSources={heroImageSources} />
        {SourceRatingsBadges ? <SourceRatingsBadges card={fitCard} /> : null}
        {player.provisional ? <ProvisionalCardNotice info={player.provisional} /> : null}
        <MyTeamFitPanel card={fitCard} />
        <SquadUsagePanel worldCardId={player.worldCardId} />
        <SquadFitPanel card={fitCard} />
        {SHOW_REAL_FORM ? <RealFormPanel nameEn={player.nameEn} nationality={player.nationality} /> : null}
        <Tabs
          ariaLabel={tp("tabsAriaLabel")}
          sticky
          key={urlTab ?? "default"}
          initial={urlTab}
          items={[
            { id: "overview", label: tp("tabOverview"), content: overviewTab },
            { id: "stats", label: tp("tabStats"), content: statsTab },
            { id: "skills", label: tp("tabSkills"), content: skillsTab },
            { id: "progression", label: tp("tabProgression"), content: progressionTab },
            { id: "data", label: tp("tabData"), content: dataTab },
            ...(SourceRatingsTab && SourceRatingsTabLabel
              ? [{ id: "sources", label: <SourceRatingsTabLabel />, content: <SourceRatingsTab card={fitCard} cardStats={player.stats} cardSkills={player.playerSkills} /> }]
              : []),
          ]}
        />
      </div>
    </PageContainer>
  );
}
